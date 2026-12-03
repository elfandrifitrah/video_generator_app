export const PROJECT_LOCK_PREFIX = 'grovestudio:project:';

export class ProjectLockError extends Error {
  public readonly projectId: string;

  constructor(projectId: string, message?: string) {
    super(
      message ??
        `Project "${projectId}" is already locked by another active tab or pipeline runner.`,
    );
    this.name = 'ProjectLockError';
    this.projectId = projectId;
  }
}

export interface AcquireLockOptions {
  /**
   * When true (default), fail immediately with ProjectLockError if the lock is already held.
   * When false, wait until the lock becomes available.
   */
  ifAvailable?: boolean;
  signal?: AbortSignal;
}

const fallbackHeldLocks = new Set<string>();
const fallbackWaiters = new Map<string, Array<() => void>>();

function lockNameFor(projectId: string): string {
  return `${PROJECT_LOCK_PREFIX}${projectId}`;
}

export function supportsWebLocks(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.locks !== 'undefined' &&
    typeof navigator.locks.request === 'function'
  );
}

function releaseFallbackLock(name: string): void {
  const queue = fallbackWaiters.get(name);
  if (queue && queue.length > 0) {
    const next = queue.shift();
    if (queue.length === 0) {
      fallbackWaiters.delete(name);
    }
    if (next) {
      next();
      return;
    }
  }
  fallbackHeldLocks.delete(name);
}

async function acquireFallbackLock(
  projectId: string,
  name: string,
  options: AcquireLockOptions,
): Promise<void> {
  const ifAvailable = options.ifAvailable ?? true;

  if (options.signal?.aborted) {
    throw new DOMException('The lock request was aborted.', 'AbortError');
  }

  if (!fallbackHeldLocks.has(name)) {
    fallbackHeldLocks.add(name);
    return;
  }

  if (ifAvailable) {
    throw new ProjectLockError(projectId);
  }

  await new Promise<void>((resolve, reject) => {
    const onGrant = () => {
      options.signal?.removeEventListener('abort', onAbort);
      resolve();
    };

    const onAbort = () => {
      const queue = fallbackWaiters.get(name);
      if (queue) {
        const idx = queue.indexOf(onGrant);
        if (idx >= 0) {
          queue.splice(idx, 1);
        }
        if (queue.length === 0) {
          fallbackWaiters.delete(name);
        }
      }
      reject(new DOMException('The lock request was aborted.', 'AbortError'));
    };

    options.signal?.addEventListener('abort', onAbort, { once: true });

    const queue = fallbackWaiters.get(name) ?? [];
    queue.push(onGrant);
    fallbackWaiters.set(name, queue);
  });
}

/**
 * Acquires an exclusive lock for a project using the Web Locks API when available,
 * falling back to an in-memory lock table in environments without navigator.locks.
 */
export async function withProjectLock<T>(
  projectId: string,
  fn: () => Promise<T>,
  options: AcquireLockOptions = {},
): Promise<T> {
  const name = lockNameFor(projectId);
  const ifAvailable = options.ifAvailable ?? true;

  if (supportsWebLocks()) {
    const lockOptions: LockOptions = {
      mode: 'exclusive',
      ...(ifAvailable ? { ifAvailable: true } : {}),
      ...(options.signal && !ifAvailable ? { signal: options.signal } : {}),
    };

    return await navigator.locks.request(name, lockOptions, async (lock) => {
      if (!lock) {
        throw new ProjectLockError(projectId);
      }
      return await fn();
    });
  }

  await acquireFallbackLock(projectId, name, options);
  try {
    return await fn();
  } finally {
    releaseFallbackLock(name);
  }
}

/**
 * Returns true if the given project currently has an active exclusive lock.
 */
export async function isProjectLocked(projectId: string): Promise<boolean> {
  const name = lockNameFor(projectId);

  if (supportsWebLocks() && typeof navigator.locks.query === 'function') {
    const snapshot = await navigator.locks.query();
    return (snapshot.held ?? []).some((entry) => entry.name === name);
  }

  return fallbackHeldLocks.has(name);
}

/**
 * Resets fallback in-memory locks. Intended for unit tests.
 */
export function resetFallbackLocksForTests(): void {
  fallbackHeldLocks.clear();
  fallbackWaiters.clear();
}
