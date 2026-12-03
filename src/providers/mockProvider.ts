import type {
  AdapterHealthResult,
  AspectRatio,
  AudioAdapter,
  CharacterTimestamp,
  ImageAdapter,
  ImageGenerateRequest,
  ImageGenerateResult,
  MusicGenerateRequest,
  MusicGenerateResult,
  ProviderBundle,
  SfxGenerateRequest,
  SfxGenerateResult,
  TextAdapter,
  TextGenerateRequest,
  TextGenerateResult,
  TtsGenerateRequest,
  TtsGenerateResult,
  VideoAdapter,
  VideoDownloadResult,
  VideoPollResult,
  VideoSubmitRequest,
  VideoSubmitResult,
  VisionAdapter,
  VisionEvaluateRequest,
  VisionEvaluateResult,
  VoiceInfo,
} from './types';

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function deterministicJobId(prefix: string, seed: string): string {
  const hex = fnv1a32(`${prefix}:${seed}`).toString(16).padStart(8, '0');
  return `mock-${prefix}-${hex}`;
}

function writeUint32BE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = (value >>> 24) & 0xff;
  buf[offset + 1] = (value >>> 16) & 0xff;
  buf[offset + 2] = (value >>> 8) & 0xff;
  buf[offset + 3] = value & 0xff;
}

function writeUint16BE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = (value >>> 8) & 0xff;
  buf[offset + 1] = value & 0xff;
}

function writeUint32LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
  buf[offset + 2] = (value >>> 16) & 0xff;
  buf[offset + 3] = (value >>> 24) & 0xff;
}

function writeUint16LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
}

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    out[i] = text.charCodeAt(i) & 0x7f;
  }
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, part) => acc + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    const byte = data[i] ?? 0;
    const tableEntry = CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0;
    crc = tableEntry ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  const mod = 65521;
  for (let i = 0; i < data.length; i += 1) {
    a = (a + (data[i] ?? 0)) % mod;
    b = (b + a) % mod;
  }
  return ((b << 16) | a) >>> 0;
}

function pngChunk(type: string, payload: Uint8Array): Uint8Array {
  const typeBytes = asciiBytes(type);
  const chunk = new Uint8Array(4 + 4 + payload.length + 4);
  writeUint32BE(chunk, 0, payload.length);
  chunk.set(typeBytes, 4);
  chunk.set(payload, 8);
  const crcInput = chunk.subarray(4, 8 + payload.length);
  writeUint32BE(chunk, 8 + payload.length, crc32(crcInput));
  return chunk;
}

function zlibStore(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blocks: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  let offset = 0;
  while (offset < raw.length || offset === 0) {
    const remaining = raw.length - offset;
    const blockLen = Math.min(remaining, maxBlock);
    const isFinal = offset + blockLen >= raw.length ? 1 : 0;
    const header = new Uint8Array(5);
    header[0] = isFinal;
    writeUint16LE(header, 1, blockLen);
    writeUint16LE(header, 3, ~blockLen & 0xffff);
    blocks.push(header);
    blocks.push(raw.subarray(offset, offset + blockLen));
    offset += blockLen;
    if (raw.length === 0) break;
  }
  const checksum = new Uint8Array(4);
  writeUint32BE(checksum, 0, adler32(raw));
  blocks.push(checksum);
  return concatBytes(blocks);
}

/**
 * Generates a deterministic, valid 24-bit RGB PNG image using uncompressed DEFLATE blocks.
 */
export function generateDeterministicPng(seed: string, width: number, height: number): Uint8Array {
  const hash = fnv1a32(seed);
  const baseR = 80 + (hash & 0x7f);
  const baseG = 100 + ((hash >>> 8) & 0x6f);
  const baseB = 90 + ((hash >>> 16) & 0x7f);

  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = new Uint8Array(13);
  writeUint32BE(ihdr, 0, width);
  writeUint32BE(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = 1 + width * 3;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type 0 (None)
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 3;
      raw[px] = (baseR + Math.floor((x * 40) / Math.max(1, width))) & 0xff;
      raw[px + 1] = (baseG + Math.floor((y * 40) / Math.max(1, height))) & 0xff;
      raw[px + 2] = baseB & 0xff;
    }
  }

  const idatPayload = zlibStore(raw);
  return concatBytes([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idatPayload),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

/**
 * Generates a valid 16-bit mono PCM WAV sine-wave tone.
 */
export function generateDeterministicWav(
  seed: string,
  durationSeconds: number,
  sampleRate = 16000,
): Uint8Array {
  const hash = fnv1a32(seed);
  const frequency = 260 + (hash % 280);
  const numSamples = Math.max(1, Math.round(durationSeconds * sampleRate));
  const dataSize = numSamples * 2;
  const buf = new Uint8Array(44 + dataSize);

  buf.set(asciiBytes('RIFF'), 0);
  writeUint32LE(buf, 4, 36 + dataSize);
  buf.set(asciiBytes('WAVE'), 8);
  buf.set(asciiBytes('fmt '), 12);
  writeUint32LE(buf, 16, 16); // PCM fmt chunk size
  writeUint16LE(buf, 20, 1); // PCM format
  writeUint16LE(buf, 22, 1); // Mono
  writeUint32LE(buf, 24, sampleRate);
  writeUint32LE(buf, 28, sampleRate * 2); // Byte rate
  writeUint16LE(buf, 32, 2); // Block align
  writeUint16LE(buf, 34, 16); // Bits per sample
  buf.set(asciiBytes('data'), 36);
  writeUint32LE(buf, 40, dataSize);

  const amplitude = 0.25 * 32767;
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const sample = Math.round(Math.sin(2 * Math.PI * frequency * t) * amplitude);
    const unsigned = sample < 0 ? 0x10000 + sample : sample;
    writeUint16LE(buf, 44 + i * 2, unsigned);
  }

  return buf;
}

export function buildSyntheticCharacterTimestamps(
  text: string,
  durationSeconds: number,
): CharacterTimestamp[] {
  if (text.length === 0) return [];
  const step = durationSeconds / text.length;
  const result: CharacterTimestamp[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const startSeconds = Number((i * step).toFixed(4));
    const endSeconds = Number(((i + 1) * step).toFixed(4));
    result.push({
      char: text[i] ?? ' ',
      startSeconds,
      endSeconds,
    });
  }
  return result;
}

function mp4Box(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  writeUint32BE(out, 0, out.length);
  out.set(asciiBytes(type), 4);
  out.set(payload, 8);
  return out;
}

function mp4FullBox(type: string, version: number, flags: number, body: Uint8Array): Uint8Array {
  const header = new Uint8Array(4);
  header[0] = version & 0xff;
  header[1] = (flags >>> 16) & 0xff;
  header[2] = (flags >>> 8) & 0xff;
  header[3] = flags & 0xff;
  return mp4Box(type, concatBytes([header, body]));
}

/**
 * Generates a minimal structurally valid ISO-BMFF MP4 container (ftyp + moov + mdat)
 * with accurate video track metadata (width, height, timescale, duration).
 */
export function generateMinimalValidMp4(
  seed: string,
  width: number,
  height: number,
  durationSeconds: number,
): Uint8Array {
  const timescale = 1000;
  const durationUnits = Math.max(1000, Math.round(durationSeconds * timescale));

  // ftyp box: isom / iso2 / mp41
  const ftypPayload = new Uint8Array(20);
  ftypPayload.set(asciiBytes('isom'), 0);
  writeUint32BE(ftypPayload, 4, 0x00000200);
  ftypPayload.set(asciiBytes('isom'), 8);
  ftypPayload.set(asciiBytes('iso2'), 12);
  ftypPayload.set(asciiBytes('mp41'), 16);
  const ftyp = mp4Box('ftyp', ftypPayload);

  // mvhd (version 0)
  const mvhdBody = new Uint8Array(96);
  writeUint32BE(mvhdBody, 8, timescale);
  writeUint32BE(mvhdBody, 12, durationUnits);
  writeUint32BE(mvhdBody, 16, 0x00010000); // rate 1.0
  writeUint16BE(mvhdBody, 20, 0x0100); // volume 1.0
  // identity matrix
  writeUint32BE(mvhdBody, 32, 0x00010000);
  writeUint32BE(mvhdBody, 48, 0x00010000);
  writeUint32BE(mvhdBody, 64, 0x40000000);
  writeUint32BE(mvhdBody, 92, 2); // next_track_ID
  const mvhd = mp4FullBox('mvhd', 0, 0, mvhdBody);

  // tkhd (version 0, flags = 3 enabled/in_movie)
  const tkhdBody = new Uint8Array(80);
  writeUint32BE(tkhdBody, 8, 1); // track_ID
  writeUint32BE(tkhdBody, 16, durationUnits);
  writeUint32BE(tkhdBody, 36, 0x00010000);
  writeUint32BE(tkhdBody, 52, 0x00010000);
  writeUint32BE(tkhdBody, 68, 0x40000000);
  writeUint32BE(tkhdBody, 72, width << 16);
  writeUint32BE(tkhdBody, 76, height << 16);
  const tkhd = mp4FullBox('tkhd', 0, 3, tkhdBody);

  // mdhd (version 0)
  const mdhdBody = new Uint8Array(20);
  writeUint32BE(mdhdBody, 8, timescale);
  writeUint32BE(mdhdBody, 12, durationUnits);
  writeUint16BE(mdhdBody, 16, 0x55c4); // und
  const mdhd = mp4FullBox('mdhd', 0, 0, mdhdBody);

  // hdlr (vide)
  const hdlrName = asciiBytes('VideoHandler\0');
  const hdlrBody = new Uint8Array(20 + hdlrName.length);
  hdlrBody.set(asciiBytes('vide'), 4);
  hdlrBody.set(hdlrName, 20);
  const hdlr = mp4FullBox('hdlr', 0, 0, hdlrBody);

  // vmhd
  const vmhd = mp4FullBox('vmhd', 0, 1, new Uint8Array(8));

  // dinf -> dref -> url
  const urlBox = mp4FullBox('url ', 0, 1, new Uint8Array(0));
  const drefCount = new Uint8Array(4);
  writeUint32BE(drefCount, 0, 1);
  const dref = mp4FullBox('dref', 0, 0, concatBytes([drefCount, urlBox]));
  const dinf = mp4Box('dinf', dref);

  // stsd -> avc1
  const avc1Payload = new Uint8Array(78);
  writeUint16BE(avc1Payload, 6, 1); // data_reference_index
  writeUint16BE(avc1Payload, 24, width);
  writeUint16BE(avc1Payload, 26, height);
  writeUint32BE(avc1Payload, 28, 0x00480000); // 72 dpi
  writeUint32BE(avc1Payload, 32, 0x00480000); // 72 dpi
  writeUint16BE(avc1Payload, 40, 1); // frame_count
  writeUint16BE(avc1Payload, 74, 0x0018); // depth 24
  writeUint16BE(avc1Payload, 76, 0xffff);
  const avc1 = mp4Box('avc1', avc1Payload);
  const stsdCount = new Uint8Array(4);
  writeUint32BE(stsdCount, 0, 1);
  const stsd = mp4FullBox('stsd', 0, 0, concatBytes([stsdCount, avc1]));

  // stts (1 sample, full duration)
  const sttsBody = new Uint8Array(12);
  writeUint32BE(sttsBody, 0, 1);
  writeUint32BE(sttsBody, 4, 1);
  writeUint32BE(sttsBody, 8, durationUnits);
  const stts = mp4FullBox('stts', 0, 0, sttsBody);

  // stsc
  const stscBody = new Uint8Array(16);
  writeUint32BE(stscBody, 0, 1);
  writeUint32BE(stscBody, 4, 1);
  writeUint32BE(stscBody, 8, 1);
  writeUint32BE(stscBody, 12, 1);
  const stsc = mp4FullBox('stsc', 0, 0, stscBody);

  // deterministic mdat payload (16 bytes)
  const mdatPayload = new Uint8Array(16);
  writeUint32BE(mdatPayload, 0, 12);
  writeUint32BE(mdatPayload, 4, fnv1a32(seed));
  writeUint32BE(mdatPayload, 8, width);
  writeUint32BE(mdatPayload, 12, height);
  const mdat = mp4Box('mdat', mdatPayload);

  // stsz
  const stszBody = new Uint8Array(12);
  writeUint32BE(stszBody, 0, mdatPayload.length);
  writeUint32BE(stszBody, 4, 1);
  writeUint32BE(stszBody, 8, mdatPayload.length);
  const stsz = mp4FullBox('stsz', 0, 0, stszBody);

  // Build stco with placeholder offset, then compute exact mdat data offset
  const makeMoov = (chunkOffset: number): Uint8Array => {
    const stcoBody = new Uint8Array(8);
    writeUint32BE(stcoBody, 0, 1);
    writeUint32BE(stcoBody, 4, chunkOffset);
    const stco = mp4FullBox('stco', 0, 0, stcoBody);
    const stbl = mp4Box('stbl', concatBytes([stsd, stts, stsc, stsz, stco]));
    const minf = mp4Box('minf', concatBytes([vmhd, dinf, stbl]));
    const mdia = mp4Box('mdia', concatBytes([mdhd, hdlr, minf]));
    const trak = mp4Box('trak', concatBytes([tkhd, mdia]));
    return mp4Box('moov', concatBytes([mvhd, trak]));
  };

  const preliminaryMoov = makeMoov(0);
  const mdatDataOffset = ftyp.length + preliminaryMoov.length + 8;
  const finalMoov = makeMoov(mdatDataOffset);

  return concatBytes([ftyp, finalMoov, mdat]);
}

interface MockVideoJobRecord {
  jobId: string;
  aspectRatio: AspectRatio;
  durationSeconds: number;
  prompt: string;
  pollCount: number;
  cancelled: boolean;
}

export interface MockProviderOptions {
  /** Number of pollVideoJob calls before returning 'succeeded' (default: 1). */
  videoPollsBeforeSuccess?: number;
  /** When true, generateMusic returns { skipped: true, reason }. */
  skipMusic?: boolean;
}

export class MockProviderAdapter
  implements TextAdapter, ImageAdapter, VisionAdapter, VideoAdapter, AudioAdapter
{
  public readonly id = 'mock';
  public readonly displayName = 'Mock Offline Provider';
  public readonly isMock = true;

  private readonly videoPollsBeforeSuccess: number;
  private readonly skipMusic: boolean;
  private readonly videoJobs = new Map<string, MockVideoJobRecord>();

  constructor(options: MockProviderOptions = {}) {
    this.videoPollsBeforeSuccess = Math.max(1, options.videoPollsBeforeSuccess ?? 1);
    this.skipMusic = options.skipMusic ?? false;
  }

  public async healthCheck(): Promise<AdapterHealthResult> {
    return {
      status: 'ok',
      checkedAt: new Date().toISOString(),
      message: 'Mock provider is ready (offline mode).',
      latencyMs: 0,
      details: { offline: true },
    };
  }

  public async generateText(request: TextGenerateRequest): Promise<TextGenerateResult<string>> {
    const model = request.model ?? 'mock-text-v1';
    const jobId = deterministicJobId('text', `${model}:${request.prompt}`);
    const rawText = `Mock response for: ${request.prompt.slice(0, 120)}`;
    return {
      jobId,
      data: rawText,
      rawText,
      model,
      usageTokens: {
        input: Math.max(1, Math.ceil(request.prompt.length / 4)),
        output: Math.max(1, Math.ceil(rawText.length / 4)),
      },
    };
  }

  public async generateStructured<T>(
    request: TextGenerateRequest,
    parse: (raw: unknown) => T,
  ): Promise<TextGenerateResult<T>> {
    const model = request.model ?? 'mock-text-v1';
    const jobId = deterministicJobId('json', `${model}:${request.prompt}`);
    let payload: unknown;

    if (request.prompt.includes('Classify this children')) {
      payload = {
        safe: true,
        reason: 'Mock classifier: safe gentle children storybook prompt.',
      };
    } else if (request.prompt.includes('EPISODE_PLAN_JSON')) {
      const beatCountMatch = request.prompt.match(/BEAT_COUNT=(\d+)/);
      const clipLenMatch = request.prompt.match(/CLIP_LENGTH=(\d+)/);
      const beatCount = beatCountMatch ? Math.max(1, Number(beatCountMatch[1])) : 4;
      const clipLength = clipLenMatch ? Number(clipLenMatch[1]) : 5;
      const beats = Array.from({ length: beatCount }, (_, idx) => ({
        index: idx,
        id: `beat-${idx + 1}`,
        narrationText: `Beat ${idx + 1}: Luma Leaf and friends share a gentle discovery in the sunny grove.`,
        visualPromptEn: `Soft 3D storybook scene ${idx + 1} with LUMA_LEAF on a mossy forest path in warm golden morning light.`,
        motionPromptEn: 'Slow gentle camera push-in, soft floating leaves, stable ending pose.',
        sfxCue: idx === 0 ? 'soft rustling leaves' : null,
        characterIds: ['luma_leaf'],
        targetDurationSeconds: clipLength,
      }));
      payload = {
        title: 'Luma Leaf and the Rolling Seed',
        beats,
      };
    } else {
      payload = {
        ok: true,
        promptEcho: request.prompt.slice(0, 120),
        model,
      };
    }

    const rawText = JSON.stringify(payload);
    return {
      jobId,
      data: parse(payload),
      rawText,
      model,
      usageTokens: {
        input: Math.max(1, Math.ceil(request.prompt.length / 4)),
        output: Math.max(1, Math.ceil(rawText.length / 4)),
      },
    };
  }

  public async generateImage(request: ImageGenerateRequest): Promise<ImageGenerateResult> {
    const model = request.model ?? 'mock-image-v1';
    const seed = request.seed ?? `${model}:${request.aspectRatio}:${request.prompt}`;
    const jobId = deterministicJobId('img', seed);
    const width = request.aspectRatio === '9:16' ? 18 : 32;
    const height = request.aspectRatio === '9:16' ? 32 : 18;
    const bytes = generateDeterministicPng(seed, width, height);

    return {
      jobId,
      bytes,
      mimeType: 'image/png',
      width,
      height,
      model,
      synthIdNote: 'Mock offline image (no external SynthID watermark).',
    };
  }

  public async evaluateMedia(request: VisionEvaluateRequest): Promise<VisionEvaluateResult> {
    const model = request.model ?? 'mock-vision-v1';
    const seed = `${model}:${request.rubric}:${request.mediaBytes.length}`;
    const jobId = deterministicJobId('qa', seed);
    return {
      jobId,
      pass: true,
      score: 0.94,
      confidence: 0.95,
      summary: 'Mock QA passed all visual and safety checks.',
      issues: [],
      model,
    };
  }

  public async submitImageToVideo(request: VideoSubmitRequest): Promise<VideoSubmitResult> {
    const model = request.model ?? 'mock-video-v1';
    const seed = `${model}:${request.aspectRatio}:${request.durationSeconds}:${request.prompt}`;
    const jobId = deterministicJobId('vid', seed);
    this.videoJobs.set(jobId, {
      jobId,
      aspectRatio: request.aspectRatio,
      durationSeconds: request.durationSeconds,
      prompt: request.prompt,
      pollCount: 0,
      cancelled: false,
    });
    return {
      jobId,
      status: 'queued',
      submittedAt: new Date().toISOString(),
      model,
    };
  }

  public async pollVideoJob(jobId: string): Promise<VideoPollResult> {
    const job = this.videoJobs.get(jobId);
    if (!job) {
      return {
        jobId,
        status: 'failed',
        errorMessage: `Unknown mock video jobId: ${jobId}`,
      };
    }
    if (job.cancelled) {
      return {
        jobId,
        status: 'cancelled',
      };
    }
    job.pollCount += 1;
    if (job.pollCount >= this.videoPollsBeforeSuccess) {
      return {
        jobId,
        status: 'succeeded',
        progress: 100,
        downloadUrl: `mock://video/${jobId}.mp4`,
      };
    }
    const progress = Math.min(90, Math.round((job.pollCount / this.videoPollsBeforeSuccess) * 100));
    return {
      jobId,
      status: 'running',
      progress,
    };
  }

  public async downloadVideo(jobId: string): Promise<VideoDownloadResult> {
    const job = this.videoJobs.get(jobId);
    const aspectRatio = job?.aspectRatio ?? '16:9';
    const durationSeconds = job?.durationSeconds ?? 5;
    const width = aspectRatio === '9:16' ? 1080 : 1920;
    const height = aspectRatio === '9:16' ? 1920 : 1080;
    const bytes = generateMinimalValidMp4(
      `${jobId}:${job?.prompt ?? 'mock'}`,
      width,
      height,
      durationSeconds,
    );
    return {
      jobId,
      bytes,
      mimeType: 'video/mp4',
      durationSeconds,
      width,
      height,
    };
  }

  public async cancelVideoJob(jobId: string): Promise<boolean> {
    const job = this.videoJobs.get(jobId);
    if (!job) return false;
    job.cancelled = true;
    return true;
  }

  public async listVoices(): Promise<VoiceInfo[]> {
    return [
      {
        voiceId: 'mock-voice-warm-narrator',
        name: 'Grove Warm Narrator (Mock)',
        language: 'en-US',
        category: 'narration',
      },
      {
        voiceId: 'mock-voice-gentle-storyteller',
        name: 'Gentle Storyteller (Mock)',
        language: 'en-US',
        category: 'narration',
      },
    ];
  }

  public async generateTts(request: TtsGenerateRequest): Promise<TtsGenerateResult> {
    const model = request.model ?? 'mock-tts-v1';
    const seed = `${model}:${request.voiceId}:${request.text}`;
    const jobId = deterministicJobId('tts', seed);
    const words = request.text.trim().split(/\s+/).filter(Boolean).length;
    const speed = request.speed && request.speed > 0 ? request.speed : 1;
    const durationSeconds = Number(Math.max(0.8, (words * 0.35) / speed).toFixed(2));
    const sampleRate = 16000;
    const bytes = generateDeterministicWav(seed, durationSeconds, sampleRate);
    const characterTimestamps = buildSyntheticCharacterTimestamps(request.text, durationSeconds);

    return {
      jobId,
      bytes,
      mimeType: 'audio/wav',
      durationSeconds,
      sampleRate,
      characterTimestamps,
      voiceId: request.voiceId,
      model,
    };
  }

  public async generateSfx(request: SfxGenerateRequest): Promise<SfxGenerateResult> {
    const model = request.model ?? 'mock-sfx-v1';
    const durationSeconds = Math.min(30, Math.max(0.5, request.durationSeconds));
    const seed = `${model}:${durationSeconds}:${request.prompt}`;
    const jobId = deterministicJobId('sfx', seed);
    const sampleRate = 16000;
    const bytes = generateDeterministicWav(seed, durationSeconds, sampleRate);

    return {
      jobId,
      bytes,
      mimeType: 'audio/wav',
      durationSeconds,
      sampleRate,
      model,
    };
  }

  public async generateMusic(request: MusicGenerateRequest): Promise<MusicGenerateResult> {
    if (this.skipMusic) {
      return {
        skipped: true,
        reason: 'Mock provider configured to skip music generation.',
      };
    }
    const model = request.model ?? 'mock-music-v1';
    const durationSeconds = Math.min(600, Math.max(3, request.durationSeconds));
    const seed = `${model}:${durationSeconds}:${request.prompt}`;
    const jobId = deterministicJobId('music', seed);
    const sampleRate = 16000;
    // Cap synthetic WAV length in mock mode to keep offline tests fast while reporting requested duration
    const wavDuration = Math.min(durationSeconds, 2);
    const bytes = generateDeterministicWav(seed, wavDuration, sampleRate);

    return {
      skipped: false,
      jobId,
      bytes,
      mimeType: 'audio/wav',
      durationSeconds,
      sampleRate,
      model,
    };
  }
}

export function createMockProviderBundle(options: MockProviderOptions = {}): ProviderBundle {
  const adapter = new MockProviderAdapter(options);
  return {
    text: adapter,
    image: adapter,
    vision: adapter,
    video: adapter,
    audio: adapter,
  };
}
