import { z } from 'zod';
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_MODELS,
  ELEVENLABS_LIMITS,
  PROVIDER_BASE_URLS,
} from '../config/defaults';
import { ProviderHttpError, SecureHttpClient } from '../security/httpClient';
import { ConcurrencyQueue, withRetry, type RetryOptions } from './retry';
import type {
  AdapterHealthResult,
  AudioAdapter,
  CharacterTimestamp,
  MusicGenerateRequest,
  MusicGenerateResult,
  SfxGenerateRequest,
  SfxGenerateResult,
  TtsGenerateRequest,
  TtsGenerateResult,
  VoiceInfo,
} from './types';

const ElevenLabsVoicesResponseSchema = z.object({
  voices: z
    .array(
      z.object({
        voice_id: z.string().min(1),
        name: z.string().min(1),
        category: z.string().optional(),
        labels: z.record(z.string(), z.string()).optional(),
      }),
    )
    .default([]),
});

const ElevenLabsTtsWithTimestampsSchema = z.object({
  audio_base64: z.string().min(1),
  alignment: z
    .object({
      characters: z.array(z.string()),
      character_start_times_seconds: z.array(z.number()),
      character_end_times_seconds: z.array(z.number()),
    })
    .nullable()
    .optional(),
});

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export interface ElevenLabsAudioAdapterOptions {
  apiKey: string;
  httpClient?: SecureHttpClient;
  baseUrl?: string;
  defaultTtsModel?: string;
  concurrency?: number;
  retryOptions?: RetryOptions;
}

export class ElevenLabsAudioAdapter implements AudioAdapter {
  public readonly id = 'elevenlabs';
  public readonly displayName = 'ElevenLabs (TTS, SFX, Music)';
  public readonly isMock = false;

  private readonly apiKey: string;
  private readonly httpClient: SecureHttpClient;
  private readonly baseUrl: string;
  private readonly defaultTtsModel: string;
  private readonly queue: ConcurrencyQueue;
  private readonly retryOptions: RetryOptions;

  constructor(options: ElevenLabsAudioAdapterOptions) {
    this.apiKey = options.apiKey;
    this.httpClient =
      options.httpClient ?? new SecureHttpClient({ knownSecrets: [options.apiKey] });
    this.baseUrl = (options.baseUrl ?? PROVIDER_BASE_URLS.elevenLabs).replace(/\/+$/, '');
    this.defaultTtsModel = options.defaultTtsModel ?? DEFAULT_MODELS.elevenLabsTts;
    this.queue = new ConcurrencyQueue(options.concurrency ?? DEFAULT_CONCURRENCY.elevenLabs);
    this.retryOptions = options.retryOptions ?? {};
  }

  public async listVoices(signal?: AbortSignal): Promise<VoiceInfo[]> {
    const response = await this.httpClient.request({
      provider: 'elevenlabs',
      url: `${this.baseUrl}/voices`,
      method: 'GET',
      headers: {
        'xi-api-key': this.apiKey,
      },
      signal,
    });
    const parsed = ElevenLabsVoicesResponseSchema.parse(await response.json());
    return parsed.voices.map((v) => ({
      voiceId: v.voice_id,
      name: v.name,
      category: v.category,
      language: v.labels?.language,
    }));
  }

  public async healthCheck(signal?: AbortSignal): Promise<AdapterHealthResult> {
    const start = Date.now();
    try {
      const voices = await this.listVoices(signal);
      return {
        status: 'ok',
        checkedAt: new Date().toISOString(),
        message: `Connected to ElevenLabs (${voices.length} voices available).`,
        latencyMs: Date.now() - start,
        details: { voiceCount: voices.length },
      };
    } catch (err) {
      const message =
        err instanceof ProviderHttpError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'ElevenLabs health check failed.';
      return {
        status: 'failed',
        checkedAt: new Date().toISOString(),
        message,
        latencyMs: Date.now() - start,
      };
    }
  }

  public async generateTts(
    request: TtsGenerateRequest,
    signal?: AbortSignal,
  ): Promise<TtsGenerateResult> {
    const model = request.model ?? this.defaultTtsModel;
    const body = {
      text: request.text,
      model_id: model,
      ...(request.speed !== undefined ? { voice_settings: { speed: request.speed } } : {}),
    };

    const { rawResponse, requestId } = await this.queue.run(() =>
      withRetry(
        async () => {
          const res = await this.httpClient.request({
            provider: 'elevenlabs',
            url: `${this.baseUrl}/text-to-speech/${encodeURIComponent(request.voiceId)}/with-timestamps`,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'xi-api-key': this.apiKey,
            },
            body: JSON.stringify(body),
            signal,
          });
          const reqId = res.headers.get('request-id') ?? `el-tts-${Date.now()}`;
          return {
            rawResponse: (await res.json()) as unknown,
            requestId: reqId,
          };
        },
        { ...this.retryOptions, signal },
      ),
    );

    const parsed = ElevenLabsTtsWithTimestampsSchema.parse(rawResponse);
    const bytes = base64ToBytes(parsed.audio_base64);

    const characterTimestamps: CharacterTimestamp[] = [];
    if (parsed.alignment) {
      const { characters, character_start_times_seconds, character_end_times_seconds } =
        parsed.alignment;
      const len = Math.min(
        characters.length,
        character_start_times_seconds.length,
        character_end_times_seconds.length,
      );
      for (let i = 0; i < len; i += 1) {
        characterTimestamps.push({
          char: characters[i] ?? '',
          startSeconds: character_start_times_seconds[i] ?? 0,
          endSeconds: character_end_times_seconds[i] ?? 0,
        });
      }
    }

    const lastEnd = characterTimestamps[characterTimestamps.length - 1]?.endSeconds ?? 0;
    const durationSeconds = lastEnd > 0 ? lastEnd : Math.max(0.5, request.text.length * 0.06);

    return {
      jobId: requestId,
      bytes,
      mimeType: 'audio/mpeg',
      durationSeconds,
      sampleRate: 44100,
      characterTimestamps,
      voiceId: request.voiceId,
      model,
    };
  }

  public async generateSfx(
    request: SfxGenerateRequest,
    signal?: AbortSignal,
  ): Promise<SfxGenerateResult> {
    const durationSeconds = Math.min(
      ELEVENLABS_LIMITS.sfxMaxDurationSeconds,
      Math.max(ELEVENLABS_LIMITS.sfxMinDurationSeconds, request.durationSeconds),
    );

    const { bytes, requestId } = await this.queue.run(() =>
      withRetry(
        async () => {
          const res = await this.httpClient.request({
            provider: 'elevenlabs',
            url: `${this.baseUrl}${DEFAULT_MODELS.elevenLabsSfxPath}`,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'xi-api-key': this.apiKey,
            },
            body: JSON.stringify({
              text: request.prompt,
              duration_seconds: durationSeconds,
            }),
            signal,
          });
          const reqId = res.headers.get('request-id') ?? `el-sfx-${Date.now()}`;
          return {
            bytes: new Uint8Array(await res.arrayBuffer()),
            requestId: reqId,
          };
        },
        { ...this.retryOptions, signal },
      ),
    );

    return {
      jobId: requestId,
      bytes,
      mimeType: 'audio/mpeg',
      durationSeconds,
      sampleRate: 44100,
      model: request.model ?? 'elevenlabs-sound-generation',
    };
  }

  public async generateMusic(
    request: MusicGenerateRequest,
    signal?: AbortSignal,
  ): Promise<MusicGenerateResult> {
    const musicLengthMs = Math.min(
      ELEVENLABS_LIMITS.musicMaxLengthMs,
      Math.max(ELEVENLABS_LIMITS.musicMinLengthMs, Math.round(request.durationSeconds * 1000)),
    );

    try {
      const { bytes, requestId } = await this.queue.run(() =>
        withRetry(
          async () => {
            const res = await this.httpClient.request({
              provider: 'elevenlabs',
              url: `${this.baseUrl}${DEFAULT_MODELS.elevenLabsMusicPath}`,
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'xi-api-key': this.apiKey,
              },
              body: JSON.stringify({
                prompt: request.prompt,
                music_length_ms: musicLengthMs,
              }),
              signal,
            });
            const reqId = res.headers.get('request-id') ?? `el-music-${Date.now()}`;
            return {
              bytes: new Uint8Array(await res.arrayBuffer()),
              requestId: reqId,
            };
          },
          { ...this.retryOptions, signal },
        ),
      );

      return {
        skipped: false,
        jobId: requestId,
        bytes,
        mimeType: 'audio/mpeg',
        durationSeconds: musicLengthMs / 1000,
        sampleRate: 44100,
        model: request.model ?? 'elevenlabs-music',
      };
    } catch (err) {
      if (
        err instanceof ProviderHttpError &&
        (err.status === 401 || err.status === 403 || err.status === 404)
      ) {
        return {
          skipped: true,
          reason: `ElevenLabs Music unavailable for this account/plan (HTTP ${err.status}). You may import a licensed music track manually.`,
        };
      }
      throw err;
    }
  }
}
