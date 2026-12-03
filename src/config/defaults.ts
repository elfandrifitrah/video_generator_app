/**
 * GroveStudio AI — Single Source of Truth for Configurable Defaults
 *
 * All provider URLs, model IDs, unit prices, budget caps, concurrency limits,
 * loudness targets, duration presets, languages, and platform limits MUST be
 * imported from here and never hardcoded in pipeline or UI logic.
 */

export type AspectRatio = '16:9' | '9:16';

export type ClipLengthSeconds = 5 | 10;

export type KlingMode = 'std' | 'pro';

export type SupportedLanguageCode = 'en-US' | 'id-ID' | 'es-ES' | 'fr-FR' | 'pt-BR' | 'ja-JP';

export interface LanguageOption {
  readonly code: SupportedLanguageCode;
  readonly label: string;
  readonly nativeLabel: string;
}

export type PlatformPresetId = 'youtube_long' | 'youtube_shorts' | 'instagram_reels' | 'tiktok';

export interface PlatformLimitConfig {
  readonly id: PlatformPresetId;
  readonly name: string;
  readonly aspectRatio: AspectRatio;
  readonly width: number;
  readonly height: number;
  readonly maxDurationSeconds: number;
  readonly recommendedMaxDurationSeconds?: number;
  readonly maxFileSizeBytes: number;
  readonly mobileMaxFileSizeBytes?: number;
  readonly notes: string;
}

export interface ProviderBaseUrls {
  readonly gemini: string;
  readonly kling: string;
  readonly klingAlt: string;
  readonly elevenLabs: string;
}

export interface DefaultModels {
  readonly geminiText: string;
  readonly geminiImage: string;
  readonly geminiVision: string;
  readonly geminiImageSize: '1K' | '2K';
  readonly klingVideo: string;
  readonly klingMode: KlingMode;
  readonly klingDurationSeconds: ClipLengthSeconds;
  readonly elevenLabsTts: string;
  readonly elevenLabsSfxPath: string;
  readonly elevenLabsMusicPath: string;
  readonly kokoroLocalTts: string;
}

/**
 * Editable unit prices in USD.
 * Initialized to 0 so GroveStudio never displays fabricated billing numbers;
 * users MUST enter their own current contract/tier rates in Settings.
 */
export interface UnitPriceDefaults {
  readonly currency: 'USD';
  readonly geminiTextPer1kInputTokens: number;
  readonly geminiTextPer1kOutputTokens: number;
  readonly geminiImagePerGeneration: number;
  readonly geminiVisionPerCall: number;
  readonly klingClip5s: number;
  readonly klingClip10s: number;
  readonly elevenLabsTtsPer1kChars: number;
  readonly elevenLabsSfxPerGeneration: number;
  readonly elevenLabsMusicPerGeneration: number;
}

export interface ConcurrencyDefaults {
  readonly kling: number;
  readonly gemini: number;
  readonly elevenLabs: number;
}

export interface LoudnessTargetDefaults {
  readonly integratedLufs: number;
  readonly truePeakDbtp: number;
  readonly lra: number;
}

export interface DurationPresets {
  readonly '16:9': {
    readonly optionsSeconds: readonly number[];
    readonly defaultSeconds: number;
  };
  readonly '9:16': {
    readonly optionsSeconds: readonly number[];
    readonly defaultSeconds: number;
  };
  readonly clipLengthOptionsSeconds: readonly ClipLengthSeconds[];
  readonly defaultClipLengthSeconds: ClipLengthSeconds;
  readonly draft: {
    readonly clipCount: number;
    readonly clipLengthSeconds: ClipLengthSeconds;
    readonly totalDurationSeconds: number;
  };
}

export interface KokoroLocalTtsDefaults {
  readonly modelId: string;
  readonly allowlistedHosts: readonly string[];
  readonly defaultSelfHostedUrl: string;
}

export const PROVIDER_BASE_URLS: ProviderBaseUrls = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  kling: 'https://api-singapore.klingai.com',
  klingAlt: 'https://api.klingai.com',
  elevenLabs: 'https://api.elevenlabs.io/v1',
} as const;

export const DEFAULT_MODELS: DefaultModels = {
  geminiText: 'gemini-2.5-flash',
  geminiImage: 'gemini-2.5-flash-image',
  geminiVision: 'gemini-2.5-flash',
  geminiImageSize: '1K',
  klingVideo: 'kling-v1',
  klingMode: 'std',
  klingDurationSeconds: 5,
  elevenLabsTts: 'eleven_multilingual_v2',
  elevenLabsSfxPath: '/sound-generation',
  elevenLabsMusicPath: '/music',
  kokoroLocalTts: 'onnx-community/Kokoro-82M-v1.0-ONNX',
} as const;

export const KOKORO_LOCAL_TTS_DEFAULTS: KokoroLocalTtsDefaults = {
  modelId: 'onnx-community/Kokoro-82M-v1.0-ONNX',
  allowlistedHosts: ['huggingface.co', 'cdn-lfs.hf.co', 'cdn-lfs-us-1.hf.co', 'cdn-lfs-eu-1.hf.co'],
  defaultSelfHostedUrl: '',
} as const;

/**
 * All default unit prices are initialized to 0 USD.
 * Users must enter their own provider rates in Settings before relying on
 * cost estimates, as provider pricing changes by plan and region.
 */
export const DEFAULT_UNIT_PRICES: UnitPriceDefaults = {
  currency: 'USD',
  geminiTextPer1kInputTokens: 0,
  geminiTextPer1kOutputTokens: 0,
  geminiImagePerGeneration: 0,
  geminiVisionPerCall: 0,
  klingClip5s: 0,
  klingClip10s: 0,
  elevenLabsTtsPer1kChars: 0,
  elevenLabsSfxPerGeneration: 0,
  elevenLabsMusicPerGeneration: 0,
} as const;

export const DEFAULT_BUDGET_CAP_USD = 10.0;

export const DEFAULT_CONCURRENCY: ConcurrencyDefaults = {
  kling: 2,
  gemini: 3,
  elevenLabs: 2,
} as const;

export const DEFAULT_LOUDNESS_TARGET: LoudnessTargetDefaults = {
  integratedLufs: -14,
  truePeakDbtp: -1,
  lra: 11,
} as const;

export const DEFAULT_VIDEO_SPEC = {
  fps: 30,
  pixelFormat: 'yuv420p',
  audioSampleRateHz: 48000,
  audioChannels: 2,
} as const;

export const DURATION_PRESETS: DurationPresets = {
  '16:9': {
    optionsSeconds: [20, 60, 120, 240],
    defaultSeconds: 240,
  },
  '9:16': {
    optionsSeconds: [20, 30, 45, 60, 90],
    defaultSeconds: 60,
  },
  clipLengthOptionsSeconds: [5, 10],
  defaultClipLengthSeconds: 5,
  draft: {
    clipCount: 4,
    clipLengthSeconds: 5,
    totalDurationSeconds: 20,
  },
} as const;

export const DEFAULT_LANGUAGE: SupportedLanguageCode = 'en-US';

export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = [
  { code: 'en-US', label: 'English (US)', nativeLabel: 'English (US)' },
  { code: 'id-ID', label: 'Indonesian', nativeLabel: 'Bahasa Indonesia' },
  { code: 'es-ES', label: 'Spanish', nativeLabel: 'Español' },
  { code: 'fr-FR', label: 'French', nativeLabel: 'Français' },
  { code: 'pt-BR', label: 'Portuguese (Brazil)', nativeLabel: 'Português (Brasil)' },
  { code: 'ja-JP', label: 'Japanese', nativeLabel: '日本語' },
] as const;

const GIB = 1024 * 1024 * 1024;
const MIB = 1024 * 1024;

export const DEFAULT_PLATFORM_LIMITS: Readonly<Record<PlatformPresetId, PlatformLimitConfig>> = {
  youtube_long: {
    id: 'youtube_long',
    name: 'YouTube Long-form',
    aspectRatio: '16:9',
    width: 1920,
    height: 1080,
    maxDurationSeconds: 12 * 60 * 60, // 12 hours
    maxFileSizeBytes: 256 * GIB, // 256 GB
    notes: 'Standard 16:9 HD landscape export for YouTube.',
  },
  youtube_shorts: {
    id: 'youtube_shorts',
    name: 'YouTube Shorts',
    aspectRatio: '9:16',
    width: 1080,
    height: 1920,
    maxDurationSeconds: 180, // 3 minutes
    maxFileSizeBytes: 256 * GIB, // 256 GB general YouTube cap
    notes: 'Vertical 9:16 Shorts up to 3 minutes (180 s).',
  },
  instagram_reels: {
    id: 'instagram_reels',
    name: 'Instagram Reels',
    aspectRatio: '9:16',
    width: 1080,
    height: 1920,
    recommendedMaxDurationSeconds: 180, // 3 minutes recommended for discovery
    maxDurationSeconds: 1200, // 20 minutes native upload max
    maxFileSizeBytes: 4 * GIB, // 4 GB
    notes: 'Up to 180 s recommended for discovery; up to 1200 s (20 min) max native upload.',
  },
  tiktok: {
    id: 'tiktok',
    name: 'TikTok',
    aspectRatio: '9:16',
    width: 1080,
    height: 1920,
    maxDurationSeconds: 600, // 10 minutes
    maxFileSizeBytes: 4 * GIB, // 4 GB web upload
    mobileMaxFileSizeBytes: 287 * MIB, // ~287 MB mobile upload
    notes: 'Up to 600 s (10 min); ~287 MB mobile upload cap, 4 GB desktop web.',
  },
} as const;

export const ELEVENLABS_LIMITS = {
  sfxMinDurationSeconds: 0.5,
  sfxMaxDurationSeconds: 30,
  musicMinLengthMs: 3000,
  musicMaxLengthMs: 600000,
} as const;

export const KLING_JWT_DEFAULTS = {
  expirySeconds: 1800,
  clockSkewBufferSeconds: 5,
} as const;
