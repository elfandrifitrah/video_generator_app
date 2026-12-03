import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ElevenLabsAudioAdapter } from '../../src/providers/elevenLabsAudio';
import { GoogleImageAdapter } from '../../src/providers/googleImage';
import { GeminiSafetyRefusalError, GoogleTextAdapter } from '../../src/providers/googleText';
import { GoogleVisionAdapter } from '../../src/providers/googleVision';
import { KlingVideoAdapter } from '../../src/providers/klingVideo';
import { ProviderHttpError, SecureHttpClient } from '../../src/security/httpClient';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('GoogleTextAdapter', () => {
  it('sends x-goog-api-key header, checks health, and validates structured JSON', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      expect(headers.get('x-goog-api-key')).toBe('AIzaSyFakeTestKey1234567890');
      expect(url).not.toContain('key=');

      if (url.endsWith('/models')) {
        return jsonResponse({ models: [{ name: 'models/gemini-2.5-flash' }] });
      }
      return jsonResponse({
        responseId: 'resp-text-1',
        candidates: [
          {
            finishReason: 'STOP',
            content: { parts: [{ text: '{"title":"Luma Leaf","beats":4}' }] },
          },
        ],
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 24 },
      });
    });

    const adapter = new GoogleTextAdapter({
      apiKey: 'AIzaSyFakeTestKey1234567890',
      httpClient: new SecureHttpClient({ fetchImpl: fetchMock }),
    });

    const health = await adapter.healthCheck();
    expect(health.status).toBe('ok');

    const schema = z.object({ title: z.string(), beats: z.number() });
    const structured = await adapter.generateStructured({ prompt: 'Plan episode' }, (raw) =>
      schema.parse(raw),
    );
    expect(structured.data).toEqual({ title: 'Luma Leaf', beats: 4 });
    expect(structured.jobId).toBe('resp-text-1');
  });

  it('throws GeminiSafetyRefusalError on SAFETY finishReason and fails healthCheck on HTTP 401', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith('/models')) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      return jsonResponse({
        candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }],
      });
    });

    const adapter = new GoogleTextAdapter({
      apiKey: 'AIzaSyFakeTestKey1234567890',
      httpClient: new SecureHttpClient({ fetchImpl: fetchMock }),
    });

    const health = await adapter.healthCheck();
    expect(health.status).toBe('failed');

    await expect(adapter.generateText({ prompt: 'unsafe' })).rejects.toBeInstanceOf(
      GeminiSafetyRefusalError,
    );
  });
});

describe('GoogleImageAdapter', () => {
  it('sends inlineData references, imageConfig, and retries once via onSafetyRewrite on refusal', async () => {
    let calls = 0;
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
      calls += 1;
      const body = JSON.parse(String(init?.body)) as {
        contents: Array<{ parts: Array<{ text?: string; inlineData?: { data: string } }> }>;
        generationConfig: {
          responseModalities: string[];
          imageConfig: { aspectRatio: string; imageSize: string };
        };
      };

      expect(body.generationConfig.responseModalities).toEqual(['TEXT', 'IMAGE']);
      expect(body.generationConfig.imageConfig).toEqual({ aspectRatio: '9:16', imageSize: '1K' });
      expect(body.contents[0]?.parts.some((p) => p.inlineData !== undefined)).toBe(true);

      if (calls === 1) {
        return jsonResponse({
          promptFeedback: { blockReason: 'SAFETY' },
        });
      }

      return jsonResponse({
        responseId: 'resp-img-2',
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'image/png',
                    data: btoa('fake-png-bytes'),
                  },
                },
              ],
            },
          },
        ],
      });
    });

    const onSafetyRewrite = vi.fn(async (prompt: string) => `${prompt} (gentle storybook)`);
    const adapter = new GoogleImageAdapter({
      apiKey: 'AIzaSyFakeTestKey1234567890',
      httpClient: new SecureHttpClient({ fetchImpl: fetchMock }),
      onSafetyRewrite,
    });

    const result = await adapter.generateImage({
      prompt: 'Luma Leaf hopping',
      aspectRatio: '9:16',
      references: [{ label: 'LUMA_LEAF', bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png' }],
    });

    expect(onSafetyRewrite).toHaveBeenCalledTimes(1);
    expect(result.revisedPrompt).toBe('Luma Leaf hopping (gentle storybook)');
    expect(result.synthIdNote).toContain('SynthID');
    expect(result.width).toBe(1080);
    expect(result.height).toBe(1920);
    expect(result.bytes.length).toBeGreaterThan(0);
  });
});

describe('GoogleVisionAdapter', () => {
  it('validates multimodal QA JSON and rejects malformed QA payloads', async () => {
    let malformed = false;
    const fetchMock = vi.fn<typeof fetch>(async () => {
      if (malformed) {
        return jsonResponse({
          candidates: [{ content: { parts: [{ text: '{"pass":"not-a-boolean"}' }] } }],
        });
      }
      return jsonResponse({
        responseId: 'resp-qa-1',
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    pass: true,
                    score: 0.92,
                    confidence: 0.9,
                    summary: 'Character matches canonical reference.',
                    issues: [],
                  }),
                },
              ],
            },
          },
        ],
      });
    });

    const adapter = new GoogleVisionAdapter({
      apiKey: 'AIzaSyFakeTestKey1234567890',
      httpClient: new SecureHttpClient({ fetchImpl: fetchMock }),
    });

    const ok = await adapter.evaluateMedia({
      rubric: 'Verify LUMA_LEAF consistency',
      mediaBytes: new Uint8Array([1, 2, 3, 4]),
      mimeType: 'image/png',
    });
    expect(ok.pass).toBe(true);
    expect(ok.score).toBe(0.92);

    malformed = true;
    await expect(
      adapter.evaluateMedia({
        rubric: 'Verify LUMA_LEAF consistency',
        mediaBytes: new Uint8Array([1, 2, 3, 4]),
        mimeType: 'image/png',
      }),
    ).rejects.toThrow();
  });
});

describe('KlingVideoAdapter', () => {
  it('reports unverified healthCheck, sends raw base64, persists taskId before polling, and downloads MP4', async () => {
    const events: string[] = [];
    let pollCalls = 0;

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/v1/videos/image2video')) {
        const auth = new Headers(init?.headers).get('Authorization') ?? '';
        expect(auth.startsWith('Bearer ')).toBe(true);
        const body = JSON.parse(String(init?.body)) as { image: string; duration: string };
        expect(body.image.startsWith('data:')).toBe(false);
        expect(body.duration).toBe('5');
        events.push('created');
        return jsonResponse({
          code: 0,
          data: { task_id: 'kling-task-42', task_status: 'submitted' },
        });
      }

      if (url.includes('/v1/videos/image2video/kling-task-42')) {
        pollCalls += 1;
        events.push(`poll-${pollCalls}`);
        if (pollCalls === 1) {
          return jsonResponse({
            code: 0,
            data: { task_id: 'kling-task-42', task_status: 'processing' },
          });
        }
        return jsonResponse({
          code: 0,
          data: {
            task_id: 'kling-task-42',
            task_status: 'succeed',
            task_result: {
              videos: [{ url: 'https://cdn.klingai.com/videos/kling-task-42.mp4' }],
            },
          },
        });
      }

      if (url === 'https://cdn.klingai.com/videos/kling-task-42.mp4') {
        events.push('downloaded');
        return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), {
          status: 200,
          headers: { 'Content-Type': 'video/mp4' },
        });
      }

      throw new Error(`Unexpected URL: ${url}`);
    });

    const adapter = new KlingVideoAdapter({
      accessKey: 'kling-ak-test',
      secretKey: 'kling-sk-test',
      httpClient: new SecureHttpClient({ fetchImpl: fetchMock }),
      onJobCreated: (taskId) => {
        events.push(`persisted:${taskId}`);
      },
      sleepImpl: async () => undefined,
    });

    const health = await adapter.healthCheck();
    expect(health.status).toBe('unverified');

    const submitted = await adapter.submitImageToVideo({
      prompt: 'Gentle push-in on Luma Leaf',
      keyframeBytes: new Uint8Array([10, 20, 30]),
      keyframeMimeType: 'image/png',
      aspectRatio: '16:9',
      durationSeconds: 5,
    });
    expect(submitted.jobId).toBe('kling-task-42');

    const finalPoll = await adapter.waitForVideo(submitted.jobId, { pollIntervalMs: 1 });
    expect(finalPoll.status).toBe('succeeded');
    expect(finalPoll.downloadUrl).toBe('https://cdn.klingai.com/videos/kling-task-42.mp4');

    const downloaded = await adapter.downloadVideo(submitted.jobId, finalPoll.downloadUrl);
    expect(downloaded.bytes.length).toBe(8);
    expect(events).toEqual([
      'created',
      'persisted:kling-task-42',
      'poll-1',
      'poll-2',
      'downloaded',
    ]);
  });

  it('surfaces a clear CORS/proxy error hint when video download fails on network/CORS', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });

    const adapter = new KlingVideoAdapter({
      accessKey: 'kling-ak-test',
      secretKey: 'kling-sk-test',
      httpClient: new SecureHttpClient({ fetchImpl: fetchMock }),
    });

    await expect(
      adapter.downloadVideo('kling-task-42', 'https://cdn.klingai.com/videos/kling-task-42.mp4'),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ProviderHttpError &&
        err.isCorsOrNetworkError &&
        err.message.includes('Cloudflare Worker proxy'),
    );
  });
});

describe('ElevenLabsAudioAdapter', () => {
  it('checks health, parses TTS character timestamps, clamps SFX duration, and gracefully skips Music on 403', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      expect(headers.get('xi-api-key')).toBe('sk_test_elevenlabs_secret_key');

      if (url.endsWith('/voices')) {
        return jsonResponse({
          voices: [{ voice_id: 'v-1', name: 'Warm Narrator', category: 'premade' }],
        });
      }

      if (url.includes('/text-to-speech/v-1/with-timestamps')) {
        return jsonResponse(
          {
            audio_base64: btoa('fake-mp3-audio'),
            alignment: {
              characters: ['H', 'i'],
              character_start_times_seconds: [0, 0.2],
              character_end_times_seconds: [0.2, 0.5],
            },
          },
          200,
          { 'request-id': 'el-req-1' },
        );
      }

      if (url.endsWith('/sound-generation')) {
        const body = JSON.parse(String(init?.body)) as { duration_seconds: number };
        expect(body.duration_seconds).toBe(30); // clamped from 99
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
      }

      if (url.endsWith('/music')) {
        const body = JSON.parse(String(init?.body)) as { music_length_ms: number };
        expect(body.music_length_ms).toBe(3000); // clamped from 1s
        return jsonResponse({ detail: 'Music not available on current plan' }, 403);
      }

      throw new Error(`Unexpected URL: ${url}`);
    });

    const adapter = new ElevenLabsAudioAdapter({
      apiKey: 'sk_test_elevenlabs_secret_key',
      httpClient: new SecureHttpClient({ fetchImpl: fetchMock }),
    });

    const health = await adapter.healthCheck();
    expect(health.status).toBe('ok');

    const tts = await adapter.generateTts({ text: 'Hi', voiceId: 'v-1' });
    expect(tts.jobId).toBe('el-req-1');
    expect(tts.durationSeconds).toBe(0.5);
    expect(tts.characterTimestamps).toHaveLength(2);

    const sfx = await adapter.generateSfx({ prompt: 'wind chimes', durationSeconds: 99 });
    expect(sfx.durationSeconds).toBe(30);

    const music = await adapter.generateMusic({ prompt: 'gentle flute', durationSeconds: 1 });
    expect(music.skipped).toBe(true);
  });
});
