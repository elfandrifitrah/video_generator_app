export type AdapterHealthStatus = 'ok' | 'failed' | 'unverified';

export interface AdapterHealthResult {
  status: AdapterHealthStatus;
  checkedAt: string;
  message?: string;
  latencyMs?: number;
  details?: Record<string, string | number | boolean>;
}

export type AspectRatio = '16:9' | '9:16';

export type JobPollStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface BaseProviderAdapter {
  readonly id: string;
  readonly displayName: string;
  readonly isMock: boolean;
  healthCheck(signal?: AbortSignal): Promise<AdapterHealthResult>;
}

export interface TextGenerateRequest {
  prompt: string;
  systemInstruction?: string;
  model?: string;
  temperature?: number;
  responseMimeType?: 'application/json' | 'text/plain';
}

export interface TextGenerateResult<T> {
  jobId: string;
  data: T;
  rawText: string;
  model: string;
  usageTokens?: {
    input: number;
    output: number;
  };
}

export interface TextAdapter extends BaseProviderAdapter {
  generateText(
    request: TextGenerateRequest,
    signal?: AbortSignal,
  ): Promise<TextGenerateResult<string>>;
  generateStructured<T>(
    request: TextGenerateRequest,
    parse: (raw: unknown) => T,
    signal?: AbortSignal,
  ): Promise<TextGenerateResult<T>>;
}

export type GoogleTextAdapter = TextAdapter;

export interface ReferenceImageInput {
  label: string;
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
}

export interface ImageGenerateRequest {
  prompt: string;
  aspectRatio: AspectRatio;
  model?: string;
  references?: ReferenceImageInput[];
  seed?: string;
}

export interface ImageGenerateResult {
  jobId: string;
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
  model: string;
  revisedPrompt?: string;
  synthIdNote?: string;
}

export interface ImageAdapter extends BaseProviderAdapter {
  generateImage(request: ImageGenerateRequest, signal?: AbortSignal): Promise<ImageGenerateResult>;
}

export type GoogleImageAdapter = ImageAdapter;

export interface VisionEvaluateRequest {
  rubric: string;
  mediaBytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'video/mp4';
  model?: string;
  contextPrompt?: string;
}

export interface VisionEvaluateResult {
  jobId: string;
  pass: boolean;
  score: number;
  confidence: number;
  summary: string;
  issues: string[];
  model: string;
}

export interface VisionAdapter extends BaseProviderAdapter {
  evaluateMedia(
    request: VisionEvaluateRequest,
    signal?: AbortSignal,
  ): Promise<VisionEvaluateResult>;
}

export type GoogleVisionAdapter = VisionAdapter;

export interface VideoSubmitRequest {
  prompt: string;
  keyframeBytes: Uint8Array;
  keyframeMimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  aspectRatio: AspectRatio;
  durationSeconds: 5 | 10;
  model?: string;
  negativePrompt?: string;
}

export interface VideoSubmitResult {
  jobId: string;
  status: 'queued' | 'running';
  submittedAt: string;
  model: string;
}

export interface VideoPollResult {
  jobId: string;
  status: JobPollStatus;
  progress?: number;
  downloadUrl?: string;
  errorMessage?: string;
}

export interface VideoDownloadResult {
  jobId: string;
  bytes: Uint8Array;
  mimeType: 'video/mp4';
  durationSeconds: number;
  width: number;
  height: number;
}

export interface VideoAdapter extends BaseProviderAdapter {
  submitImageToVideo(request: VideoSubmitRequest, signal?: AbortSignal): Promise<VideoSubmitResult>;
  pollVideoJob(jobId: string, signal?: AbortSignal): Promise<VideoPollResult>;
  downloadVideo(
    jobId: string,
    downloadUrl?: string,
    signal?: AbortSignal,
  ): Promise<VideoDownloadResult>;
  cancelVideoJob?(jobId: string, signal?: AbortSignal): Promise<boolean>;
}

export type KlingVideoAdapter = VideoAdapter;

export interface VoiceInfo {
  voiceId: string;
  name: string;
  language?: string;
  category?: string;
}

export interface CharacterTimestamp {
  char: string;
  startSeconds: number;
  endSeconds: number;
}

export interface TtsGenerateRequest {
  text: string;
  voiceId: string;
  model?: string;
  language?: string;
  speed?: number;
}

export interface TtsGenerateResult {
  jobId: string;
  bytes: Uint8Array;
  mimeType: 'audio/wav' | 'audio/mpeg';
  durationSeconds: number;
  sampleRate: number;
  characterTimestamps: CharacterTimestamp[];
  voiceId: string;
  model: string;
}

export interface SfxGenerateRequest {
  prompt: string;
  durationSeconds: number;
  model?: string;
}

export interface SfxGenerateResult {
  jobId: string;
  bytes: Uint8Array;
  mimeType: 'audio/wav' | 'audio/mpeg';
  durationSeconds: number;
  sampleRate: number;
  model: string;
}

export interface MusicGenerateRequest {
  prompt: string;
  durationSeconds: number;
  model?: string;
}

export type MusicGenerateResult =
  | {
      skipped: false;
      jobId: string;
      bytes: Uint8Array;
      mimeType: 'audio/wav' | 'audio/mpeg';
      durationSeconds: number;
      sampleRate: number;
      model: string;
    }
  | {
      skipped: true;
      reason: string;
    };

export interface AudioAdapter extends BaseProviderAdapter {
  listVoices(signal?: AbortSignal): Promise<VoiceInfo[]>;
  generateTts(request: TtsGenerateRequest, signal?: AbortSignal): Promise<TtsGenerateResult>;
  generateSfx(request: SfxGenerateRequest, signal?: AbortSignal): Promise<SfxGenerateResult>;
  generateMusic(request: MusicGenerateRequest, signal?: AbortSignal): Promise<MusicGenerateResult>;
}

export type ElevenLabsAudioAdapter = AudioAdapter;

export interface ProviderBundle {
  text: TextAdapter;
  image: ImageAdapter;
  vision: VisionAdapter;
  video: VideoAdapter;
  audio: AudioAdapter;
}
