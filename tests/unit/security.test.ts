import { describe, expect, it } from 'vitest';
import {
  decryptVault,
  encryptVault,
  HostNotAllowedError,
  isHostAllowedForProvider,
  KlingJwtSigner,
  ProviderHttpError,
  REDACTED_PLACEHOLDER,
  redactSecrets,
  SecureHttpClient,
  signKlingJwt,
  VAULT_PBKDF2_ITERATIONS,
  WrongPassphraseError,
} from '../../src/security';
import { ConcurrencyQueue, withRetry } from '../../src/providers/retry';

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const json = atob(padded + '='.repeat(padLen));
  return JSON.parse(json) as T;
}

describe('Security & Retry Layer', () => {
  it('encryptVault & decryptVault round-trip secrets with PBKDF2 >= 600k iterations and reject wrong passphrase', async () => {
    const secrets = {
      geminiApiKey: 'AIzaSyFakeKeyForTesting1234567890',
      elevenLabsApiKey: 'sk_test_elevenlabs_secret_123456',
      klingAccessKey: 'kling_ak_123',
      klingSecretKey: 'kling_sk_456',
    };

    const payload = await encryptVault(secrets, 'correct horse battery staple');
    expect(payload.iterations).toBeGreaterThanOrEqual(VAULT_PBKDF2_ITERATIONS);
    expect(payload.kdf).toBe('PBKDF2-SHA-256');
    expect(payload.cipher).toBe('AES-256-GCM');

    // Passphrase and plaintext secrets must never appear in serialized vault
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('correct horse battery staple');
    expect(serialized).not.toContain(secrets.geminiApiKey);
    expect(serialized).not.toContain(secrets.elevenLabsApiKey);

    const decrypted = await decryptVault(payload, 'correct horse battery staple');
    expect(decrypted).toEqual(secrets);

    await expect(decryptVault(payload, 'wrong passphrase')).rejects.toBeInstanceOf(
      WrongPassphraseError,
    );
  });

  it('redactSecrets strips API keys, JWTs, headers, and known secrets from logs, manifests, and errors', () => {
    const googleKey = 'AIzaSyTestSecretKeyValue1234567890';
    const elevenKey = 'sk_live_elevenlabs_key_9876543210';
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJ0ZXN0In0.signature_segment_12345';
    const customSecret = 'my-kling-secret-token-xyz';

    const logObject = {
      message: `Request failed with Bearer ${jwt} and ${googleKey}`,
      headers: {
        'x-goog-api-key': googleKey,
        'xi-api-key': elevenKey,
        Authorization: `Bearer ${jwt}`,
      },
      manifest: {
        prompt: `safe prompt with ${customSecret}`,
        nested: [{ secretKey: customSecret, ok: 'keep-me' }],
      },
      error: new Error(`Upstream rejected ${elevenKey} and ${googleKey}`),
    };

    const sanitized = redactSecrets(logObject, [customSecret]);
    const serialized = JSON.stringify({
      ...sanitized,
      errorMessage: sanitized.error.message,
    });

    expect(serialized).not.toContain(googleKey);
    expect(serialized).not.toContain(elevenKey);
    expect(serialized).not.toContain(jwt);
    expect(serialized).not.toContain(customSecret);
    expect(sanitized.headers['x-goog-api-key']).toBe(REDACTED_PLACEHOLDER);
    expect(sanitized.headers['xi-api-key']).toBe(REDACTED_PLACEHOLDER);
    expect(sanitized.manifest.nested[0]?.ok).toBe('keep-me');
  });

  it('SecureHttpClient enforces per-provider host allowlist and optional proxy URL', async () => {
    expect(
      isHostAllowedForProvider('gemini', 'https://generativelanguage.googleapis.com/v1beta/models'),
    ).toBe(true);
    expect(isHostAllowedForProvider('gemini', 'https://api.elevenlabs.io/v1/voices')).toBe(false);
    expect(isHostAllowedForProvider('kling', 'https://cdn.klingai.com/videos/clip.mp4')).toBe(true);
    expect(
      isHostAllowedForProvider(
        'kling',
        'https://proxy.example.workers.dev/v1/videos/image2video',
        'https://proxy.example.workers.dev',
      ),
    ).toBe(true);

    const client = new SecureHttpClient({
      proxyUrls: { kling: 'https://proxy.example.workers.dev' },
      knownSecrets: ['sk_secret_1234567890123456'],
      fetchImpl: async () =>
        new Response('Invalid key sk_secret_1234567890123456', {
          status: 401,
          headers: { 'x-request-id': 'req-401' },
        }),
    });

    // Cross-provider host mismatch must throw HostNotAllowedError
    await expect(
      client.request({
        provider: 'gemini',
        url: 'https://evil.example.com/steal',
      }),
    ).rejects.toBeInstanceOf(HostNotAllowedError);

    // Allowed host returning 401 throws redacted ProviderHttpError
    try {
      await client.request({
        provider: 'elevenlabs',
        url: 'https://api.elevenlabs.io/v1/voices',
      });
      expect.unreachable('Expected ProviderHttpError');
    } catch (err) {
      expect(err).toBeInstanceOf(ProviderHttpError);
      const httpErr = err as ProviderHttpError;
      expect(httpErr.status).toBe(401);
      expect(httpErr.requestId).toBe('req-401');
      expect(httpErr.responseSnippet).not.toContain('sk_secret_1234567890123456');
      expect(httpErr.responseSnippet).toContain(REDACTED_PLACEHOLDER);
    }

    // Network/CORS failure includes proxy hint
    const corsClient = new SecureHttpClient({
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await expect(
      corsClient.request({
        provider: 'kling',
        url: 'https://api-singapore.klingai.com/v1/videos/image2video',
      }),
    ).rejects.toMatchObject({
      name: 'ProviderHttpError',
      isCorsOrNetworkError: true,
      corsHint: expect.stringContaining('proxy'),
    });
  });

  it('signKlingJwt produces valid HS256 JWT and KlingJwtSigner caches & refreshes before expiry', async () => {
    const fixedNow = 1_700_000_000;
    const signed = await signKlingJwt('ak_test', 'sk_test_secret', fixedNow);
    const parts = signed.token.split('.');
    expect(parts).toHaveLength(3);

    const header = decodeBase64UrlJson<{ alg: string; typ: string }>(parts[0]!);
    const payload = decodeBase64UrlJson<{ iss: string; exp: number; nbf: number }>(parts[1]!);

    expect(header).toEqual({ alg: 'HS256', typ: 'JWT' });
    expect(payload).toEqual({
      iss: 'ak_test',
      exp: fixedNow + 1800,
      nbf: fixedNow - 5,
    });

    let currentNow = fixedNow;
    const signer = new KlingJwtSigner('ak_test', 'sk_test_secret', {
      refreshBufferSeconds: 120,
      nowProvider: () => currentNow,
    });

    const first = await signer.getToken();
    currentNow = fixedNow + 500;
    const cached = await signer.getToken();
    expect(cached).toBe(first);

    // Advance into refresh window (within 120s of exp)
    currentNow = fixedNow + 1700;
    const refreshed = await signer.getToken();
    expect(refreshed).not.toBe(first);
  });

  it('ConcurrencyQueue enforces maxConcurrency and withRetry backs off on 429/5xx', async () => {
    const queue = new ConcurrencyQueue(2);
    let active = 0;
    let peakActive = 0;

    await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        queue.run(async () => {
          active += 1;
          peakActive = Math.max(peakActive, active);
          await new Promise((r) => setTimeout(r, 10));
          active -= 1;
          return n;
        }),
      ),
    );
    expect(peakActive).toBe(2);

    let attempts = 0;
    const delays: number[] = [];
    const result = await withRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new ProviderHttpError('Rate limited', {
            provider: 'kling',
            status: 429,
            requestId: null,
            isCorsOrNetworkError: false,
            corsHint: null,
            responseSnippet: null,
          });
        }
        return 'ok';
      },
      {
        maxRetries: 3,
        baseDelayMs: 100,
        sleepImpl: async (ms) => {
          delays.push(ms);
        },
        randomImpl: () => 0.5,
      },
    );

    expect(result).toBe('ok');
    expect(attempts).toBe(3);
    expect(delays).toHaveLength(2);
    expect(delays[1]!).toBeGreaterThan(delays[0]!);
  });
});
