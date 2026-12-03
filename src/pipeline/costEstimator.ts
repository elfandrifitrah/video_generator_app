import type { ClipLengthSeconds, UnitPriceDefaults } from '../config/defaults.js';
import type { CostEstimate, CostLineItem } from '../schemas/providers.js';

export interface CostEstimateInput {
  readonly beatCount: number;
  readonly clipLengthSeconds: ClipLengthSeconds;
  readonly isDraft: boolean;
  readonly newReferenceCount: number;
  readonly includeSetImage: boolean;
  readonly includeThumbnail: boolean;
  readonly includeMusic: boolean;
  readonly sfxCount: number;
  readonly estimatedNarrationChars: number;
  readonly narratorEngine: 'elevenlabs' | 'kokoro' | 'mock';
  readonly unitPrices: UnitPriceDefaults;
  readonly budgetCapUsd: number;
  readonly estimatedAt?: string;
}

export interface CostGateResult {
  readonly estimate: CostEstimate;
  readonly requiresConfirmation: boolean;
  readonly confirmationReasons: readonly string[];
}

function roundUsd(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * S2 Cost Estimator & Budget Gate.
 * Computes an itemized USD estimate strictly from user-configured unit prices.
 * Always requires explicit confirmation when `totalUsd > budgetCapUsd` OR `!isDraft`.
 */
export function estimateProductionCost(input: CostEstimateInput): CostGateResult {
  const { unitPrices } = input;
  const items: CostLineItem[] = [];

  // Gemini Text: episode plan + safety classifier + metadata (~2k in, ~2k out per run)
  const textInputK = 2;
  const textOutputK = 2;
  const geminiTextSubtotal = roundUsd(
    textInputK * unitPrices.geminiTextPer1kInputTokens +
      textOutputK * unitPrices.geminiTextPer1kOutputTokens,
  );
  items.push({
    provider: 'gemini',
    label: 'Gemini Text (plan, guard, metadata)',
    quantity: textInputK + textOutputK,
    unit: '1k tokens',
    unitPriceUsd: roundUsd(
      (unitPrices.geminiTextPer1kInputTokens + unitPrices.geminiTextPer1kOutputTokens) / 2,
    ),
    subtotalUsd: geminiTextSubtotal,
  });

  // Gemini Images: new references + set image + keyframes (1/beat) + thumbnail
  const imageCount =
    input.newReferenceCount +
    (input.includeSetImage ? 1 : 0) +
    input.beatCount +
    (input.includeThumbnail ? 1 : 0);
  items.push({
    provider: 'gemini',
    label: 'Gemini Images (references, keyframes, thumbnail)',
    quantity: imageCount,
    unit: 'image',
    unitPriceUsd: unitPrices.geminiImagePerGeneration,
    subtotalUsd: roundUsd(imageCount * unitPrices.geminiImagePerGeneration),
  });

  // Gemini Vision QA: references + keyframes + clips
  const visionCalls = input.newReferenceCount + input.beatCount + input.beatCount;
  items.push({
    provider: 'gemini',
    label: 'Gemini Vision QA (refs, keyframes, clips)',
    quantity: visionCalls,
    unit: 'call',
    unitPriceUsd: unitPrices.geminiVisionPerCall,
    subtotalUsd: roundUsd(visionCalls * unitPrices.geminiVisionPerCall),
  });

  // Kling Video Clips
  const klingUnitPrice =
    input.clipLengthSeconds === 10 ? unitPrices.klingClip10s : unitPrices.klingClip5s;
  items.push({
    provider: 'kling',
    label: `Kling Video Clips (${input.clipLengthSeconds}s)`,
    quantity: input.beatCount,
    unit: 'clip',
    unitPriceUsd: klingUnitPrice,
    subtotalUsd: roundUsd(input.beatCount * klingUnitPrice),
  });

  // Narration (ElevenLabs vs zero-credit local Kokoro / mock)
  if (input.narratorEngine === 'elevenlabs') {
    const ttsKChars = Math.max(0, input.estimatedNarrationChars) / 1000;
    items.push({
      provider: 'elevenlabs',
      label: 'ElevenLabs Narration (TTS)',
      quantity: roundUsd(ttsKChars),
      unit: '1k chars',
      unitPriceUsd: unitPrices.elevenLabsTtsPer1kChars,
      subtotalUsd: roundUsd(ttsKChars * unitPrices.elevenLabsTtsPer1kChars),
    });
  }

  // ElevenLabs Music
  if (input.includeMusic) {
    items.push({
      provider: 'elevenlabs',
      label: 'ElevenLabs Music',
      quantity: 1,
      unit: 'track',
      unitPriceUsd: unitPrices.elevenLabsMusicPerGeneration,
      subtotalUsd: roundUsd(unitPrices.elevenLabsMusicPerGeneration),
    });
  }

  // ElevenLabs SFX
  if (input.sfxCount > 0) {
    items.push({
      provider: 'elevenlabs',
      label: 'ElevenLabs Sound Effects',
      quantity: input.sfxCount,
      unit: 'cue',
      unitPriceUsd: unitPrices.elevenLabsSfxPerGeneration,
      subtotalUsd: roundUsd(input.sfxCount * unitPrices.elevenLabsSfxPerGeneration),
    });
  }

  const totalUsd = roundUsd(items.reduce((sum, item) => sum + item.subtotalUsd, 0));
  const exceedsBudgetCap = totalUsd > input.budgetCapUsd;

  const confirmationReasons: string[] = [];
  if (!input.isDraft) {
    confirmationReasons.push('Full production run requires cost confirmation.');
  }
  if (exceedsBudgetCap) {
    confirmationReasons.push(
      `Estimated cost ($${totalUsd.toFixed(2)}) exceeds budget cap ($${input.budgetCapUsd.toFixed(2)}).`,
    );
  }

  const estimate: CostEstimate = {
    currency: 'USD',
    items,
    totalUsd,
    budgetCapUsd: input.budgetCapUsd,
    exceedsBudgetCap,
    estimatedAt: input.estimatedAt ?? new Date().toISOString(),
  };

  return {
    estimate,
    requiresConfirmation: confirmationReasons.length > 0,
    confirmationReasons,
  };
}
