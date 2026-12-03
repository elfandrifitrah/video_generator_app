export const VAULT_PBKDF2_ITERATIONS = 600_000;
export const VAULT_SALT_BYTES = 16;
export const VAULT_IV_BYTES = 12;

export interface EncryptedVaultPayload {
  readonly version: 1;
  readonly kdf: 'PBKDF2-SHA-256';
  readonly iterations: number;
  readonly cipher: 'AES-256-GCM';
  readonly saltBase64: string;
  readonly ivBase64: string;
  readonly ciphertextBase64: string;
}

export class WrongPassphraseError extends Error {
  constructor(message = 'Unable to unlock key vault: incorrect passphrase or corrupted vault.') {
    super(message);
    this.name = 'WrongPassphraseError';
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  if (iterations < VAULT_PBKDF2_ITERATIONS) {
    throw new Error(
      `PBKDF2 iteration count ${iterations} is below minimum ${VAULT_PBKDF2_ITERATIONS}`,
    );
  }
  const encoder = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    usages,
  );
}

/**
 * Encrypt a map of API keys using PBKDF2-SHA-256 (>= 600,000 iterations) + AES-256-GCM.
 * The passphrase is never stored anywhere in the returned payload.
 */
export async function encryptVault(
  secrets: Record<string, string>,
  passphrase: string,
): Promise<EncryptedVaultPayload> {
  if (passphrase.length === 0) {
    throw new Error('Passphrase must not be empty');
  }

  const salt = new Uint8Array(VAULT_SALT_BYTES);
  const iv = new Uint8Array(VAULT_IV_BYTES);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveAesKey(passphrase, salt, VAULT_PBKDF2_ITERATIONS, ['encrypt']);
  const plaintext = new TextEncoder().encode(JSON.stringify(secrets));

  const ciphertextBuffer = await globalThis.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
    },
    key,
    toArrayBuffer(plaintext),
  );

  return {
    version: 1,
    kdf: 'PBKDF2-SHA-256',
    iterations: VAULT_PBKDF2_ITERATIONS,
    cipher: 'AES-256-GCM',
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(new Uint8Array(ciphertextBuffer)),
  };
}

/**
 * Decrypt an encrypted key vault payload.
 * Throws `WrongPassphraseError` when decryption fails due to an incorrect passphrase.
 */
export async function decryptVault(
  payload: EncryptedVaultPayload,
  passphrase: string,
): Promise<Record<string, string>> {
  if (payload.version !== 1 || payload.cipher !== 'AES-256-GCM') {
    throw new WrongPassphraseError('Unsupported vault payload format.');
  }

  const salt = base64ToBytes(payload.saltBase64);
  const iv = base64ToBytes(payload.ivBase64);
  const ciphertext = base64ToBytes(payload.ciphertextBase64);

  const key = await deriveAesKey(passphrase, salt, payload.iterations, ['decrypt']);

  let plaintextBuffer: ArrayBuffer;
  try {
    plaintextBuffer = await globalThis.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
      },
      key,
      toArrayBuffer(ciphertext),
    );
  } catch {
    throw new WrongPassphraseError();
  }

  try {
    const decoded = new TextDecoder().decode(new Uint8Array(plaintextBuffer));
    const parsed: unknown = JSON.parse(decoded);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new WrongPassphraseError('Decrypted vault payload is not a key-value map.');
    }
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') {
        result[k] = v;
      }
    }
    return result;
  } catch (err) {
    if (err instanceof WrongPassphraseError) {
      throw err;
    }
    throw new WrongPassphraseError();
  }
}
