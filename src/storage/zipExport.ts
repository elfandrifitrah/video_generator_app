import { downloadZip, type InputWithSizeMeta } from 'client-zip';
import { projectRootPath, StorageBackend } from './types';

export interface ZipExportOptions {
  /** Optional relative paths to exclude (e.g., `.keep` markers). Defaults to excluding `.keep`. */
  excludeKeepFiles?: boolean;
}

/**
 * Create a streaming ZIP `Response` for all files under a project folder using `client-zip`.
 * Files are read lazily one at a time via an async generator so the full archive is never
 * buffered in memory.
 */
export function createStreamingProjectZip(
  backend: StorageBackend,
  projectId: string,
  options: ZipExportOptions = {},
): Response {
  const excludeKeep = options.excludeKeepFiles ?? true;
  const rootPrefix = projectRootPath(projectId);

  async function* generateEntries(): AsyncGenerator<InputWithSizeMeta> {
    const filePaths = await backend.list(rootPrefix);
    for (const fullPath of filePaths) {
      if (excludeKeep && fullPath.endsWith('/.keep')) {
        continue;
      }
      const relativeName = fullPath.startsWith(`${rootPrefix}/`)
        ? fullPath.slice(rootPrefix.length + 1)
        : fullPath;
      const bytes = await backend.readBytes(fullPath);
      yield {
        name: relativeName,
        input: bytes,
        lastModified: new Date(),
      };
    }
  }

  return downloadZip(generateEntries());
}
