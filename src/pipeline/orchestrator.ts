import { z } from 'zod';
import type { AssembleVideoRequest, AssembleVideoResult } from '../assembly/assembler';
import { probeMp4 } from '../assembly/mp4Probe';
import {
  DEFAULT_BUDGET_CAP_USD,
  DEFAULT_UNIT_PRICES,
  type UnitPriceDefaults,
} from '../config/defaults';
import { checkS13LicenseGate, generateCreditsTxt } from '../library/credits';
import type { ProviderBundle, ReferenceImageInput } from '../providers/types';
import {
  BeatSchema,
  type AssetRecord,
  type AudioTrack,
  type Clip,
  type Keyframe,
  type ManifestEntry,
  type PipelineStageId,
  type PipelineStep,
  type Project,
  type QaCheckResult,
  type QaReport,
  type ReferenceAsset,
} from '../schemas/index';
import { projectFilePath, sha256Hex, type ProjectStore } from '../storage';
import { fitNarrationToBeat } from './beatFit';
import { estimateProductionCost } from './costEstimator';
import { withProjectLock } from './locks';
import { runPromptGuard } from './promptGuard';
import { computeOverallQaStatus, runClipQa, runImageQa, saveQaReports } from './qaRunner';
import { buildSrtText } from './srtBuilder';
import {
  approveGate,
  cancelPipeline,
  completeStage,
  createInitialSteps,
  failStage,
  getRunnableStages,
  pauseForGate,
  pausePipeline,
  reconcileWithDisk,
  recordDispatchedJob,
  resumePipeline,
  retryFailedStages,
  skipStage,
  startStage,
  type DiskArtifactExpectation,
  type PipelineRunState,
} from './stateMachine';

const EpisodePlanSchema = z.object({ title: z.string().min(1), beats: z.array(BeatSchema).min(1) });
const ALL_STAGES = new Set<PipelineStageId>([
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
]);
const S0_TO_S9 = new Set<PipelineStageId>([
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
]);

const normSteps = (steps: Project['steps']): Record<PipelineStageId, PipelineStep> => ({
  ...createInitialSteps(),
  ...(steps as Record<PipelineStageId, PipelineStep>),
});

export interface VideoAssemblerLike {
  assemble(store: ProjectStore, request: AssembleVideoRequest): Promise<AssembleVideoResult>;
}

export interface OrchestratorOptions {
  projectStore: ProjectStore;
  providers: ProviderBundle;
  assembler?: VideoAssemblerLike;
  importedAssets?: readonly AssetRecord[];
  unitPrices?: UnitPriceDefaults;
  budgetCapUsd?: number;
  pollIntervalMs?: number;
  onStateChange?: (project: Project, runState: PipelineRunState) => void;
}

export interface RunOptions {
  stopAfterStage?: PipelineStageId;
  directorsPassApproved?: boolean;
  budgetApproved?: boolean;
  keyframesApproved?: boolean;
  signal?: AbortSignal;
}

export interface OrchestratorRunResult {
  project: Project;
  runState: PipelineRunState;
  stoppedReason: 'completed_target' | 'awaiting_approval' | 'paused' | 'cancelled' | 'failed';
}

type StageOutcome = {
  stage: PipelineStageId;
  status: 'succeeded' | 'skipped' | 'awaiting_approval' | 'failed';
  gate?: 'G1' | 'G2' | 'BUDGET';
  errorMessage?: string;
  patch?: Partial<Project>;
};

export class PipelineOrchestrator {
  private readonly store: ProjectStore;
  private readonly providers: ProviderBundle;
  private readonly assembler?: VideoAssemblerLike;
  private readonly importedAssets: readonly AssetRecord[];
  private readonly unitPrices: UnitPriceDefaults;
  private readonly budgetCapUsd: number;
  private readonly pollMs: number;
  private readonly onStateChange?: (project: Project, runState: PipelineRunState) => void;
  private pauseReq = false;
  private cancelReq = false;

  constructor(opts: OrchestratorOptions) {
    this.store = opts.projectStore;
    this.providers = opts.providers;
    this.assembler = opts.assembler;
    this.importedAssets = opts.importedAssets ?? [];
    this.unitPrices = opts.unitPrices ?? DEFAULT_UNIT_PRICES;
    this.budgetCapUsd = opts.budgetCapUsd ?? DEFAULT_BUDGET_CAP_USD;
    this.pollMs = opts.pollIntervalMs ?? 5;
    this.onStateChange = opts.onStateChange;
  }

  public requestPause(): void {
    this.pauseReq = true;
  }

  public requestCancel(): void {
    this.cancelReq = true;
  }

  public async approvePendingGate(project: Project, stage: PipelineStageId): Promise<Project> {
    const now = new Date().toISOString();
    const next = approveGate({ control: 'running', steps: normSteps(project.steps) }, stage, now);
    const updated: Project = {
      ...project,
      updatedAt: now,
      steps: next.steps,
      keyframes:
        stage === 'S4'
          ? project.keyframes.map((k) => ({ ...k, approved: true }))
          : project.keyframes,
    };
    await this.store.saveProjectJson(project.id, updated);
    return updated;
  }

  public async retryFailed(project: Project): Promise<Project> {
    const next = retryFailedStages({ control: 'running', steps: normSteps(project.steps) });
    const updated: Project = { ...project, updatedAt: new Date().toISOString(), steps: next.steps };
    await this.store.saveProjectJson(project.id, updated);
    return updated;
  }

  public async regenerateClip(
    project: Project,
    beatId: string,
    signal?: AbortSignal,
  ): Promise<Project> {
    return withProjectLock(project.id, async () => {
      const beat = project.beats.find((b) => b.id === beatId);
      const kf = project.keyframes.find((k) => k.beatId === beatId);
      if (!beat || !kf) throw new Error(`Beat or keyframe "${beatId}" not found.`);
      const clip = await this.genClip(
        project,
        beat.id,
        beat.motionPromptEn,
        await this.store.backend.readBytes(kf.path),
        1,
        signal,
      );
      const updated: Project = {
        ...project,
        updatedAt: new Date().toISOString(),
        clips: [...project.clips.filter((c) => c.beatId !== beatId), clip],
      };
      await this.store.saveProjectJson(project.id, updated);
      return updated;
    });
  }

  public async run(
    projectInput: Project,
    options: RunOptions = {},
  ): Promise<OrchestratorRunResult> {
    this.pauseReq = false;
    this.cancelReq = false;

    return withProjectLock(projectInput.id, async () => {
      await this.store.scaffoldProject(projectInput.id);
      let project: Project = { ...projectInput };
      let runState = await this.reconcile(project, {
        control: 'running',
        steps: normSteps(project.steps),
      });
      project = { ...project, steps: runState.steps };
      await this.persist(project, runState);

      const allowed = this.assembler || options.stopAfterStage === 'S14' ? ALL_STAGES : S0_TO_S9;

      while (true) {
        if (this.cancelReq || options.signal?.aborted) {
          runState = cancelPipeline(runState);
          project = { ...project, steps: runState.steps };
          await this.persist(project, runState);
          return { project, runState, stoppedReason: 'cancelled' };
        }
        if (this.pauseReq) {
          runState = pausePipeline(runState);
          project = { ...project, steps: runState.steps };
          await this.persist(project, runState);
          return { project, runState, stoppedReason: 'paused' };
        }
        const statuses = Object.values(runState.steps).map((s) => s.status);
        if (statuses.includes('awaiting_approval'))
          return { project, runState, stoppedReason: 'awaiting_approval' };
        if (statuses.includes('failed')) return { project, runState, stoppedReason: 'failed' };

        const runnable = getRunnableStages(runState).filter((s) => allowed.has(s));
        if (runnable.length === 0) {
          if (runState.steps.S6.status === 'running') {
            const res = await this.execStage(project, 'S6', options);
            const applied = this.applyResults(project, runState, [res]);
            project = applied.project;
            runState = applied.runState;
            await this.persist(project, runState);
            continue;
          }
          return { project, runState, stoppedReason: 'completed_target' };
        }

        const now = new Date().toISOString();
        for (const s of runnable) runState = startStage(runState, s, now);
        project = { ...project, steps: runState.steps };
        await this.persist(project, runState);

        const results = await Promise.all(
          runnable.map(async (stage): Promise<StageOutcome> => {
            try {
              return await this.execStage(project, stage, options);
            } catch (err) {
              const message = err instanceof Error ? err.message : String(err);
              await this.store.appendEventLog(project.id, {
                timestamp: new Date().toISOString(),
                level: 'error',
                stage,
                message,
              });
              return { stage, status: 'failed', errorMessage: message };
            }
          }),
        );

        const applied = this.applyResults(project, runState, results);
        project = applied.project;
        runState = applied.runState;
        await this.persist(project, runState);

        if (
          options.stopAfterStage &&
          runState.steps[options.stopAfterStage].status === 'succeeded'
        ) {
          return { project, runState, stoppedReason: 'completed_target' };
        }
      }
    });
  }

  private applyResults(
    project: Project,
    runState: PipelineRunState,
    results: StageOutcome[],
  ): { project: Project; runState: PipelineRunState } {
    let nextProj = project;
    let nextState = runState;
    for (const res of results) {
      const ts = new Date().toISOString();
      if (res.patch) {
        const patch = { ...res.patch };
        if (patch.audioTracks) {
          const map = new Map<string, AudioTrack>();
          for (const t of nextProj.audioTracks) map.set(t.id, t);
          for (const t of patch.audioTracks) map.set(t.id, t);
          patch.audioTracks = [...map.values()];
        }
        if (patch.renderJob && nextProj.renderJob) {
          patch.renderJob = {
            ...nextProj.renderJob,
            ...patch.renderJob,
            outputMp4Path: patch.renderJob.outputMp4Path ?? nextProj.renderJob.outputMp4Path,
            captionedMp4Path:
              patch.renderJob.captionedMp4Path ?? nextProj.renderJob.captionedMp4Path,
            srtPath: patch.renderJob.srtPath ?? nextProj.renderJob.srtPath,
            thumbnailPath: patch.renderJob.thumbnailPath ?? nextProj.renderJob.thumbnailPath,
          };
        }
        nextProj = { ...nextProj, ...patch };
      }
      if (res.status === 'succeeded') nextState = completeStage(nextState, res.stage, ts);
      else if (res.status === 'skipped') nextState = skipStage(nextState, res.stage, ts);
      else if (res.status === 'awaiting_approval')
        nextState = pauseForGate(nextState, res.stage, res.gate ?? 'G1');
      else nextState = failStage(nextState, res.stage, res.errorMessage ?? 'Stage failed');
    }
    return {
      project: { ...nextProj, updatedAt: new Date().toISOString(), steps: nextState.steps },
      runState: nextState,
    };
  }

  private async persist(project: Project, runState: PipelineRunState): Promise<void> {
    await this.store.saveProjectJson(project.id, project);
    this.onStateChange?.(project, runState);
  }

  private async reconcile(project: Project, state: PipelineRunState): Promise<PipelineRunState> {
    const exp: DiskArtifactExpectation[] = [
      ...project.references.map((r) => ({
        stage: 'S3' as const,
        path: r.path,
        expectedSha256: r.sha256,
      })),
      ...project.keyframes.map((k) => ({
        stage: 'S4' as const,
        path: k.path,
        expectedSha256: k.sha256,
      })),
      ...project.clips.map((c) => ({
        stage: 'S6' as const,
        path: c.path,
        expectedSha256: c.sha256,
      })),
      ...project.audioTracks.map((t) => ({
        stage: (t.kind === 'narration'
          ? 'S5'
          : t.kind === 'music'
            ? 'S7'
            : 'S8') as PipelineStageId,
        path: t.path,
        expectedSha256: t.sha256,
      })),
    ];
    const hashes = new Map<string, string>();
    for (const e of exp) {
      if (await this.store.backend.exists(e.path)) {
        hashes.set(e.path, await this.store.backend.sha256(e.path));
      }
    }
    return reconcileWithDisk(resumePipeline(state), exp, hashes, new Date().toISOString())
      .nextState;
  }

  private async execStage(
    p: Project,
    stage: PipelineStageId,
    opts: RunOptions,
  ): Promise<StageOutcome> {
    const sig = opts.signal;
    switch (stage) {
      case 'S0': {
        const res = await runPromptGuard(p.input.prompt, this.providers.text, sig);
        return res.allowed
          ? { stage, status: 'succeeded' }
          : { stage, status: 'failed', errorMessage: res.reason ?? 'Blocked by PromptGuard.' };
      }
      case 'S1': {
        const beatCount = Math.max(
          1,
          Math.round(p.input.targetDurationSeconds / p.input.clipLengthSeconds),
        );
        const prompt = `EPISODE_PLAN_JSON BEAT_COUNT=${beatCount} CLIP_LENGTH=${p.input.clipLengthSeconds}\nLanguage: ${p.input.language}\nVisual prompts in English.\nStory: ${p.input.prompt}`;
        let lastErr = 'Invalid episode plan.';
        for (let i = 0; i < 2; i += 1) {
          try {
            const res = await this.providers.text.generateStructured(
              { prompt, responseMimeType: 'application/json' },
              (raw) => EpisodePlanSchema.parse(raw),
              sig,
            );
            return !p.input.draftMode && !opts.directorsPassApproved
              ? { stage, status: 'awaiting_approval', gate: 'G2', patch: { beats: res.data.beats } }
              : { stage, status: 'succeeded', patch: { beats: res.data.beats } };
          } catch (e) {
            lastErr = e instanceof Error ? e.message : String(e);
          }
        }
        return { stage, status: 'failed', errorMessage: lastErr };
      }
      case 'S2': {
        const gate = estimateProductionCost({
          beatCount: p.beats.length,
          clipLengthSeconds: p.input.clipLengthSeconds,
          isDraft: p.input.draftMode,
          newReferenceCount: p.characters.length,
          includeSetImage: true,
          includeThumbnail: true,
          includeMusic: true,
          sfxCount: p.beats.filter((b) => b.sfxCue !== null).length,
          estimatedNarrationChars: p.beats.reduce((s, b) => s + b.narrationText.length, 0),
          narratorEngine: p.input.narratorEngine,
          unitPrices: this.unitPrices,
          budgetCapUsd: this.budgetCapUsd,
        });
        return gate.requiresConfirmation && !opts.budgetApproved
          ? {
              stage,
              status: 'awaiting_approval',
              gate: 'BUDGET',
              patch: { costEstimate: gate.estimate },
            }
          : { stage, status: 'succeeded', patch: { costEstimate: gate.estimate } };
      }
      case 'S3': {
        const references: ReferenceAsset[] = [];
        for (const c of p.characters) {
          if (await this.store.getCastReference(c.id)) {
            const cp = await this.store.copyCastReferenceToProject(c.id, p.id);
            references.push({
              id: `ref-${c.id}`,
              kind: 'character',
              characterId: c.id,
              path: cp.projectRefPath,
              sha256: cp.sha256,
              width: 1024,
              height: 1024,
              fromCastLibrary: true,
            });
            continue;
          }
          let img = await this.providers.image.generateImage(
            { prompt: `Canonical reference for ${c.token}: ${c.description}`, aspectRatio: '16:9' },
            sig,
          );
          const qa = await runImageQa(this.providers.vision, img.bytes, [], [c.token], {
            stage,
            assetId: `ref-${c.id}`,
            signal: sig,
          });
          if (qa.check.status === 'fail') {
            img = await this.providers.image.generateImage(
              {
                prompt: `Canonical reference for ${c.token}: ${c.description} (zero text)`,
                aspectRatio: '16:9',
              },
              sig,
            );
          }
          const path = projectFilePath(p.id, 'references', `${c.id}.png`);
          await this.store.backend.writeBytes(path, img.bytes);
          references.push({
            id: `ref-${c.id}`,
            kind: 'character',
            characterId: c.id,
            path,
            sha256: await sha256Hex(img.bytes),
            width: img.width,
            height: img.height,
            fromCastLibrary: false,
          });
        }
        const setImg = await this.providers.image.generateImage(
          {
            prompt: `Storybook forest grove set for "${p.input.title}", zero text`,
            aspectRatio: p.input.aspectRatio,
          },
          sig,
        );
        const setPath = projectFilePath(p.id, 'references', 'set-main.png');
        await this.store.backend.writeBytes(setPath, setImg.bytes);
        references.push({
          id: 'ref-set-main',
          kind: 'set',
          characterId: null,
          path: setPath,
          sha256: await sha256Hex(setImg.bytes),
          width: setImg.width,
          height: setImg.height,
          fromCastLibrary: false,
        });
        return { stage, status: 'succeeded', patch: { references } };
      }
      case 'S4': {
        const refInputs: ReferenceImageInput[] = [];
        for (const r of p.references) {
          if (await this.store.backend.exists(r.path)) {
            refInputs.push({
              label: r.characterId ?? r.id,
              bytes: await this.store.backend.readBytes(r.path),
              mimeType: 'image/png',
            });
          }
        }
        const keyframes: Keyframe[] = [];
        for (const b of p.beats) {
          let attempts = 1;
          let img = await this.providers.image.generateImage(
            { prompt: b.visualPromptEn, aspectRatio: p.input.aspectRatio, references: refInputs },
            sig,
          );
          const qa = await runImageQa(
            this.providers.vision,
            img.bytes,
            refInputs.map((r) => r.bytes),
            b.characterIds,
            { stage, assetId: b.id, signal: sig },
          );
          if (qa.check.status === 'fail') {
            attempts = 2;
            img = await this.providers.image.generateImage(
              {
                prompt: `${b.visualPromptEn} (match references, zero text)`,
                aspectRatio: p.input.aspectRatio,
                references: refInputs,
              },
              sig,
            );
          }
          const path = projectFilePath(p.id, 'keyframes', `${b.id}.png`);
          await this.store.backend.writeBytes(path, img.bytes);
          keyframes.push({
            beatId: b.id,
            path,
            sha256: await sha256Hex(img.bytes),
            width: img.width,
            height: img.height,
            approved: !p.input.requireKeyframeApprovalG1 || Boolean(opts.keyframesApproved),
            attempts,
          });
        }
        return p.input.requireKeyframeApprovalG1 && !opts.keyframesApproved
          ? { stage, status: 'awaiting_approval', gate: 'G1', patch: { keyframes } }
          : { stage, status: 'succeeded', patch: { keyframes } };
      }
      case 'S5': {
        const tracks: AudioTrack[] = [];
        const voiceId = p.input.narratorVoiceId || 'mock-voice-warm-narrator';
        for (const b of p.beats) {
          let tts = await this.providers.audio.generateTts(
            { text: b.narrationText, voiceId, language: p.input.language },
            sig,
          );
          const fit = await fitNarrationToBeat({
            narrationText: b.narrationText,
            measuredDurationSeconds: tts.durationSeconds,
            clipLengthSeconds: p.input.clipLengthSeconds,
            rewriteShorter: async (txt) => {
              const shorter = txt.split(' ').slice(0, 8).join(' ');
              tts = await this.providers.audio.generateTts(
                { text: shorter, voiceId, language: p.input.language },
                sig,
              );
              return { narrationText: shorter, measuredDurationSeconds: tts.durationSeconds };
            },
          });
          const path = projectFilePath(
            p.id,
            'audio',
            `narration-${b.id}.${tts.mimeType === 'audio/wav' ? 'wav' : 'mp3'}`,
          );
          await this.store.backend.writeBytes(path, tts.bytes);
          tracks.push({
            id: `narration-${b.id}`,
            kind: 'narration',
            beatId: b.id,
            path,
            sha256: await sha256Hex(tts.bytes),
            durationSeconds: fit.effectiveDurationSeconds,
            speedFactor: fit.speedFactor,
            timestamps: tts.characterTimestamps,
          });
        }
        return { stage, status: 'succeeded', patch: { audioTracks: tracks } };
      }
      case 'S6': {
        const clips: Clip[] = [];
        let cur = p;
        for (const b of cur.beats) {
          const existing = cur.clips.find((c) => c.beatId === b.id);
          if (
            existing &&
            (await this.store.backend.exists(existing.path)) &&
            (await this.store.backend.sha256(existing.path)) === existing.sha256
          ) {
            clips.push(existing);
            continue;
          }
          const kf = cur.keyframes.find((k) => k.beatId === b.id);
          if (!kf) throw new Error(`Missing keyframe for beat ${b.id}`);
          const clip = await this.genClip(
            cur,
            b.id,
            b.motionPromptEn,
            await this.store.backend.readBytes(kf.path),
            1,
            sig,
            cur.steps.S6?.activeJobIds[b.id],
          );
          clips.push(clip);
          cur = { ...cur, clips };
        }
        return { stage, status: 'succeeded', patch: { clips } };
      }
      case 'S7': {
        const music = await this.providers.audio.generateMusic(
          {
            prompt: `Gentle acoustic storybook music for "${p.input.title}"`,
            durationSeconds: p.input.targetDurationSeconds,
          },
          sig,
        );
        if (music.skipped) return { stage, status: 'skipped' };
        const path = projectFilePath(
          p.id,
          'music',
          `bgm.${music.mimeType === 'audio/wav' ? 'wav' : 'mp3'}`,
        );
        await this.store.backend.writeBytes(path, music.bytes);
        return {
          stage,
          status: 'succeeded',
          patch: {
            audioTracks: [
              {
                id: 'music-bgm',
                kind: 'music',
                beatId: null,
                path,
                sha256: await sha256Hex(music.bytes),
                durationSeconds: music.durationSeconds,
              },
            ],
          },
        };
      }
      case 'S8': {
        const sfxTracks: AudioTrack[] = [];
        for (const b of p.beats) {
          if (!b.sfxCue) continue;
          const sfx = await this.providers.audio.generateSfx(
            { prompt: b.sfxCue, durationSeconds: 1.5 },
            sig,
          );
          const path = projectFilePath(
            p.id,
            'sfx',
            `sfx-${b.id}.${sfx.mimeType === 'audio/wav' ? 'wav' : 'mp3'}`,
          );
          await this.store.backend.writeBytes(path, sfx.bytes);
          sfxTracks.push({
            id: `sfx-${b.id}`,
            kind: 'sfx',
            beatId: b.id,
            path,
            sha256: await sha256Hex(sfx.bytes),
            durationSeconds: sfx.durationSeconds,
          });
        }
        return { stage, status: 'succeeded', patch: { audioTracks: sfxTracks } };
      }
      case 'S9': {
        const checks = [];
        const notes = [];
        const clips = [...p.clips];
        for (let i = 0; i < clips.length; i += 1) {
          const clip = clips[i];
          if (!clip) continue;
          const exists = await this.store.backend.exists(clip.path);
          const bytes = exists ? await this.store.backend.readBytes(clip.path) : undefined;
          const out = await runClipQa(
            this.providers.vision,
            clip.path,
            [],
            p.characters.map((c) => c.token),
            { fileExists: exists, clipBytes: bytes, blackFrameCount: 0, freezeFrameCount: 0 },
            { stage, assetId: clip.beatId, attempt: clip.attempts, signal: sig },
          );
          checks.push(...out.checks);
          notes.push(...out.rejectionNotes);
          if (out.overallStatus === 'fail' && clip.attempts < 2) {
            const kf = p.keyframes.find((k) => k.beatId === clip.beatId);
            if (kf && (await this.store.backend.exists(kf.path))) {
              clips[i] = await this.genClip(
                p,
                clip.beatId,
                'Very gentle slow push-in, calm stable ending pose.',
                await this.store.backend.readBytes(kf.path),
                2,
                sig,
              );
            }
          }
        }
        const report: QaReport = {
          stage,
          evaluatedAt: new Date().toISOString(),
          overallStatus: computeOverallQaStatus(checks),
          checks,
          rejectionNotes: notes,
        };
        await saveQaReports(this.store, p.id, report);
        return {
          stage,
          status: 'succeeded',
          patch: { clips, qaReports: [...p.qaReports, report] },
        };
      }
      case 'S10': {
        if (!this.assembler)
          return { stage, status: 'failed', errorMessage: 'No video assembler configured.' };
        const startedAt = new Date().toISOString();
        const narrations = p.beats
          .map((b, idx) => {
            const t = p.audioTracks.find((x) => x.kind === 'narration' && x.beatId === b.id);
            return t
              ? {
                  inputPath: t.path,
                  offsetSeconds: idx * p.input.clipLengthSeconds,
                  speedFactor: t.speedFactor,
                }
              : null;
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);
        const sfx = p.audioTracks
          .filter((t) => t.kind === 'sfx')
          .map((t) => ({
            inputPath: t.path,
            offsetSeconds:
              Math.max(
                0,
                p.beats.findIndex((b) => b.id === t.beatId),
              ) * p.input.clipLengthSeconds,
          }));
        const res = await this.assembler.assemble(this.store, {
          projectId: p.id,
          title: p.input.title,
          aspectRatio: p.input.aspectRatio,
          clipPaths: p.clips.map((c) => c.path),
          narrations,
          musicPath: p.audioTracks.find((t) => t.kind === 'music')?.path ?? null,
          sfx,
          burnCaptions: p.input.exportCaptionedMp4,
          srtPath: p.renderJob?.srtPath ?? null,
        });
        return {
          stage,
          status: 'succeeded',
          patch: {
            renderJob: {
              id: `render-${p.id}`,
              status: 'succeeded',
              outputMp4Path: res.finalMp4Path,
              captionedMp4Path: res.captionedMp4Path,
              srtPath: p.renderJob?.srtPath ?? null,
              thumbnailPath: p.renderJob?.thumbnailPath ?? null,
              progressPercent: 100,
              startedAt,
              completedAt: new Date().toISOString(),
              errorMessage: null,
            },
          },
        };
      }
      case 'S11': {
        const thumb = await this.providers.image.generateImage(
          {
            prompt: `Clean 3D storybook thumbnail for "${p.input.title}", zero text`,
            aspectRatio: p.input.aspectRatio,
          },
          sig,
        );
        const path = projectFilePath(p.id, 'thumbnails', 'thumbnail.png');
        await this.store.backend.writeBytes(path, thumb.bytes);
        return {
          stage,
          status: 'succeeded',
          patch: {
            renderJob: p.renderJob
              ? { ...p.renderJob, thumbnailPath: path }
              : {
                  id: `render-${p.id}`,
                  status: 'running',
                  outputMp4Path: null,
                  captionedMp4Path: null,
                  srtPath: null,
                  thumbnailPath: path,
                  progressPercent: 90,
                  startedAt: new Date().toISOString(),
                  completedAt: null,
                  errorMessage: null,
                },
          },
        };
      }
      case 'S12': {
        const srtText = buildSrtText(
          p.beats.map((b, idx) => {
            const t = p.audioTracks.find((x) => x.kind === 'narration' && x.beatId === b.id);
            return {
              beatId: b.id,
              text: b.narrationText,
              beatOffsetSeconds: idx * p.input.clipLengthSeconds,
              durationSeconds: t?.durationSeconds ?? p.input.clipLengthSeconds - 0.5,
              timestamps: t?.timestamps,
            };
          }),
        );
        const path = projectFilePath(p.id, 'captions', 'subtitles.srt');
        await this.store.backend.writeText(path, srtText);
        return {
          stage,
          status: 'succeeded',
          patch: {
            renderJob: p.renderJob
              ? { ...p.renderJob, srtPath: path }
              : {
                  id: `render-${p.id}`,
                  status: 'running',
                  outputMp4Path: null,
                  captionedMp4Path: null,
                  srtPath: path,
                  thumbnailPath: null,
                  progressPercent: 95,
                  startedAt: new Date().toISOString(),
                  completedAt: null,
                  errorMessage: null,
                },
          },
        };
      }
      case 'S13': {
        const checks: QaCheckResult[] = [];
        const mp4Path = p.renderJob?.outputMp4Path ?? null;
        if (mp4Path && (await this.store.backend.exists(mp4Path))) {
          const probed = probeMp4(await this.store.backend.readBytes(mp4Path));
          checks.push({
            id: 's13-mp4-container',
            name: 'Final MP4 Container & Stream Probe',
            status: probed.valid ? 'pass' : 'fail',
            message: probed.valid
              ? `Valid MP4 (${probed.width ?? '?'}x${probed.height ?? '?'}, ${probed.codec ?? 'unknown'}).`
              : 'Invalid MP4.',
          });
        } else {
          checks.push({
            id: 's13-mp4-container',
            name: 'Final MP4 Container & Stream Probe',
            status: 'fail',
            message: 'Final MP4 missing.',
          });
        }
        const thumbPath = p.renderJob?.thumbnailPath ?? null;
        if (thumbPath && (await this.store.backend.exists(thumbPath))) {
          const qa = await runImageQa(
            this.providers.vision,
            await this.store.backend.readBytes(thumbPath),
            [],
            p.characters.map((c) => c.token),
            { stage, assetId: 'thumbnail', signal: sig },
          );
          checks.push(qa.check);
        }
        const licenseGate = checkS13LicenseGate(
          this.importedAssets,
          generateCreditsTxt(this.importedAssets),
        );
        checks.push({
          id: 's13-license-gate',
          name: 'Third-Party Asset License & Credits Gate',
          status: licenseGate.passed ? 'pass' : 'fail',
          message: licenseGate.passed
            ? `License gate passed (${this.importedAssets.length} assets).`
            : licenseGate.blockingIssues.join(' '),
        });
        const report: QaReport = {
          stage,
          evaluatedAt: new Date().toISOString(),
          overallStatus: computeOverallQaStatus(checks),
          checks,
          rejectionNotes: [],
        };
        await saveQaReports(this.store, p.id, report);
        return licenseGate.passed
          ? { stage, status: 'succeeded', patch: { qaReports: [...p.qaReports, report] } }
          : {
              stage,
              status: 'failed',
              errorMessage: `S13 License Gate failed: ${licenseGate.blockingIssues.join(' ')}`,
              patch: { qaReports: [...p.qaReports, report] },
            };
      }
      case 'S14': {
        const now = new Date().toISOString();
        const entries: ManifestEntry[] = [...p.manifest];
        const promptHash = await sha256Hex(new TextEncoder().encode(p.input.prompt));
        for (const fp of [
          p.renderJob?.outputMp4Path,
          p.renderJob?.srtPath,
          p.renderJob?.thumbnailPath,
        ]) {
          if (!fp || !(await this.store.backend.exists(fp))) continue;
          const bytes = await this.store.backend.readBytes(fp);
          entries.push({
            path: fp,
            sha256: await sha256Hex(bytes),
            bytes: bytes.byteLength,
            provider: this.providers.text.isMock ? 'mock' : 'gemini',
            model: this.providers.text.isMock ? 'mock-pipeline-v1' : 'grovestudio-pipeline',
            requestOrJobId: p.renderJob?.id ?? null,
            prompt: p.input.prompt,
            promptHash,
            parameters: { aspectRatio: p.input.aspectRatio, draftMode: p.input.draftMode },
            timestamp: now,
            costUnits: 0,
            licenseNote: 'Generated in GroveStudio AI local workspace.',
            synthIdNote: null,
            providerPlanTier: this.providers.text.isMock ? 'unknown' : 'paid',
            declaredAt: now,
            isBetaOrPreview: false,
          });
        }
        await this.store.backend.writeText(
          projectFilePath(p.id, 'exports', 'manifest.json'),
          `${JSON.stringify({ projectId: p.id, finalizedAt: now, entries }, null, 2)}\n`,
        );
        await this.store.appendEventLog(p.id, {
          timestamp: now,
          level: 'info',
          stage: 'S14',
          message: `Finalized with ${entries.length} manifest entries.`,
        });
        return { stage, status: 'succeeded', patch: { manifest: entries } };
      }
    }
  }

  private async genClip(
    p: Project,
    beatId: string,
    motionPrompt: string,
    kfBytes: Uint8Array,
    attempt: number,
    sig?: AbortSignal,
    existingJobId?: string,
  ): Promise<Clip> {
    let jobId = existingJobId;
    if (!jobId) {
      const sub = await this.providers.video.submitImageToVideo(
        {
          prompt: motionPrompt,
          keyframeBytes: kfBytes,
          keyframeMimeType: 'image/png',
          aspectRatio: p.input.aspectRatio,
          durationSeconds: p.input.clipLengthSeconds,
        },
        sig,
      );
      jobId = sub.jobId;
      const next = recordDispatchedJob(
        { control: 'running', steps: normSteps(p.steps) },
        'S6',
        beatId,
        jobId,
      );
      await this.store.saveProjectJson(p.id, {
        ...p,
        updatedAt: new Date().toISOString(),
        steps: next.steps,
      });
    }

    let downloadUrl: string | undefined;
    for (let i = 0; i < 60; i += 1) {
      const poll = await this.providers.video.pollVideoJob(jobId, sig);
      if (poll.status === 'succeeded') {
        downloadUrl = poll.downloadUrl;
        break;
      }
      if (poll.status === 'failed' || poll.status === 'cancelled') {
        if (attempt === 1 && !existingJobId) {
          return this.genClip(
            p,
            beatId,
            'Very gentle slow push-in, calm stable ending pose.',
            kfBytes,
            2,
            sig,
          );
        }
        throw new Error(poll.errorMessage ?? `Video job ${jobId} ${poll.status}`);
      }
      await new Promise((r) => setTimeout(r, this.pollMs));
    }

    const dl = await this.providers.video.downloadVideo(jobId, downloadUrl, sig);
    const path = projectFilePath(p.id, 'clips', `clip-${beatId}.mp4`);
    await this.store.backend.writeBytes(path, dl.bytes);
    return {
      beatId,
      path,
      sha256: await sha256Hex(dl.bytes),
      providerJobId: jobId,
      durationSeconds: dl.durationSeconds,
      width: dl.width,
      height: dl.height,
      fps: 30,
      attempts: attempt,
    };
  }
}
