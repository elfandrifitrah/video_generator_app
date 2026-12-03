import { describe, expect, it, vi } from 'vitest';
import { PipelineOrchestrator } from '../../src/pipeline/orchestrator';
import { createInitialSteps } from '../../src/pipeline/stateMachine';
import {
  createMockProviderBundle,
  generateDeterministicPng,
  generateMinimalValidMp4,
} from '../../src/providers/mockProvider';
import { CURRENT_SCHEMA_VERSION, type Project } from '../../src/schemas/index';
import { MemoryStorageBackend, ProjectStore, projectFilePath } from '../../src/storage';

function makeTestProject(overrides: Partial<Project['input']> = {}): Project {
  const now = '2026-12-03T12:00:00.000Z';
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'proj-m3-test',
    createdAt: now,
    updatedAt: now,
    input: {
      title: 'Luma Leaf and the Rolling Seed',
      prompt: 'Luma Leaf finds a rolling seed and shares it with friends in the sunny grove.',
      seriesId: 'little-grove-tales',
      presetEpisodeId: null,
      platformPreset: 'youtube-long-16x9',
      aspectRatio: '16:9',
      targetDurationSeconds: 20,
      clipLengthSeconds: 5,
      draftMode: true,
      language: 'en-US',
      narratorVoiceId: 'mock-voice-warm-narrator',
      narratorEngine: 'mock',
      audience: 'made_for_kids',
      storyShape: 'curious_discovery',
      requireKeyframeApprovalG1: false,
      exportCaptionedMp4: false,
      ...overrides,
    },
    characters: [
      {
        id: 'luma_leaf',
        token: 'LUMA_LEAF',
        name: 'Luma Leaf',
        description: 'Small friendly green leaf sprite with warm eyes.',
        isBuiltIn: true,
        canonicalReferencePath: null,
      },
    ],
    beats: [],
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

describe('PipelineOrchestrator (S0–S9 offline on mocks)', () => {
  it('executes full S0–S9 pipeline end-to-end offline on MockProviderAdapter', async () => {
    const backend = new MemoryStorageBackend();
    const projectStore = new ProjectStore(backend);
    const providers = createMockProviderBundle();
    const orchestrator = new PipelineOrchestrator({ projectStore, providers });

    const result = await orchestrator.run(makeTestProject());

    expect(result.stoppedReason).toBe('completed_target');
    for (const stage of ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9'] as const) {
      expect(result.project.steps[stage]?.status).toBe('succeeded');
    }

    expect(result.project.beats).toHaveLength(4);
    expect(result.project.references.length).toBeGreaterThanOrEqual(2); // 1 char + 1 set
    expect(result.project.keyframes).toHaveLength(4);
    expect(result.project.clips).toHaveLength(4);

    // Parallel S5 + S7 + S8 all merged cleanly into audioTracks
    expect(result.project.audioTracks.filter((t) => t.kind === 'narration')).toHaveLength(4);
    expect(result.project.audioTracks.filter((t) => t.kind === 'music')).toHaveLength(1);
    expect(result.project.audioTracks.filter((t) => t.kind === 'sfx')).toHaveLength(1);

    // S9 QA reports written to disk
    expect(result.project.qaReports).toHaveLength(1);
    expect(await backend.exists('projects/proj-m3-test/qa-report.json')).toBe(true);
    expect(await backend.exists('projects/proj-m3-test/qa-report.txt')).toBe(true);
  });

  it('pauses at Gate G1 after S4 when requireKeyframeApprovalG1 is true and resumes after approval', async () => {
    const backend = new MemoryStorageBackend();
    const projectStore = new ProjectStore(backend);
    const providers = createMockProviderBundle();
    const orchestrator = new PipelineOrchestrator({ projectStore, providers });

    const firstRun = await orchestrator.run(makeTestProject({ requireKeyframeApprovalG1: true }));
    expect(firstRun.stoppedReason).toBe('awaiting_approval');
    expect(firstRun.project.steps.S4?.status).toBe('awaiting_approval');
    expect(firstRun.project.steps.S5?.status).toBe('queued');
    expect(firstRun.project.steps.S6?.status).toBe('queued');

    const approved = await orchestrator.approvePendingGate(firstRun.project, 'S4');
    expect(approved.steps.S4?.status).toBe('succeeded');

    const secondRun = await orchestrator.run(approved, { keyframesApproved: true });
    expect(secondRun.stoppedReason).toBe('completed_target');
    expect(secondRun.project.steps.S9?.status).toBe('succeeded');
  });

  it('is idempotent on resume and makes zero duplicate provider calls when artifacts match SHA-256', async () => {
    const backend = new MemoryStorageBackend();
    const projectStore = new ProjectStore(backend);
    const providers = createMockProviderBundle();
    const orchestrator = new PipelineOrchestrator({ projectStore, providers });

    const firstRun = await orchestrator.run(makeTestProject());
    expect(firstRun.stoppedReason).toBe('completed_target');

    const imgSpy = vi.spyOn(providers.image, 'generateImage');
    const vidSpy = vi.spyOn(providers.video, 'submitImageToVideo');
    const ttsSpy = vi.spyOn(providers.audio, 'generateTts');

    const resumed = await orchestrator.run(firstRun.project);
    expect(resumed.stoppedReason).toBe('completed_target');
    expect(imgSpy).not.toHaveBeenCalled();
    expect(vidSpy).not.toHaveBeenCalled();
    expect(ttsSpy).not.toHaveBeenCalled();
  });

  it('reuses locked canonical references from workspace Cast Library without regenerating them', async () => {
    const backend = new MemoryStorageBackend();
    const projectStore = new ProjectStore(backend);
    const canonicalBytes = generateDeterministicPng('canonical-luma-leaf', 32, 18);
    await projectStore.saveCastReference('luma_leaf', 'canonical.png', canonicalBytes, false);

    const providers = createMockProviderBundle();
    const imgSpy = vi.spyOn(providers.image, 'generateImage');
    const orchestrator = new PipelineOrchestrator({ projectStore, providers });

    const result = await orchestrator.run(makeTestProject(), { stopAfterStage: 'S3' });
    expect(result.project.steps.S3?.status).toBe('succeeded');

    const lumaRef = result.project.references.find((r) => r.characterId === 'luma_leaf');
    expect(lumaRef?.fromCastLibrary).toBe(true);
    // Only 1 image generated in S3 (the set image), NOT luma_leaf
    expect(imgSpy).toHaveBeenCalledTimes(1);
  });

  it('blocks unsafe denylist prompts at S0 before any provider spend', async () => {
    const backend = new MemoryStorageBackend();
    const projectStore = new ProjectStore(backend);
    const providers = createMockProviderBundle();
    const imgSpy = vi.spyOn(providers.image, 'generateImage');
    const vidSpy = vi.spyOn(providers.video, 'submitImageToVideo');
    const orchestrator = new PipelineOrchestrator({ projectStore, providers });

    const result = await orchestrator.run(
      makeTestProject({ prompt: 'Create a Mama Toons episode with Coca-Cola' }),
    );
    expect(result.stoppedReason).toBe('failed');
    expect(result.project.steps.S0?.status).toBe('failed');
    expect(result.project.steps.S1?.status).toBe('queued');
    expect(imgSpy).not.toHaveBeenCalled();
    expect(vidSpy).not.toHaveBeenCalled();
  });

  it('executes full S0–S14 pipeline end-to-end with injectable assembler, SRT, thumbnail, S13 QA, and S14 manifest', async () => {
    const backend = new MemoryStorageBackend();
    const projectStore = new ProjectStore(backend);
    const providers = createMockProviderBundle();
    const mockAssembler = {
      async assemble(store: ProjectStore, req: { projectId: string }) {
        const mp4Bytes = generateMinimalValidMp4('final-e2e', 1920, 1080, 20);
        const finalMp4Path = projectFilePath(req.projectId, 'exports', 'final.mp4');
        await store.backend.writeBytes(finalMp4Path, mp4Bytes);
        return {
          finalMp4Path,
          captionedMp4Path: null,
          bytes: mp4Bytes.byteLength,
          webCodecsPath: 'ffmpeg-wasm-only' as const,
          coreMode: 'st' as const,
        };
      },
    };

    const orchestrator = new PipelineOrchestrator({
      projectStore,
      providers,
      assembler: mockAssembler,
    });

    const result = await orchestrator.run(makeTestProject(), { stopAfterStage: 'S14' });
    expect(result.stoppedReason).toBe('completed_target');
    for (const stage of [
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
    ] as const) {
      expect(result.project.steps[stage]?.status).toBe('succeeded');
    }

    expect(result.project.renderJob?.outputMp4Path).toBe('projects/proj-m3-test/exports/final.mp4');
    expect(result.project.renderJob?.srtPath).toBe('projects/proj-m3-test/captions/subtitles.srt');
    expect(result.project.renderJob?.thumbnailPath).toBe(
      'projects/proj-m3-test/thumbnails/thumbnail.png',
    );
    expect(result.project.manifest.length).toBeGreaterThanOrEqual(3);
    expect(await backend.exists('projects/proj-m3-test/exports/manifest.json')).toBe(true);
  });
});
