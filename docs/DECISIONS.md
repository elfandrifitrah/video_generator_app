# Architecture & Design Decisions

1. **100% Static Browser-Only Architecture:** Zero backend servers, zero user accounts, and zero upload/publish buttons. All orchestration, QA, and video assembly run locally in the browser.
2. **Single Source of Truth (`src/config/defaults.ts`):** All provider URLs, default models, 0-initialized editable unit prices, concurrency limits, loudness targets (-14 LUFS / -1 dBTP), duration presets, languages, and editable platform limits live in one file.
3. **Workspace-Level Cast Library (`cast/<character-id>/`):** Canonical references for the 6 built-in characters plus custom characters are stored once per workspace and copied into each project's `references/` folder with SHA-256 verification for self-containment.
4. **Adaptive 16:9 & 9:16 + Teaser Workflow:** Native 16:9 (`20s, 60s, 120s, 240s`) and 9:16 (`20s, 30s, 45s, 60s, 90s`) presets, plus a **Create 9:16 Teaser from Episode** flow that reuses references from a completed 16:9 episode.
5. **Clean Primary MP4 + Opt-In Burned Captions:** Primary MP4 exports stay strictly clean with a separate `.srt` file; burned-in safe-zone captions are opt-in (default OFF) for Instagram Reels / TikTok workflows.
6. **Self-Hosted FFmpeg.wasm & Fonts:** `@ffmpeg/core-mt`, `@ffmpeg/core`, `Fredoka`, and `Plus Jakarta Sans` are copied into `public/` at build time so the app makes zero runtime CDN requests under COEP.
7. **Resumable DAG + Idempotent Disk Reconciliation:** Every stage persists outputs and `jobId`s before dependent stages run; reloading the page reconciles SHA-256 hashes on disk and polls in-flight jobs without duplicate billing.
8. **M9 Platform Readiness Baked In Early:** `platformPreset`, `audience`, `humanContribution`, `varietyReport`, and `rightsLedger` are first-class schema fields from M1 onward.
