import type { ClipLengthSeconds } from '../config/defaults.js';

export const BEAT_FIT_MARGIN_SECONDS = 0.5;
export const BEAT_FIT_MIN_SPEED = 0.92; // -8%
export const BEAT_FIT_MAX_SPEED = 1.08; // +8%

export type BeatFitAction = 'fit' | 'rewritten' | 'speed_adjusted' | 'overflow_clamped';

export interface BeatFitRewriteResult {
  readonly narrationText: string;
  readonly measuredDurationSeconds: number;
}

export interface BeatFitInput {
  readonly narrationText: string;
  readonly measuredDurationSeconds: number;
  readonly clipLengthSeconds: ClipLengthSeconds;
  /**
   * Optional 1x callback to rewrite the narration shorter and re-measure its
   * synthesized audio duration before falling back to speed adjustment.
   */
  readonly rewriteShorter?: (
    currentText: string,
    targetMaxSeconds: number,
  ) => Promise<BeatFitRewriteResult>;
}

export interface BeatFitResult {
  readonly action: BeatFitAction;
  readonly narrationText: string;
  readonly originalDurationSeconds: number;
  readonly effectiveDurationSeconds: number;
  readonly speedFactor: number;
  readonly padSeconds: number;
  readonly rewritten: boolean;
  readonly fitsWithinMargin: boolean;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * S5 Beat-Fit Engine:
 * Ensures narration fits within `clipLengthSeconds - 0.5s` without ever
 * trimming video clips to match narration.
 * Strategy:
 * 1. If `measuredDurationSeconds <= clipLengthSeconds - 0.5`, keep speed 1.0 and pad silence.
 * 2. Otherwise, if `rewriteShorter` is provided, attempt 1x shorter rewrite.
 * 3. If still over margin, adjust playback speed within [0.92, 1.08] (±8%).
 * 4. If still over margin at 1.08x, clamp speed to 1.08 and report `overflow_clamped` (zero clip trim).
 */
export async function fitNarrationToBeat(input: BeatFitInput): Promise<BeatFitResult> {
  const maxNarrationSeconds = input.clipLengthSeconds - BEAT_FIT_MARGIN_SECONDS;
  let text = input.narrationText;
  let duration = Math.max(0, input.measuredDurationSeconds);
  let rewritten = false;

  if (duration <= maxNarrationSeconds) {
    return {
      action: 'fit',
      narrationText: text,
      originalDurationSeconds: round3(duration),
      effectiveDurationSeconds: round3(duration),
      speedFactor: 1,
      padSeconds: round3(Math.max(0, input.clipLengthSeconds - duration)),
      rewritten: false,
      fitsWithinMargin: true,
    };
  }

  if (input.rewriteShorter) {
    const rewrittenResult = await input.rewriteShorter(text, maxNarrationSeconds);
    text = rewrittenResult.narrationText;
    duration = Math.max(0, rewrittenResult.measuredDurationSeconds);
    rewritten = true;

    if (duration <= maxNarrationSeconds) {
      return {
        action: 'rewritten',
        narrationText: text,
        originalDurationSeconds: round3(input.measuredDurationSeconds),
        effectiveDurationSeconds: round3(duration),
        speedFactor: 1,
        padSeconds: round3(Math.max(0, input.clipLengthSeconds - duration)),
        rewritten: true,
        fitsWithinMargin: true,
      };
    }
  }

  const requiredSpeed = duration / maxNarrationSeconds;
  if (requiredSpeed <= BEAT_FIT_MAX_SPEED) {
    const speedFactor = round3(
      Math.max(BEAT_FIT_MIN_SPEED, Math.min(BEAT_FIT_MAX_SPEED, requiredSpeed)),
    );
    const effectiveDuration = duration / speedFactor;
    return {
      action: 'speed_adjusted',
      narrationText: text,
      originalDurationSeconds: round3(input.measuredDurationSeconds),
      effectiveDurationSeconds: round3(effectiveDuration),
      speedFactor,
      padSeconds: round3(Math.max(0, input.clipLengthSeconds - effectiveDuration)),
      rewritten,
      fitsWithinMargin: true,
    };
  }

  const clampedEffective = duration / BEAT_FIT_MAX_SPEED;
  return {
    action: 'overflow_clamped',
    narrationText: text,
    originalDurationSeconds: round3(input.measuredDurationSeconds),
    effectiveDurationSeconds: round3(clampedEffective),
    speedFactor: BEAT_FIT_MAX_SPEED,
    padSeconds: round3(Math.max(0, input.clipLengthSeconds - clampedEffective)),
    rewritten,
    fitsWithinMargin: false,
  };
}
