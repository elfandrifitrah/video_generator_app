import { z } from 'zod';
import { DEFAULT_CONCURRENCY, DEFAULT_MODELS, PROVIDER_BASE_URLS } from '../config/defaults';
import { ProviderHttpError, SecureHttpClient } from '../security/httpClient';
import { GeminiSafetyRefusalError } from './googleText';
import { ConcurrencyQueue, withRetry, type RetryOptions } from './retry';
import type {
  AdapterHealthResult,
  ImageAdapter,
  ImageGenerateRequest,
  ImageGenerateResult,
} from './types';

const GeminiImagePartSchema = z.object({
  text: z.string().optional(),
  inlineData: z
    .object({
      mimeType: z.string().min(1),
      data: z.string().min(1),
    })
    .optional(),
});

const GeminiImageResponseSchema = z.object({
  responseId: z.string().optional(),
  promptFeedback: z
    .object({
      blockReason: z.string().optional(),
    })
    .optional(),
  candidates: z
    .array(
      z.object({
        finishReason: z.string().optional(),
        content: z
          .object({
            parts: z.array(GeminiImagePartSchema).default([]),
          })
          .optional(),
      }),
    )
    .optional(),
});

const SAFETY_FINISH_REASONS = new Set([
  'SAFETY',
  'IMAGE_SAFETY',
  'PROHIBITED_CONTENT',
  'RECITATION',
]);

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export interface GoogleImageAdapterOptions {
  apiKey: string;
  httpClient?: SecureHttpClient;
  baseUrl?: string;
  defaultModel?: string;
  imageSize?: '1K' | '2K';
  concurrency?: number;
  retryOptions?: RetryOptions;
  /** Optional 1x auto-rewrite hook invoked when Gemini refuses an image prompt for safety. */
  onSafetyRewrite?: (prompt: string, reason: string) => Promise<string>;
}

export class GoogleImageAdapter implements ImageAdapter {
  public readonly id = 'gemini';
  public readonly displayName = 'Google Gemini (Image)';
  public readonly isMock = false;

  private readonly apiKey: string;
  private readonly httpClient: SecureHttpClient;
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly imageSize: '1K' | '2K';
  private readonly queue: ConcurrencyQueue;
  private readonly retryOptions: RetryOptions;
  private readonly onSafetyRewrite?: (prompt: string, reason: string) => Promise<string>;

  constructor(options: GoogleImageAdapterOptions) {
    this.apiKey = options.apiKey;
    this.httpClient =
      options.httpClient ?? new SecureHttpClient({ knownSecrets: [options.apiKey] });
    this.baseUrl = (options.baseUrl ?? PROVIDER_BASE_URLS.gemini).replace(/\/+$/, '');
    this.defaultModel = options.defaultModel ?? DEFAULT_MODELS.geminiImage;
    this.imageSize = options.imageSize ?? DEFAULT_MODELS.geminiImageSize;
    this.queue = new ConcurrencyQueue(options.concurrency ?? DEFAULT_CONCURRENCY.gemini);
    this.retryOptions = options.retryOptions ?? {};
    this.onSafetyRewrite = options.onSafetyRewrite;
  }

  public async healthCheck(signal?: AbortSignal): Promise<AdapterHealthResult> {
    const start = Date.now();
    try {
      await this.httpClient.request({
        provider: 'gemini',
        url: `${this.baseUrl}/models`,
        method: 'GET',
        headers: {
          'x-goog-api-key': this.apiKey,
        },
        signal,
      });
      return {
        status: 'ok',
        checkedAt: new Date().toISOString(),
        message: 'Gemini image endpoint reachable.',
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      const message =
        err instanceof ProviderHttpError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Gemini image health check failed.';
      return {
        status: 'failed',
        checkedAt: new Date().toISOString(),
        message,
        latencyMs: Date.now() - start,
      };
    }
  }

  public async generateImage(
    request: ImageGenerateRequest,
    signal?: AbortSignal,
  ): Promise<ImageGenerateResult> {
    try {
      return await this.executeGenerateImage(request, signal);
    } catch (err) {
      if (err instanceof GeminiSafetyRefusalError && this.onSafetyRewrite) {
        const rewrittenPrompt = await this.onSafetyRewrite(
          request.prompt,
          err.blockReason ?? err.finishReason,
        );
        const result = await this.executeGenerateImage(
          { ...request, prompt: rewrittenPrompt },
          signal,
        );
        return {
          ...result,
          revisedPrompt: rewrittenPrompt,
        };
      }
      throw err;
    }
  }

  private async executeGenerateImage(
    request: ImageGenerateRequest,
    signal?: AbortSignal,
  ): Promise<ImageGenerateResult> {
    const model = request.model ?? this.defaultModel;
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

    for (const ref of request.references ?? []) {
      parts.push({ text: `Reference image (${ref.label}):` });
      parts.push({
        inlineData: {
          mimeType: ref.mimeType,
          data: bytesToBase64(ref.bytes),
        },
      });
    }
    parts.push({ text: request.prompt });

    const body = {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          aspectRatio: request.aspectRatio,
          imageSize: this.imageSize,
        },
      },
    };

    const rawResponse = await this.queue.run(() =>
      withRetry(
        async () => {
          const res = await this.httpClient.request({
            provider: 'gemini',
            url: `${this.baseUrl}/models/${encodeURIComponent(model)}:generateContent`,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': this.apiKey,
            },
            body: JSON.stringify(body),
            signal,
          });
          return res.json() as Promise<unknown>;
        },
        { ...this.retryOptions, signal },
      ),
    );

    const parsed = GeminiImageResponseSchema.parse(rawResponse);

    const blockReason = parsed.promptFeedback?.blockReason ?? null;
    if (blockReason) {
      throw new GeminiSafetyRefusalError('BLOCKED', blockReason);
    }

    const candidate = parsed.candidates?.[0];
    if (!candidate) {
      throw new Error('Gemini image generation returned no candidates.');
    }

    if (candidate.finishReason && SAFETY_FINISH_REASONS.has(candidate.finishReason)) {
      throw new GeminiSafetyRefusalError(candidate.finishReason, null);
    }

    const imagePart = (candidate.content?.parts ?? []).find(
      (part) => part.inlineData !== undefined,
    );
    if (!imagePart?.inlineData) {
      throw new Error('Gemini image response did not contain inlineData image bytes.');
    }

    const mimeType =
      imagePart.inlineData.mimeType === 'image/jpeg' ||
      imagePart.inlineData.mimeType === 'image/webp'
        ? imagePart.inlineData.mimeType
        : 'image/png';

    const bytes = base64ToBytes(imagePart.inlineData.data);
    const width = request.aspectRatio === '9:16' ? 1080 : 1920;
    const height = request.aspectRatio === '9:16' ? 1920 : 1080;

    return {
      jobId: parsed.responseId ?? `gemini-img-${Date.now()}`,
      bytes,
      mimeType,
      width,
      height,
      model,
      synthIdNote: 'Generated by Google Gemini; includes invisible SynthID watermark.',
    };
  }
}
