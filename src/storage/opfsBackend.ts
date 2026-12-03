import { FsDirectoryHandle, FileSystemAccessBackend } from './fsAccessBackend';
import {
  RECOMMENDED_MIN_AVAILABLE_BYTES,
  StorageBackend,
  StoragePermissionState,
  StorageQuotaInfo,
} from './types';

export interface OpfsEnvironment {
  getDirectory(): Promise<FsDirectoryHandle>;
  persist?: () => Promise<boolean>;
  persisted?: () => Promise<boolean>;
  estimate?: () => Promise<{ usage?: number; quota?: number }>;
}

export function isOpfsSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function';
}

/**
 * Safari / Firefox / refused-folder fallback backed by the Origin Private File System (OPFS).
 * Requests persistent storage and exposes quota warnings when available space is low.
 */
export class OpfsBackend implements StorageBackend {
  readonly kind = 'opfs' as const;
  readonly label = 'Browser Private Storage (OPFS)';

  private readonly inner: FileSystemAccessBackend;
  private readonly env: OpfsEnvironment;

  private constructor(root: FsDirectoryHandle, env: OpfsEnvironment) {
    this.inner = new FileSystemAccessBackend(root);
    this.env = env;
  }

  static async create(customEnv?: OpfsEnvironment): Promise<OpfsBackend> {
    const env: OpfsEnvironment =
      customEnv ??
      ({
        getDirectory: () =>
          navigator.storage.getDirectory() as unknown as Promise<FsDirectoryHandle>,
        persist: () => navigator.storage.persist(),
        persisted: () => navigator.storage.persisted(),
        estimate: () => navigator.storage.estimate(),
      } satisfies OpfsEnvironment);

    if (env.persist) {
      await env.persist().catch(() => false);
    }

    const root = await env.getDirectory();
    return new OpfsBackend(root, env);
  }

  async queryPermission(): Promise<StoragePermissionState> {
    return 'granted';
  }

  async requestPermission(): Promise<StoragePermissionState> {
    return 'granted';
  }

  async writeBytes(relativePath: string, data: Uint8Array): Promise<void> {
    await this.inner.writeBytes(relativePath, data);
  }

  async writeText(relativePath: string, text: string): Promise<void> {
    await this.inner.writeText(relativePath, text);
  }

  async readBytes(relativePath: string): Promise<Uint8Array> {
    return this.inner.readBytes(relativePath);
  }

  async readText(relativePath: string): Promise<string> {
    return this.inner.readText(relativePath);
  }

  async exists(relativePath: string): Promise<boolean> {
    return this.inner.exists(relativePath);
  }

  async list(dirPrefix: string): Promise<string[]> {
    return this.inner.list(dirPrefix);
  }

  async delete(relativePath: string): Promise<void> {
    await this.inner.delete(relativePath);
  }

  async sha256(relativePath: string): Promise<string> {
    return this.inner.sha256(relativePath);
  }

  async getQuota(): Promise<StorageQuotaInfo> {
    const est = this.env.estimate ? await this.env.estimate() : {};
    const usageBytes = est.usage ?? 0;
    const quotaBytes = est.quota ?? 0;
    const availableBytes = Math.max(0, quotaBytes - usageBytes);
    const persisted = this.env.persisted ? await this.env.persisted() : false;
    return {
      usageBytes,
      quotaBytes,
      availableBytes,
      persisted,
      lowSpaceWarning: quotaBytes > 0 && availableBytes < RECOMMENDED_MIN_AVAILABLE_BYTES,
    };
  }
}
