import { describe, expect, it } from 'vitest';
import {
  createStreamingProjectZip,
  FileSystemAccessBackend,
  MemoryStorageBackend,
  normalizeRelativePath,
  OpfsBackend,
  PROJECT_SUBDIRS,
  ProjectStore,
  StorageNotFoundError,
  StoragePermissionError,
  type FsDirectoryHandle,
  type FsFileHandle,
  type FsWritableFileStream,
  type StoragePermissionState,
} from '../../src/storage';

/** Minimal in-memory FsDirectoryHandle double for testing FileSystemAccessBackend & OpfsBackend. */
function createFakeDirectoryHandle(
  name: string,
  initialPermission: StoragePermissionState = 'granted',
): {
  handle: FsDirectoryHandle;
  setPermission: (state: StoragePermissionState) => void;
  getCreatedTempFiles: () => string[];
} {
  let permission: StoragePermissionState = initialPermission;
  const createdTempFiles: string[] = [];

  class FakeFile implements FsFileHandle {
    readonly kind = 'file' as const;
    readonly name: string;
    private data: Uint8Array = new Uint8Array(0);

    constructor(fileName: string) {
      this.name = fileName;
    }

    async getFile(): Promise<{ arrayBuffer(): Promise<ArrayBuffer> }> {
      const copy = new Uint8Array(this.data.byteLength);
      copy.set(this.data);
      return {
        arrayBuffer: async () => copy.buffer,
      };
    }

    async createWritable(): Promise<FsWritableFileStream> {
      const chunks: Uint8Array[] = [];
      const encoder = new TextEncoder();
      return {
        write: async (chunk: Uint8Array | string) => {
          chunks.push(typeof chunk === 'string' ? encoder.encode(chunk) : new Uint8Array(chunk));
        },
        close: async () => {
          const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
          const merged = new Uint8Array(total);
          let offset = 0;
          for (const c of chunks) {
            merged.set(c, offset);
            offset += c.byteLength;
          }
          this.data = merged;
        },
      };
    }
  }

  class FakeDir implements FsDirectoryHandle {
    readonly kind = 'directory' as const;
    readonly name: string;
    private readonly dirs = new Map<string, FakeDir>();
    private readonly files = new Map<string, FakeFile>();

    constructor(dirName: string) {
      this.name = dirName;
    }

    async queryPermission(): Promise<StoragePermissionState> {
      return permission;
    }

    async requestPermission(): Promise<StoragePermissionState> {
      if (permission === 'prompt') {
        permission = 'granted';
      }
      return permission;
    }

    async getDirectoryHandle(
      dirName: string,
      options?: { create?: boolean },
    ): Promise<FsDirectoryHandle> {
      let dir = this.dirs.get(dirName);
      if (!dir) {
        if (!options?.create) {
          throw new Error(`Directory not found: ${dirName}`);
        }
        dir = new FakeDir(dirName);
        this.dirs.set(dirName, dir);
      }
      return dir;
    }

    async getFileHandle(fileName: string, options?: { create?: boolean }): Promise<FsFileHandle> {
      let file = this.files.get(fileName);
      if (!file) {
        if (!options?.create) {
          throw new Error(`File not found: ${fileName}`);
        }
        if (fileName.includes('.tmp-')) {
          createdTempFiles.push(fileName);
        }
        file = new FakeFile(fileName);
        this.files.set(fileName, file);
      }
      return file;
    }

    async removeEntry(entryName: string): Promise<void> {
      this.files.delete(entryName);
      this.dirs.delete(entryName);
    }

    async *entries(): AsyncIterableIterator<[string, FsDirectoryHandle | FsFileHandle]> {
      for (const [k, v] of this.files.entries()) {
        yield [k, v];
      }
      for (const [k, v] of this.dirs.entries()) {
        yield [k, v];
      }
    }
  }

  return {
    handle: new FakeDir(name),
    setPermission: (state) => {
      permission = state;
    },
    getCreatedTempFiles: () => createdTempFiles,
  };
}

describe('Storage layer', () => {
  it('normalizes relative paths and rejects traversal attempts', () => {
    expect(normalizeRelativePath('/projects/ep-1/project.json')).toBe('projects/ep-1/project.json');
    expect(() => normalizeRelativePath('../secret.txt')).toThrow(/Invalid path segment/);
    expect(() => normalizeRelativePath('projects/../etc')).toThrow(/Invalid path segment/);
  });

  it('FileSystemAccessBackend performs atomic temp-file writes and handles permission loss/recovery', async () => {
    const fake = createFakeDirectoryHandle('GroveWorkspace', 'granted');
    const backend = new FileSystemAccessBackend(fake.handle);

    await backend.writeText('projects/p1/hello.txt', 'hello grove');
    expect(fake.getCreatedTempFiles().length).toBeGreaterThanOrEqual(1);
    expect(await backend.readText('projects/p1/hello.txt')).toBe('hello grove');
    expect(await backend.list('projects/p1')).toEqual(['projects/p1/hello.txt']);

    const hash = await backend.sha256('projects/p1/hello.txt');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    // Simulate folder permission lost (e.g., after browser reload)
    fake.setPermission('prompt');
    await expect(backend.readText('projects/p1/hello.txt')).rejects.toBeInstanceOf(
      StoragePermissionError,
    );

    // Reconnect folder
    expect(await backend.requestPermission()).toBe('granted');
    expect(await backend.readText('projects/p1/hello.txt')).toBe('hello grove');

    await backend.delete('projects/p1/hello.txt');
    await expect(backend.readBytes('projects/p1/hello.txt')).rejects.toBeInstanceOf(
      StorageNotFoundError,
    );
  });

  it('OpfsBackend requests persistence and flags low-space warning below 2 GiB', async () => {
    const fake = createFakeDirectoryHandle('opfs-root');
    let persistCalled = false;

    const opfs = await OpfsBackend.create({
      getDirectory: async () => fake.handle,
      persist: async () => {
        persistCalled = true;
        return true;
      },
      persisted: async () => true,
      estimate: async () => ({
        usage: 500 * 1024 * 1024,
        quota: 1024 * 1024 * 1024, // 512 MiB left -> lowSpaceWarning = true
      }),
    });

    expect(persistCalled).toBe(true);
    expect(opfs.kind).toBe('opfs');
    await opfs.writeText('projects/opfs-1/note.txt', 'fallback works');
    expect(await opfs.readText('projects/opfs-1/note.txt')).toBe('fallback works');

    const quota = await opfs.getQuota();
    expect(quota.persisted).toBe(true);
    expect(quota.lowSpaceWarning).toBe(true);
  });

  it('ProjectStore scaffolds folders, writes project.json + .bak, recovers backup, and appends NDJSON logs', async () => {
    const mem = new MemoryStorageBackend();
    const store = new ProjectStore(mem);

    const subdirs = await store.scaffoldProject('ep-001');
    expect(subdirs).toHaveLength(PROJECT_SUBDIRS.length);

    await store.saveProjectJson('ep-001', { id: 'ep-001', version: 1 });
    await store.saveProjectJson('ep-001', { id: 'ep-001', version: 2 });

    expect(await mem.exists('projects/ep-001/project.json')).toBe(true);
    expect(await mem.exists('projects/ep-001/project.json.bak')).toBe(true);
    expect(mem.getWriteLog().length).toBeGreaterThan(0);

    const loaded = await store.loadProjectJson<{ id: string; version: number }>('ep-001');
    expect(loaded.recoveredFromBackup).toBe(false);
    expect(loaded.data.version).toBe(2);

    // Corrupt primary project.json -> should recover v1 from .bak
    await mem.writeText('projects/ep-001/project.json', '{corrupt json');
    const recovered = await store.loadProjectJson<{ id: string; version: number }>('ep-001');
    expect(recovered.recoveredFromBackup).toBe(true);
    expect(recovered.data.version).toBe(1);

    await store.appendEventLog('ep-001', {
      timestamp: '2026-12-03T12:00:00Z',
      level: 'info',
      stage: 'S0',
      message: 'PromptGuard passed',
    });
    await store.appendEventLog('ep-001', {
      timestamp: '2026-12-03T12:00:05Z',
      level: 'info',
      stage: 'S1',
      message: 'Episode plan generated',
    });

    const events = await store.readEventLogs('ep-001');
    expect(events).toHaveLength(2);
    expect(events[1]?.stage).toBe('S1');
  });

  it('ProjectStore Cast Library saves canonical refs and copies them into projects with SHA-256 verification', async () => {
    const mem = new MemoryStorageBackend();
    const store = new ProjectStore(mem);

    const pngStub = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const saved = await store.saveCastReference('LUMA_LEAF', 'canonical.png', pngStub, false);
    expect(saved.castPath).toBe('cast/LUMA_LEAF/canonical.png');
    expect(await store.listCastCharacters()).toEqual(['LUMA_LEAF']);

    const copied = await store.copyCastReferenceToProject('LUMA_LEAF', 'ep-002');
    expect(copied.projectRefPath).toBe('projects/ep-002/references/LUMA_LEAF-canonical.png');
    expect(copied.sha256).toBe(saved.sha256);

    // Tamper with cast file -> integrity check must throw
    await mem.writeBytes('cast/LUMA_LEAF/canonical.png', new Uint8Array([1, 2, 3]));
    await expect(store.copyCastReferenceToProject('LUMA_LEAF', 'ep-003')).rejects.toThrow(
      /integrity mismatch/,
    );
  });

  it('createStreamingProjectZip produces a valid ZIP archive excluding .keep markers', async () => {
    const mem = new MemoryStorageBackend();
    const store = new ProjectStore(mem);

    await store.scaffoldProject('ep-zip');
    await store.saveProjectJson('ep-zip', { id: 'ep-zip', title: 'Rolling Seed' });
    await mem.writeText(
      'projects/ep-zip/captions/subtitles.srt',
      '1\n00:00:00,000 --> 00:00:02,000\nHello\n',
    );

    const response = createStreamingProjectZip(mem, 'ep-zip');
    const zipBytes = new Uint8Array(await response.arrayBuffer());

    // ZIP local file header magic bytes: PK\x03\x04
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    expect(zipBytes[2]).toBe(0x03);
    expect(zipBytes[3]).toBe(0x04);

    const zipText = new TextDecoder('latin1').decode(zipBytes);
    expect(zipText).toContain('project.json');
    expect(zipText).toContain('captions/subtitles.srt');
    expect(zipText).not.toContain('.keep');
  });
});
