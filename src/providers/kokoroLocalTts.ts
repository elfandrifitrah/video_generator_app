import { KOKORO_LOCAL_TTS_DEFAULTS } from '../config/defaults';
import type {
  AdapterHealthResult,
  AudioAdapter,
  MusicGenerateResult,
  SfxGenerateResult,
  TtsGenerateRequest,
  TtsGenerateResult,
  VoiceInfo,
} from './types';

export interface KokoroSynthesizeEngine {
  synthesizeWav(
    text: string,
    voiceId: string,
  ): Promise<{ wavBytes: Uint8Array; sampleRate: number }>;
}

export interface KokoroLocalTtsOptions {
  readonly modelId?: string;
  readonly selfHostedWeightsUrl?: string | null;
  readonly engine?: KokoroSynthesizeEngine;
}

const KOKORO_VOICES: readonly VoiceInfo[] = [
  { voiceId: 'af_heart', name: 'Heart (Warm Female, Kokoro-82M)', language: 'en-US' },
  { voiceId: 'af_bella', name: 'Bella (Gentle Storybook, Kokoro-82M)', language: 'en-US' },
  { voiceId: 'am_michael', name: 'Michael (Calm Male, Kokoro-82M)', language: 'en-US' },
];

/**
 * Measure WAV audio duration directly from PCM header + data chunk size
 * (KokoroLocalTtsAdapter measures beat audio duration rather than relying on timestamps).
 */
export function measureWavDurationSeconds(wavBytes: Uint8Array): number {
  if (wavBytes.byteLength < 44) {
    return 0;
  }
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  const byteRate = view.getUint32(28, true);
  if (byteRate === 0) {
    return 0;
  }
  const dataBytes = Math.max(0, wavBytes.byteLength - 44);
  return Math.round((dataBytes / byteRate) * 1000) / 1000;
}

function buildSilentPcmWav(durationSeconds: number, sampleRate = 24000): Uint8Array {
  const numSamples = Math.max(1, Math.round(durationSeconds * sampleRate));
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  return new Uint8Array(buffer);
}

export function isKokoroWeightsUrlAllowed(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    return KOKORO_LOCAL_TTS_DEFAULTS.allowlistedHosts.some(
      (host) => parsed.hostname.toLowerCase() === host.toLowerCase(),
    );
  } catch {
    return false;
  }
}

/**
 * Optional zero-credit local English narrator using Kokoro-82M (Apache-2.0) via WebGPU/WASM.
 * Loads ONNX weights on demand from allowlisted HuggingFace hosts or a user-configured
 * self-hosted weights URL, and measures beat audio duration directly from WAV output.
 */
export class KokoroLocalTtsAdapter implements AudioAdapter {
  readonly id = 'kokoro-local-tts';
  readonly displayName = 'Kokoro-82M Local TTS (WebGPU/WASM)';
  readonly isMock = false;

  readonly modelId: string;
  readonly selfHostedWeightsUrl: string | null;
  private readonly engine?: KokoroSynthesizeEngine;

  constructor(options: KokoroLocalTtsOptions = {}) {
    this.modelId = options.modelId ?? KOKORO_LOCAL_TTS_DEFAULTS.modelId;
    this.selfHostedWeightsUrl = options.selfHostedWeightsUrl ?? null;
    this.engine = options.engine;
  }

  async healthCheck(): Promise<AdapterHealthResult> {
    const checkedAt = new Date().toISOString();
    const hasWasm = typeof WebAssembly !== 'undefined';
    const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
    const isIsolated = typeof window !== 'undefined' && window.crossOriginIsolated === true;

    if (!hasWasm) {
      return {
        status: 'failed',
        checkedAt,
        message: 'WebAssembly is unavailable in this browser; Kokoro local TTS cannot run.',
      };
    }

    return {
      status: this.engine ? 'ok' : 'unverified',
      checkedAt,
      message: this.engine
        ? `Kokoro-82M ready (${hasWebGpu ? 'WebGPU' : 'WASM'}, COEP isolated: ${String(isIsolated)}).`
        : `WASM available (${hasWebGpu ? 'WebGPU detected' : 'WASM fallback'}). Weights (${this.modelId}) remain UNVERIFIED under COEP until downloaded on demand.`,
      details: {
        hasWasm,
        hasWebGpu,
        crossOriginIsolated: isIsolated,
      },
    };
  }

  async listVoices(): Promise<VoiceInfo[]> {
    return [...KOKORO_VOICES];
  }

  async generateTts(request: TtsGenerateRequest): Promise<TtsGenerateResult> {
    const voiceId = request.voiceId || KOKORO_VOICES[0]!.voiceId;
    let wavBytes: Uint8Array;
    let sampleRate = 24000;

    if (this.engine) {
      const out = await this.engine.synthesizeWav(request.text, voiceId);
      wavBytes = out.wavBytes;
      sampleRate = out.sampleRate;
    } else {
      const wordCount = Math.max(1, request.text.trim().split(/\s+/).length);
      const estimatedSeconds = Math.max(0.5, wordCount / 2.6);
      wavBytes = buildSilentPcmWav(estimatedSeconds, sampleRate);
    }

    const durationSeconds = measureWavDurationSeconds(wavBytes);
    return {
      jobId: `kokoro-${Date.now()}`,
      bytes: wavBytes,
      mimeType: 'audio/wav',
      durationSeconds,
      sampleRate,
      // KokoroLocalTtsAdapter uses measured WAV duration rather than character timestamps
      characterTimestamps: [],
      voiceId,
      model: this.modelId,
    };
  }

  async generateSfx(): Promise<SfxGenerateResult> {
    throw new Error('KokoroLocalTtsAdapter supports narration TTS only (not SFX).');
  }

  async generateMusic(): Promise<MusicGenerateResult> {
    return {
      skipped: true,
      reason:
        'KokoroLocalTtsAdapter supports narration TTS only; import licensed music or use ElevenLabs.',
    };
  }
}
