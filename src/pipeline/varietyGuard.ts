import {
  StoryShapeSchema,
  type Beat,
  type Project,
  type StoryShape,
  type VarietyMatch,
  type VarietyReport,
} from '../schemas';

export const DEFAULT_VARIETY_WARN_THRESHOLD = 0.55;
export const DEFAULT_VARIETY_BLOCK_THRESHOLD = 0.78;

export interface VarietyGuardOptions {
  readonly warnThreshold?: number;
  readonly blockThreshold?: number;
  readonly isDraft?: boolean;
  readonly overrideReason?: string | null;
}

function tokenizeNgrams(text: string, n = 3): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
  const grams = new Set<string>();
  if (words.length < n) {
    if (words.length > 0) grams.add(words.join(' '));
    return grams;
  }
  for (let i = 0; i <= words.length - n; i += 1) {
    grams.add(words.slice(i, i + n).join(' '));
  }
  return grams;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function collectNarrationText(beats: readonly Beat[]): string {
  return beats.map((b) => b.narrationText).join(' ');
}

function collectCharacterPairings(beats: readonly Beat[]): Set<string> {
  const pairs = new Set<string>();
  for (const beat of beats) {
    const sorted = [...beat.characterIds].sort();
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        pairs.add(`${sorted[i]}+${sorted[j]}`);
      }
    }
  }
  return pairs;
}

/**
 * Local similarity heuristic comparing a candidate episode against prior workspace episodes.
 * Explicitly labeled as heuristics (`isHeuristicNotice: true`), NOT platform rules.
 */
export function evaluateVarietyGuard(
  candidate: Project,
  priorProjects: readonly Project[],
  options: VarietyGuardOptions = {},
): VarietyReport {
  const warnThreshold = options.warnThreshold ?? DEFAULT_VARIETY_WARN_THRESHOLD;
  const blockThreshold = options.blockThreshold ?? DEFAULT_VARIETY_BLOCK_THRESHOLD;
  const isDraft = options.isDraft ?? candidate.input.draftMode;
  const overrideReason = options.overrideReason?.trim() || null;

  const candidateText = collectNarrationText(candidate.beats);
  const candidateNgrams = tokenizeNgrams(candidateText, 3);
  const candidatePairs = collectCharacterPairings(candidate.beats);
  const candidateOpening = (candidate.beats[0]?.narrationText ?? '').trim().toLowerCase();
  const candidateClosing = (candidate.beats[candidate.beats.length - 1]?.narrationText ?? '')
    .trim()
    .toLowerCase();

  const matches: VarietyMatch[] = [];
  let maxScore = 0;

  for (const prior of priorProjects) {
    if (prior.id === candidate.id) continue;

    const reasons: string[] = [];
    let score = 0;

    // 1. Story shape match (weight 0.25)
    if (prior.input.storyShape === candidate.input.storyShape) {
      score += 0.25;
      reasons.push(`Same story shape (${candidate.input.storyShape})`);
    }

    // 2. Opening / closing line similarity (weight 0.20)
    const priorOpening = (prior.beats[0]?.narrationText ?? '').trim().toLowerCase();
    const priorClosing = (prior.beats[prior.beats.length - 1]?.narrationText ?? '')
      .trim()
      .toLowerCase();
    if (candidateOpening && candidateOpening === priorOpening) {
      score += 0.1;
      reasons.push('Identical opening narration line');
    }
    if (candidateClosing && candidateClosing === priorClosing) {
      score += 0.1;
      reasons.push('Identical closing narration line');
    }

    // 3. Repeated 3-grams across narration (weight 0.35)
    const priorNgrams = tokenizeNgrams(collectNarrationText(prior.beats), 3);
    const ngramSim = jaccard(candidateNgrams, priorNgrams);
    if (ngramSim > 0) {
      score += ngramSim * 0.35;
      if (ngramSim >= 0.3) {
        reasons.push(`Repeated narration phrases (${Math.round(ngramSim * 100)}% 3-gram overlap)`);
      }
    }

    // 4. Character pairings overlap (weight 0.20)
    const priorPairs = collectCharacterPairings(prior.beats);
    const pairSim = jaccard(candidatePairs, priorPairs);
    if (pairSim > 0) {
      score += pairSim * 0.2;
      if (pairSim >= 0.5) {
        reasons.push('High character pairing overlap');
      }
    }

    const clamped = Math.min(1, Math.round(score * 1000) / 1000);
    if (clamped > maxScore) {
      maxScore = clamped;
    }

    if (clamped >= warnThreshold * 0.5 || reasons.length > 0) {
      matches.push({
        priorProjectId: prior.id,
        priorTitle: prior.input.title,
        score: clamped,
        reasons,
      });
    }
  }

  matches.sort((a, b) => b.score - a.score);

  let status: VarietyReport['status'] = 'pass';
  if (maxScore >= blockThreshold && !isDraft) {
    status = overrideReason ? 'overridden' : 'blocked';
  } else if (maxScore >= warnThreshold) {
    status = 'warn';
  }

  return {
    evaluatedAt: new Date().toISOString(),
    isHeuristicNotice: true,
    maxSimilarityScore: maxScore,
    status,
    overrideReason: status === 'overridden' ? overrideReason : null,
    matches,
  };
}

/**
 * Rotate across the 5 story shapes to encourage variety between consecutive episodes.
 */
export function suggestNextStoryShape(priorShapes: readonly StoryShape[]): StoryShape {
  const allShapes: readonly StoryShape[] = StoryShapeSchema.options;
  if (priorShapes.length === 0) {
    return allShapes[0]!;
  }
  const counts = new Map<StoryShape, number>();
  for (const shape of allShapes) {
    counts.set(shape, 0);
  }
  for (const shape of priorShapes) {
    counts.set(shape, (counts.get(shape) ?? 0) + 1);
  }
  const lastUsed = priorShapes[priorShapes.length - 1];
  const sorted = [...allShapes].sort((a, b) => {
    const diff = (counts.get(a) ?? 0) - (counts.get(b) ?? 0);
    if (diff !== 0) return diff;
    if (a === lastUsed) return 1;
    if (b === lastUsed) return -1;
    return 0;
  });
  return sorted[0]!;
}
