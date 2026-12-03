import { describe, expect, it } from 'vitest';
import {
  BeatSchema,
  CURRENT_SCHEMA_VERSION,
  ManifestEntrySchema,
  PipelineStageIdSchema,
  ProjectSchema,
  ProviderConfigSchema,
  QaReportSchema,
  migrateProjectJson,
  type PipelineStageId,
  type PipelineStep,
  type Project,
} from '../../src/schemas/index.js';
import {
  ALL_EPISODE_PRESETS,
  BUILT_IN_CHARACTERS,
  DEFAULT_EPISODE_PRESET,
  IMMUTABLE_IMAGE_STYLE_BLOCK,
  STORY_SHAPES,
  WONDER_GROVE_EPISODES,
} from '../../src/config/presets.js';
import { checkLocalDenylist } from '../../src/config/denylist.js';

const SAMPLE_SHA = 'a'.repeat(64);
const NOW_ISO = '2026-12-03T12:00:00.000Z';

function buildSteps(): Record<PipelineStageId, PipelineStep> {
  const steps = {} as Record<PipelineStageId, PipelineStep>;
  for (const stage of PipelineStageIdSchema.options) {
    steps[stage] = {
      stage,
      status: 'queued',
      attempts: 0,
      startedAt: null,
      completedAt: null,
      errorMessage: null,
      activeJobIds: {},
      uncertainItems: [],
    };
  }
  return steps;
}

function buildValidProject(): Project {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'proj-001',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    input: {
      title: DEFAULT_EPISODE_PRESET.title,
      prompt: DEFAULT_EPISODE_PRESET.premise,
      seriesId: DEFAULT_EPISODE_PRESET.seriesId,
      presetEpisodeId: DEFAULT_EPISODE_PRESET.id,
      platformPreset: 'youtube-long-16x9',
      aspectRatio: '16:9',
      targetDurationSeconds: 20,
      clipLengthSeconds: 5,
      draftMode: true,
      language: 'en-US',
      narratorVoiceId: 'voice-mock-1',
      narratorEngine: 'mock',
      audience: 'made_for_kids',
      storyShape: 'quest_and_return',
      requireKeyframeApprovalG1: false,
      exportCaptionedMp4: false,
      sourceProjectId: null,
    },
    characters: [...BUILT_IN_CHARACTERS],
    beats: [
      {
        index: 0,
        id: 'beat-1',
        narrationText: 'Luma Leaf spotted a tiny rolling seed on the mossy path.',
        visualPromptEn: `LUMA_LEAF looking at a dandelion seed. ${IMMUTABLE_IMAGE_STYLE_BLOCK}`,
        motionPromptEn: 'Slow gentle push-in as the seed rolls softly.',
        sfxCue: 'soft breeze rustling leaves',
        characterIds: ['luma-leaf'],
        targetDurationSeconds: 5,
      },
    ],
    references: [],
    keyframes: [],
    clips: [],
    audioTracks: [],
    renderJob: null,
    steps: buildSteps(),
    costEstimate: null,
    qaReports: [],
    manifest: [
      {
        path: 'keyframes/beat-1.png',
        sha256: SAMPLE_SHA,
        bytes: 1024,
        provider: 'gemini',
        model: 'gemini-2.5-flash-image',
        requestOrJobId: 'req-123',
        prompt: 'LUMA_LEAF on mossy path',
        promptHash: SAMPLE_SHA,
        parameters: { aspectRatio: '16:9', imageSize: '1K' },
        timestamp: NOW_ISO,
        costUnits: 1,
        licenseNote: 'Gemini paid tier commercial rights declared',
        synthIdNote: 'Invisible SynthID watermark embedded by Gemini',
        providerPlanTier: 'paid',
        declaredAt: NOW_ISO,
        isBetaOrPreview: false,
      },
    ],
    humanContribution: null,
    varietyReport: null,
    rightsLedger: null,
  };
}

describe('Zod Schemas & Validation', () => {
  it('validates a complete Project payload', () => {
    const project = buildValidProject();
    const parsed = ProjectSchema.parse(project);
    expect(parsed.id).toBe('proj-001');
    expect(parsed.steps.S0?.status).toBe('queued');
    expect(parsed.manifest).toHaveLength(1);
  });

  it('rejects malformed LLM beat JSON (missing narration, invalid duration)', () => {
    const malformed = {
      index: 0,
      id: 'beat-bad',
      narrationText: '',
      visualPromptEn: 'A forest',
      motionPromptEn: 'Pan left',
      sfxCue: null,
      characterIds: ['luma-leaf'],
      targetDurationSeconds: -5,
    };
    const result = BeatSchema.safeParse(malformed);
    expect(result.success).toBe(false);
  });

  it('rejects ManifestEntry with invalid SHA-256 hash', () => {
    const badEntry = {
      ...buildValidProject().manifest[0],
      sha256: 'not-a-valid-sha256',
    };
    expect(ManifestEntrySchema.safeParse(badEntry).success).toBe(false);
  });

  it('validates ProviderConfig without any secret fields', () => {
    const cfg = ProviderConfigSchema.parse({
      provider: 'kling',
      baseUrl: 'https://api-singapore.klingai.com',
      planTier: 'paid',
      declaredAt: NOW_ISO,
      enabled: true,
      concurrency: 2,
    });
    expect(cfg.proxyUrl).toBeNull();
    expect(cfg.concurrency).toBe(2);
  });

  it('validates QaReport with rejection notes', () => {
    const report = QaReportSchema.parse({
      stage: 'S9',
      evaluatedAt: NOW_ISO,
      overallStatus: 'warn',
      checks: [
        {
          id: 'chk-1',
          name: 'Visual continuity',
          status: 'pass',
          message: 'Matches cast reference',
          confidence: 0.94,
        },
      ],
      rejectionNotes: [
        {
          timestamp: NOW_ISO,
          stage: 'S4',
          assetId: 'beat-1',
          reason: 'Extra text artifact detected',
          confidence: 0.88,
          attempt: 1,
        },
      ],
    });
    expect(report.rejectionNotes).toHaveLength(1);
  });
});

describe('Schema Migrations', () => {
  it('migrates legacy version 0 project.json without M9 fields to CURRENT_SCHEMA_VERSION', () => {
    const valid = buildValidProject();
    const legacy: Record<string, unknown> = { ...valid };
    delete legacy.schemaVersion;
    delete legacy.humanContribution;
    delete legacy.varietyReport;
    delete legacy.rightsLedger;

    const migrated = migrateProjectJson(legacy);
    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(migrated.humanContribution).toBeNull();
    expect(migrated.varietyReport).toBeNull();
    expect(migrated.rightsLedger).toBeNull();
  });

  it('throws on unsupported future schemaVersion', () => {
    const future = {
      ...buildValidProject(),
      schemaVersion: CURRENT_SCHEMA_VERSION + 1,
    };
    expect(() => migrateProjectJson(future)).toThrow(/Unsupported project\.json schemaVersion/);
  });

  it('throws when root JSON is not an object', () => {
    expect(() => migrateProjectJson('not-an-object')).toThrow(/expected a JSON object/);
    expect(() => migrateProjectJson(null)).toThrow(/expected a JSON object/);
  });
});

describe('Presets & Local PromptGuard Denylist', () => {
  it('defines 6 immutable built-in character tokens and 10 Wonder Grove episodes', () => {
    expect(BUILT_IN_CHARACTERS.map((c) => c.token)).toEqual([
      'LUMA_LEAF',
      'BIBO_BERRY',
      'PIKO_PINECONE',
      'DODO_DROPLET',
      'MIMI_MUSHROOM',
      'KOKO_CARROT',
    ]);
    expect(WONDER_GROVE_EPISODES).toHaveLength(10);
    expect(WONDER_GROVE_EPISODES[0]?.id).toBe('GW-01');
    expect(WONDER_GROVE_EPISODES[9]?.id).toBe('GW-10');
    expect(DEFAULT_EPISODE_PRESET.title).toBe('Luma Leaf and the Rolling Seed');
    expect(ALL_EPISODE_PRESETS).toHaveLength(11);
    expect(STORY_SHAPES).toHaveLength(5);
    expect(IMMUTABLE_IMAGE_STYLE_BLOCK).toContain('no text');
  });

  it('blocks trademarked names, violence, and scary content locally while allowing gentle stories', () => {
    const clean = checkLocalDenylist(
      'Luma Leaf and Bibo Berry follow a dandelion seed across a sunny woodland meadow.',
    );
    expect(clean).toHaveLength(0);

    const trademark = checkLocalDenylist('Create a Mama Toons episode with Peppa Pig');
    expect(trademark.some((m) => m.category === 'trademark_or_ip')).toBe(true);

    const unsafe = checkLocalDenylist('A scary jumpscare with blood and bullying');
    const categories = unsafe.map((m) => m.category);
    expect(categories).toContain('scary_or_distressing');
    expect(categories).toContain('violence_or_injury');
    expect(categories).toContain('bullying_or_cruelty');
  });
});
