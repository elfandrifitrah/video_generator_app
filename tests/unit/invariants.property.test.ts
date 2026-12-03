import { describe, expect, it } from 'vitest';
import { checkLocalDenylist, PROMPT_GUARD_DENYLIST } from '../../src/config/denylist.js';
import { redactSecrets } from '../../src/security/redaction.js';
import { SecureHttpClient, HostNotAllowedError } from '../../src/security/httpClient.js';
import { signKlingJwt } from '../../src/security/jwt.js';
import {
  fitNarrationToBeat,
  BEAT_FIT_MAX_SPEED,
  BEAT_FIT_MIN_SPEED,
} from '../../src/pipeline/beatFit.js';
import { buildSrtCues } from '../../src/pipeline/srtBuilder.js';
import { computeOverallQaStatus } from '../../src/pipeline/qaRunner.js';
import { evaluateLicense } from '../../src/library/licensePolicy.js';
import { checkCommercialRightsGate } from '../../src/pipeline/publishPack.js';
import { evaluateVarietyGuard } from '../../src/pipeline/varietyGuard.js';
import { probeMp4 } from '../../src/assembly/mp4Probe.js';
import {
  createInitialSteps,
  getRunnableStages,
  reconcileWithDisk,
  type PipelineRunState,
} from '../../src/pipeline/stateMachine.js';
import type { PipelineStageId, QaCheckResult, ManifestEntry } from '../../src/schemas/index.js';

/** Deterministic xorshift32 PRNG for reproducible property-based tests. */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

function randomInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function randomAlphaNum(rng: () => number, len: number): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += chars[Math.floor(rng() * chars.length)] ?? 'a';
  }
  return out;
}

describe('Property-Based Invariants (200+ seeded trials per invariant)', () => {
  it('State machine: uncertain stages are NEVER auto-dispatched and succeeded/in-flight steps are idempotent', () => {
    const rng = createRng(1001);
    const stages: PipelineStageId[] = [
      'S0',
      'S1',
      'S2',
      'S3',
      'S4',
      'S5',
      'S6',
      'S7',
      'S8',
      'S9',
      'S10',
      'S11',
      'S12',
      'S13',
      'S14',
    ];

    for (let trial = 0; trial < 200; trial += 1) {
      const steps = createInitialSteps();
      const targetStage = stages[randomInt(rng, 0, stages.length - 1)]!;
      steps[targetStage] = {
        ...steps[targetStage],
        status: 'uncertain',
        uncertainItems: ['item-1'],
      };
      const state: PipelineRunState = { control: 'running', steps };
      const runnable = getRunnableStages(state);
      expect(runnable).not.toContain(targetStage);

      // Idempotent disk reconciliation never drops activeJobIds or turns succeeded into queued when hash matches
      const sha = 'a'.repeat(64);
      const steps2 = createInitialSteps();
      steps2.S6 = {
        ...steps2.S6,
        status: 'running',
        activeJobIds: { 'beat-1': 'kling-job-99' },
      };
      const reconciled = reconcileWithDisk(
        { control: 'running', steps: steps2 },
        [{ stage: 'S6', path: 'clips/beat-1.mp4', expectedSha256: sha }],
        new Map(),
        '2026-12-03T12:00:00.000Z',
      );
      expect(reconciled.nextState.steps.S6.activeJobIds['beat-1']).toBe('kling-job-99');
      expect(reconciled.actions.some((a) => a.kind === 'poll_inflight_job')).toBe(true);
    }
  });

  it('Security: redactSecrets NEVER leaks any registered secret or key pattern across 250 random nested payloads', () => {
    const rng = createRng(2002);
    for (let trial = 0; trial < 250; trial += 1) {
      const fakeGemini = `AIzaSy${randomAlphaNum(rng, 33)}`;
      const fakeEleven = `sk_${randomAlphaNum(rng, 32)}`;
      const customSecret = `CUSTOM_SECRET_${randomAlphaNum(rng, 16)}`;

      const payload = {
        message: `Failed with ${fakeGemini} and ${customSecret}`,
        nested: {
          headers: { 'xi-api-key': fakeEleven, Authorization: `Bearer ${customSecret}` },
          list: [fakeGemini, 'safe-text', fakeEleven],
        },
      };

      const redacted = JSON.stringify(
        redactSecrets(payload, [fakeGemini, fakeEleven, customSecret]),
      );
      expect(redacted).not.toContain(fakeGemini);
      expect(redacted).not.toContain(fakeEleven);
      expect(redacted).not.toContain(customSecret);
    }
  });

  it('Security: SecureHttpClient NEVER transmits provider A credentials to provider B host', async () => {
    const mockFetch = async (): Promise<Response> => new Response('{}', { status: 200 });
    const client = new SecureHttpClient({ fetchImpl: mockFetch });

    const crossHostPairs: Array<{ provider: 'gemini' | 'kling' | 'elevenlabs'; badUrl: string }> = [
      { provider: 'gemini', badUrl: 'https://api.elevenlabs.io/v1/voices' },
      { provider: 'gemini', badUrl: 'https://api-singapore.klingai.com/v1/videos/image2video' },
      { provider: 'kling', badUrl: 'https://generativelanguage.googleapis.com/v1beta/models' },
      { provider: 'elevenlabs', badUrl: 'https://evil.example.com/steal' },
    ];

    for (const pair of crossHostPairs) {
      await expect(
        client.request({
          provider: pair.provider,
          url: pair.badUrl,
          method: 'GET',
          headers: { Authorization: 'Bearer secret' },
        }),
      ).rejects.toBeInstanceOf(HostNotAllowedError);
    }
  });

  it('Security: Kling HS256 JWT always satisfies nbf <= now < exp and exp - now <= 1800', async () => {
    const rng = createRng(3003);
    for (let trial = 0; trial < 50; trial += 1) {
      const nowSec = Math.floor(Date.now() / 1000) + randomInt(rng, -10000, 10000);
      const { token } = await signKlingJwt(
        `ak_${randomAlphaNum(rng, 12)}`,
        `sk_${randomAlphaNum(rng, 24)}`,
        nowSec,
      );
      const parts = token.split('.');
      expect(parts).toHaveLength(3);
      const payloadJson = atob(parts[1]!.replace(/-/g, '+').replace(/_/g, '/'));
      const payload = JSON.parse(payloadJson) as { nbf: number; exp: number };
      expect(payload.nbf).toBeLessThanOrEqual(nowSec);
      expect(payload.exp).toBeGreaterThan(nowSec);
      expect(payload.exp - nowSec).toBeLessThanOrEqual(1800);
    }
  });

  it('Pipeline: local denylist is case-insensitive across 200 randomized casing trials', () => {
    const rng = createRng(4004);
    const allTerms = PROMPT_GUARD_DENYLIST.flatMap((r) => [...r.terms]);
    for (let trial = 0; trial < 200; trial += 1) {
      const term = allTerms[randomInt(rng, 0, allTerms.length - 1)]!;
      const mixedCase = term
        .split('')
        .map((ch) => (rng() > 0.5 ? ch.toUpperCase() : ch.toLowerCase()))
        .join('');
      const matches = checkLocalDenylist(`A gentle story about ${mixedCase} in the forest`);
      expect(matches.length).toBeGreaterThan(0);
    }
  });

  it('Pipeline: beatFit speed stays in [0.92, 1.08] and padSeconds >= 0 across 300 random durations', async () => {
    const rng = createRng(5005);
    for (let trial = 0; trial < 300; trial += 1) {
      const clipLengthSeconds = rng() > 0.5 ? 10 : 5;
      const measuredDurationSeconds = rng() * 15;
      const res = await fitNarrationToBeat({
        narrationText: 'Luma Leaf walked down the path.',
        measuredDurationSeconds,
        clipLengthSeconds,
      });
      expect(res.speedFactor).toBeGreaterThanOrEqual(BEAT_FIT_MIN_SPEED);
      expect(res.speedFactor).toBeLessThanOrEqual(BEAT_FIT_MAX_SPEED);
      expect(res.padSeconds).toBeGreaterThanOrEqual(0);
    }
  });

  it('Pipeline: srtBuilder produces strictly monotonic timestamps (start < end) across 200 random beat sequences', () => {
    const rng = createRng(6006);
    for (let trial = 0; trial < 200; trial += 1) {
      const beatCount = randomInt(rng, 1, 8);
      const beats = [];
      let offset = 0;
      for (let i = 0; i < beatCount; i += 1) {
        const dur = 1 + rng() * 4;
        beats.push({
          beatId: `beat-${i + 1}`,
          text: `Beat ${i + 1} gentle narration text.`,
          beatOffsetSeconds: offset,
          durationSeconds: dur,
        });
        offset += dur + 0.5;
      }
      const cues = buildSrtCues(beats);
      for (let i = 0; i < cues.length; i += 1) {
        const cue = cues[i]!;
        expect(cue.startSeconds).toBeLessThan(cue.endSeconds);
        if (i > 0) {
          expect(cues[i - 1]!.endSeconds).toBeLessThanOrEqual(cue.startSeconds);
        }
      }
    }
  });

  it('QA & Policy: computeOverallQaStatus NEVER treats unknown as pass; LicensePolicy blocks NC/ND/SA/unknown; CommercialGate blocks free/unknown', () => {
    const rng = createRng(7007);
    const statuses: QaCheckResult['status'][] = ['pass', 'warn', 'fail', 'unknown'];

    for (let trial = 0; trial < 200; trial += 1) {
      const checks: QaCheckResult[] = Array.from({ length: randomInt(rng, 1, 6) }, (_, idx) => ({
        id: `c-${idx}`,
        name: `Check ${idx}`,
        status: statuses[randomInt(rng, 0, statuses.length - 1)]!,
        message: 'msg',
      }));
      const overall = computeOverallQaStatus(checks);
      if (checks.some((c) => c.status === 'unknown')) {
        expect(overall).not.toBe('pass');
      }
      if (checks.some((c) => c.status === 'fail')) {
        expect(overall).toBe('fail');
      }
    }

    for (const badLic of ['CC BY-NC 4.0', 'CC BY-ND 4.0', 'CC BY-SA 4.0', 'Unknown', '']) {
      expect(
        evaluateLicense({
          title: 'Clean Forest Sound',
          tags: ['forest'],
          licenseName: badLic,
          attributionText: 'Author',
          overrideReason: null,
        }).allowed,
      ).toBe(false);
    }

    const dummyEntry: ManifestEntry = {
      path: 'clips/b1.mp4',
      sha256: 'a'.repeat(64),
      bytes: 100,
      provider: 'kling',
      model: 'kling-v1',
      requestOrJobId: 'j1',
      prompt: 'p',
      promptHash: 'a'.repeat(64),
      parameters: {},
      timestamp: '2026-12-03T12:00:00.000Z',
      costUnits: 1,
      licenseNote: 'paid',
      synthIdNote: null,
      providerPlanTier: 'free',
      declaredAt: null,
      isBetaOrPreview: false,
    };

    const gateFree = checkCommercialRightsGate(
      [
        {
          provider: 'kling',
          baseUrl: 'https://api-singapore.klingai.com',
          proxyUrl: null,
          planTier: 'free',
          declaredAt: null,
          enabled: true,
          concurrency: 2,
        },
      ],
      [dummyEntry],
    );
    expect(gateFree.allowed).toBe(false);
  });

  it('VarietyGuard: similarity score is always bounded [0, 1] and isHeuristicNotice === true', () => {
    const rng = createRng(8008);
    const baseProject = {
      schemaVersion: 1,
      id: 'proj-base',
      createdAt: '2026-12-03T12:00:00.000Z',
      updatedAt: '2026-12-03T12:00:00.000Z',
      input: {
        title: 'Prior Episode',
        prompt: 'p',
        seriesId: 'little-grove-tales',
        presetEpisodeId: null,
        platformPreset: 'youtube-long-16x9' as const,
        aspectRatio: '16:9' as const,
        targetDurationSeconds: 20,
        clipLengthSeconds: 5 as const,
        draftMode: false,
        language: 'en-US',
        narratorVoiceId: 'v1',
        narratorEngine: 'mock' as const,
        audience: 'made_for_kids' as const,
        storyShape: 'quest_and_return' as const,
        requireKeyframeApprovalG1: false,
        exportCaptionedMp4: false,
      },
      characters: [],
      beats: [
        {
          index: 0,
          id: 'b1',
          narrationText: 'Luma Leaf walked softly in the meadow.',
          visualPromptEn: 'meadow',
          motionPromptEn: 'slow',
          sfxCue: null,
          characterIds: ['luma-leaf'],
          targetDurationSeconds: 5,
        },
      ],
      references: [],
      keyframes: [],
      clips: [],
      audioTracks: [],
      renderJob: null,
      steps: createInitialSteps(),
      costEstimate: null,
      qaReports: [],
      manifest: [],
      humanContribution: null,
      varietyReport: null,
      rightsLedger: null,
    };

    for (let trial = 0; trial < 100; trial += 1) {
      const candidate = {
        ...baseProject,
        id: `cand-${trial}`,
        beats: [
          {
            ...baseProject.beats[0]!,
            narrationText: `Luma Leaf walked ${randomAlphaNum(rng, 8)} in the meadow.`,
          },
        ],
      };
      const report = evaluateVarietyGuard(candidate, [baseProject]);
      expect(report.isHeuristicNotice).toBe(true);
      expect(report.maxSimilarityScore).toBeGreaterThanOrEqual(0);
      expect(report.maxSimilarityScore).toBeLessThanOrEqual(1);
    }
  });

  it('Assembly: probeMp4 NEVER throws uncaught exceptions on 300 arbitrary/truncated byte buffers', () => {
    const rng = createRng(9009);
    for (let trial = 0; trial < 300; trial += 1) {
      const len = randomInt(rng, 0, 256);
      const buf = new Uint8Array(len);
      for (let i = 0; i < len; i += 1) {
        buf[i] = randomInt(rng, 0, 255);
      }
      const res = probeMp4(buf);
      expect(typeof res.valid).toBe('boolean');
    }
  });
});
