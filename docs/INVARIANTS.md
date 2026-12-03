# GroveStudio AI — Verified Invariants & Property Tests

**Last Updated:** 2026-12-03  
**Test Suite:** `tests/unit/invariants.property.test.ts` (seeded deterministic PRNG, 100–300 randomized trials per invariant)

---

## 1. Proven / Checked Invariants

| Domain                        | Invariant                                                                                                                                        | Verification                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| **State Machine**             | `uncertain` stages are NEVER auto-dispatched by `getRunnableStages()`.                                                                           | 200 seeded trials across S0–S14 |
| **State Machine**             | `reconcileWithDisk()` preserves in-flight `activeJobIds` without resubmitting succeeded or running jobs.                                         | 200 seeded trials               |
| **Security (Redaction)**      | `redactSecrets()` NEVER leaks any registered secret or key pattern (`AIza...`, `sk_...`, Bearer/JWT, custom secrets) across nested JSON/strings. | 250 randomized nested payloads  |
| **Security (Host Allowlist)** | `SecureHttpClient` NEVER transmits provider A's credentials to provider B's host (throws `HostNotAllowedError`).                                 | Cross-provider matrix           |
| **Security (Kling JWT)**      | `signKlingJwt()` always produces HS256 JWTs satisfying `nbf <= now < exp` and `exp - now <= 1800`.                                               | 50 randomized timestamps        |
| **Pipeline (PromptGuard)**    | `checkLocalDenylist()` is strictly case-insensitive and evaluates locally without network transmission.                                          | 200 randomized casing trials    |
| **Pipeline (Beat-Fit)**       | `fitNarrationToBeat()` NEVER trims clips, always keeps `speedFactor` within `[0.92, 1.08]`, and `padSeconds >= 0`.                               | 300 randomized durations        |
| **Pipeline (SRT)**            | `buildSrtCues()` produces strictly monotonic, non-overlapping timestamps (`start < end`, `cue[i-1].end <= cue[i].start`).                        | 200 randomized beat sequences   |
| **QA & Policy**               | `computeOverallQaStatus()` NEVER treats `unknown` as `pass`; any `fail` produces `fail`.                                                         | 200 randomized check arrays     |
| **License Policy**            | `evaluateLicense()` ALWAYS blocks `NC`, `ND`, `SA`, `unknown`, and empty licenses without a non-empty typed override.                            | Exhaustive clause check         |
| **Commercial Rights Gate**    | `checkCommercialRightsGate()` ALWAYS disables Commercial Export when any active provider tier is `free` or `unknown`.                            | Free/unknown tier check         |
| **Variety Guard**             | `evaluateVarietyGuard()` ALWAYS bounds `maxSimilarityScore` in `[0, 1]` and sets `isHeuristicNotice === true`.                                   | 100 randomized episodes         |
| **MP4 Probe**                 | `probeMp4()` NEVER throws uncaught exceptions on arbitrary, random, or truncated byte buffers.                                                   | 300 fuzz byte buffers           |

---

## 2. Counterexamples Found

- **0 real counterexamples** found in `src/` across 1,900+ randomized property-test trials.
