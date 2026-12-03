import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createInitialSteps } from '../../src/pipeline/stateMachine';
import { CURRENT_SCHEMA_VERSION, type Project } from '../../src/schemas';
import { useSettingsStore, useWorkspaceStore } from '../../src/store';
import { PreviewScreen } from '../../src/ui/screens/PreviewScreen';
import { ProductionRunScreen } from '../../src/ui/screens/ProductionRunScreen';

function makeProject(): Project {
  const now = '2026-12-03T12:00:00.000Z';
  const steps = createInitialSteps();
  steps.S0.status = 'succeeded';
  steps.S1.status = 'awaiting_approval';

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'proj-m9-ui',
    createdAt: now,
    updatedAt: now,
    input: {
      title: 'Luma Leaf and the Rolling Seed',
      prompt: 'Luma Leaf finds a rolling seed.',
      seriesId: 'little-grove-tales',
      presetEpisodeId: null,
      platformPreset: 'youtube-long-16x9',
      aspectRatio: '16:9',
      targetDurationSeconds: 60,
      clipLengthSeconds: 5,
      draftMode: false,
      language: 'en-US',
      narratorVoiceId: 'mock-voice-warm-narrator',
      narratorEngine: 'mock',
      audience: 'made_for_kids',
      storyShape: 'curious_discovery',
      requireKeyframeApprovalG1: true,
      exportCaptionedMp4: false,
    },
    characters: [],
    beats: [
      {
        index: 0,
        id: 'beat-1',
        narrationText: 'Original narration line.',
        visualPromptEn: 'Luma Leaf in the sunny forest.',
        motionPromptEn: 'Slow push-in.',
        sfxCue: null,
        characterIds: ['luma_leaf'],
        targetDurationSeconds: 5,
      },
    ],
    references: [],
    keyframes: [],
    clips: [],
    audioTracks: [],
    renderJob: null,
    steps,
    costEstimate: null,
    qaReports: [],
    manifest: [],
    humanContribution: null,
    varietyReport: {
      evaluatedAt: now,
      maxSimilarityScore: 0.62,
      status: 'warn',
      isHeuristicNotice: true,
      matches: [
        {
          priorProjectId: 'proj-prev',
          priorTitle: 'Previous Episode',
          score: 0.62,
          reasons: ['Same story shape'],
        },
      ],
      overrideReason: null,
    },
    rightsLedger: null,
  };
}

describe('M9 Platform Readiness UI', () => {
  beforeEach(() => {
    const proj = makeProject();
    useWorkspaceStore.setState({
      projects: [proj],
      activeProjectId: proj.id,
    });
    useSettingsStore.setState({
      planTiers: {
        gemini: { tier: 'unknown', declaredAt: null },
        kling: { tier: 'free', declaredAt: null },
        elevenlabs: { tier: 'paid', declaredAt: '2026-12-03T12:00:00.000Z' },
      },
    });
  });

  it('renders Gate G2 Director Pass and Variety Guard heuristic warning, and logs edits on approval', async () => {
    render(<ProductionRunScreen />);

    expect(screen.getByTestId('gate-g2-card')).toBeInTheDocument();
    expect(screen.getByTestId('variety-guard-card')).toBeInTheDocument();
    expect(screen.getByText(/local creative-variety heuristics/i)).toBeInTheDocument();

    const premiseInput = screen.getByLabelText(/Your Premise/i);
    fireEvent.change(premiseInput, { target: { value: 'My original human-written premise.' } });
    fireEvent.click(screen.getByTestId('approve-g2-btn'));

    await waitFor(() => {
      const updated = useWorkspaceStore.getState().projects[0];
      expect(updated?.steps.S1?.status).toBe('succeeded');
      expect(updated?.humanContribution?.directorsPassApproved).toBe(true);
      expect(updated?.humanContribution?.edits.length).toBeGreaterThanOrEqual(1);
    });
  });

  it('disables Commercial Publish Pack export when any active provider tier is free or unknown, and enables when all are paid', () => {
    const { rerender } = render(<PreviewScreen />);

    const exportBtn = screen.getByTestId('export-publish-pack-btn');
    expect(exportBtn).toBeDisabled();
    expect(screen.getByTestId('commercial-gate-blocked')).toBeInTheDocument();

    useSettingsStore.setState({
      planTiers: {
        gemini: { tier: 'paid', declaredAt: '2026-12-03T12:00:00.000Z' },
        kling: { tier: 'paid', declaredAt: '2026-12-03T12:00:00.000Z' },
        elevenlabs: { tier: 'paid', declaredAt: '2026-12-03T12:00:00.000Z' },
      },
    });

    rerender(<PreviewScreen />);
    expect(screen.getByTestId('export-publish-pack-btn')).not.toBeDisabled();
  });
});
