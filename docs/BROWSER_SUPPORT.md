# Browser Support & Cross-Origin Isolation

## Supported Browsers

| Browser                             | Local Folder Picker (FS Access API) | Fallback Storage (OPFS + IDB) | Multi-Threaded FFmpeg.wasm (`SharedArrayBuffer`) |
| ----------------------------------- | ----------------------------------- | ----------------------------- | ------------------------------------------------ |
| **Chrome / Edge / Brave (Desktop)** | Yes (Recommended)                   | Yes                           | Yes (with COOP/COEP headers)                     |
| **Firefox (Desktop)**               | No                                  | Yes + Streaming ZIP Export    | Yes (with COOP/COEP headers)                     |
| **Safari (Desktop)**                | No                                  | Yes + Streaming ZIP Export    | Yes (with COOP/COEP headers)                     |

---

## Cross-Origin Isolation (`COOP` / `COEP`)

Multi-threaded `@ffmpeg/core-mt` requires `window.crossOriginIsolated === true` to use `SharedArrayBuffer`.

GroveStudio AI enables this in two layers:

1. **HTTP Headers (`public/_headers` & `vite.config.ts`):**
   - `Cross-Origin-Opener-Policy: same-origin`
   - `Cross-Origin-Embedder-Policy: require-corp`
   - `Cross-Origin-Resource-Policy: same-origin`
2. **Fallback Service Worker (`public/coi-serviceworker.js`):**
   - Automatically injects COOP/COEP headers on static hosts that do not support `_headers`.
3. **Single-Threaded Fallback:**
   - If `crossOriginIsolated` is still `false`, `ffmpeg.worker.ts` automatically falls back to self-hosted `/ffmpeg/st/` (`@ffmpeg/core`).
