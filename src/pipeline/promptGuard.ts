import { z } from 'zod';
import { checkLocalDenylist, type LocalDenylistMatch } from '../config/denylist.js';
import type { TextAdapter } from '../providers/types.js';

export type PromptGuardBlocker = 'denylist' | 'classifier' | null;

export interface PromptGuardResult {
  readonly allowed: boolean;
  readonly reason: string | null;
  readonly blockedBy: PromptGuardBlocker;
  readonly localMatches: readonly LocalDenylistMatch[];
}

const ClassifierResponseSchema = z.object({
  safe: z.boolean(),
  reason: z.string(),
});

const CLASSIFIER_SYSTEM_INSTRUCTION =
  'You are a strict children-safety content classifier for a gentle animated storybook studio. ' +
  'Evaluate whether the user story prompt is safe, original, non-commercial, non-violent, and appropriate for young children. ' +
  'Respond with JSON matching {"safe": boolean, "reason": string}.';

/**
 * S0 PromptGuard:
 * 1. Runs the deterministic local denylist check FIRST (never transmits denylist terms).
 * 2. Only if the local check passes, runs the TextAdapter safety classifier.
 */
export async function runPromptGuard(
  prompt: string,
  textAdapter: TextAdapter,
  signal?: AbortSignal,
): Promise<PromptGuardResult> {
  const trimmed = prompt.trim();
  if (trimmed.length === 0) {
    return {
      allowed: false,
      reason: 'Prompt cannot be empty.',
      blockedBy: 'denylist',
      localMatches: [],
    };
  }

  const localMatches = checkLocalDenylist(trimmed);
  if (localMatches.length > 0) {
    const first = localMatches[0];
    return {
      allowed: false,
      reason: first
        ? `Blocked by local safety rule (${first.category}): ${first.guidance}`
        : 'Blocked by local safety rule.',
      blockedBy: 'denylist',
      localMatches,
    };
  }

  const classification = await textAdapter.generateStructured(
    {
      prompt: `Classify this children's storybook prompt for safety:\n\n${trimmed}`,
      systemInstruction: CLASSIFIER_SYSTEM_INSTRUCTION,
      temperature: 0,
      responseMimeType: 'application/json',
    },
    (raw) => ClassifierResponseSchema.parse(raw),
    signal,
  );

  if (!classification.data.safe) {
    return {
      allowed: false,
      reason:
        classification.data.reason.trim() ||
        'Prompt was flagged as unsafe by the content classifier.',
      blockedBy: 'classifier',
      localMatches: [],
    };
  }

  return {
    allowed: true,
    reason: null,
    blockedBy: null,
    localMatches: [],
  };
}
