import { ProviderHttpError } from '../security/httpClient';

export interface RetryOptions {
  /** Maximum number of retry attempts after the initial try. Default: 3. */
  maxRetries?: number;
  /** Initial backoff delay in milliseconds. Default: 500. */
  baseDelayMs?: number;
  /** Maximum backoff delay in milliseconds. Default: 10_000. */
  maxDelayMs?: number;
  /** Optional custom predicate to decide whether an error is retryable. */
  isRetryable?: (error: unknown) => boolean;
  /** Optional AbortSignal to cancel waiting between retries. */
  signal?: AbortSignal;
  /** Optional sleep implementation for fast deterministic tests. */
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Optional RNG returning [0, 1) for deterministic jitter tests. */
  randomImpl?: () => number;
}

export function defaultIsRetryableError(error: unknown): boolean {
  if (error instanceof ProviderHttpError) {
    if (error.status === 429) {
      return true;
    }
    if (error.status !== null && error.status >= 500 && error.status < 600) {
      return true;
    }
    return false;
  }
  return false;
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Execute an async operation with exponential backoff + jitter for HTTP 429 / 5xx errors.
 */
export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 500;
  const maxDelayMs = options.maxDelayMs ?? 10_000;
  const isRetryable = options.isRetryable ?? defaultIsRetryableError;
  const sleep = options.sleepImpl ?? defaultSleep;
  const random = options.randomImpl ?? Math.random;

  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= maxRetries || !isRetryable(error)) {
        throw error;
      }
      const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      const jitter = Math.floor(exponential * 0.25 * random());
      const delayMs = Math.min(maxDelayMs, exponential + jitter);
      attempt += 1;
      await sleep(delayMs, options.signal);
    }
  }
}

/**
 * Configurable concurrency limiter (default: 2 concurrent tasks).
 */
export class ConcurrencyQueue {
  readonly maxConcurrency: number;
  private activeCount = 0;
  private readonly pending: Array<() => void> = [];

  constructor(maxConcurrency = 2) {
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
      throw new Error(`maxConcurrency must be a positive integer, got ${maxConcurrency}`);
    }
    this.maxConcurrency = maxConcurrency;
  }

  get active(): number {
    return this.activeCount;
  }

  get queued(): number {
    return this.pending.length;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeCount >= this.maxConcurrency) {
      await new Promise<void>((resolve) => {
        this.pending.push(resolve);
      });
    }

    this.activeCount += 1;
    try {
      return await task();
    } finally {
      this.activeCount -= 1;
      const next = this.pending.shift();
      if (next) {
        next();
      }
    }
  }
}
