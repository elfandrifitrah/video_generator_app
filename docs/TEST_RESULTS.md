# GroveStudio AI — Final Test Results

**Recorded:** 2026-12-03  
**Milestone:** Gate M7 (Final Verification — M0 through M9 complete)  
**Runtime:** Node.js `v24.18.0` LTS, `pnpm@12.26.0`, Vitest `3.0.9`, Playwright Chromium

---

## 1. Summary of Verification Commands

| Command          | Tool                                           | Exit Code | Result                                             |
| ---------------- | ---------------------------------------------- | --------- | -------------------------------------------------- |
| `pnpm typecheck` | `tsc --noEmit` (strict)                        | `0`       | 0 TypeScript errors                                |
| `pnpm lint`      | `eslint . && prettier --check .`               | `0`       | 0 ESLint errors/warnings; all files formatted      |
| `pnpm test`      | `vitest run`                                   | `0`       | **18 test files passed, 96 tests passed** (3.40 s) |
| `pnpm build`     | `prepare:assets && tsc --noEmit && vite build` | `0`       | Production static `dist/` built cleanly (998 ms)   |
| `pnpm e2e`       | `playwright test` (Chromium vs `dist/`)        | `0`       | **3 E2E specs passed** (3.6 s)                     |

---

## 2. Unit & Integration Test Suites (`pnpm test` — 18 Files, 96 Tests)

| Test File                              | Tests Passed | Coverage                                                                                           |
| -------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------- |
| `tests/unit/schemas.test.ts`           | 10           | Zod schemas, malformed LLM rejection, schema migrations, presets, local denylist                   |
| `tests/unit/assemblyBuilders.test.ts`  | 9            | Pure-TS MP4 box parser, golden FFmpeg CLI args, OOM render bundle, SRT, thumbnail layout           |
| `tests/unit/pipelineHelpers.test.ts`   | 9            | S0 PromptGuard, S2 Cost Estimator & budget gate, S5 Beat-Fit engine                                |
| `tests/unit/stateMachine.test.ts`      | 8            | Resumable DAG S0–S14, parallel S5–S8, disk reconciliation, in-flight job recovery                  |
| `tests/unit/providers.test.ts`         | 7            | Live Gemini Text/Image/Vision, Kling JWT/image2video, ElevenLabs TTS/SFX/Music adapters            |
| `tests/unit/mockProvider.test.ts`      | 6            | Deterministic offline PNG, PCM WAV + timestamps, valid ISO-BMFF MP4 fixtures                       |
| `tests/unit/orchestrator.test.ts`      | 6            | End-to-end S0–S14 orchestration, Gate G1/G2, idempotent resume, Cast Library reuse, S13 gate       |
| `tests/unit/storage.test.ts`           | 6            | FS Access double, OPFS/IDB fallback, atomic `.bak` writes, Cast Library, streaming ZIP             |
| `tests/unit/licensePolicy.test.ts`     | 5            | CC0/CC BY allow, NC/ND/SA/unknown block, typed-reason override, `credits.txt`, S13 gate, 24h cache |
| `tests/unit/platformReadiness.test.ts` | 5            | Variety Guard heuristics, Commercial Rights Gate, off-putting content QA, Publish Pack             |
| `tests/unit/security.test.ts`          | 5            | PBKDF2/AES-GCM vault, secret redaction scanner, host allowlist, Kling HS256 JWT, retry queue       |
| `tests/unit/assembler.test.ts`         | 4            | FFmpeg.wasm `healthCheck`, progress parsing, cancel, OOM fallback bundle preservation              |
| `tests/unit/proxy.test.ts`             | 4            | Cloudflare Worker allowlist, 403 SSRF/bypass rejection, CORS preflight, streaming passthrough      |
| `tests/unit/ui.test.tsx`               | 4            | All 7 screens navigation, theme toggle, masked API keys, live cost estimate, zero publish buttons  |
| `tests/unit/qaRunner.test.ts`          | 3            | Image/Clip QA (`pass`/`warn`/`fail`/`unknown`), rejection notes, JSON/TXT reports                  |
| `tests/unit/libraryAdapters.test.ts`   | 2            | All 6 Asset Library adapters + Kokoro-82M WAV duration measurement & COEP check                    |
| `tests/unit/platformUi.test.tsx`       | 2            | Gate G2 Director's Pass UI, Variety Guard warning, Commercial Export plan-tier gate                |
| `tests/unit/smoke.test.ts`             | 1            | App shell render smoke check                                                                       |

---

## 3. Playwright Chromium E2E Suite (`pnpm e2e` — 3 Passed)

Executed against served `dist/` (`vite preview --host 127.0.0.1 --port 4173`) with COOP/COEP headers and a strict localhost-only network guard:

1. **`tests/e2e/draft-pipeline.spec.ts` (1.5 s):** Full offline Draft pipeline S0–S14 producing a real FFmpeg.wasm-encoded H.264 MP4 (`probeMp4` `valid=true`, `codec=avc1`), `.srt`, and thumbnail, plus mid-run reload and idempotent resume with zero duplicate video job submissions.
2. **`tests/e2e/draft-pipeline.spec.ts` (347 ms):** Folder-permission-lost reconnect banner and unsupported-browser banner.
3. **`tests/e2e/isolation.spec.ts` (213 ms):** Verified `window.crossOriginIsolated === true`, reachable self-hosted `/ffmpeg/` assets, and zero non-localhost requests.

---

## 4. Code Hygiene & Safety Audit

- **Skipped / disabled tests:** `0`
- **Undocumented `any`:** `0`
- **Upload / publish controls in UI:** `0`
- **External network calls during unit or E2E tests:** `0`
