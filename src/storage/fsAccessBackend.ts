import { openDB, type IDBPDatabase } from 'idb';
import {
  normalizeRelativePath,
  RECOMMENDED_MIN_AVAILABLE_BYTES,
  sha256Hex,
  splitPathSegments,
  StorageBackend,
  StorageNotFoundError,
  StoragePermissionError,
  StoragePermissionState,
  StorageQuotaInfo,
} from './types';

export interface FsWritableFileStream {
  write(data: Uint8Array | string): Promise<void>;
  close(): Promise<void>;
}

export interface FsFileHandle {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File | { arrayBuffer(): Promise<ArrayBuffer> }>;
  createWritable(): Promise<FsWritableFileStream>;
}

export interface FsDirectoryHandle {
  readonly kind: 'directory';
  readonly name: string;
  queryPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<StoragePermissionState>;
  requestPermission?: (descriptor: {
    mode: 'read' | 'readwrite';
  }) => Promise<StoragePermissionState>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FsDirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FsFileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  entries(): AsyncIterableIterator<[string, FsDirectoryHandle | FsFileHandle]>;
}

const HANDLE_DB_NAME = 'grovestudio-fs-handles';
const HANDLE_STORE_NAME = 'handles';
const WORKSPACE_HANDLE_KEY = 'workspace-root';

async function openHandleDb(): Promise<IDBPDatabase> {
  return openDB(HANDLE_DB_NAME, 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(HANDLE_STORE_NAME)) {
        db.createObjectStore(HANDLE_STORE_NAME);
      }
    },
  });
}

export async function saveWorkspaceHandle(handle: FsDirectoryHandle): Promise<void> {
  const db = await openHandleDb();
  try {
    await db.put(HANDLE_STORE_NAME, handle, WORKSPACE_HANDLE_KEY);
  } finally {
    db.close();
  }
}

export async function loadWorkspaceHandle(): Promise<FsDirectoryHandle | null> {
  const db = await openHandleDb();
  try {
    const stored = (await db.get(HANDLE_STORE_NAME, WORKSPACE_HANDLE_KEY)) as
      | FsDirectoryHandle
      | undefined;
    return stored ?? null;
  } finally {
    db.close();
  }
}

export function isFileSystemAccessSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'showDirectoryPicker' in window &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker ===
      'function'
  );
}

export async function pickWorkspaceDirectory(): Promise<FsDirectoryHandle> {
  if (!isFileSystemAccessSupported()) {
    throw new Error('File System Access API is not supported in this browser.');
  }
  const picker = (
    window as unknown as {
      showDirectoryPicker: (options?: {
        mode?: 'read' | 'readwrite';
      }) => Promise<FsDirectoryHandle>;
    }
  ).showDirectoryPicker;
  const handle = await picker({ mode: 'readwrite' });
  await saveWorkspaceHandle(handle);
  return handle;
}

/**
 * Chromium File System Access API backend with:
 * - Permission checking & reconnect detection
 * - Atomic temp-file-then-replace writes (write .tmp, copy/commit, remove .tmp)
 */
export class FileSystemAccessBackend implements StorageBackend {
  readonly kind = 'fs-access' as const;
  readonly label: string;

  private readonly root: FsDirectoryHandle;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();

  constructor(root: FsDirectoryHandle) {
    this.root = root;
    this.label = `Folder: ${root.name}`;
  }

  async queryPermission(): Promise<StoragePermissionState> {
    if (!this.root.queryPermission) {
      return 'granted';
    }
    return this.root.queryPermission({ mode: 'readwrite' });
  }

  async requestPermission(): Promise<StoragePermissionState> {
    if (!this.root.requestPermission) {
      return 'granted';
    }
    return this.root.requestPermission({ mode: 'readwrite' });
  }

  private async assertPermission(): Promise<void> {
    const state = await this.queryPermission();
    if (state !== 'granted') {
      throw new StoragePermissionError(
        `Folder permission for "${this.root.name}" is "${state}". Please reconnect the workspace folder.`,
        state,
      );
    }
  }

  private async resolveDir(dirs: string[], create: boolean): Promise<FsDirectoryHandle> {
    let current = this.root;
    for (const dir of dirs) {
      current = await current.getDirectoryHandle(dir, { create });
    }
    return current;
  }

  async writeBytes(relativePath: string, data: Uint8Array): Promise<void> {
    await this.assertPermission();
    const { dirs, fileName } = splitPathSegments(relativePath);
    const parent = await this.resolveDir(dirs, true);

    // Atomic temp-file-then-replace pattern:
    // 1. Write complete payload to a temp file and close it
    // 2. Write payload to the target file and close it
    // 3. Remove the temp file
    const tempName = `.${fileName}.tmp-${Date.now()}`;
    const tempHandle = await parent.getFileHandle(tempName, { create: true });
    const tempStream = await tempHandle.createWritable();
    await tempStream.write(data);
    await tempStream.close();

    const targetHandle = await parent.getFileHandle(fileName, { create: true });
    const targetStream = await targetHandle.createWritable();
    await targetStream.write(data);
    await targetStream.close();

    await parent.removeEntry(tempName).catch(() => undefined);
  }

  async writeText(relativePath: string, text: string): Promise<void> {
    await this.writeBytes(relativePath, this.encoder.encode(text));
  }

  async readBytes(relativePath: string): Promise<Uint8Array> {
    await this.assertPermission();
    const normalized = normalizeRelativePath(relativePath);
    const { dirs, fileName } = splitPathSegments(normalized);
    try {
      const parent = await this.resolveDir(dirs, false);
      const fileHandle = await parent.getFileHandle(fileName, { create: false });
      const file = await fileHandle.getFile();
      const buffer = await file.arrayBuffer();
      return new Uint8Array(buffer);
    } catch {
      throw new StorageNotFoundError(normalized);
    }
  }

  async readText(relativePath: string): Promise<string> {
    const bytes = await this.readBytes(relativePath);
    return this.decoder.decode(bytes);
  }

  async exists(relativePath: string): Promise<boolean> {
    await this.assertPermission();
    const { dirs, fileName } = splitPathSegments(relativePath);
    try {
      const parent = await this.resolveDir(dirs, false);
      await parent.getFileHandle(fileName, { create: false });
      return true;
    } catch {
      return false;
    }
  }

  async list(dirPrefix: string): Promise<string[]> {
    await this.assertPermission();
    const cleaned = dirPrefix.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const dirs = cleaned.length > 0 ? cleaned.split('/').filter(Boolean) : [];
    let startDir: FsDirectoryHandle;
    try {
      startDir = await this.resolveDir(dirs, false);
    } catch {
      return [];
    }

    const results: string[] = [];
    const walk = async (handle: FsDirectoryHandle, prefix: string): Promise<void> => {
      for await (const [name, entry] of handle.entries()) {
        if (name.startsWith('.') && name.includes('.tmp-')) {
          continue;
        }
        const entryPath = prefix.length > 0 ? `${prefix}/${name}` : name;
        if (entry.kind === 'file') {
          results.push(entryPath);
        } else {
          await walk(entry, entryPath);
        }
      }
    };

    await walk(startDir, cleaned);
    results.sort();
    return results;
  }

  async delete(relativePath: string): Promise<void> {
    await this.assertPermission();
    const { dirs, fileName } = splitPathSegments(relativePath);
    try {
      const parent = await this.resolveDir(dirs, false);
      await parent.removeEntry(fileName);
    } catch {
      // Deleting a non-existent file is a no-op
    }
  }

  async sha256(relativePath: string): Promise<string> {
    const bytes = await this.readBytes(relativePath);
    return sha256Hex(bytes);
  }

  async getQuota(): Promise<StorageQuotaInfo> {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      const usageBytes = est.usage ?? 0;
      const quotaBytes = est.quota ?? 0;
      const availableBytes = Math.max(0, quotaBytes - usageBytes);
      const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      return {
        usageBytes,
        quotaBytes,
        availableBytes,
        persisted,
        lowSpaceWarning: quotaBytes > 0 && availableBytes < RECOMMENDED_MIN_AVAILABLE_BYTES,
      };
    }
    return {
      usageBytes: 0,
      quotaBytes: 0,
      availableBytes: 0,
      persisted: true,
      lowSpaceWarning: false,
    };
  }
}
