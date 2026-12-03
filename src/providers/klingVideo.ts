import { z } from 'zod';
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_MODELS,
  PROVIDER_BASE_URLS,
  type KlingMode,
} from '../config/defaults';
import { ProviderHttpError, SecureHttpClient } from '../security/httpClient';
import { KlingJwtSigner } from '../security/jwt';
import { ConcurrencyQueue, defaultSleep, withRetry, type RetryOptions } from './retry';
import type {
  AdapterHealthResult,
  JobPollStatus,
  VideoAdapter,
  VideoDownloadResult,
  VideoPollResult,
  VideoSubmitRequest,
  VideoSubmitResult,
} from './types';

const KlingCreateResponseSchema = z.object({
  code: z.number().int(),
  message: z.string().optional(),
  request_id: z.string().optional(),
  data: z
    .object({
      task_id: z.string().min(1),
      task_status: z.string().optional(),
    })
    .optional(),
});

const KlingPollResponseSchema = z.object({
  code: z.number().int(),
  message: z.string().optional(),
  data: z
    .object({
      task_id: z.string().min(1),
      task_status: z.string(),
      task_status_msg: z.string().optional(),
      task_result: z
        .object({
          videos: z
            .array(
              z.object({
                id: z.string().optional(),
                url: z.string().url(),
                duration: z.union([z.string(), z.number()]).optional(),
              }),
            )
            .default([]),
        })
        .optional(),
    })
    .optional(),
});

function bytesToRawBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function mapKlingStatus(status: string): JobPollStatus {
  switch (status.toLowerCase()) {
    case 'submitted':
      return 'queued';
    case 'processing':
      return 'running';
    case 'succeed':
    case 'succeeded':
      return 'succeeded';
    case 'cancelled':
    case 'canceled':
      return 'cancelled';
    default:
      return 'failed';
  }
}

export interface KlingVideoAdapterOptions {
  accessKey: string;
  secretKey: string;
  httpClient?: SecureHttpClient;
  baseUrl?: string;
  defaultModel?: string;
  defaultMode?: KlingMode;
  concurrency?: number;
  retryOptions?: RetryOptions;
  /** Invoked immediately after Kling returns a task_id, before any polling begins. */
  onJobCreated?: (taskId: string) => void | Promise<void>;
  /** Optional custom sleep for polling in unit tests. */
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export class KlingVideoAdapter implements VideoAdapter {
  public readonly id = 'kling';
  public readonly displayName = 'Kling AI (Image-to-Video)';
  public readonly isMock = false;

  private readonly signer: KlingJwtSigner;
  private readonly httpClient: SecureHttpClient;
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly defaultMode: KlingMode;
  private readonly queue: ConcurrencyQueue;
  private readonly retryOptions: RetryOptions;
  private readonly onJobCreated?: (taskId: string) => void | Promise<void>;
  private readonly sleepImpl: (ms: number, signal?: AbortSignal) => Promise<void>;

  constructor(options: KlingVideoAdapterOptions) {
    this.signer = new KlingJwtSigner(options.accessKey, options.secretKey);
    this.httpClient =
      options.httpClient ??
      new SecureHttpClient({ knownSecrets: [options.accessKey, options.secretKey] });
    this.baseUrl = (options.baseUrl ?? PROVIDER_BASE_URLS.kling).replace(/\/+$/, '');
    this.defaultModel = options.defaultModel ?? DEFAULT_MODELS.klingVideo;
    this.defaultMode = options.defaultMode ?? DEFAULT_MODELS.klingMode;
    this.queue = new ConcurrencyQueue(options.concurrency ?? DEFAULT_CONCURRENCY.kling);
    this.retryOptions = options.retryOptions ?? {};
    this.onJobCreated = options.onJobCreated;
    this.sleepImpl = options.sleepImpl ?? defaultSleep;
  }

  /**
   * Kling does not expose a documented free health-check probe endpoint.
   * Returns `unverified` so the UI clearly distinguishes it from live-tested providers.
   */
  public async healthCheck(): Promise<AdapterHealthResult> {
    return {
      status: 'unverified',
      checkedAt: new Date().toISOString(),
      message:
        'Kling has no free health-check endpoint; run the in-app Smoke Test to verify live credentials and browser CORS.',
      details: { requiresSmokeTest: true },
    };
  }

  public async submitImageToVideo(
    request: VideoSubmitRequest,
    signal?: AbortSignal,
  ): Promise<VideoSubmitResult> {
    const model = request.model ?? this.defaultModel;
    const rawBase64 = bytesToRawBase64(request.keyframeBytes);

    const payload = {
      model_name: model,
      mode: this.defaultMode,
      duration: String(request.durationSeconds),
      image: rawBase64,
      prompt: request.prompt,
      ...(request.negativePrompt ? { negative_prompt: request.negativePrompt } : {}),
    };

    const rawResponse = await this.queue.run(() =>
      withRetry(
        async () => {
          const token = await this.signer.getToken();
          const res = await this.httpClient.request({
            provider: 'kling',
            url: `${this.baseUrl}/v1/videos/image2video`,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(payload),
            signal,
          });
          return res.json() as Promise<unknown>;
        },
        { ...this.retryOptions, signal },
      ),
    );

    const parsed = KlingCreateResponseSchema.parse(rawResponse);
    if (parsed.code !== 0 || !parsed.data?.task_id) {
      throw new Error(
        `Kling image2video creation failed (code ${parsed.code}): ${parsed.message ?? 'Unknown error'}`,
      );
    }

    const taskId = parsed.data.task_id;
    if (this.onJobCreated) {
      await this.onJobCreated(taskId);
    }

    return {
      jobId: taskId,
      status: 'queued',
      submittedAt: new Date().toISOString(),
      model,
    };
  }

  public async pollVideoJob(jobId: string, signal?: AbortSignal): Promise<VideoPollResult> {
    const rawResponse = await withRetry(
      async () => {
        const token = await this.signer.getToken();
        const res = await this.httpClient.request({
          provider: 'kling',
          url: `${this.baseUrl}/v1/videos/image2video/${encodeURIComponent(jobId)}`,
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal,
        });
        return res.json() as Promise<unknown>;
      },
      { ...this.retryOptions, signal },
    );

    const parsed = KlingPollResponseSchema.parse(rawResponse);
    if (parsed.code !== 0 || !parsed.data) {
      return {
        jobId,
        status: 'failed',
        errorMessage: parsed.message ?? `Kling poll error code ${parsed.code}`,
      };
    }

    const mappedStatus = mapKlingStatus(parsed.data.task_status);
    const firstVideo = parsed.data.task_result?.videos[0];
    return {
      jobId: parsed.data.task_id,
      status: mappedStatus,
      downloadUrl: firstVideo?.url,
      errorMessage: mappedStatus === 'failed' ? parsed.data.task_status_msg : undefined,
    };
  }

  public async waitForVideo(
    jobId: string,
    options: { pollIntervalMs?: number; maxPolls?: number; signal?: AbortSignal } = {},
  ): Promise<VideoPollResult> {
    const pollIntervalMs = options.pollIntervalMs ?? 5000;
    const maxPolls = options.maxPolls ?? 120;

    for (let i = 0; i < maxPolls; i += 1) {
      const result = await this.pollVideoJob(jobId, options.signal);
      if (
        result.status === 'succeeded' ||
        result.status === 'failed' ||
        result.status === 'cancelled'
      ) {
        return result;
      }
      await this.sleepImpl(pollIntervalMs, options.signal);
    }

    return {
      jobId,
      status: 'failed',
      errorMessage: `Timed out waiting for Kling job ${jobId} after ${maxPolls} polls.`,
    };
  }

  public async downloadVideo(
    jobId: string,
    downloadUrl?: string,
    signal?: AbortSignal,
  ): Promise<VideoDownloadResult> {
    if (!downloadUrl) {
      throw new Error(`downloadUrl is required to download Kling video for job ${jobId}.`);
    }

    let response: Response;
    try {
      response = await withRetry(
        () =>
          this.httpClient.request({
            provider: 'kling',
            url: downloadUrl,
            method: 'GET',
            signal,
          }),
        { ...this.retryOptions, signal },
      );
    } catch (err) {
      if (err instanceof ProviderHttpError && err.isCorsOrNetworkError) {
        throw new ProviderHttpError(
          `[kling] Failed to download video due to browser CORS or network restriction. Configure the Cloudflare Worker proxy in Settings (docs/PROXY.md).`,
          {
            provider: 'kling',
            status: null,
            requestId: null,
            isCorsOrNetworkError: true,
            corsHint: err.corsHint,
            responseSnippet: null,
          },
        );
      }
      throw err;
    }

    const buffer = await response.arrayBuffer();
    return {
      jobId,
      bytes: new Uint8Array(buffer),
      mimeType: 'video/mp4',
      durationSeconds: DEFAULT_MODELS.klingDurationSeconds,
      width: 1920,
      height: 1080,
    };
  }
}
