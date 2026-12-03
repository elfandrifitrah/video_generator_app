# Provider & Platform Facts Ledger

**Last Updated:** 2026-12-03  
**Purpose:** Track every external provider API, runtime capability, and publishing platform limit with an explicit verification status so GroveStudio AI never relies on unverified assumptions.

## Status Legend

- **`VERIFIED-DOCS`** — Confirmed against official provider/platform documentation on the recorded date (URL included).
- **`UNVERIFIED`** — Not yet confirmed against live endpoints or browser runtime behavior (e.g., CORS headers, plan-gated endpoints, live model outputs).
- **`LIVE-TESTED`** — Confirmed by the user running the in-app **Smoke Test** with real credentials. _(None yet — capabilities only move to `LIVE-TESTED` after an actual in-app Smoke Test.)_

---

## 1. Google Gemini API

| Capability / Fact                                                                                                                                                                                                              | Status          | Verified Date | Reference / Notes                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Base URL: `https://generativelanguage.googleapis.com/v1beta`                                                                                                                                                                   | `VERIFIED-DOCS` | 2026-12-03    | [Gemini API Reference](https://ai.google.dev/api)                                                                                    |
| Authentication via `x-goog-api-key` HTTP header (never query param)                                                                                                                                                            | `VERIFIED-DOCS` | 2026-12-03    | [Gemini API Auth](https://ai.google.dev/gemini-api/docs/api-key) — prevents key leaks in logs/proxy URLs.                            |
| Non-billable `healthCheck`: `GET /v1beta/models`                                                                                                                                                                               | `VERIFIED-DOCS` | 2026-12-03    | [Models List Endpoint](https://ai.google.dev/api/models#method:-models.list)                                                         |
| Native image generation via `POST /v1beta/models/{model}:generateContent` with `generationConfig.responseModalities: ["TEXT", "IMAGE"]` and `generationConfig.imageConfig: { aspectRatio: "16:9" \| "9:16", imageSize: "1K" }` | `VERIFIED-DOCS` | 2026-12-03    | [Gemini Image Generation](https://ai.google.dev/gemini-api/docs/image-generation) — reference images passed as `inlineData` parts.   |
| Invisible **SynthID** watermark embedded in all Gemini-generated images                                                                                                                                                        | `VERIFIED-DOCS` | 2026-12-03    | [Gemini Image Generation](https://ai.google.dev/gemini-api/docs/image-generation) — recorded in `manifest` and `rights-ledger.json`. |
| Preview / experimental model IDs (`*-preview`, `*-exp`) flagged in `rights-ledger.json`                                                                                                                                        | `VERIFIED-DOCS` | 2026-12-03    | [Gemini Models](https://ai.google.dev/gemini-api/docs/models)                                                                        |
| Live browser CORS & real model output fidelity (text, image, vision)                                                                                                                                                           | `UNVERIFIED`    | 2026-12-03    | Requires in-app Smoke Test (`LIVE-TESTED`).                                                                                          |

---

## 2. Kling AI Video API

| Capability / Fact                                                                                        | Status          | Verified Date | Reference / Notes                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------- | --------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Primary global base URL: `https://api-singapore.klingai.com` (alt: `https://api.klingai.com`)            | `VERIFIED-DOCS` | 2026-12-03    | [Kling AI API Docs](https://app.klingai.com/global/dev/document-api) — both configurable in Settings.                                                                             |
| Image-to-Video create endpoint: `POST /v1/videos/image2video` (note `image2video`, not `image-to-video`) | `VERIFIED-DOCS` | 2026-12-03    | [Kling Image-to-Video API](https://app.klingai.com/global/dev/document-api/apiReference/model/imageToVideo)                                                                       |
| Image-to-Video poll endpoint: `GET /v1/videos/image2video/{task_id}`                                     | `VERIFIED-DOCS` | 2026-12-03    | [Kling Image-to-Video API](https://app.klingai.com/global/dev/document-api/apiReference/model/imageToVideo)                                                                       |
| JWT HS256 auth payload: `iss` (Access Key), `exp` (`now + 1800`), `nbf` (`now - 5` clock-skew buffer)    | `VERIFIED-DOCS` | 2026-12-03    | [Kling API Auth](https://app.klingai.com/global/dev/document-api/apiReference/commonInfo)                                                                                         |
| Input `image` expects raw Base64 _without_ `data:image/...;base64,` prefix (or public URL)               | `VERIFIED-DOCS` | 2026-12-03    | [Kling Image-to-Video API](https://app.klingai.com/global/dev/document-api/apiReference/model/imageToVideo)                                                                       |
| Output aspect ratio for `image2video` is inherited from the source keyframe image                        | `VERIFIED-DOCS` | 2026-12-03    | [Kling Image-to-Video API](https://app.klingai.com/global/dev/document-api/apiReference/model/imageToVideo) — generating native 16:9 or 9:16 keyframes controls clip orientation. |
| Direct browser CORS support on Kling API endpoints                                                       | `UNVERIFIED`    | 2026-12-03    | Likely requires optional stateless Cloudflare Worker proxy (`proxy/cloudflare-worker.ts`). Confirm via Smoke Test.                                                                |
| Direct browser CORS support on Kling result video CDN URLs                                               | `UNVERIFIED`    | 2026-12-03    | Proxy includes streaming download pass-through if CDN blocks browser `fetch`. Confirm via Smoke Test.                                                                             |
| Live `kling-v1` output codec, fps, and resolution consistency                                            | `UNVERIFIED`    | 2026-12-03    | Requires in-app Smoke Test (`LIVE-TESTED`).                                                                                                                                       |

---

## 3. ElevenLabs Audio API

| Capability / Fact                                                                                      | Status          | Verified Date | Reference / Notes                                                                                                 |
| ------------------------------------------------------------------------------------------------------ | --------------- | ------------- | ----------------------------------------------------------------------------------------------------------------- |
| Base URL: `https://api.elevenlabs.io/v1`                                                               | `VERIFIED-DOCS` | 2026-12-03    | [ElevenLabs API Reference](https://elevenlabs.io/docs/api-reference/introduction)                                 |
| Authentication via `xi-api-key` HTTP header                                                            | `VERIFIED-DOCS` | 2026-12-03    | [ElevenLabs API Auth](https://elevenlabs.io/docs/api-reference/authentication)                                    |
| Non-billable `healthCheck` / voice discovery: `GET /v1/voices`                                         | `VERIFIED-DOCS` | 2026-12-03    | [ElevenLabs Voices API](https://elevenlabs.io/docs/api-reference/voices/search)                                   |
| TTS with character timestamps: `POST /v1/text-to-speech/{voice_id}/with-timestamps`                    | `VERIFIED-DOCS` | 2026-12-03    | [ElevenLabs TTS with Timestamps](https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps) |
| Sound Effects: `POST /v1/sound-generation`, `duration_seconds` bounded to `0.5`–`30` seconds           | `VERIFIED-DOCS` | 2026-12-03    | [ElevenLabs Sound Generation](https://elevenlabs.io/docs/api-reference/sound-generation/convert)                  |
| Music generation: `POST /v1/music`, `music_length_ms` bounded to `3000`–`600000` ms (3 s–10 min)       | `VERIFIED-DOCS` | 2026-12-03    | [ElevenLabs Music API](https://elevenlabs.io/docs/api-reference/music)                                            |
| Commercial rights: Free tier is strictly non-commercial; paid tiers (Starter+) grant commercial rights | `VERIFIED-DOCS` | 2026-12-03    | [ElevenLabs Pricing & Terms](https://elevenlabs.io/pricing) — enforced by Commercial Export gate.                 |
| ElevenLabs Music endpoint availability on user's specific plan (401/403/404 handling)                  | `UNVERIFIED`    | 2026-12-03    | Adapter must gracefully skip on 401/403/404 and offer manual licensed track import. Confirm via Smoke Test.       |
| Live browser CORS & audio output format for TTS/SFX/Music                                              | `UNVERIFIED`    | 2026-12-03    | Requires in-app Smoke Test (`LIVE-TESTED`).                                                                       |

---

## 4. Browser Runtime & Local Assembly (FFmpeg.wasm & Kokoro)

| Capability / Fact                                                                                                                                         | Status          | Verified Date | Reference / Notes                                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ffmpeg/core-mt` requires `SharedArrayBuffer`, which requires `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` | `VERIFIED-DOCS` | 2026-12-03    | [MDN Cross-Origin Isolation](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated) & [FFmpeg.wasm Docs](https://ffmpegwasm.netlify.app/docs/overview) |
| Self-hosted `@ffmpeg/core-mt` and `@ffmpeg/core` assets in `public/ffmpeg/` avoid runtime CDN fetches under COEP                                          | `VERIFIED-DOCS` | 2026-12-03    | Verified by M0 static build & Playwright `crossOriginIsolated` check.                                                                                                        |
| Kokoro-82M (`onnx-community/Kokoro-82M-v1.0-ONNX`, Apache-2.0) on-demand ONNX weights under COEP headers                                                  | `UNVERIFIED`    | 2026-12-03    | Planned for M7; requires COEP compatibility verification against HuggingFace CDN or self-hosted weights URL.                                                                 |

---

## 5. Publishing Platform Limits (All Editable in Settings)

| Platform              | Aspect / Resolution  | Duration Limit                               | File Size Limit           | Status          | Verified Date | Reference                                                                                                |
| --------------------- | -------------------- | -------------------------------------------- | ------------------------- | --------------- | ------------- | -------------------------------------------------------------------------------------------------------- |
| **YouTube Long-form** | `16:9` (`1920×1080`) | 12 hours (verified account)                  | 256 GB                    | `VERIFIED-DOCS` | 2026-12-03    | [YouTube Upload Limits](https://support.google.com/youtube/answer/71673)                                 |
| **YouTube Shorts**    | `9:16` (`1080×1920`) | 3 minutes (180 s)                            | 256 GB (general cap)      | `VERIFIED-DOCS` | 2026-12-03    | [YouTube Shorts Help](https://support.google.com/youtube/answer/10059070)                                |
| **Instagram Reels**   | `9:16` (`1080×1920`) | 180 s discovery / 1200 s (20 min) max native | 4 GB                      | `VERIFIED-DOCS` | 2026-12-03    | [Instagram Reels Help](https://help.instagram.com/270447560766967)                                       |
| **TikTok**            | `9:16` (`1080×1920`) | 600 s (10 min)                               | 4 GB web / ~287 MB mobile | `VERIFIED-DOCS` | 2026-12-03    | [TikTok Video Upload Specs](https://support.tiktok.com/en/using-tiktok/creating-videos/uploading-videos) |

---

## 6. Live-Tested Capabilities

_None yet._ Capabilities move to `LIVE-TESTED` only after the user runs the in-app **Smoke Test** in Settings with their own API keys and records the results.
