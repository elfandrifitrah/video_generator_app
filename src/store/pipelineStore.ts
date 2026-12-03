import { create } from 'zustand';
import { PipelineOrchestrator, type VideoAssemblerLike } from '../pipeline/orchestrator.js';
import { createInitialSteps, type PipelineRunState } from '../pipeline/stateMachine.js';
import { evaluateVarietyGuard } from '../pipeline/varietyGuard.js';
import { createMockProviderBundle } from '../providers/mockProvider.js';
import {
  CURRENT_SCHEMA_VERSION,
  type Beat,
  type EpisodeInput,
  type HumanContributionLog,
  type PipelineStageId,
  type Project,
  type VarietyReport,
} from '../schemas/index.js';
import { projectFilePath } from '../storage/index.js';
import { useSettingsStore } from './settingsStore.js';
import { useWorkspaceStore } from './workspaceStore.js';

export interface PipelineStoreState {
  isRunning: boolean;
  ffmpegProgressPercent: number;
  runState: PipelineRunState | null;
  lastError: string | null;
  activeOrchestrator: PipelineOrchestrator | null;

  createProject: (input: EpisodeInput) => Promise<Project>;
  startRun: (
    projectId: string,
    opts?: {
      stopAfterStage?: PipelineStageId;
      budgetApproved?: boolean;
      keyframesApproved?: boolean;
      assembler?: VideoAssemblerLike;
    },
  ) => Promise<Project | null>;
  pauseRun: () => void;
  cancelRun: () => void;
  approveGate: (projectId: string, stage: PipelineStageId) => Promise<void>;
  approveDirectorsPass: (
    projectId: string,
    payload: {
      userPremise: string;
      updatedBeats: Beat[];
      edits: HumanContributionLog['edits'];
    },
  ) => Promise<void>;
  runVarietyGuard: (projectId: string, overrideReason?: string) => Promise<VarietyReport | null>;
  retryFailed: (projectId: string) => Promise<void>;
  resolveUncertain: (
    projectId: string,
    stage: PipelineStageId,
    action: 'retry' | 'skip',
  ) => Promise<void>;
  createVerticalTeaser: (
    sourceProjectId: string,
    selectedBeatIds: readonly string[],
    targetDurationSeconds?: number,
  ) => Promise<Project | null>;
  setFfmpegProgress: (percent: number) => void;
}

export const usePipelineStore = create<PipelineStoreState>((set, get) => ({
  isRunning: false,
  ffmpegProgressPercent: 0,
  runState: null,
  lastError: null,
  activeOrchestrator: null,

  createProject: async (input) => {
    const workspace = useWorkspaceStore.getState();
    const now = new Date().toISOString();
    const id = `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const project: Project = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id,
      createdAt: now,
      updatedAt: now,
      input,
      characters: [...workspace.castLibrary],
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

    await workspace.projectStore.scaffoldProject(id);
    await workspace.projectStore.saveProjectJson(id, project);
    workspace.upsertProject(project);
    return project;
  },

  startRun: async (projectId, opts) => {
    const workspace = useWorkspaceStore.getState();
    const settings = useSettingsStore.getState();
    const project = workspace.projects.find((p) => p.id === projectId);
    if (!project) {
      set({ lastError: `Project ${projectId} not found.` });
      return null;
    }

    const providers = createMockProviderBundle();
    const orchestrator = new PipelineOrchestrator({
      projectStore: workspace.projectStore,
      providers,
      assembler: opts?.assembler,
      unitPrices: settings.unitPrices,
      budgetCapUsd: settings.budgetCapUsd,
      onStateChange: (updatedProject, runState) => {
        useWorkspaceStore.getState().upsertProject(updatedProject);
        set({
          runState,
          ffmpegProgressPercent:
            updatedProject.renderJob?.progressPercent ?? get().ffmpegProgressPercent,
        });
      },
    });

    set({
      isRunning: true,
      lastError: null,
      activeOrchestrator: orchestrator,
    });

    try {
      const result = await orchestrator.run(project, {
        stopAfterStage: opts?.stopAfterStage ?? 'S14',
        budgetApproved: opts?.budgetApproved,
        keyframesApproved: opts?.keyframesApproved,
      });
      useWorkspaceStore.getState().upsertProject(result.project);
      await useWorkspaceStore.getState().refreshLogs(projectId);
      set({
        isRunning: false,
        runState: result.runState,
        activeOrchestrator: null,
      });
      return result.project;
    } catch (err) {
      set({
        isRunning: false,
        lastError: err instanceof Error ? err.message : 'Pipeline run failed.',
        activeOrchestrator: null,
      });
      return null;
    }
  },

  pauseRun: () => {
    get().activeOrchestrator?.requestPause();
  },

  cancelRun: () => {
    get().activeOrchestrator?.requestCancel();
  },

  approveGate: async (projectId, stage) => {
    const workspace = useWorkspaceStore.getState();
    const project = workspace.projects.find((p) => p.id === projectId);
    if (!project) return;
    const providers = createMockProviderBundle();
    const orchestrator = new PipelineOrchestrator({
      projectStore: workspace.projectStore,
      providers,
    });
    const updated = await orchestrator.approvePendingGate(project, stage);
    workspace.upsertProject(updated);
  },

  approveDirectorsPass: async (projectId, payload) => {
    const workspace = useWorkspaceStore.getState();
    const project = workspace.projects.find((p) => p.id === projectId);
    if (!project) return;
    const now = new Date().toISOString();
    const humanContribution = {
      projectId,
      userPremise: payload.userPremise,
      directorsPassApproved: true,
      approvedAt: now,
      edits: payload.edits,
    };

    const humanPath = projectFilePath(projectId, 'human-contribution.json');
    await workspace.projectStore.backend.writeText(
      humanPath,
      `${JSON.stringify(humanContribution, null, 2)}\n`,
    );

    const providers = createMockProviderBundle();
    const orchestrator = new PipelineOrchestrator({
      projectStore: workspace.projectStore,
      providers,
    });
    const gateApproved = await orchestrator.approvePendingGate(
      {
        ...project,
        beats: payload.updatedBeats,
        humanContribution,
      },
      'S1',
    );
    workspace.upsertProject(gateApproved);
  },

  runVarietyGuard: async (projectId, overrideReason) => {
    const workspace = useWorkspaceStore.getState();
    const project = workspace.projects.find((p) => p.id === projectId);
    if (!project) return null;

    const priorProjects = workspace.projects.filter((p) => p.id !== projectId);
    const report = evaluateVarietyGuard(project, priorProjects, {
      isDraft: project.input.draftMode,
      overrideReason: overrideReason ?? null,
    });

    const updated: Project = {
      ...project,
      updatedAt: new Date().toISOString(),
      varietyReport: report,
    };
    await workspace.projectStore.saveProjectJson(projectId, updated);
    workspace.upsertProject(updated);
    return report;
  },

  retryFailed: async (projectId) => {
    const workspace = useWorkspaceStore.getState();
    const project = workspace.projects.find((p) => p.id === projectId);
    if (!project) return;
    const providers = createMockProviderBundle();
    const orchestrator = new PipelineOrchestrator({
      projectStore: workspace.projectStore,
      providers,
    });
    const updated = await orchestrator.retryFailed(project);
    workspace.upsertProject(updated);
  },

  resolveUncertain: async (projectId, stage, action) => {
    const workspace = useWorkspaceStore.getState();
    const project = workspace.projects.find((p) => p.id === projectId);
    if (!project) return;
    const currentStep = project.steps[stage];
    if (!currentStep) return;

    const updated: Project = {
      ...project,
      updatedAt: new Date().toISOString(),
      steps: {
        ...project.steps,
        [stage]: {
          ...currentStep,
          status: action === 'retry' ? 'queued' : 'skipped',
          uncertainItems: [],
        },
      },
    };
    await workspace.projectStore.saveProjectJson(projectId, updated);
    workspace.upsertProject(updated);
  },

  createVerticalTeaser: async (sourceProjectId, selectedBeatIds, targetDurationSeconds = 30) => {
    const workspace = useWorkspaceStore.getState();
    const source = workspace.projects.find((p) => p.id === sourceProjectId);
    if (!source) return null;

    const chosenBeats = source.beats.filter((b) => selectedBeatIds.includes(b.id));
    const teaserInput: EpisodeInput = {
      ...source.input,
      title: `${source.input.title} (9:16 Teaser)`,
      platformPreset: 'youtube-shorts-9x16',
      aspectRatio: '9:16',
      targetDurationSeconds,
      sourceProjectId: source.id,
    };

    const teaser = await get().createProject(teaserInput);
    const updated: Project = {
      ...teaser,
      beats: chosenBeats.map((b, idx) => ({ ...b, index: idx })),
      references: [...source.references],
    };
    await workspace.projectStore.saveProjectJson(updated.id, updated);
    workspace.upsertProject(updated);
    return updated;
  },

  setFfmpegProgress: (percent) =>
    set({ ffmpegProgressPercent: Math.max(0, Math.min(100, percent)) }),
}));
