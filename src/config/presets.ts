import type { Character } from '../schemas/project.js';
import type { StoryShape } from '../schemas/platform.js';

export interface SeriesPreset {
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  readonly defaultAudience: 'made_for_kids';
  readonly settingSummary: string;
}

export interface EpisodePreset {
  readonly id: string;
  readonly seriesId: string;
  readonly title: string;
  readonly premise: string;
  readonly moral: string;
  readonly storyShape: StoryShape;
  readonly featuredCharacterIds: readonly string[];
}

export interface StoryShapeDefinition {
  readonly id: StoryShape;
  readonly label: string;
  readonly description: string;
}

/**
 * Immutable storybook visual style block appended to every English visual
 * prompt to keep characters, lighting, and textures consistent across scenes.
 */
export const IMMUTABLE_IMAGE_STYLE_BLOCK =
  'Warm hand-painted 3D storybook animation style, soft dappled forest sunlight, gentle rounded shapes, tactile matte clay and felt textures, cozy pastel woodland palette, expressive friendly eyes, shallow depth of field, clean composition with no text, no letters, no watermarks, no logos.' as const;

export const SERIES_PRESETS: readonly SeriesPreset[] = [
  {
    id: 'little-grove-tales',
    name: 'Little Grove Tales',
    tagline: 'Gentle woodland adventures celebrating curiosity, kindness, and teamwork.',
    defaultAudience: 'made_for_kids',
    settingSummary:
      'Sunlit moss-covered forest clearing with winding pebble paths, a babbling brook, and cozy hollow-tree cottages.',
  },
  {
    id: 'wonder-grove',
    name: 'Wonder Grove',
    tagline: 'Playful everyday discoveries and gentle problem-solving for young explorers.',
    defaultAudience: 'made_for_kids',
    settingSummary:
      'Bright meadow and garden grove filled with friendly plants, puddles, lanterns, and garden stepping stones.',
  },
] as const;

/**
 * Six immutable built-in cast tokens for GroveStudio AI.
 */
export const BUILT_IN_CHARACTERS: readonly Character[] = [
  {
    id: 'luma-leaf',
    token: 'LUMA_LEAF',
    name: 'Luma Leaf',
    description:
      'Cheerful little emerald-green sprout sprite with a glowing golden leaf cap, rosy cheeks, big curious eyes, and a tiny woven acorn satchel.',
    isBuiltIn: true,
    canonicalReferencePath: 'cast/luma-leaf/reference.png',
  },
  {
    id: 'bibo-berry',
    token: 'BIBO_BERRY',
    name: 'Bibo Berry',
    description:
      'Plump, bouncy blueberry friend wearing a tiny cream knitted scarf, bright joyful smile, round stubby shoes, and a pair of tiny green crown leaves.',
    isBuiltIn: true,
    canonicalReferencePath: 'cast/bibo-berry/reference.png',
  },
  {
    id: 'piko-pinecone',
    token: 'PIKO_PINECONE',
    name: 'Piko Pinecone',
    description:
      'Thoughtful warm-brown pinecone explorer with layered wooden scales, oversized round wooden spectacles, and a tiny mossy backpack.',
    isBuiltIn: true,
    canonicalReferencePath: 'cast/piko-pinecone/reference.png',
  },
  {
    id: 'dodo-droplet',
    token: 'DODO_DROPLET',
    name: 'Dodo Droplet',
    description:
      'Translucent sky-blue raindrop buddy with a gentle shimmer, soft expressive eyes, tiny yellow rain boots, and a playful floating bubble curl on top.',
    isBuiltIn: true,
    canonicalReferencePath: 'cast/dodo-droplet/reference.png',
  },
  {
    id: 'mimi-mushroom',
    token: 'MIMI_MUSHROOM',
    name: 'Mimi Mushroom',
    description:
      'Kind-hearted cream-stemmed mushroom friend with a soft coral-red spotted cap, gentle warm smile, and a tiny woven basket for gathering treasures.',
    isBuiltIn: true,
    canonicalReferencePath: 'cast/mimi-mushroom/reference.png',
  },
  {
    id: 'koko-carrot',
    token: 'KOKO_CARROT',
    name: 'Koko Carrot',
    description:
      'Energetic bright-orange carrot buddy with a feathery green leafy tuft, striped garden overalls, and a contagious giggly grin.',
    isBuiltIn: true,
    canonicalReferencePath: 'cast/koko-carrot/reference.png',
  },
] as const;

export const STORY_SHAPES: readonly StoryShapeDefinition[] = [
  {
    id: 'quest_and_return',
    label: 'Quest & Return',
    description:
      'Friends follow a gentle trail to find or deliver something special and return home together.',
  },
  {
    id: 'mistake_and_mend',
    label: 'Mistake & Mend',
    description:
      'A small mix-up happens, and the friends calmly work together to fix it with kindness.',
  },
  {
    id: 'curious_discovery',
    label: 'Curious Discovery',
    description: 'A tiny wonder in the grove sparks questions, observation, and joyful learning.',
  },
  {
    id: 'helping_hand',
    label: 'Helping Hand',
    description:
      'One friend needs a little help, and everyone pitches in with their unique strength.',
  },
  {
    id: 'gentle_rhythm',
    label: 'Gentle Rhythm',
    description:
      'A soothing, musical day-in-the-grove sequence built around patterns, counting, or nature sounds.',
  },
] as const;

export const DEFAULT_EPISODE_PRESET: EpisodePreset = {
  id: 'lgt-01',
  seriesId: 'little-grove-tales',
  title: 'Luma Leaf and the Rolling Seed',
  premise:
    'Luma Leaf discovers a tiny dandelion seed rolling down the pebble path and teams up with Bibo Berry and Piko Pinecone to guide it safely to a sunny patch of soil.',
  moral: 'Even the smallest seed can grow when friends help it find a sunny place.',
  storyShape: 'quest_and_return',
  featuredCharacterIds: ['luma-leaf', 'bibo-berry', 'piko-pinecone'],
};

export const WONDER_GROVE_EPISODES: readonly EpisodePreset[] = [
  {
    id: 'GW-01',
    seriesId: 'wonder-grove',
    title: 'The Puddle That Reflected the Clouds',
    premise:
      'Dodo Droplet and Luma Leaf notice fluffy clouds floating inside a morning rain puddle and learn how still water acts like a mirror.',
    moral: 'Pausing to look closely reveals everyday magic.',
    storyShape: 'curious_discovery',
    featuredCharacterIds: ['dodo-droplet', 'luma-leaf'],
  },
  {
    id: 'GW-02',
    seriesId: 'wonder-grove',
    title: 'Bibo Berry’s Too-Tall Basket',
    premise:
      'Bibo Berry piles pinecones too high in a basket and tumbles softly into the clover; Mimi Mushroom shows how sharing the load makes carrying easy.',
    moral: 'Sharing a big job makes it lighter and more fun.',
    storyShape: 'mistake_and_mend',
    featuredCharacterIds: ['bibo-berry', 'mimi-mushroom'],
  },
  {
    id: 'GW-03',
    seriesId: 'wonder-grove',
    title: 'Piko’s Stepping-Stone Bridge',
    premise:
      'After a gentle shower widens the brook, Piko Pinecone and Koko Carrot arrange flat pebbles so everyone can cross with dry toes.',
    moral: 'Careful planning helps the whole group.',
    storyShape: 'helping_hand',
    featuredCharacterIds: ['piko-pinecone', 'koko-carrot'],
  },
  {
    id: 'GW-04',
    seriesId: 'wonder-grove',
    title: 'The Singing Wind Chimes',
    premise:
      'Mimi Mushroom hangs hollow twigs and acorn caps on a low branch, and the friends listen as the breeze plays a gentle lullaby.',
    moral: 'Nature has its own music when we listen quietly.',
    storyShape: 'gentle_rhythm',
    featuredCharacterIds: ['mimi-mushroom', 'luma-leaf', 'dodo-droplet'],
  },
  {
    id: 'GW-05',
    seriesId: 'wonder-grove',
    title: 'Koko Carrot’s Lost Sun Hat',
    premise:
      'A playful gust carries Koko Carrot’s straw hat across the meadow, leading the friends on a cheerful clue-following walk.',
    moral: 'Following clues step by step solves tricky puzzles.',
    storyShape: 'quest_and_return',
    featuredCharacterIds: ['koko-carrot', 'bibo-berry', 'piko-pinecone'],
  },
  {
    id: 'GW-06',
    seriesId: 'wonder-grove',
    title: 'The Sleepy Ladybug’s Leaf Boat',
    premise:
      'Dodo Droplet helps a tired little ladybug float across a quiet pond on a curled maple leaf.',
    moral: 'Gentle care makes tiny neighbors feel safe.',
    storyShape: 'helping_hand',
    featuredCharacterIds: ['dodo-droplet', 'mimi-mushroom'],
  },
  {
    id: 'GW-07',
    seriesId: 'wonder-grove',
    title: 'Five Colors in the Morning Garden',
    premise:
      'Luma Leaf and Bibo Berry go on a calm color walk, spotting red berries, orange carrots, yellow buttercups, green moss, and blue sky.',
    moral: 'Noticing colors turns any walk into an adventure.',
    storyShape: 'gentle_rhythm',
    featuredCharacterIds: ['luma-leaf', 'bibo-berry', 'koko-carrot'],
  },
  {
    id: 'GW-08',
    seriesId: 'wonder-grove',
    title: 'The Mixed-Up Picnic Napkins',
    premise:
      'Koko Carrot accidentally swaps everyone’s picnic snacks, and the friends turn the mix-up into a joyful tasting party.',
    moral: 'A cheerful attitude turns small mix-ups into happy surprises.',
    storyShape: 'mistake_and_mend',
    featuredCharacterIds: ['koko-carrot', 'mimi-mushroom', 'bibo-berry'],
  },
  {
    id: 'GW-09',
    seriesId: 'wonder-grove',
    title: 'Why the Moss Feels Like a Pillow',
    premise:
      'Piko Pinecone brings a magnifying glass to show Luma Leaf and Dodo Droplet how tiny soft moss leaves hold morning dew.',
    moral: 'Curiosity helps us appreciate even the smallest plants.',
    storyShape: 'curious_discovery',
    featuredCharacterIds: ['piko-pinecone', 'luma-leaf', 'dodo-droplet'],
  },
  {
    id: 'GW-10',
    seriesId: 'wonder-grove',
    title: 'Lanterns for the Evening Firefly Dance',
    premise:
      'As dusk settles over Wonder Grove, all six friends place warm paper lanterns along the path to welcome the evening fireflies.',
    moral: 'Working together creates a warm welcome for everyone.',
    storyShape: 'quest_and_return',
    featuredCharacterIds: [
      'luma-leaf',
      'bibo-berry',
      'piko-pinecone',
      'dodo-droplet',
      'mimi-mushroom',
      'koko-carrot',
    ],
  },
] as const;

export const ALL_EPISODE_PRESETS: readonly EpisodePreset[] = [
  DEFAULT_EPISODE_PRESET,
  ...WONDER_GROVE_EPISODES,
] as const;
