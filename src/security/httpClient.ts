import type { ProviderId } from '../schemas/providers';
import { redactSecrets, redactString } from './redaction';

export const PROVIDER_ALLOWLISTED_HOSTS: Readonly<Record<ProviderId, readonly string[]>> = {
  gemini: ['generativelanguage.googleapis.com'],
  kling: ['api-singapore.klingai.com', 'api.klingai.com', '*.klingai.com'],
  elevenlabs: ['api.elevenlabs.io'],
  kokoro: ['huggingface.co', 'cdn-lfs.hf.co', 'cdn-lfs-us-1.hf.co'],
  mock: ['localhost', '127.0.0.1'],
};

export class HostNotAllowedError extends Error {
  readonly provider: ProviderId;
  readonly hostname: string;

  constructor(provider: ProviderId, hostname: string) {
    super(
      `Blocked request for provider "${provider}": host "${hostname}" is not in the provider allowlist or configured proxy.`,
    );
    this.name = 'HostNotAllowedError';
    this.provider = provider;
    this.hostname = hostname;
  }
}

export interface ProviderHttpErrorDetails {
  readonly provider: ProviderId;
  readonly status: number | null;
  readonly requestId: string | null;
  readonly isCorsOrNetworkError: boolean;
  readonly corsHint: string | null;
  readonly responseSnippet: string | null;
}

export class ProviderHttpError extends Error {
  readonly provider: ProviderId;
  readonly status: number | null;
  readonly requestId: string | null;
  readonly isCorsOrNetworkError: boolean;
  readonly corsHint: string | null;
  readonly responseSnippet: string | null;

  constructor(message: string, details: ProviderHttpErrorDetails) {
    super(message);
    this.name = 'ProviderHttpError';
    this.provider = details.provider;
    this.status = details.status;
    this.requestId = details.requestId;
    this.isCorsOrNetworkError = details.isCorsOrNetworkError;
    this.corsHint = details.corsHint;
    this.responseSnippet = details.responseSnippet;
  }
}

export interface SecureHttpClientOptions {
  /** Optional per-provider proxy base URLs configured by the user in Settings. */
  proxyUrls?: Partial<Record<ProviderId, string | null>>;
  /** Optional known secrets to strip from any error messages or diagnostics. */
  knownSecrets?: readonly string[];
  /** Optional fetch implementation for deterministic unit tests. */
  fetchImpl?: typeof fetch;
}

export interface SecureRequestOptions {
  provider: ProviderId;
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  body?: BodyInit | null;
  signal?: AbortSignal;
}

function hostMatchesPattern(hostname: string, pattern: string): boolean {
  const lowerHost = hostname.toLowerCase();
  const lowerPattern = pattern.toLowerCase();
  if (lowerPattern.startsWith('*.')) {
    const suffix = lowerPattern.slice(1); // ".klingai.com"
    return lowerHost.endsWith(suffix) && lowerHost.length > suffix.length;
  }
  return lowerHost === lowerPattern;
}

export function isHostAllowedForProvider(
  provider: ProviderId,
  urlString: string,
  proxyUrl?: string | null,
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }

  if (proxyUrl) {
    try {
      const parsedProxy = new URL(proxyUrl);
      if (parsed.origin === parsedProxy.origin) {
        return true;
      }
    } catch {
      // Ignore malformed proxy URL
    }
  }

  const allowedPatterns = PROVIDER_ALLOWLISTED_HOSTS[provider];
  return allowedPatterns.some((pattern) => hostMatchesPattern(parsed.hostname, pattern));
}

/**
 * Single host-allowlisted HTTP client for all provider calls.
 * Enforces that credentials for a provider can only be sent to that provider's
 * allowlisted host(s) or the user's configured proxy URL for that provider.
 */
export class SecureHttpClient {
  private readonly proxyUrls: Partial<Record<ProviderId, string | null>>;
  private readonly knownSecrets: readonly string[];
  private readonly fetchImpl: typeof fetch;

  constructor(options: SecureHttpClientOptions = {}) {
    this.proxyUrls = options.proxyUrls ?? {};
    this.knownSecrets = options.knownSecrets ?? [];
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  assertAllowed(provider: ProviderId, url: string): void {
    const proxyUrl = this.proxyUrls[provider] ?? null;
    if (!isHostAllowedForProvider(provider, url, proxyUrl)) {
      let hostname = url;
      try {
        hostname = new URL(url).hostname;
      } catch {
        // Keep raw string if unparseable
      }
      throw new HostNotAllowedError(provider, hostname);
    }
  }

  async request(options: SecureRequestOptions): Promise<Response> {
    this.assertAllowed(options.provider, options.url);

    let response: Response;
    try {
      response = await this.fetchImpl(options.url, {
        method: options.method ?? 'GET',
        headers: options.headers,
        body: options.body ?? null,
        signal: options.signal,
      });
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : String(err);
      const safeMessage = redactString(rawMessage, this.knownSecrets);
      const corsHint =
        'Network or CORS error reached while contacting provider. If this provider blocks direct browser requests, configure the optional Cloudflare Worker proxy URL in Settings (see docs/PROXY.md).';
      throw new ProviderHttpError(`[${options.provider}] Network/CORS failure: ${safeMessage}`, {
        provider: options.provider,
        status: null,
        requestId: null,
        isCorsOrNetworkError: true,
        corsHint,
        responseSnippet: null,
      });
    }

    if (!response.ok) {
      const requestId =
        response.headers.get('x-request-id') ??
        response.headers.get('request-id') ??
        response.headers.get('x-goog-request-id') ??
        null;
      let rawSnippet = '';
      try {
        rawSnippet = (await response.text()).slice(0, 500);
      } catch {
        rawSnippet = '';
      }
      const safeSnippet = redactString(rawSnippet, this.knownSecrets);
      const safeError = redactSecrets(
        {
          provider: options.provider,
          status: response.status,
          requestId,
          isCorsOrNetworkError: false,
          corsHint: null,
          responseSnippet: safeSnippet.length > 0 ? safeSnippet : null,
        },
        this.knownSecrets,
      );

      throw new ProviderHttpError(
        `[${options.provider}] HTTP ${response.status}${requestId ? ` (requestId: ${requestId})` : ''}`,
        safeError,
      );
    }

    return response;
  }
}
