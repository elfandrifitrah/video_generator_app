/**
 * GroveStudio AI — Optional Stateless CORS & Streaming Download Proxy
 *
 * Security guarantees:
 * - Strictly stateless: stores nothing, logs zero headers, keys, or payloads.
 * - Strict host allowlist: forwards ONLY to official provider API/CDN hosts
 *   over HTTPS. Rejects all other hosts/protocols with 403 Forbidden.
 * - Streaming passthrough: returns `upstreamResponse.body` directly without
 *   buffering multi-megabyte video downloads in Worker memory.
 */

export interface ProxyEnv {
  readonly ALLOWED_ORIGIN?: string;
}

const EXACT_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'generativelanguage.googleapis.com',
  'api-singapore.klingai.com',
  'api.klingai.com',
  'api.elevenlabs.io',
]);

const ALLOWED_CORS_HEADERS =
  'Authorization, Content-Type, x-goog-api-key, xi-api-key, X-Proxy-Target';
const ALLOWED_CORS_METHODS = 'GET, POST, PUT, DELETE, OPTIONS';
const EXPOSED_CORS_HEADERS = 'Content-Type, Content-Length, X-Request-Id, x-request-id';

const HOP_BY_HOP_HEADERS: ReadonlySet<string> = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'x-proxy-target',
]);

/**
 * Returns true if and only if `rawUrl` is a valid HTTPS URL whose hostname
 * matches an allowlisted provider API host or a `*.klingai.com` CDN host.
 */
export function isAllowedTargetUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') {
    return false;
  }

  if (parsed.username !== '' || parsed.password !== '') {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (EXACT_ALLOWED_HOSTS.has(host)) {
    return true;
  }

  if (host.endsWith('.klingai.com') && host.length > '.klingai.com'.length) {
    return true;
  }

  return false;
}

function resolveCorsOrigin(request: Request, env: ProxyEnv): string {
  const configured = env.ALLOWED_ORIGIN?.trim();
  if (!configured || configured === '*') {
    return '*';
  }
  const reqOrigin = request.headers.get('Origin');
  if (reqOrigin && reqOrigin === configured) {
    return reqOrigin;
  }
  return configured;
}

function applyCorsHeaders(headers: Headers, request: Request, env: ProxyEnv): void {
  headers.set('Access-Control-Allow-Origin', resolveCorsOrigin(request, env));
  headers.set('Access-Control-Allow-Methods', ALLOWED_CORS_METHODS);
  headers.set('Access-Control-Allow-Headers', ALLOWED_CORS_HEADERS);
  headers.set('Access-Control-Expose-Headers', EXPOSED_CORS_HEADERS);
  headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  headers.set('Vary', 'Origin');
}

function extractTargetUrl(request: Request): string | null {
  const reqUrl = new URL(request.url);
  const fromQuery = reqUrl.searchParams.get('target');
  if (fromQuery) {
    return fromQuery;
  }
  const fromHeader = request.headers.get('X-Proxy-Target');
  if (fromHeader) {
    return fromHeader;
  }
  return null;
}

export async function handleProxyRequest(
  request: Request,
  env: ProxyEnv = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    const preflightHeaders = new Headers();
    applyCorsHeaders(preflightHeaders, request, env);
    preflightHeaders.set('Access-Control-Max-Age', '86400');
    return new Response(null, { status: 204, headers: preflightHeaders });
  }

  const targetUrl = extractTargetUrl(request);
  if (!targetUrl || !isAllowedTargetUrl(targetUrl)) {
    const errHeaders = new Headers({ 'Content-Type': 'application/json' });
    applyCorsHeaders(errHeaders, request, env);
    return new Response(
      JSON.stringify({
        error: 'Forbidden: target host is missing or not on the allowlist.',
      }),
      { status: 403, headers: errHeaders },
    );
  }

  const forwardHeaders = new Headers();
  request.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
      forwardHeaders.set(key, value);
    }
  });

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD' && request.body !== null;

  const upstreamInit: RequestInit = {
    method: request.method,
    headers: forwardHeaders,
    redirect: 'manual',
    ...(hasBody ? { body: request.body } : {}),
  };

  const upstreamResponse = await fetchImpl(targetUrl, upstreamInit);

  const responseHeaders = new Headers(upstreamResponse.headers);
  applyCorsHeaders(responseHeaders, request, env);

  // Stream upstreamResponse.body directly without buffering
  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers: responseHeaders,
  });
}

export default {
  fetch(request: Request, env: ProxyEnv): Promise<Response> {
    return handleProxyRequest(request, env);
  },
};
