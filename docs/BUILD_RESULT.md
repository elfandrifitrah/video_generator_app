# GroveStudio AI — Final Build Result

**Recorded:** 2026-12-03  
**Milestone:** Gate M7 (Final Production Static Build)  
**Command:** `pnpm build` (`pnpm run prepare:assets && tsc --noEmit && vite build`)

---

## 1. Build Status

- **Exit Code:** `0`
- **Build Time:** `998 ms`
- **TypeScript (`tsc --noEmit`):** `0` errors (strict mode)
- **ESLint & Prettier (`pnpm lint`):** `0` errors/warnings

---

## 2. Production `dist/` Artifacts

| Artifact                                | Size / Details                                                              |
| --------------------------------------- | --------------------------------------------------------------------------- |
| `dist/index.html`                       | `0.48 kB`                                                                   |
| `dist/assets/ffmpeg.worker-*.js`        | `2.65 kB`                                                                   |
| `dist/assets/index-*.css`               | `18.56 kB`                                                                  |
| `dist/assets/index-*.js`                | `368.37 kB`                                                                 |
| `dist/ffmpeg/mt/*` & `dist/ffmpeg/st/*` | Self-hosted `@ffmpeg/core-mt` and `@ffmpeg/core` (zero runtime CDN fetches) |
| `dist/fonts/*.woff2`                    | 38 self-hosted OFL font files (`Fredoka`, `Plus Jakarta Sans`)              |
| `dist/_headers`                         | `COOP: same-origin`, `COEP: require-corp`, `CORP: same-origin`, strict CSP  |
| `dist/coi-serviceworker.js`             | Fallback cross-origin isolation service worker for static hosts             |

---

## 3. Deployment Readiness

- **100% Static:** Ready to serve from Cloudflare Pages, Netlify, or local `pnpm preview` with zero backend servers.
- **Optional Stateless Proxy:** `proxy/cloudflare-worker.ts` + `proxy/wrangler.toml` ready for local `wrangler dev` or one-time Cloudflare Workers deploy.
- **Unverified Live Capabilities:** Live provider CORS (notably Kling API & CDN), ElevenLabs Music plan availability, live model output fidelity, and Kokoro-82M HuggingFace CDN under COEP remain tagged `UNVERIFIED` in [docs/PROVIDER_FACTS.md](PROVIDER_FACTS.md) until the user runs the in-app **Smoke Test**.
