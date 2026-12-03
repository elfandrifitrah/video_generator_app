import {
  normalizeRelativePath,
  RECOMMENDED_MIN_AVAILABLE_BYTES,
  sha256Hex,
  StorageBackend,
  StorageNotFoundError,
  StoragePermissionError,
  StoragePermissionState,
  StorageQuotaInfo,
} from './types';

export interface MemoryBackendOptions {
  label?: string;
  permissionState?: StoragePermissionState;
  quotaBytes?: number;
  persisted?: boolean;
}

export interface AtomicWriteRecord {
  path: string;
  tempPath: string;
  bytes: number;
  timestamp: number;
}

/**
 * Deterministic in-memory StorageBackend test double supporting:
 * - Simulated permission loss & recovery
 * - Atomic write tracking (temp -> target)
 * - Configurable quota estimates
 */
export class MemoryStorageBackend implements StorageBackend {
  readonly kind = 'memory' as const;
  readonly label: string;

  private readonly files = new Map<string, Uint8Array>();
  private permissionState: StoragePermissionState;
  private quotaBytes: number;
  private persisted: boolean;
  private readonly writeLog: AtomicWriteRecord[] = [];
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();

  constructor(options: MemoryBackendOptions = {}) {
    this.label = options.label ?? 'In-Memory Workspace';
    this.permissionState = options.permissionState ?? 'granted';
    this.quotaBytes = options.quotaBytes ?? 10 * 1024 * 1024 * 1024;
    this.persisted = options.persisted ?? true;
  }

  /** Test helper: simulate permission loss or grant. */
  setPermissionState(state: StoragePermissionState): void {
    this.permissionState = state;
  }

  /** Test helper: inspect recorded atomic writes. */
  getWriteLog(): readonly AtomicWriteRecord[] {
    return this.writeLog;
  }

  async queryPermission(): Promise<StoragePermissionState> {
    return this.permissionState;
  }

  async requestPermission(): Promise<StoragePermissionState> {
    if (this.permissionState === 'prompt') {
      this.permissionState = 'granted';
    }
    return this.permissionState;
  }

  private assertGranted(): void {
    if (this.permissionState !== 'granted') {
      throw new StoragePermissionError(
        `Storage permission is "${this.permissionState}"; reconnect folder to continue.`,
        this.permissionState,
      );
    }
  }

  async writeBytes(relativePath: string, data: Uint8Array): Promise<void> {
    this.assertGranted();
    const normalized = normalizeRelativePath(relativePath);
    const tempPath = `${normalized}.tmp-${Date.now()}`;
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    // Simulate atomic temp-file-then-replace commit
    this.files.set(tempPath, copy);
    this.files.set(normalized, copy);
    this.files.delete(tempPath);
    this.writeLog.push({
      path: normalized,
      tempPath,
      bytes: copy.byteLength,
      timestamp: Date.now(),
    });
  }

  async writeText(relativePath: string, text: string): Promise<void> {
    await this.writeBytes(relativePath, this.encoder.encode(text));
  }

  async readBytes(relativePath: string): Promise<Uint8Array> {
    this.assertGranted();
    const normalized = normalizeRelativePath(relativePath);
    const data = this.files.get(normalized);
    if (!data) {
      throw new StorageNotFoundError(normalized);
    }
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    return copy;
  }

  async readText(relativePath: string): Promise<string> {
    const bytes = await this.readBytes(relativePath);
    return this.decoder.decode(bytes);
  }

  async exists(relativePath: string): Promise<boolean> {
    this.assertGranted();
    const normalized = normalizeRelativePath(relativePath);
    return this.files.has(normalized);
  }

  async list(dirPrefix: string): Promise<string[]> {
    this.assertGranted();
    const cleaned = dirPrefix.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const prefix = cleaned.length > 0 ? `${cleaned}/` : '';
    const results: string[] = [];
    for (const key of this.files.keys()) {
      if (prefix.length === 0 || key.startsWith(prefix)) {
        results.push(key);
      }
    }
    results.sort();
    return results;
  }

  async delete(relativePath: string): Promise<void> {
    this.assertGranted();
    const normalized = normalizeRelativePath(relativePath);
    this.files.delete(normalized);
  }

  async sha256(relativePath: string): Promise<string> {
    const bytes = await this.readBytes(relativePath);
    return sha256Hex(bytes);
  }

  async getQuota(): Promise<StorageQuotaInfo> {
    let usageBytes = 0;
    for (const buf of this.files.values()) {
      usageBytes += buf.byteLength;
    }
    const availableBytes = Math.max(0, this.quotaBytes - usageBytes);
    return {
      usageBytes,
      quotaBytes: this.quotaBytes,
      availableBytes,
      persisted: this.persisted,
      lowSpaceWarning: availableBytes < RECOMMENDED_MIN_AVAILABLE_BYTES,
    };
  }
}
