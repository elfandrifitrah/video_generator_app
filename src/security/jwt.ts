export const KLING_JWT_TTL_SECONDS = 1800;
export const KLING_JWT_NBF_SKEW_SECONDS = 5;
export const KLING_JWT_REFRESH_BUFFER_SECONDS = 120;

export interface KlingJwtPayload {
  readonly iss: string;
  readonly exp: number;
  readonly nbf: number;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function jsonToBase64Url(obj: object): string {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  return bytesToBase64Url(bytes);
}

/**
 * Sign a Kling HS256 JWT using WebCrypto HMAC-SHA-256.
 * Header: `{ alg: "HS256", typ: "JWT" }`
 * Payload: `{ iss: accessKey, exp: now + 1800, nbf: now - 5 }`
 */
export async function signKlingJwt(
  accessKey: string,
  secretKey: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<{ token: string; payload: KlingJwtPayload }> {
  if (!accessKey || !secretKey) {
    throw new Error('Kling accessKey and secretKey are required to sign JWT.');
  }

  const header = { alg: 'HS256', typ: 'JWT' } as const;
  const payload: KlingJwtPayload = {
    iss: accessKey,
    exp: nowSeconds + KLING_JWT_TTL_SECONDS,
    nbf: nowSeconds - KLING_JWT_NBF_SKEW_SECONDS,
  };

  const encodedHeader = jsonToBase64Url(header);
  const encodedPayload = jsonToBase64Url(payload);
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const encoder = new TextEncoder();
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(secretKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const signatureBuffer = await globalThis.crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    encoder.encode(signingInput),
  );

  const encodedSignature = bytesToBase64Url(new Uint8Array(signatureBuffer));
  return {
    token: `${signingInput}.${encodedSignature}`,
    payload,
  };
}

/**
 * Caching Kling JWT signer that automatically refreshes tokens before expiry.
 */
export class KlingJwtSigner {
  private readonly accessKey: string;
  private readonly secretKey: string;
  private readonly refreshBufferSeconds: number;
  private readonly nowProvider: () => number;

  private cachedToken: string | null = null;
  private cachedExp = 0;

  constructor(
    accessKey: string,
    secretKey: string,
    options?: {
      refreshBufferSeconds?: number;
      nowProvider?: () => number;
    },
  ) {
    this.accessKey = accessKey;
    this.secretKey = secretKey;
    this.refreshBufferSeconds = options?.refreshBufferSeconds ?? KLING_JWT_REFRESH_BUFFER_SECONDS;
    this.nowProvider = options?.nowProvider ?? (() => Math.floor(Date.now() / 1000));
  }

  async getToken(): Promise<string> {
    const now = this.nowProvider();
    if (this.cachedToken && now < this.cachedExp - this.refreshBufferSeconds) {
      return this.cachedToken;
    }

    const signed = await signKlingJwt(this.accessKey, this.secretKey, now);
    this.cachedToken = signed.token;
    this.cachedExp = signed.payload.exp;
    return signed.token;
  }

  invalidate(): void {
    this.cachedToken = null;
    this.cachedExp = 0;
  }
}
