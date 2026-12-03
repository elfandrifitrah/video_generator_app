# Platform Readiness & Monetization Safeguards

GroveStudio AI includes built-in safeguards designed to support original, human-directed children's storytelling and transparent rights tracking. **These tools are workflow safeguards, not legal advice or a guarantee of platform monetization or approval.**

---

## 1. Director's Pass (Gate G2)

- Between **S1 (Episode Plan)** and **S2 (Cost Gate)**, every **Full run** pauses at **Gate G2** (`awaiting_approval`).
- You review and edit the premise, moral/lesson, and beat narration lines in your own words before any paid image/video/audio spend occurs.
- Every human edit is recorded in `human-contribution.json` (included in your project and Publish Pack).
- Draft runs (4 clips × 5 s = 20 s) may skip Gate G2 for fast iteration.

## 2. Variety Guard (Local Heuristics)

- Before S2, `varietyGuard.ts` compares the new beat sheet locally against prior workspace episodes across story shape, opening/closing lines, beat structure, setting, character pairings, and repeated n-grams.
- **Explicitly a local heuristic**, not an official platform rule.
- Warns above the editable warn threshold (default `0.55`) and blocks Full runs above the hard threshold (default `0.78`) unless overridden with a non-empty typed reason.
- Rotates across 5 story shapes (`quest_and_return`, `mistake_and_mend`, `curious_discovery`, `helping_hand`, `gentle_rhythm`).

## 3. Single-Episode Focus (No Batch Mode)

- GroveStudio AI v1 intentionally enforces **one episode at a time** (no unattended batch generation) to keep human creative direction front and center.

## 4. Kids Audience Flag & Commerce Rules

- Default audience flag is `made_for_kids`.
- **YouTube Reminder:** Videos marked _Made for Kids_ receive non-personalized ads and have limited community features (comments, miniplayer, notifications).
- Pre-render QA (`checkOffPuttingContent`) flags startling SFX cues, distress-baiting cliffhangers, scary faces, and in-video brand/commerce CTAs.

## 5. Provider Commercial-Rights Gate

- In **Settings**, you must declare your actual plan tier (`paid`, `free`, or `unknown`) for each provider.
- **Commercial Export / Publish Pack is disabled** whenever any active provider has a declared tier of `free` or `unknown`.
- Every asset in `rights-ledger.json` records its provider, declared plan tier, declaration date, license note, SynthID note, and whether a `-preview` / `beta` / `experimental` model was used.

## 6. Platform Presets (All Editable in Settings)

| Preset                | Aspect / Resolution  | Duration Limit               | File Size Limit           |
| --------------------- | -------------------- | ---------------------------- | ------------------------- |
| **YouTube Long-form** | `16:9` (`1920×1080`) | 12 hours                     | 256 GB                    |
| **YouTube Shorts**    | `9:16` (`1080×1920`) | 180 s (3 min)                | 256 GB                    |
| **Instagram Reels**   | `9:16` (`1080×1920`) | 180 s discovery / 1200 s max | 4 GB                      |
| **TikTok**            | `9:16` (`1080×1920`) | 600 s (10 min)               | 4 GB web / ~287 MB mobile |

## 7. Publish Pack Contents (`exports/publish-pack/`)

- Primary clean MP4 (+ optional safe-zone burned-in captioned MP4 if enabled)
- `.srt` subtitle file & thumbnail PNG
- `metadata.md` — per-platform title/description/hashtags, blank parent-facing sponsor/affiliate section, Made-for-Kids note, and **AI Disclosure toggle guidance** for YouTube (_Altered or synthetic content_) and TikTok (_AI-generated content_ label)
- `rights-ledger.json` — per-asset provider, declared tier, date, SynthID, and beta flags
- `human-contribution.json` — Director's Pass G2 authorship log
- `credits.txt` — third-party asset attributions

## 8. Trademark, IP & Country Availability Reminders

- Run a trademark and channel-name search before publishing under preset names (`Little Grove Tales`, `Wonder Grove`, or the 6 built-in character names).
- Check country/region eligibility for **TikTok Creator Rewards** and **Instagram Reels monetization** before relying on platform payouts.
