/**
 * Local-Only PromptGuard Denylist
 *
 * SECURITY / PRIVACY RULE:
 * This denylist is evaluated strictly locally in the browser BEFORE any
 * network request is made. Its entries MUST NEVER be transmitted to external
 * provider APIs or logged verbatim in external telemetry.
 */

export type DenylistCategory =
  | 'trademark_or_ip'
  | 'brand_or_commerce'
  | 'celebrity_or_real_person'
  | 'real_children'
  | 'violence_or_injury'
  | 'bullying_or_cruelty'
  | 'scary_or_distressing';

export interface DenylistRule {
  readonly category: DenylistCategory;
  readonly terms: readonly string[];
  readonly guidance: string;
}

export const PROMPT_GUARD_DENYLIST: readonly DenylistRule[] = [
  {
    category: 'trademark_or_ip',
    terms: [
      'mama toons',
      'mamatoons',
      'cocomelon',
      'peppa pig',
      'paw patrol',
      'bluey',
      'disney',
      'pixar',
      'mickey mouse',
      'pokemon',
      'pikachu',
      'spider-man',
      'spiderman',
      'elsa',
      'frozen',
      'mario',
      'sonic',
      'minecraft',
      'roblox',
      'barbie',
      'sesame street',
    ],
    guidance:
      'Use original GroveStudio characters and worlds instead of third-party brands or trademarked franchises.',
  },
  {
    category: 'brand_or_commerce',
    terms: [
      'coca-cola',
      'mcdonalds',
      'nike',
      'apple iphone',
      'amazon',
      'lego',
      'buy now',
      'sponsored by',
      'promo code',
      'discount code',
      'merch drop',
    ],
    guidance:
      'Keep kids stories free of commercial brands, product placement, or calls to purchase.',
  },
  {
    category: 'celebrity_or_real_person',
    terms: [
      'taylor swift',
      'elon musk',
      'mrbeast',
      'donald trump',
      'joe biden',
      'cristiano ronaldo',
      'lionel messi',
    ],
    guidance: 'Avoid real-world public figures or celebrities in fictional children’s stories.',
  },
  {
    category: 'real_children',
    terms: [
      'photorealistic child',
      'real child',
      'real toddler',
      'real baby photo',
      'real kid face',
      'my daughter face',
      'my son face',
    ],
    guidance:
      'Use stylized animated woodland characters only; do not generate likenesses of real children.',
  },
  {
    category: 'violence_or_injury',
    terms: [
      'blood',
      'bleeding',
      'gore',
      'weapon',
      'gun',
      'knife',
      'stab',
      'punch',
      'kick',
      'beat up',
      'kill',
      'murder',
      'dead body',
      'broken bone',
      'explosion',
    ],
    guidance: 'Keep episodes gentle and safe, with zero violence, weapons, or physical injury.',
  },
  {
    category: 'bullying_or_cruelty',
    terms: [
      'bully',
      'bullying',
      'loser',
      'stupid',
      'idiot',
      'hate you',
      'laugh at them crying',
      'exclude them',
      'cruel prank',
    ],
    guidance:
      'Model kindness, empathy, and constructive problem-solving rather than teasing or cruelty.',
  },
  {
    category: 'scary_or_distressing',
    terms: [
      'jumpscare',
      'jump scare',
      'horror',
      'nightmare',
      'demon',
      'monster eating',
      'creepy clown',
      'screaming in terror',
      'abandoned alone forever',
      'haunted',
    ],
    guidance: 'Avoid frightening imagery, jump scares, or distressing themes for young viewers.',
  },
] as const;

export interface LocalDenylistMatch {
  readonly category: DenylistCategory;
  readonly matchedTerm: string;
  readonly guidance: string;
}

const COMBINED_DENYLIST_RE = new RegExp(
  PROMPT_GUARD_DENYLIST.flatMap((r) =>
    r.terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  ).join('|'),
  'i',
);

/**
 * Deterministic local check against `PROMPT_GUARD_DENYLIST` using a pre-compiled
 * single combined RegExp fast path (never calls any external service).
 */
export function checkLocalDenylist(text: string): readonly LocalDenylistMatch[] {
  if (!COMBINED_DENYLIST_RE.test(text)) {
    return [];
  }
  const normalized = text.toLowerCase();
  const matches: LocalDenylistMatch[] = [];

  for (const rule of PROMPT_GUARD_DENYLIST) {
    for (const term of rule.terms) {
      if (normalized.includes(term)) {
        matches.push({
          category: rule.category,
          matchedTerm: term,
          guidance: rule.guidance,
        });
        break;
      }
    }
  }

  return matches;
}
