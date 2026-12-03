import { z } from 'zod';
import { DEFAULT_CONCURRENCY, DEFAULT_MODELS, PROVIDER_BASE_URLS } from '../config/defaults';
import { ProviderHttpError, SecureHttpClient } from '../security/httpClient';
import { ConcurrencyQueue, withRetry, type RetryOptions } from './retry';
import type {
  AdapterHealthResult,
  TextAdapter,
  TextGenerateRequest,
  TextGenerateResult,
} from './types';

export class GeminiSafetyRefusalError extends Error {
  readonly finishReason: string;
  readonly blockReason: string | null;

  constructor(finishReason: string, blockReason: string | null = null) {
    super(
      `Gemini refused generation (finishReason: ${finishReason}${blockReason ? `, blockReason: ${blockReason}` : ''}).`,
    );
    this.name = 'GeminiSafetyRefusalError';
    this.finishReason = finishReason;
    this.blockReason = blockReason;
  }
}

const GeminiModelSchema = z.object({
  name: z.string().min(1),
  displayName: z.string().optional(),
  supportedGenerationMethods: z.array(z.string()).optional(),
});

const GeminiModelsListResponseSchema = z.object({
  models: z.array(GeminiModelSchema).default([]),
});

const GeminiPartSchema = z.object({
  text: z.string().optional(),
});

const GeminiCandidateSchema = z.object({
  content: z
    .object({
      parts: z.array(GeminiPartSchema).default([]),
    })
    .optional(),
  finishReason: z.string().optional(),
});

const GeminiGenerateResponseSchema = z.object({
  responseId: z.string().optional(),
  candidates: z.array(GeminiCandidateSchema).optional(),
  promptFeedback: z
    .object({
      blockReason: z.string().optional(),
    })
    .optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().int().nonnegative().optional(),
      candidatesTokenCount: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

export interface GoogleTextAdapterOptions {
  apiKey: string;
  httpClient?: SecureHttpClient;
  baseUrl?: string;
  defaultModel?: string;
  concurrency?: number;
  retryOptions?: RetryOptions;
}

const SAFETY_FINISH_REASONS = new Set(['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'SPII']);

export class GoogleTextAdapter implements TextAdapter {
  public readonly id = 'gemini';
  public readonly displayName = 'Google Gemini (Text)';
  public readonly isMock = false;

  private readonly apiKey: string;
  private readonly httpClient: SecureHttpClient;
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly queue: ConcurrencyQueue;
  private readonly retryOptions: RetryOptions;

  constructor(options: GoogleTextAdapterOptions) {
    this.apiKey = options.apiKey;
    this.httpClient =
      options.httpClient ?? new SecureHttpClient({ knownSecrets: [options.apiKey] });
    this.baseUrl = (options.baseUrl ?? PROVIDER_BASE_URLS.gemini).replace(/\/+$/, '');
    this.defaultModel = options.defaultModel ?? DEFAULT_MODELS.geminiText;
    this.queue = new ConcurrencyQueue(options.concurrency ?? DEFAULT_CONCURRENCY.gemini);
    this.retryOptions = options.retryOptions ?? {};
  }

  public async listModels(signal?: AbortSignal): Promise<string[]> {
    const response = await this.httpClient.request({
      provider: 'gemini',
      url: `${this.baseUrl}/models`,
      method: 'GET',
      headers: {
        'x-goog-api-key': this.apiKey,
      },
      signal,
    });
    const parsed = GeminiModelsListResponseSchema.parse(await response.json());
    return parsed.models.map((m) => m.name.replace(/^models\//, ''));
  }

  public async healthCheck(signal?: AbortSignal): Promise<AdapterHealthResult> {
    const start = Date.now();
    try {
      const models = await this.listModels(signal);
      return {
        status: 'ok',
        checkedAt: new Date().toISOString(),
        message: `Connected to Gemini API (${models.length} models visible).`,
        latencyMs: Date.now() - start,
        details: { modelCount: models.length },
      };
    } catch (err) {
      const message =
        err instanceof ProviderHttpError
          ? `${err.message}${err.corsHint ? ` — ${err.corsHint}` : ''}`
          : err instanceof Error
            ? err.message
            : 'Gemini health check failed.';
      return {
        status: 'failed',
        checkedAt: new Date().toISOString(),
        message,
        latencyMs: Date.now() - start,
      };
    }
  }

  public async generateText(
    request: TextGenerateRequest,
    signal?: AbortSignal,
  ): Promise<TextGenerateResult<string>> {
    const model = request.model ?? this.defaultModel;
    const body = {
      ...(request.systemInstruction
        ? { systemInstruction: { parts: [{ text: request.systemInstruction }] } }
        : {}),
      contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
      generationConfig: {
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.responseMimeType ? { responseMimeType: request.responseMimeType } : {}),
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

    const parsed = GeminiGenerateResponseSchema.parse(rawResponse);

    const blockReason = parsed.promptFeedback?.blockReason ?? null;
    if (blockReason) {
      throw new GeminiSafetyRefusalError('BLOCKED', blockReason);
    }

    const candidate = parsed.candidates?.[0];
    if (!candidate) {
      throw new Error('Gemini returned no candidates.');
    }

    if (candidate.finishReason && SAFETY_FINISH_REASONS.has(candidate.finishReason)) {
      throw new GeminiSafetyRefusalError(candidate.finishReason, null);
    }

    const rawText = (candidate.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim();

    if (!rawText) {
      throw new Error('Gemini returned an empty text response.');
    }

    return {
      jobId: parsed.responseId ?? `gemini-text-${Date.now()}`,
      data: rawText,
      rawText,
      model,
      usageTokens:
        parsed.usageMetadata?.promptTokenCount !== undefined &&
        parsed.usageMetadata?.candidatesTokenCount !== undefined
          ? {
              input: parsed.usageMetadata.promptTokenCount,
              output: parsed.usageMetadata.candidatesTokenCount,
            }
          : undefined,
    };
  }

  public async generateStructured<T>(
    request: TextGenerateRequest,
    parse: (raw: unknown) => T,
    signal?: AbortSignal,
  ): Promise<TextGenerateResult<T>> {
    const result = await this.generateText(
      {
        ...request,
        responseMimeType: 'application/json',
      },
      signal,
    );

    let jsonValue: unknown;
    try {
      jsonValue = JSON.parse(result.rawText);
    } catch (err) {
      throw new Error(
        `Gemini returned invalid JSON for structured request: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    return {
      ...result,
      data: parse(jsonValue),
    };
  }
}
