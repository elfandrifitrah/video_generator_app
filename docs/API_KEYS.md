# API Keys, Vault & Security Model

GroveStudio AI is a **bring-your-own-key** static web app. Your API keys never touch a GroveStudio server because there is no GroveStudio backend.

---

## 1. Where Keys Live

- **In-Memory Default:** Keys entered in **Settings** stay in browser memory only and are cleared when the tab closes.
- **Optional Encrypted Vault:** You can lock your keys with a passphrase using WebCrypto **PBKDF2-SHA-256 (≥ 600,000 iterations, random 16-byte salt)** deriving **AES-256-GCM (random 12-byte IV)**.
  - Your passphrase is **never** stored anywhere.
  - An incorrect passphrase fails cleanly with `WrongPassphraseError`.

## 2. Host Allowlist Binding

`SecureHttpClient` (`src/security/httpClient.ts`) binds every credential strictly to its own provider host (or the optional proxy URL you explicitly configured for that provider):

| Provider          | Auth Header                          | Official Allowlisted Host(s)                                    |
| ----------------- | ------------------------------------ | --------------------------------------------------------------- |
| **Google Gemini** | `x-goog-api-key` (never query param) | `generativelanguage.googleapis.com`                             |
| **Kling AI**      | `Authorization: Bearer <HS256 JWT>`  | `api-singapore.klingai.com`, `api.klingai.com`, `*.klingai.com` |
| **ElevenLabs**    | `xi-api-key`                         | `api.elevenlabs.io`                                             |

Requests targeting any other host are rejected locally with `HostNotAllowedError` before `fetch` is ever called.

## 3. Redaction & Zero Leaks

- All logs (`events.ndjson`), error inspectors, manifests, and exports pass through `redactSecrets()` (`src/security/redaction.ts`).
- `ProviderConfig` objects persisted in `project.json` never contain API keys or tokens.
- The local PromptGuard denylist (`src/config/denylist.ts`) is evaluated strictly in-browser and never transmitted to external providers.
