import { beforeEach, describe, expect, it } from 'vitest';
import {
  ProjectLockError,
  isProjectLocked,
  resetFallbackLocksForTests,
  withProjectLock,
} from '../../src/pipeline/locks';
import {
  approveGate,
  cancelPipeline,
  completeStage,
  createInitialPipelineState,
  failStage,
  getRunnableStages,
  markDispatchedWithoutJobId,
  pauseForGate,
  pausePipeline,
  reconcileWithDisk,
  recordDispatchedJob,
  resolveUncertainItem,
  resumePipeline,
  retryFailedStages,
  startStage,
} from '../../src/pipeline/stateMachine';

const NOW = '2026-12-03T12:00:00.000Z';
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

describe('Pipeline DAG stateMachine', () => {
  it('unlocks S5, S6, S7, S8 in parallel once S4 succeeds and gates S9 until all four complete', () => {
    let state = createInitialPipelineState();
    expect(getRunnableStages(state)).toEqual(['S0']);

    for (const stage of ['S0', 'S1', 'S2', 'S3', 'S4'] as const) {
      state = startStage(state, stage, NOW);
      state = completeStage(state, stage, NOW);
    }

    expect(getRunnableStages(state)).toEqual(['S5', 'S6', 'S7', 'S8']);

    // Complete S5, S7, S8 while S6 is still running
    for (const stage of ['S5', 'S7', 'S8'] as const) {
      state = startStage(state, stage, NOW);
      state = completeStage(state, stage, NOW);
    }
    state = startStage(state, 'S6', NOW);
    expect(getRunnableStages(state)).toEqual([]);

    // Once S6 completes, S9 becomes runnable
    state = completeStage(state, 'S6', NOW);
    expect(getRunnableStages(state)).toEqual(['S9']);
  });

  it('supports Gate G2 (S1) and Gate G1 (S4) approval pauses', () => {
    let state = createInitialPipelineState();
    state = completeStage(startStage(state, 'S0', NOW), 'S0', NOW);

    // Gate G2 on S1
    state = startStage(state, 'S1', NOW);
    state = pauseForGate(state, 'S1', 'G2');
    expect(state.steps.S1.status).toBe('awaiting_approval');
    expect(getRunnableStages(state)).toEqual([]);

    state = approveGate(state, 'S1', NOW);
    expect(state.steps.S1.status).toBe('succeeded');
    expect(getRunnableStages(state)).toEqual(['S2']);

    // Advance to S4 and pause for Gate G1
    state = completeStage(startStage(state, 'S2', NOW), 'S2', NOW);
    state = completeStage(startStage(state, 'S3', NOW), 'S3', NOW);
    state = startStage(state, 'S4', NOW);
    state = pauseForGate(state, 'S4', 'G1');
    expect(state.steps.S4.status).toBe('awaiting_approval');
    expect(getRunnableStages(state)).toEqual([]);

    state = approveGate(state, 'S4', NOW);
    expect(getRunnableStages(state)).toEqual(['S5', 'S6', 'S7', 'S8']);
  });

  it('supports Pause, Resume, Cancel, and Retry Failed transitions', () => {
    let state = createInitialPipelineState();
    state = completeStage(startStage(state, 'S0', NOW), 'S0', NOW);

    state = pausePipeline(state);
    expect(state.control).toBe('paused');
    expect(getRunnableStages(state)).toEqual([]);

    state = resumePipeline(state);
    expect(state.control).toBe('running');
    expect(getRunnableStages(state)).toEqual(['S1']);

    state = startStage(state, 'S1', NOW);
    state = failStage(state, 'S1', 'Simulated network failure');
    expect(state.steps.S1.status).toBe('failed');

    state = retryFailedStages(state);
    expect(state.steps.S1.status).toBe('queued');
    expect(state.steps.S0.status).toBe('succeeded');

    state = cancelPipeline(state);
    expect(state.control).toBe('cancelled');
    expect(state.steps.S1.status).toBe('cancelled');
    expect(state.steps.S0.status).toBe('succeeded');
    expect(getRunnableStages(state)).toEqual([]);
  });

  it('reconciles matching SHA-256 disk files to succeeded idempotently', () => {
    let state = createInitialPipelineState();
    state = completeStage(startStage(state, 'S0', NOW), 'S0', NOW);
    state = startStage(state, 'S1', NOW);

    const diskHashes = new Map<string, string>([['projects/p1/episode-plan.json', HASH_A]]);
    const result = reconcileWithDisk(
      state,
      [{ stage: 'S1', path: 'projects/p1/episode-plan.json', expectedSha256: HASH_A }],
      diskHashes,
      NOW,
    );

    expect(result.nextState.steps.S1.status).toBe('succeeded');
    expect(result.actions).toContainEqual({
      kind: 'reconciled_from_disk',
      stage: 'S1',
      matchedPaths: ['projects/p1/episode-plan.json'],
    });
  });

  it('resumes in-flight jobs by polling persisted jobId and NEVER auto-resubmits', () => {
    let state = createInitialPipelineState();
    for (const stage of ['S0', 'S1', 'S2', 'S3', 'S4'] as const) {
      state = completeStage(startStage(state, stage, NOW), stage, NOW);
    }
    state = startStage(state, 'S6', NOW);
    state = recordDispatchedJob(state, 'S6', 'beat-1', 'kling-task-999');

    const result = reconcileWithDisk(state, [], new Map(), NOW);

    expect(result.nextState.steps.S6.status).toBe('running');
    expect(result.nextState.steps.S6.activeJobIds['beat-1']).toBe('kling-task-999');
    expect(result.actions).toContainEqual({
      kind: 'poll_inflight_job',
      stage: 'S6',
      itemKey: 'beat-1',
      jobId: 'kling-task-999',
    });
  });

  it('marks dispatched-without-jobId steps as uncertain and requires explicit user action', () => {
    let state = createInitialPipelineState();
    for (const stage of ['S0', 'S1', 'S2', 'S3', 'S4'] as const) {
      state = completeStage(startStage(state, stage, NOW), stage, NOW);
    }
    state = startStage(state, 'S6', NOW);
    state = markDispatchedWithoutJobId(state, 'S6', 'beat-2');

    const result = reconcileWithDisk(state, [], new Map(), NOW);
    expect(result.nextState.steps.S6.status).toBe('uncertain');
    expect(result.actions).toContainEqual({
      kind: 'require_user_decision',
      stage: 'S6',
      uncertainItems: ['beat-2'],
    });

    // Retry failed must NOT silently requeue uncertain steps
    const afterRetry = retryFailedStages(result.nextState);
    expect(afterRetry.steps.S6.status).toBe('uncertain');

    // Explicit user resolution moves it back to queued
    const resolved = resolveUncertainItem(afterRetry, 'S6', 'beat-2', 'resubmit');
    expect(resolved.steps.S6.status).toBe('queued');
    expect(resolved.steps.S6.uncertainItems).toEqual([]);
  });

  it('requeues a succeeded stage if its expected disk artifact is missing or corrupted', () => {
    let state = createInitialPipelineState();
    state = completeStage(startStage(state, 'S0', NOW), 'S0', NOW);
    state = completeStage(startStage(state, 'S1', NOW), 'S1', NOW);

    const result = reconcileWithDisk(
      state,
      [{ stage: 'S1', path: 'projects/p1/episode-plan.json', expectedSha256: HASH_A }],
      new Map([['projects/p1/episode-plan.json', HASH_B]]),
      NOW,
    );

    expect(result.nextState.steps.S1.status).toBe('queued');
    expect(result.actions).toContainEqual({
      kind: 'needs_requeue_missing_artifact',
      stage: 'S1',
      missingOrMismatchedPaths: ['projects/p1/episode-plan.json'],
    });
  });
});

describe('Project Locks (Web Locks API + fallback)', () => {
  beforeEach(() => {
    resetFallbackLocksForTests();
  });

  it('prevents concurrent execution on the same projectId and releases lock after completion', async () => {
    let releaseFirst: (() => void) | undefined;
    const firstDone = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const firstRun = withProjectLock('proj-1', async () => {
      expect(await isProjectLocked('proj-1')).toBe(true);
      await expect(withProjectLock('proj-1', async () => 'should-not-run')).rejects.toBeInstanceOf(
        ProjectLockError,
      );
      await firstDone;
      return 'first-complete';
    });

    // Wait a microtask so firstRun holds the lock
    await Promise.resolve();
    releaseFirst?.();
    await expect(firstRun).resolves.toBe('first-complete');
    expect(await isProjectLocked('proj-1')).toBe(false);

    // Subsequent acquisition succeeds
    const second = await withProjectLock('proj-1', async () => 'second-complete');
    expect(second).toBe('second-complete');
  });
});
