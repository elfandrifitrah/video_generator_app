import { useState } from 'react';
import {
  PipelineStageIdSchema,
  type HumanContributionLog,
  type PipelineStageId,
} from '../../schemas';

const STAGES: readonly PipelineStageId[] = PipelineStageIdSchema.options;
import { redactSecrets } from '../../security';
import { usePipelineStore, useWorkspaceStore } from '../../store';

export function ProductionRunScreen() {
  const projects = useWorkspaceStore((s) => s.projects);
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const setActiveScreen = useWorkspaceStore((s) => s.setActiveScreen);

  const isRunning = usePipelineStore((s) => s.isRunning);
  const ffmpegProgressPercent = usePipelineStore((s) => s.ffmpegProgressPercent);
  const lastError = usePipelineStore((s) => s.lastError);
  const pauseRun = usePipelineStore((s) => s.pauseRun);
  const cancelRun = usePipelineStore((s) => s.cancelRun);
  const startRun = usePipelineStore((s) => s.startRun);
  const approveGate = usePipelineStore((s) => s.approveGate);
  const approveDirectorsPass = usePipelineStore((s) => s.approveDirectorsPass);
  const runVarietyGuard = usePipelineStore((s) => s.runVarietyGuard);
  const retryFailed = usePipelineStore((s) => s.retryFailed);
  const resolveUncertain = usePipelineStore((s) => s.resolveUncertain);

  const project = projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;

  const [premiseDraft, setPremiseDraft] = useState(project?.input.prompt ?? '');
  const [beatEdits, setBeatEdits] = useState<Record<string, string>>({});
  const [overrideReason, setOverrideReason] = useState('');

  if (!project) {
    return (
      <div
        data-testid="screen-production-run"
        className="rounded-2xl border border-grove-200 bg-white p-6 text-sm dark:border-zinc-800 dark:bg-zinc-900"
      >
        No active project. Create one in New Video first.
      </div>
    );
  }

  const awaitingG2 = project.steps.S1?.status === 'awaiting_approval';
  const awaitingG1 = project.steps.S4?.status === 'awaiting_approval';

  async function handleApproveDirectorsPass(): Promise<void> {
    if (!project) return;
    const now = new Date().toISOString();
    const edits: HumanContributionLog['edits'] = [];
    if (premiseDraft.trim() && premiseDraft.trim() !== project.input.prompt) {
      edits.push({
        timestamp: now,
        field: 'premise',
        before: project.input.prompt,
        after: premiseDraft.trim(),
      });
    }
    const updatedBeats = project.beats.map((b) => {
      const editedText = beatEdits[b.id];
      if (editedText !== undefined && editedText.trim() && editedText !== b.narrationText) {
        edits.push({
          timestamp: now,
          field: `beat:${b.id}:narration`,
          before: b.narrationText,
          after: editedText.trim(),
        });
        return { ...b, narrationText: editedText.trim() };
      }
      return b;
    });
    await approveDirectorsPass(project.id, {
      userPremise: premiseDraft.trim() || project.input.prompt,
      updatedBeats,
      edits,
    });
  }
  const uncertainStages = STAGES.filter((s) => project.steps[s]?.status === 'uncertain');
  const failedStages = STAGES.filter((s) => project.steps[s]?.status === 'failed');

  return (
    <div className="space-y-6" data-testid="screen-production-run">
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-grove-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div>
          <h2 className="font-display text-xl font-semibold text-grove-900 dark:text-grove-200">
            Production Run — {project.input.title}
          </h2>
          <p className="mt-1 text-xs text-grove-700 dark:text-zinc-400">
            FFmpeg Assembly Progress: {ffmpegProgressPercent}%
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isRunning ? (
            <>
              <button
                type="button"
                onClick={pauseRun}
                className="rounded-lg border border-grove-300 px-3 py-1.5 text-xs font-semibold hover:bg-grove-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                Pause
              </button>
              <button
                type="button"
                onClick={cancelRun}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void startRun(project.id, { budgetApproved: true })}
              className="rounded-lg bg-grove-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-grove-800"
            >
              Resume Run
            </button>
          )}
          {failedStages.length > 0 && (
            <button
              type="button"
              onClick={() => void retryFailed(project.id)}
              className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
            >
              Retry Failed ({failedStages.length})
            </button>
          )}
          {project.steps.S14?.status === 'succeeded' && (
            <button
              type="button"
              onClick={() => setActiveScreen('preview')}
              className="rounded-lg bg-grove-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-grove-700"
            >
              Open Preview
            </button>
          )}
        </div>
      </section>

      {lastError && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 p-4 text-xs text-red-900 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200"
        >
          <strong>Redacted Error Inspector:</strong> {redactSecrets(lastError)}
        </div>
      )}

      {awaitingG2 && (
        <section
          data-testid="gate-g2-card"
          className="rounded-2xl border border-grove-300 bg-cream-100 p-5 dark:border-grove-700 dark:bg-zinc-900"
        >
          <h3 className="font-display text-base font-semibold text-grove-900 dark:text-grove-200">
            Director&apos;s Pass (Gate G2) — Human Editorial Review
          </h3>
          <p className="mt-1 text-xs text-grove-700 dark:text-zinc-400">
            Review and personalize your premise and beat narration lines before paid asset
            generation. Every edit is recorded in <code>human-contribution.json</code>.
          </p>

          <div className="mt-3 space-y-3">
            <div>
              <label
                htmlFor="g2-premise"
                className="block text-xs font-medium text-grove-800 dark:text-zinc-300"
              >
                Your Premise (in your own words)
              </label>
              <textarea
                id="g2-premise"
                rows={2}
                value={premiseDraft}
                onChange={(e) => setPremiseDraft(e.target.value)}
                className="mt-1 w-full rounded-lg border border-grove-200 bg-white px-3 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
              />
            </div>

            {project.beats.map((beat) => (
              <div key={beat.id}>
                <label
                  htmlFor={`g2-beat-${beat.id}`}
                  className="block text-xs font-medium text-grove-800 dark:text-zinc-300"
                >
                  Beat {beat.index + 1} Narration
                </label>
                <input
                  id={`g2-beat-${beat.id}`}
                  type="text"
                  value={beatEdits[beat.id] ?? beat.narrationText}
                  onChange={(e) => setBeatEdits((prev) => ({ ...prev, [beat.id]: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-grove-200 bg-white px-3 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
                />
              </div>
            ))}

            <button
              type="button"
              data-testid="approve-g2-btn"
              onClick={() => void handleApproveDirectorsPass()}
              className="rounded-lg bg-grove-700 px-4 py-2 text-xs font-semibold text-white hover:bg-grove-800"
            >
              Approve Director&apos;s Pass &amp; Log Edits
            </button>
          </div>
        </section>
      )}

      {project.varietyReport && (
        <section
          data-testid="variety-guard-card"
          className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs dark:border-amber-800 dark:bg-amber-950/40"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-amber-950 dark:text-amber-200">
              Variety Guard — Local Heuristic Check ({project.varietyReport.status.toUpperCase()})
            </h3>
            <span className="font-mono text-xs">
              Similarity: {(project.varietyReport.maxSimilarityScore * 100).toFixed(0)}%
            </span>
          </div>
          <p className="mt-1 text-amber-900 dark:text-amber-300">
            Note: These are local creative-variety heuristics, not platform rules.
          </p>
          {project.varietyReport.status === 'blocked' && (
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                type="text"
                aria-label="Typed reason to override Variety Guard"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Type reason to override hard similarity block..."
                className="flex-1 rounded border border-amber-400 bg-white px-2 py-1 text-xs dark:bg-zinc-900"
              />
              <button
                type="button"
                disabled={!overrideReason.trim()}
                onClick={() => void runVarietyGuard(project.id, overrideReason)}
                className="rounded bg-amber-700 px-3 py-1 font-semibold text-white disabled:opacity-50"
              >
                Override with Reason
              </button>
            </div>
          )}
        </section>
      )}

      {awaitingG1 && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5 dark:border-amber-800 dark:bg-amber-950/40">
          <h3 className="font-display text-base font-semibold text-amber-950 dark:text-amber-200">
            Gate G1 — Keyframe Contact Sheet Approval
          </h3>
          <p className="mt-1 text-xs text-amber-900 dark:text-amber-300">
            {project.keyframes.length} keyframes ready. Approve to proceed to video clip generation.
          </p>
          <button
            type="button"
            onClick={() => void approveGate(project.id, 'S4')}
            className="mt-3 rounded-lg bg-grove-700 px-4 py-2 text-xs font-semibold text-white hover:bg-grove-800"
          >
            Approve Keyframes & Continue
          </button>
        </section>
      )}

      {uncertainStages.length > 0 && (
        <section className="rounded-2xl border border-amber-400 bg-amber-50 p-5 dark:border-amber-700 dark:bg-amber-950/40">
          <h3 className="font-display text-base font-semibold">Uncertain Provider Jobs</h3>
          {uncertainStages.map((stage: PipelineStageId) => (
            <div key={stage} className="mt-2 flex items-center justify-between text-xs">
              <span>Stage {stage} was dispatched without a recorded job ID.</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void resolveUncertain(project.id, stage, 'retry')}
                  className="rounded bg-grove-700 px-2.5 py-1 text-white"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => void resolveUncertain(project.id, stage, 'skip')}
                  className="rounded border border-grove-400 px-2.5 py-1"
                >
                  Skip
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {STAGES.map((stage) => {
          const step = project.steps[stage];
          return (
            <div
              key={stage}
              data-testid={`stage-card-${stage}`}
              className="rounded-xl border border-grove-200 bg-white p-3 text-xs dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="flex items-center justify-between font-semibold">
                <span>{stage}</span>
                <span className="uppercase text-grove-700 dark:text-grove-300">
                  {step?.status ?? 'queued'}
                </span>
              </div>
              {step?.errorMessage && (
                <p className="mt-1 truncate text-red-700 dark:text-red-300">
                  {redactSecrets(step.errorMessage)}
                </p>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
