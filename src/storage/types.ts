export type StorageBackendKind = 'fs-access' | 'opfs' | 'memory';

export type StoragePermissionState = 'granted' | 'prompt' | 'denied';

export interface StorageQuotaInfo {
  usageBytes: number;
  quotaBytes: number;
  availableBytes: number;
  persisted: boolean;
  /** True when available space is below the recommended multi-GB threshold for video renders. */
  lowSpaceWarning: boolean;
}

export const RECOMMENDED_MIN_AVAILABLE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB

export interface StorageBackend {
  readonly kind: StorageBackendKind;
  readonly label: string;

  /** Check current read/write permission state without prompting. */
  queryPermission(): Promise<StoragePermissionState>;

  /** Attempt to re-acquire read/write permission (may trigger a browser prompt). */
  requestPermission(): Promise<StoragePermissionState>;

  /** Atomically write binary bytes to a relative workspace path. */
  writeBytes(relativePath: string, data: Uint8Array): Promise<void>;

  /** Atomically write UTF-8 text to a relative workspace path. */
  writeText(relativePath: string, text: string): Promise<void>;

  /** Read binary bytes from a relative workspace path. */
  readBytes(relativePath: string): Promise<Uint8Array>;

  /** Read UTF-8 text from a relative workspace path. */
  readText(relativePath: string): Promise<string>;

  /** Check whether a file exists at the relative workspace path. */
  exists(relativePath: string): Promise<boolean>;

  /** List relative file paths under a directory prefix (recursively). */
  list(dirPrefix: string): Promise<string[]>;

  /** Delete a file if it exists. */
  delete(relativePath: string): Promise<void>;

  /** Compute lowercase hex SHA-256 of a stored file. */
  sha256(relativePath: string): Promise<string>;

  /** Return storage quota & persistence estimate when supported. */
  getQuota(): Promise<StorageQuotaInfo>;
}

export class StoragePermissionError extends Error {
  readonly permissionState: StoragePermissionState;

  constructor(message: string, permissionState: StoragePermissionState) {
    super(message);
    this.name = 'StoragePermissionError';
    this.permissionState = permissionState;
  }
}

export class StorageNotFoundError extends Error {
  readonly path: string;

  constructor(path: string) {
    super(`File not found in storage: ${path}`);
    this.name = 'StorageNotFoundError';
    this.path = path;
  }
}

/** Normalize a relative workspace path, rejecting traversal attempts. */
export function normalizeRelativePath(relativePath: string): string {
  const cleaned = relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (cleaned.length === 0) {
    throw new Error('Storage path must not be empty');
  }
  const segments = cleaned.split('/').filter((s) => s.length > 0);
  for (const segment of segments) {
    if (segment === '.' || segment === '..') {
      throw new Error(`Invalid path segment "${segment}" in "${relativePath}"`);
    }
  }
  return segments.join('/');
}

export function splitPathSegments(relativePath: string): { dirs: string[]; fileName: string } {
  const normalized = normalizeRelativePath(relativePath);
  const parts = normalized.split('/');
  const fileName = parts[parts.length - 1];
  if (!fileName) {
    throw new Error(`Invalid file path: ${relativePath}`);
  }
  return {
    dirs: parts.slice(0, -1),
    fileName,
  };
}

const HEX_TABLE: readonly string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, '0'),
);

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const buf =
    data.byteOffset === 0 &&
    data.byteLength === data.buffer.byteLength &&
    data.buffer instanceof ArrayBuffer
      ? data.buffer
      : data.slice().buffer;
  const bytes = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', buf));
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += HEX_TABLE[bytes[i]!];
  }
  return hex;
}

export const PROJECT_SUBDIRS = [
  'references',
  'keyframes',
  'clips',
  'audio',
  'music',
  'sfx',
  'captions',
  'thumbnails',
  'exports',
  'logs',
] as const;

export type ProjectSubdir = (typeof PROJECT_SUBDIRS)[number];

export function projectRootPath(projectId: string): string {
  return normalizeRelativePath(`projects/${projectId}`);
}

export function projectFilePath(projectId: string, ...segments: string[]): string {
  return normalizeRelativePath(['projects', projectId, ...segments].join('/'));
}

export function castCharacterDir(characterId: string): string {
  return normalizeRelativePath(`cast/${characterId}`);
}

export function castAssetPath(characterId: string, fileName: string): string {
  return normalizeRelativePath(`cast/${characterId}/${fileName}`);
}
