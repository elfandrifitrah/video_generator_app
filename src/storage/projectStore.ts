import {
  castAssetPath,
  castCharacterDir,
  PROJECT_SUBDIRS,
  projectFilePath,
  sha256Hex,
  StorageBackend,
} from './types';

export interface ProjectEventLogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  stage?: string;
  provider?: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface CastReferenceRecord {
  characterId: string;
  fileName: string;
  castPath: string;
  sha256: string;
  bytes: number;
  isCustom: boolean;
  savedAt: string;
}

export interface CopiedReferenceResult {
  characterId: string;
  sourceCastPath: string;
  projectRefPath: string;
  sha256: string;
  bytes: number;
}

/**
 * High-level workspace store managing:
 * - Project folder scaffolding
 * - Atomic `project.json` writes with automatic `project.json.bak` backup
 * - Append-only `logs/events.ndjson`
 * - Workspace-level Cast Library (`cast/<character-id>/`) copied into `projects/<id>/references/`
 */
export class ProjectStore {
  readonly backend: StorageBackend;

  constructor(backend: StorageBackend) {
    this.backend = backend;
  }

  /** Scaffold all standard subdirectories for a project by writing `.keep` markers if needed. */
  async scaffoldProject(projectId: string): Promise<string[]> {
    const created: string[] = [];
    for (const subdir of PROJECT_SUBDIRS) {
      const markerPath = projectFilePath(projectId, subdir, '.keep');
      if (!(await this.backend.exists(markerPath))) {
        await this.backend.writeText(markerPath, '');
      }
      created.push(projectFilePath(projectId, subdir));
    }
    return created;
  }

  /**
   * Atomically write `project.json`, preserving the previous version in `project.json.bak`.
   */
  async saveProjectJson<T>(projectId: string, data: T): Promise<void> {
    const mainPath = projectFilePath(projectId, 'project.json');
    const bakPath = projectFilePath(projectId, 'project.json.bak');

    if (await this.backend.exists(mainPath)) {
      const previous = await this.backend.readText(mainPath);
      await this.backend.writeText(bakPath, previous);
    }

    const serialized = `${JSON.stringify(data, null, 2)}\n`;
    await this.backend.writeText(mainPath, serialized);
  }

  /** Read `project.json`, falling back to `project.json.bak` if primary is corrupted or missing. */
  async loadProjectJson<T>(projectId: string): Promise<{ data: T; recoveredFromBackup: boolean }> {
    const mainPath = projectFilePath(projectId, 'project.json');
    const bakPath = projectFilePath(projectId, 'project.json.bak');

    try {
      const raw = await this.backend.readText(mainPath);
      return { data: JSON.parse(raw) as T, recoveredFromBackup: false };
    } catch {
      const bakRaw = await this.backend.readText(bakPath);
      return { data: JSON.parse(bakRaw) as T, recoveredFromBackup: true };
    }
  }

  /** Append a single NDJSON event line to `projects/<id>/logs/events.ndjson`. */
  async appendEventLog(projectId: string, entry: ProjectEventLogEntry): Promise<void> {
    const logPath = projectFilePath(projectId, 'logs', 'events.ndjson');
    const existing = (await this.backend.exists(logPath))
      ? await this.backend.readText(logPath)
      : '';
    const line = `${JSON.stringify(entry)}\n`;
    await this.backend.writeText(logPath, existing + line);
  }

  /** Read all parsed NDJSON events from `projects/<id>/logs/events.ndjson`. */
  async readEventLogs(projectId: string): Promise<ProjectEventLogEntry[]> {
    const logPath = projectFilePath(projectId, 'logs', 'events.ndjson');
    if (!(await this.backend.exists(logPath))) {
      return [];
    }
    const raw = await this.backend.readText(logPath);
    return raw
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as ProjectEventLogEntry);
  }

  /** Save a canonical character reference image into `cast/<characterId>/<fileName>` with metadata. */
  async saveCastReference(
    characterId: string,
    fileName: string,
    imageBytes: Uint8Array,
    isCustom: boolean,
  ): Promise<CastReferenceRecord> {
    const path = castAssetPath(characterId, fileName);
    await this.backend.writeBytes(path, imageBytes);
    const hash = await sha256Hex(imageBytes);

    const record: CastReferenceRecord = {
      characterId,
      fileName,
      castPath: path,
      sha256: hash,
      bytes: imageBytes.byteLength,
      isCustom,
      savedAt: new Date().toISOString(),
    };

    const metaPath = castAssetPath(characterId, 'meta.json');
    await this.backend.writeText(metaPath, `${JSON.stringify(record, null, 2)}\n`);
    return record;
  }

  /** Read canonical cast reference metadata if present in `cast/<characterId>/meta.json`. */
  async getCastReference(characterId: string): Promise<CastReferenceRecord | null> {
    const metaPath = castAssetPath(characterId, 'meta.json');
    if (!(await this.backend.exists(metaPath))) {
      return null;
    }
    const raw = await this.backend.readText(metaPath);
    return JSON.parse(raw) as CastReferenceRecord;
  }

  /** List all character IDs currently stored in the workspace Cast Library. */
  async listCastCharacters(): Promise<string[]> {
    const files = await this.backend.list('cast');
    const ids = new Set<string>();
    for (const file of files) {
      const parts = file.split('/');
      if (parts[0] === 'cast' && parts[1]) {
        ids.add(parts[1]);
      }
    }
    return [...ids].sort();
  }

  /**
   * Copy a locked canonical cast reference into `projects/<projectId>/references/`
   * and verify the copied file's SHA-256 matches the source.
   */
  async copyCastReferenceToProject(
    characterId: string,
    projectId: string,
  ): Promise<CopiedReferenceResult> {
    const record = await this.getCastReference(characterId);
    if (!record) {
      throw new Error(`No canonical cast reference found in ${castCharacterDir(characterId)}`);
    }

    const bytes = await this.backend.readBytes(record.castPath);
    const sourceHash = await sha256Hex(bytes);
    if (sourceHash !== record.sha256) {
      throw new Error(
        `Cast reference integrity mismatch for ${characterId}: expected ${record.sha256}, got ${sourceHash}`,
      );
    }

    const targetPath = projectFilePath(
      projectId,
      'references',
      `${characterId}-${record.fileName}`,
    );
    await this.backend.writeBytes(targetPath, bytes);
    const copiedHash = await this.backend.sha256(targetPath);
    if (copiedHash !== record.sha256) {
      throw new Error(`Copied reference hash verification failed for ${targetPath}`);
    }

    return {
      characterId,
      sourceCastPath: record.castPath,
      projectRefPath: targetPath,
      sha256: copiedHash,
      bytes: bytes.byteLength,
    };
  }
}
