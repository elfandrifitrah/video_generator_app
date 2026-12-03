import { z } from 'zod';
import { DEFAULT_CONCURRENCY, DEFAULT_MODELS, PROVIDER_BASE_URLS } from '../config/defaults';
import { ProviderHttpError, SecureHttpClient } from '../security/httpClient';
import { ConcurrencyQueue, withRetry, type RetryOptions } from './retry';
import type {
  AdapterHealthResult,
  VisionAdapter,
  VisionEvaluateRequest,
  VisionEvaluateResult,
} from './types';

const VisionQaJsonSchema = z.object({
  pass: z.boolean(),
  score: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1),
  summary: z.string().min(1),
  issues: z.array(z.string()).default([]),
});

const GeminiVisionResponseSchema = z.object({
  responseId: z.string().optional(),
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z.array(z.object({ text: z.string().optional() })).default([]),
          })
          .optional(),
      }),
    )
    .optional(),
});

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

export interface GoogleVisionAdapterOptions {
  apiKey: string;
  httpClient?: SecureHttpClient;
  baseUrl?: string;
  defaultModel?: string;
  concurrency?: number;
  retryOptions?: RetryOptions;
}

export class GoogleVisionAdapter implements VisionAdapter {
  public readonly id = 'gemini';
  public readonly displayName = 'Google Gemini (Vision QA)';
  public readonly isMock = false;

  private readonly apiKey: string;
  private readonly httpClient: SecureHttpClient;
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly queue: ConcurrencyQueue;
  private readonly retryOptions: RetryOptions;

  constructor(options: GoogleVisionAdapterOptions) {
    this.apiKey = options.apiKey;
    this.httpClient =
      options.httpClient ?? new SecureHttpClient({ knownSecrets: [options.apiKey] });
    this.baseUrl = (options.baseUrl ?? PROVIDER_BASE_URLS.gemini).replace(/\/+$/, '');
    this.defaultModel = options.defaultModel ?? DEFAULT_MODELS.geminiVision;
    this.queue = new ConcurrencyQueue(options.concurrency ?? DEFAULT_CONCURRENCY.gemini);
    this.retryOptions = options.retryOptions ?? {};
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
        message: 'Gemini Vision QA endpoint reachable.',
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      const message =
        err instanceof ProviderHttpError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Gemini Vision health check failed.';
      return {
        status: 'failed',
        checkedAt: new Date().toISOString(),
        message,
        latencyMs: Date.now() - start,
      };
    }
  }

  public async evaluateMedia(
    request: VisionEvaluateRequest,
    signal?: AbortSignal,
  ): Promise<VisionEvaluateResult> {
    const model = request.model ?? this.defaultModel;
    const instruction = [
      'Evaluate the attached media against the rubric and respond ONLY with JSON matching:',
      '{"pass": boolean, "score": number (0..1), "confidence": number (0..1), "summary": string, "issues": string[]}',
      `Rubric: ${request.rubric}`,
      request.contextPrompt ? `Context: ${request.contextPrompt}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const body = {
      contents: [
        {
          role: 'user',
          parts: [
            { text: instruction },
            {
              inlineData: {
                mimeType: request.mimeType,
                data: bytesToBase64(request.mediaBytes),
              },
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.1,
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

    const parsed = GeminiVisionResponseSchema.parse(rawResponse);
    const rawText = (parsed.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim();

    if (!rawText) {
      throw new Error('Gemini Vision QA returned an empty response.');
    }

    let jsonValue: unknown;
    try {
      jsonValue = JSON.parse(rawText);
    } catch (err) {
      throw new Error(
        `Gemini Vision QA returned invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const qa = VisionQaJsonSchema.parse(jsonValue);
    return {
      jobId: parsed.responseId ?? `gemini-vision-${Date.now()}`,
      pass: qa.pass,
      score: qa.score,
      confidence: qa.confidence,
      summary: qa.summary,
      issues: qa.issues,
      model,
    };
  }
}
