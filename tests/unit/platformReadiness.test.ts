import { describe, expect, it } from 'vitest';
import {
  buildPublishPack,
  checkCommercialRightsGate,
  checkOffPuttingContent,
} from '../../src/pipeline/publishPack';
import { evaluateVarietyGuard, suggestNextStoryShape } from '../../src/pipeline/varietyGuard';
import { createInitialSteps } from '../../src/pipeline/stateMachine';
import { CURRENT_SCHEMA_VERSION, type Project, type ProviderConfig } from '../../src/schemas';
import { MemoryStorageBackend, ProjectStore } from '../../src/storage';

function makeProject(
  id: string,
  title: string,
  narrationLines: string[],
  storyShape: Project['input']['storyShape'] = 'curious_discovery',
  draftMode = false,
): Project {
  const now = new Date().toISOString();
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id,
    createdAt: now,
    updatedAt: now,
    input: {
      title,
      prompt: `Story about ${title}`,
      seriesId: 'little-grove-tales',
      presetEpisodeId: null,
      platformPreset: 'youtube-long-16x9',
      aspectRatio: '16:9',
      targetDurationSeconds: 60,
      clipLengthSeconds: 5,
      draftMode,
      language: 'en-US',
      narratorVoiceId: 'v1',
      narratorEngine: 'elevenlabs',
      audience: 'made_for_kids',
      storyShape,
      requireKeyframeApprovalG1: true,
      exportCaptionedMp4: false,
    },
    characters: [],
    beats: narrationLines.map((narrationText, i) => ({
      id: `beat-${i + 1}`,
      index: i + 1,
      narrationText,
      visualPromptEn: 'Warm sunny forest clearing with friendly leaf sprite.',
      motionPromptEn: 'Gentle push in',
      sfxCue: null,
      characterIds: ['luma_leaf', 'bibo_berry'],
      targetDurationSeconds: 5,
    })),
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
}

describe('M9 Platform Readiness — Variety Guard & Publish Pack', () => {
  it('evaluateVarietyGuard detects low similarity (pass), high similarity (blocked), and typed-reason override', () => {
    const prior = makeProject('ep-1', 'Rolling Seed', [
      'Luma Leaf found a shiny rolling seed on the mossy path.',
      'Bibo Berry helped push the seed up the sunny hill together.',
    ]);

    const distinct = makeProject(
      'ep-2',
      'Rainy Puddle',
      [
        'Dodo Droplet splashed happily into a bright blue rain puddle.',
        'Mimi Mushroom opened her wide red cap to share dry shelter.',
      ],
      'helping_hand',
    );
    const passReport = evaluateVarietyGuard(distinct, [prior]);
    expect(passReport.isHeuristicNotice).toBe(true);
    expect(passReport.status).toBe('pass');

    const duplicate = makeProject('ep-3', 'Rolling Seed Again', [
      'Luma Leaf found a shiny rolling seed on the mossy path.',
      'Bibo Berry helped push the seed up the sunny hill together.',
    ]);
    const blockedReport = evaluateVarietyGuard(duplicate, [prior]);
    expect(blockedReport.status).toBe('blocked');

    const overriddenReport = evaluateVarietyGuard(duplicate, [prior], {
      overrideReason: 'Intentional two-part sequel episode.',
    });
    expect(overriddenReport.status).toBe('overridden');
    expect(overriddenReport.overrideReason).toBe('Intentional two-part sequel episode.');
  });

  it('suggestNextStoryShape rotates across the 5 story shapes', () => {
    const next = suggestNextStoryShape(['quest_and_return', 'mistake_and_mend']);
    expect(['curious_discovery', 'helping_hand', 'gentle_rhythm']).toContain(next);
  });

  it('checkCommercialRightsGate blocks free/unknown tiers and flags preview/beta models', () => {
    const configs: ProviderConfig[] = [
      {
        provider: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        proxyUrl: null,
        planTier: 'paid',
        declaredAt: '2026-12-03T00:00:00.000Z',
        enabled: true,
        concurrency: 2,
      },
      {
        provider: 'elevenlabs',
        baseUrl: 'https://api.elevenlabs.io/v1',
        proxyUrl: null,
        planTier: 'free',
        declaredAt: '2026-12-03T00:00:00.000Z',
        enabled: true,
        concurrency: 2,
      },
    ];

    const blocked = checkCommercialRightsGate(configs, []);
    expect(blocked.allowed).toBe(false);
    expect(blocked.blockedProviders).toEqual(['elevenlabs']);

    const paidConfigs: ProviderConfig[] = configs.map((c) => ({ ...c, planTier: 'paid' }));
    const withBeta = checkCommercialRightsGate(paidConfigs, [
      {
        path: 'keyframes/kf1.png',
        sha256: 'a'.repeat(64),
        bytes: 1234,
        provider: 'gemini',
        model: 'gemini-2.5-flash-image-preview',
        requestOrJobId: 'j1',
        prompt: 'forest',
        promptHash: 'b'.repeat(64),
        parameters: {},
        timestamp: '2026-12-03T00:00:00.000Z',
        costUnits: 1,
        licenseNote: 'paid',
        synthIdNote: 'SynthID watermark present',
        providerPlanTier: 'paid',
        declaredAt: '2026-12-03T00:00:00.000Z',
        isBetaOrPreview: true,
      },
    ]);
    expect(withBeta.allowed).toBe(true);
    expect(withBeta.betaWarnings).toHaveLength(1);
  });

  it('checkOffPuttingContent flags startling SFX, scary visuals, and in-video commerce', () => {
    const proj = makeProject('ep-qa', 'QA Test', ['Buy now with our discount code!']);
    proj.beats[0]!.sfxCue = 'loud explosion';
    proj.beats[0]!.visualPromptEn = 'scary face in dark woods';

    const findings = checkOffPuttingContent(proj.beats);
    const categories = findings.map((f) => f.category);
    expect(categories).toContain('startling_sfx');
    expect(categories).toContain('scary_visual');
    expect(categories).toContain('in_video_commerce');
  });

  it('buildPublishPack writes metadata.md, rights-ledger.json, human-contribution.json, credits.txt, and copies media', async () => {
    const mem = new MemoryStorageBackend();
    const store = new ProjectStore(mem);
    const proj = makeProject('ep-pack', 'Sunny Grove', ['Hello little friends.']);
    await store.scaffoldProject('ep-pack');
    await mem.writeBytes('projects/ep-pack/exports/final.mp4', new Uint8Array([0, 0, 0, 1]));
    await mem.writeText(
      'projects/ep-pack/captions/subtitles.srt',
      '1\n00:00:00,000 --> 00:00:02,000\nHello\n',
    );

    const paidConfigs: ProviderConfig[] = [
      {
        provider: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        proxyUrl: null,
        planTier: 'paid',
        declaredAt: '2026-12-03T00:00:00.000Z',
        enabled: true,
        concurrency: 2,
      },
    ];

    const pack = await buildPublishPack(store, proj, paidConfigs);
    expect(pack.rightsLedger.commercialExportAllowed).toBe(true);
    expect(await mem.exists('projects/ep-pack/exports/publish-pack/metadata.md')).toBe(true);
    expect(await mem.exists('projects/ep-pack/exports/publish-pack/rights-ledger.json')).toBe(true);
    expect(await mem.exists('projects/ep-pack/exports/publish-pack/human-contribution.json')).toBe(
      true,
    );
    expect(await mem.exists('projects/ep-pack/exports/publish-pack/credits.txt')).toBe(true);
    expect(await mem.exists('projects/ep-pack/exports/publish-pack/final.mp4')).toBe(true);
  });
});
