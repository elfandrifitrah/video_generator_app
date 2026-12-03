# GroveStudio AI

**GroveStudio AI** is a 100% static, browser-only, bring-your-own-key web application for creating gentle animated children's storybook videos locally in your browser — with **zero backend servers** and **zero upload/publish controls**.

---

## Quick Start (Local macOS / Desktop)

### Prerequisites

- **Node.js 24 LTS** (e.g., via `nvm`)
- **pnpm** (`corepack enable pnpm`)

### Setup & Development

```bash
pnpm install
pnpm dev
```

Open `http://localhost:5173` in **Chromium / Chrome / Edge** (recommended for direct local folder storage via the File System Access API).

### Verification Commands

```bash
pnpm typecheck   # TypeScript strict check
pnpm lint        # ESLint + Prettier check
pnpm test        # Vitest + Testing Library unit suite (offline mocks)
pnpm build       # Copies self-hosted FFmpeg core + OFL fonts and builds dist/
pnpm e2e         # Playwright Chromium E2E against served dist/ (localhost-only)
```

---

## Static Deployment (Cloudflare Pages / Netlify / Static Hosts)

`pnpm build` produces a self-contained static `dist/` directory including:

- Self-hosted `@ffmpeg/core-mt` & `@ffmpeg/core` in `dist/ffmpeg/` (zero runtime CDN fetches)
- Self-hosted OFL fonts (`Fredoka`, `Plus Jakarta Sans`) in `dist/fonts/`
- `dist/_headers` setting `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`, and a strict Content Security Policy
- `dist/coi-serviceworker.js` as a fallback for static hosts that do not support custom HTTP response headers

### Optional Stateless CORS Proxy (for Kling AI)

If direct browser requests to Kling AI or its video result CDN are blocked by CORS, run the included stateless Cloudflare Worker proxy locally or deploy it once:

```bash
# Local macOS dev
npx wrangler dev --config proxy/wrangler.toml --port 8787

# One-time Cloudflare Workers deploy
npx wrangler login
npx wrangler deploy --config proxy/wrangler.toml
```

See [docs/PROXY.md](docs/PROXY.md) for full proxy setup and allowlist details.

---

## Plain Limitations & Important Disclaimers

1. **No Google Flow & No UI Automation:** GroveStudio AI calls official REST APIs only (Gemini API, Kling AI REST API, ElevenLabs API). It never automates third-party web UIs.
2. **Kling AI Credentials & CORS:** Kling requires both an Access Key (`AK`) and Secret Key (`SK`) to sign HS256 JWTs, and browser requests to Kling API or result CDNs may require the optional stateless Cloudflare Worker proxy (`proxy/cloudflare-worker.ts`).
3. **Browser FFmpeg.wasm Performance & Memory:** Video assembly runs locally inside a Web Worker using FFmpeg.wasm. It is slower and more memory-constrained than native desktop FFmpeg; on out-of-memory or render failure, GroveStudio preserves 100% of generated assets and writes a native fallback bundle (`manifest.json`, `render.sh`, `render.bat`).
4. **Folder Picker Browser Support:** Only Chromium-based desktop browsers (Chrome, Edge, Brave, Arc) support the File System Access API (`showDirectoryPicker`). Safari and Firefox automatically fall back to OPFS + IndexedDB with streaming ZIP export.
5. **Provider Credit Consumption:** Full-length episodes consume real paid provider credits (Gemini, Kling, ElevenLabs). Use **Mock Mode** for free offline testing and **Draft Mode** (4 clips × 5 s = 20 s) before running full episodes.
6. **Live Capabilities & Smoke Test:** No live provider capability is claimed as verified until you run the in-app **Smoke Test** in Settings with your own credentials. See [docs/PROVIDER_FACTS.md](docs/PROVIDER_FACTS.md).
7. **Third-Party Library Licenses:** Asset Library licenses (e.g., Openverse, Freesound, PolyPizza, Pixabay, Pexels) are asserted by their original uploaders; always review `credits.txt` and source links before commercial use.
8. **Model Usage:** GroveStudio AI connects to your paid providers' official APIs without copying, redistributing, or fine-tuning their models.
9. **No Monetization / Copyright / Platform Approval Guarantee:** GroveStudio AI provides workflow safeguards (Director's Pass G2, Variety Guard, Rights Ledger, Publish Pack), but **cannot guarantee** YouTube/Instagram/TikTok monetization approval, copyright registration, or platform policy compliance.
10. **Trademark & Channel-Name Search Reminder:** Before launching a public channel using preset names (**Little Grove Tales**, **Wonder Grove**, or the 6 built-in characters **Luma Leaf, Bibo Berry, Piko Pinecone, Dodo Droplet, Mimi Mushroom, Koko Carrot**), run a trademark and channel-name availability search in your jurisdiction.
11. **Human Authorship Record:** Every edit you make during the **Director's Pass (Gate G2)** is logged in `human-contribution.json` inside your project and Publish Pack to document your human creative direction.
12. **Country Eligibility:** Monetization programs such as **TikTok Creator Rewards** and **Instagram Reels monetization** are restricted by country/region and account eligibility — check current platform eligibility rules before relying on them.
13. **Provider Output-Usage Terms:** Review each provider's current commercial terms before exporting commercially:
    - Google Gemini API Terms: https://ai.google.dev/gemini-api/terms
    - Kling AI Terms: https://app.klingai.com/global/dev/document-api
    - ElevenLabs Pricing & Commercial Terms: https://elevenlabs.io/pricing

---

## Documentation Index

- [docs/API_KEYS.md](docs/API_KEYS.md) — Key storage, WebCrypto vault, host allowlists, and redaction
- [docs/BROWSER_SUPPORT.md](docs/BROWSER_SUPPORT.md) — COOP/COEP, SharedArrayBuffer, storage backends
- [docs/LOCAL_STORAGE.md](docs/LOCAL_STORAGE.md) — Project folder layout, atomic writes, Cast Library, ZIP export
- [docs/PLATFORM_READINESS.md](docs/PLATFORM_READINESS.md) — Gate G2, Variety Guard, Commercial Rights Gate, Publish Pack
- [docs/PROVIDER_FACTS.md](docs/PROVIDER_FACTS.md) — Verified doc facts vs `UNVERIFIED` vs `LIVE-TESTED`
- [docs/PROXY.md](docs/PROXY.md) — Optional stateless Cloudflare Worker CORS proxy
- [docs/DECISIONS.md](docs/DECISIONS.md) — Architecture & design decisions
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) — Common issues and recovery steps
