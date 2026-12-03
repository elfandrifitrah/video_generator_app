export const REDACTED_PLACEHOLDER = '[REDACTED]';

const SENSITIVE_KEY_RE =
  /^(x-goog-api-key|xi-api-key|authorization|api[-_]?key|secret[-_]?key|access[-_]?key|passphrase|password|token|jwt)$/i;

const COMBINED_SECRET_RE =
  /(?<assign>(?:x-goog-api-key|xi-api-key|authorization|api_key|apikey)\s*[:=]\s*)(?<quote>["']?)[^\s"',;]+\k<quote>|\b(?:AIza[0-9A-Za-z_-]{20,}|sk_[0-9A-Za-z_-]{16,}|Bearer\s+[A-Za-z0-9._~+/=-]{10,}|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/gi;

const FAST_HINT_RE = /AIza|sk_|Bearer|eyJ|api[-_]?key|authorization/i;
const secretRegexCache = new Map<string, RegExp>();

function getKnownSecretsRegex(knownSecrets: readonly string[]): RegExp | null {
  const valid = knownSecrets.filter((s) => s.length >= 4);
  if (valid.length === 0) return null;
  const cacheKey = valid.join('\0');
  let re = secretRegexCache.get(cacheKey);
  if (!re) {
    const escaped = valid.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    re = new RegExp(escaped, 'g');
    if (secretRegexCache.size > 64) secretRegexCache.clear();
    secretRegexCache.set(cacheKey, re);
  }
  return re;
}

export function redactString(input: string, knownSecrets: readonly string[] = []): string {
  let out = input;
  if (FAST_HINT_RE.test(out)) {
    out = out.replace(COMBINED_SECRET_RE, (...args) => {
      const groups = args[args.length - 1] as { assign?: string; quote?: string } | undefined;
      if (groups?.assign) {
        const q = groups.quote ?? '';
        return `${groups.assign}${q}${REDACTED_PLACEHOLDER}${q}`;
      }
      return REDACTED_PLACEHOLDER;
    });
  }
  const knownRe = getKnownSecretsRegex(knownSecrets);
  if (knownRe) out = out.replace(knownRe, REDACTED_PLACEHOLDER);
  return out;
}

/** Single redaction function used by all loggers, manifests, and error formatters. */
export function redactSecrets<T>(value: T, knownSecrets: readonly string[] = []): T {
  if (typeof value === 'string') return redactString(value, knownSecrets) as T;
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (value instanceof Error) {
    const sanitized = new Error(redactString(value.message, knownSecrets));
    sanitized.name = value.name;
    if (value.stack) sanitized.stack = redactString(value.stack, knownSecrets);
    return sanitized as T;
  }
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item, knownSecrets)) as T;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    out[key] = SENSITIVE_KEY_RE.test(key)
      ? REDACTED_PLACEHOLDER
      : redactSecrets(entry, knownSecrets);
  }
  return out as T;
}
