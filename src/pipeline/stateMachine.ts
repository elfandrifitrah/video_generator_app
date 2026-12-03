import type { PipelineStageId, PipelineStep } from '../schemas/index.js';

export const PIPELINE_STAGES: readonly PipelineStageId[] = [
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
] as const;

export const STAGE_DEPENDENCIES: Record<PipelineStageId, readonly PipelineStageId[]> = {
  S0: [],
  S1: ['S0'],
  S2: ['S1'],
  S3: ['S2'],
  S4: ['S3'],
  S5: ['S4'],
  S6: ['S4'],
  S7: ['S4'],
  S8: ['S4'],
  S9: ['S5', 'S6', 'S7', 'S8'],
  S10: ['S9'],
  S11: ['S10'],
  S12: ['S5', 'S10'],
  S13: ['S10', 'S11', 'S12'],
  S14: ['S13'],
};

export type PipelineControlState = 'idle' | 'running' | 'paused' | 'cancelled' | 'completed';

export type ApprovalGateId = 'G1' | 'G2' | 'BUDGET';

export interface PipelineRunState {
  control: PipelineControlState;
  steps: Record<PipelineStageId, PipelineStep>;
}

export interface DiskArtifactExpectation {
  stage: PipelineStageId;
  path: string;
  expectedSha256: string;
}

export type RecoveryAction =
  | { kind: 'already_succeeded'; stage: PipelineStageId }
  | { kind: 'reconciled_from_disk'; stage: PipelineStageId; matchedPaths: string[] }
  | { kind: 'poll_inflight_job'; stage: PipelineStageId; itemKey: string; jobId: string }
  | { kind: 'require_user_decision'; stage: PipelineStageId; uncertainItems: string[] }
  | {
      kind: 'needs_requeue_missing_artifact';
      stage: PipelineStageId;
      missingOrMismatchedPaths: string[];
    };

export interface ReconciliationResult {
  nextState: PipelineRunState;
  actions: RecoveryAction[];
}

export function createInitialSteps(): Record<PipelineStageId, PipelineStep> {
  const entries = PIPELINE_STAGES.map((stage): [PipelineStageId, PipelineStep] => [
    stage,
    {
      stage,
      status: 'queued',
      attempts: 0,
      startedAt: null,
      completedAt: null,
      errorMessage: null,
      activeJobIds: {},
      uncertainItems: [],
    },
  ]);
  return Object.fromEntries(entries) as Record<PipelineStageId, PipelineStep>;
}

export function createInitialPipelineState(): PipelineRunState {
  return {
    control: 'idle',
    steps: createInitialSteps(),
  };
}

function updateStep(
  state: PipelineRunState,
  stage: PipelineStageId,
  patch: Partial<PipelineStep>,
  control?: PipelineControlState,
): PipelineRunState {
  const current = state.steps[stage];
  return {
    control: control ?? state.control,
    steps: {
      ...state.steps,
      [stage]: {
        ...current,
        ...patch,
      },
    },
  };
}

export function isStageTerminalSuccess(step: PipelineStep): boolean {
  return step.status === 'succeeded' || step.status === 'skipped';
}

export function isPipelineComplete(state: PipelineRunState): boolean {
  return PIPELINE_STAGES.every((stage) => isStageTerminalSuccess(state.steps[stage]));
}

/**
 * Returns all stages that are currently eligible to run in parallel.
 * Respects DAG dependencies and Pause/Cancel control states.
 */
export function getRunnableStages(state: PipelineRunState): PipelineStageId[] {
  if (state.control === 'paused' || state.control === 'cancelled') {
    return [];
  }

  return PIPELINE_STAGES.filter((stage) => {
    const step = state.steps[stage];
    if (step.status !== 'queued') {
      return false;
    }
    return STAGE_DEPENDENCIES[stage].every((dep) => isStageTerminalSuccess(state.steps[dep]));
  });
}

export function startStage(
  state: PipelineRunState,
  stage: PipelineStageId,
  nowIso: string,
): PipelineRunState {
  const step = state.steps[stage];
  if (step.status !== 'queued') {
    throw new Error(`Cannot start stage ${stage} from status "${step.status}".`);
  }
  return updateStep(
    state,
    stage,
    {
      status: 'running',
      attempts: step.attempts + 1,
      startedAt: nowIso,
      completedAt: null,
      errorMessage: null,
    },
    'running',
  );
}

export function recordDispatchedJob(
  state: PipelineRunState,
  stage: PipelineStageId,
  itemKey: string,
  jobId: string,
): PipelineRunState {
  const step = state.steps[stage];
  return updateStep(state, stage, {
    activeJobIds: {
      ...step.activeJobIds,
      [itemKey]: jobId,
    },
    uncertainItems: step.uncertainItems.filter((item) => item !== itemKey),
  });
}

/**
 * Marks an item whose provider request was dispatched without a persisted jobId.
 * Transitions the stage to `uncertain` so the user must explicitly decide before any resubmit.
 */
export function markDispatchedWithoutJobId(
  state: PipelineRunState,
  stage: PipelineStageId,
  itemKey: string,
): PipelineRunState {
  const step = state.steps[stage];
  const nextUncertain = step.uncertainItems.includes(itemKey)
    ? step.uncertainItems
    : [...step.uncertainItems, itemKey];

  return updateStep(state, stage, {
    status: 'uncertain',
    uncertainItems: nextUncertain,
  });
}

export type UncertainResolution = 'resubmit' | 'mark_succeeded' | 'skip';

export function resolveUncertainItem(
  state: PipelineRunState,
  stage: PipelineStageId,
  itemKey: string,
  resolution: UncertainResolution,
  nowIso?: string,
): PipelineRunState {
  const step = state.steps[stage];
  const remaining = step.uncertainItems.filter((item) => item !== itemKey);

  if (remaining.length > 0) {
    return updateStep(state, stage, {
      status: 'uncertain',
      uncertainItems: remaining,
    });
  }

  if (resolution === 'mark_succeeded') {
    const next = updateStep(state, stage, {
      status: 'succeeded',
      uncertainItems: [],
      completedAt: nowIso ?? new Date().toISOString(),
    });
    return isPipelineComplete(next) ? { ...next, control: 'completed' } : next;
  }

  if (resolution === 'skip') {
    const next = updateStep(state, stage, {
      status: 'skipped',
      uncertainItems: [],
      completedAt: nowIso ?? new Date().toISOString(),
    });
    return isPipelineComplete(next) ? { ...next, control: 'completed' } : next;
  }

  return updateStep(state, stage, {
    status: 'queued',
    uncertainItems: [],
    errorMessage: null,
  });
}

export function pauseForGate(
  state: PipelineRunState,
  stage: PipelineStageId,
  gate: ApprovalGateId,
): PipelineRunState {
  const step = state.steps[stage];
  if (step.status !== 'running' && step.status !== 'queued') {
    throw new Error(`Cannot pause stage ${stage} for gate ${gate} from status "${step.status}".`);
  }
  return updateStep(state, stage, {
    status: 'awaiting_approval',
  });
}

export function approveGate(
  state: PipelineRunState,
  stage: PipelineStageId,
  nowIso: string,
): PipelineRunState {
  const step = state.steps[stage];
  if (step.status !== 'awaiting_approval') {
    throw new Error(`Cannot approve gate on stage ${stage} from status "${step.status}".`);
  }
  const next = updateStep(state, stage, {
    status: 'succeeded',
    completedAt: nowIso,
    errorMessage: null,
  });
  return isPipelineComplete(next) ? { ...next, control: 'completed' } : next;
}

export function completeStage(
  state: PipelineRunState,
  stage: PipelineStageId,
  nowIso: string,
): PipelineRunState {
  const next = updateStep(state, stage, {
    status: 'succeeded',
    completedAt: nowIso,
    errorMessage: null,
    activeJobIds: {},
    uncertainItems: [],
  });
  return isPipelineComplete(next) ? { ...next, control: 'completed' } : next;
}

export function skipStage(
  state: PipelineRunState,
  stage: PipelineStageId,
  nowIso: string,
): PipelineRunState {
  const next = updateStep(state, stage, {
    status: 'skipped',
    completedAt: nowIso,
    errorMessage: null,
    activeJobIds: {},
    uncertainItems: [],
  });
  return isPipelineComplete(next) ? { ...next, control: 'completed' } : next;
}

export function failStage(
  state: PipelineRunState,
  stage: PipelineStageId,
  errorMessage: string,
): PipelineRunState {
  return updateStep(state, stage, {
    status: 'failed',
    errorMessage,
  });
}

export function pausePipeline(state: PipelineRunState): PipelineRunState {
  if (state.control === 'cancelled' || state.control === 'completed') {
    return state;
  }
  return {
    ...state,
    control: 'paused',
  };
}

export function resumePipeline(state: PipelineRunState): PipelineRunState {
  if (state.control === 'cancelled' || state.control === 'completed') {
    return state;
  }
  return {
    ...state,
    control: 'running',
  };
}

export function cancelPipeline(state: PipelineRunState): PipelineRunState {
  const nextSteps = { ...state.steps };
  for (const stage of PIPELINE_STAGES) {
    const step = nextSteps[stage];
    if (
      step.status === 'queued' ||
      step.status === 'running' ||
      step.status === 'awaiting_approval'
    ) {
      nextSteps[stage] = {
        ...step,
        status: 'cancelled',
      };
    }
  }
  return {
    control: 'cancelled',
    steps: nextSteps,
  };
}

/**
 * Resets failed or cancelled stages back to queued while preserving succeeded, skipped,
 * and uncertain stages.
 */
export function retryFailedStages(state: PipelineRunState): PipelineRunState {
  const nextSteps = { ...state.steps };
  for (const stage of PIPELINE_STAGES) {
    const step = nextSteps[stage];
    if (step.status === 'failed' || step.status === 'cancelled') {
      nextSteps[stage] = {
        ...step,
        status: 'queued',
        errorMessage: null,
      };
    }
  }
  return {
    control: 'running',
    steps: nextSteps,
  };
}

/**
 * Reconciles persisted pipeline state with actual files on disk by SHA-256.
 * - Matching hashes => mark stage `succeeded` (idempotent, never re-run).
 * - Running step with persisted `activeJobIds` => emit `poll_inflight_job` (NEVER auto-resubmit).
 * - Running step with NO `activeJobIds` and missing disk artifacts => mark `uncertain` and require user action.
 * - Existing `uncertain` items => preserve `uncertain` and emit `require_user_decision`.
 */
export function reconcileWithDisk(
  state: PipelineRunState,
  expectations: readonly DiskArtifactExpectation[],
  diskHashes: ReadonlyMap<string, string>,
  nowIso: string,
): ReconciliationResult {
  const byStage = new Map<PipelineStageId, DiskArtifactExpectation[]>();
  for (const exp of expectations) {
    const list = byStage.get(exp.stage) ?? [];
    list.push(exp);
    byStage.set(exp.stage, list);
  }

  const nextSteps = { ...state.steps };
  const actions: RecoveryAction[] = [];

  for (const stage of PIPELINE_STAGES) {
    const step = nextSteps[stage];
    const stageExpectations = byStage.get(stage) ?? [];

    const hasExpectations = stageExpectations.length > 0;
    const missingOrMismatched: string[] = [];
    const matchedPaths: string[] = [];

    for (const exp of stageExpectations) {
      const actual = diskHashes.get(exp.path);
      if (actual && actual.toLowerCase() === exp.expectedSha256.toLowerCase()) {
        matchedPaths.push(exp.path);
      } else {
        missingOrMismatched.push(exp.path);
      }
    }

    if (hasExpectations && missingOrMismatched.length === 0) {
      if (step.status === 'succeeded') {
        actions.push({ kind: 'already_succeeded', stage });
      } else {
        nextSteps[stage] = {
          ...step,
          status: 'succeeded',
          completedAt: step.completedAt ?? nowIso,
          errorMessage: null,
          activeJobIds: {},
          uncertainItems: [],
        };
        actions.push({ kind: 'reconciled_from_disk', stage, matchedPaths });
      }
      continue;
    }

    if (step.status === 'succeeded' && hasExpectations && missingOrMismatched.length > 0) {
      nextSteps[stage] = {
        ...step,
        status: 'queued',
        completedAt: null,
      };
      actions.push({
        kind: 'needs_requeue_missing_artifact',
        stage,
        missingOrMismatchedPaths: missingOrMismatched,
      });
      continue;
    }

    if (step.status === 'uncertain' || step.uncertainItems.length > 0) {
      const items =
        step.uncertainItems.length > 0 ? step.uncertainItems : ['unknown_dispatched_request'];
      nextSteps[stage] = {
        ...step,
        status: 'uncertain',
        uncertainItems: items,
      };
      actions.push({ kind: 'require_user_decision', stage, uncertainItems: items });
      continue;
    }

    if (step.status === 'running') {
      const jobEntries = Object.entries(step.activeJobIds);
      if (jobEntries.length > 0) {
        for (const [itemKey, jobId] of jobEntries) {
          actions.push({ kind: 'poll_inflight_job', stage, itemKey, jobId });
        }
      } else {
        const items = ['dispatched_without_job_id'];
        nextSteps[stage] = {
          ...step,
          status: 'uncertain',
          uncertainItems: items,
        };
        actions.push({ kind: 'require_user_decision', stage, uncertainItems: items });
      }
    }
  }

  const nextState: PipelineRunState = {
    control: state.control,
    steps: nextSteps,
  };

  return {
    nextState: isPipelineComplete(nextState) ? { ...nextState, control: 'completed' } : nextState,
    actions,
  };
}
