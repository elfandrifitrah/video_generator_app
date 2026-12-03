import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_UNIT_PRICES } from '../../src/config/defaults.js';
import { runPromptGuard } from '../../src/pipeline/promptGuard.js';
import { estimateProductionCost } from '../../src/pipeline/costEstimator.js';
import { BEAT_FIT_MAX_SPEED, fitNarrationToBeat } from '../../src/pipeline/beatFit.js';
import type { TextAdapter } from '../../src/providers/types.js';

function createMockTextAdapter(classifierResponse: { safe: boolean; reason: string }): TextAdapter {
  return {
    id: 'mock-text',
    displayName: 'Mock Text',
    isMock: true,
    healthCheck: vi.fn(async () => ({
      status: 'ok' as const,
      checkedAt: '2026-12-03T12:00:00.000Z',
    })),
    generateText: vi.fn(),
    generateStructured: vi.fn(async (_req, parse) => ({
      jobId: 'job-1',
      data: parse(classifierResponse),
      rawText: JSON.stringify(classifierResponse),
      model: 'mock-text',
    })),
  };
}

describe('S0 PromptGuard', () => {
  it('blocks denylisted prompts locally without ever calling the TextAdapter', async () => {
    const adapter = createMockTextAdapter({ safe: true, reason: 'ok' });
    const result = await runPromptGuard('Make a Mama Toons adventure with Peppa Pig', adapter);

    expect(result.allowed).toBe(false);
    expect(result.blockedBy).toBe('denylist');
    expect(result.localMatches.length).toBeGreaterThan(0);
    expect(adapter.generateStructured).not.toHaveBeenCalled();
  });

  it('blocks prompts rejected by the safety classifier', async () => {
    const adapter = createMockTextAdapter({
      safe: false,
      reason: 'Contains scary themes unsuitable for toddlers',
    });
    const result = await runPromptGuard(
      'A mysterious shadow follows Luma Leaf in the dark woods',
      adapter,
    );

    expect(result.allowed).toBe(false);
    expect(result.blockedBy).toBe('classifier');
    expect(result.reason).toContain('scary themes');
    expect(adapter.generateStructured).toHaveBeenCalledTimes(1);
  });

  it('allows gentle, original prompts that pass both local denylist and classifier', async () => {
    const adapter = createMockTextAdapter({ safe: true, reason: 'Gentle story' });
    const result = await runPromptGuard(
      'Luma Leaf helps a tiny rolling dandelion seed find sunny soil.',
      adapter,
    );

    expect(result.allowed).toBe(true);
    expect(result.blockedBy).toBeNull();
    expect(result.reason).toBeNull();
  });
});

describe('S2 Cost Estimator & Budget Gate', () => {
  it('computes itemized provider costs from user-entered unit prices and flags budget cap', () => {
    const result = estimateProductionCost({
      beatCount: 4,
      clipLengthSeconds: 5,
      isDraft: true,
      newReferenceCount: 2,
      includeSetImage: true,
      includeThumbnail: true,
      includeMusic: true,
      sfxCount: 2,
      estimatedNarrationChars: 500,
      narratorEngine: 'elevenlabs',
      unitPrices: {
        ...DEFAULT_UNIT_PRICES,
        geminiTextPer1kInputTokens: 0.001,
        geminiTextPer1kOutputTokens: 0.002,
        geminiImagePerGeneration: 0.04,
        geminiVisionPerCall: 0.005,
        klingClip5s: 0.35,
        elevenLabsTtsPer1kChars: 0.2,
        elevenLabsMusicPerGeneration: 0.1,
        elevenLabsSfxPerGeneration: 0.05,
      },
      budgetCapUsd: 1.5,
      estimatedAt: '2026-12-03T12:00:00.000Z',
    });

    // Images: (2 + 1 + 4 + 1) * 0.04 = 0.32
    // Vision: (2 + 4 + 4) * 0.005 = 0.05
    // Kling: 4 * 0.35 = 1.40
    // Text: 2*0.001 + 2*0.002 = 0.006
    // TTS: 0.5 * 0.2 = 0.10
    // Music: 0.10
    // SFX: 2 * 0.05 = 0.10
    // Total = 2.076 > 1.50 cap
    expect(result.estimate.totalUsd).toBeCloseTo(2.076, 3);
    expect(result.estimate.exceedsBudgetCap).toBe(true);
    expect(result.requiresConfirmation).toBe(true);
    expect(result.confirmationReasons.length).toBe(1);
  });

  it('always requires confirmation for Full (non-Draft) runs even under budget cap', () => {
    const result = estimateProductionCost({
      beatCount: 12,
      clipLengthSeconds: 5,
      isDraft: false,
      newReferenceCount: 0,
      includeSetImage: false,
      includeThumbnail: true,
      includeMusic: false,
      sfxCount: 0,
      estimatedNarrationChars: 1000,
      narratorEngine: 'kokoro',
      unitPrices: DEFAULT_UNIT_PRICES,
      budgetCapUsd: 10,
      estimatedAt: '2026-12-03T12:00:00.000Z',
    });

    expect(result.estimate.totalUsd).toBe(0);
    expect(result.estimate.exceedsBudgetCap).toBe(false);
    expect(result.requiresConfirmation).toBe(true);
  });
});

describe('S5 Beat-Fit Engine', () => {
  it('pads silence when narration fits within clipLength - 0.5s', async () => {
    const res = await fitNarrationToBeat({
      narrationText: 'Luma Leaf smiled warmly.',
      measuredDurationSeconds: 3.2,
      clipLengthSeconds: 5,
    });

    expect(res.action).toBe('fit');
    expect(res.speedFactor).toBe(1);
    expect(res.padSeconds).toBeCloseTo(1.8, 3);
    expect(res.fitsWithinMargin).toBe(true);
  });

  it('invokes 1x shorter rewrite callback when narration exceeds margin', async () => {
    const rewriteShorter = vi.fn(async () => ({
      narrationText: 'Luma Leaf smiled.',
      measuredDurationSeconds: 4.1,
    }));

    const res = await fitNarrationToBeat({
      narrationText: 'Luma Leaf smiled very warmly at the little rolling seed.',
      measuredDurationSeconds: 5.2,
      clipLengthSeconds: 5,
      rewriteShorter,
    });

    expect(rewriteShorter).toHaveBeenCalledTimes(1);
    expect(res.action).toBe('rewritten');
    expect(res.rewritten).toBe(true);
    expect(res.speedFactor).toBe(1);
    expect(res.padSeconds).toBeCloseTo(0.9, 3);
  });

  it('adjusts speed within +8% when slightly over margin without rewrite', async () => {
    const res = await fitNarrationToBeat({
      narrationText: 'Slightly long narration.',
      measuredDurationSeconds: 4.75,
      clipLengthSeconds: 5,
    });

    expect(res.action).toBe('speed_adjusted');
    expect(res.speedFactor).toBeGreaterThan(1);
    expect(res.speedFactor).toBeLessThanOrEqual(BEAT_FIT_MAX_SPEED);
    expect(res.fitsWithinMargin).toBe(true);
  });

  it('clamps speed to 1.08x and never trims clips on large overflow', async () => {
    const res = await fitNarrationToBeat({
      narrationText: 'Way too long narration for a five second clip.',
      measuredDurationSeconds: 6.5,
      clipLengthSeconds: 5,
    });

    expect(res.action).toBe('overflow_clamped');
    expect(res.speedFactor).toBe(BEAT_FIT_MAX_SPEED);
    expect(res.fitsWithinMargin).toBe(false);
  });
});
