import { describe, expect, it } from 'vitest';
import {
  MockProviderAdapter,
  buildSyntheticCharacterTimestamps,
  createMockProviderBundle,
  generateDeterministicPng,
  generateDeterministicWav,
  generateMinimalValidMp4,
} from '../../src/providers/mockProvider';

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + len));
}

describe('MockProviderAdapter', () => {
  it('reports ok healthCheck offline', async () => {
    const mock = new MockProviderAdapter();
    const health = await mock.healthCheck();
    expect(health.status).toBe('ok');
    expect(mock.isMock).toBe(true);
  });

  it('generates deterministic valid PNG images with IHDR/IDAT/IEND', async () => {
    const mock = new MockProviderAdapter();
    const first = await mock.generateImage({
      prompt: 'Luma Leaf by the mossy log',
      aspectRatio: '16:9',
    });
    const second = await mock.generateImage({
      prompt: 'Luma Leaf by the mossy log',
      aspectRatio: '16:9',
    });

    expect(first.jobId).toBe(second.jobId);
    expect(first.bytes).toEqual(second.bytes);
    expect(first.mimeType).toBe('image/png');
    expect(first.width).toBe(32);
    expect(first.height).toBe(18);

    // PNG magic signature
    expect(Array.from(first.bytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    // IHDR chunk at offset 8
    expect(readAscii(first.bytes, 12, 4)).toBe('IHDR');
    expect(readUint32BE(first.bytes, 16)).toBe(32);
    expect(readUint32BE(first.bytes, 20)).toBe(18);

    // 9:16 portrait dimensions
    const vertical = await mock.generateImage({
      prompt: 'Luma Leaf vertical teaser',
      aspectRatio: '9:16',
    });
    expect(vertical.width).toBe(18);
    expect(vertical.height).toBe(32);
  });

  it('generates valid PCM WAV audio and synthetic character timestamps for TTS', async () => {
    const mock = new MockProviderAdapter();
    const text = 'Hello little grove!';
    const tts = await mock.generateTts({
      text,
      voiceId: 'mock-voice-warm-narrator',
    });

    expect(tts.mimeType).toBe('audio/wav');
    expect(tts.sampleRate).toBe(16000);
    expect(readAscii(tts.bytes, 0, 4)).toBe('RIFF');
    expect(readAscii(tts.bytes, 8, 4)).toBe('WAVE');
    expect(readAscii(tts.bytes, 12, 4)).toBe('fmt ');
    expect(readAscii(tts.bytes, 36, 4)).toBe('data');
    expect(tts.bytes.length).toBeGreaterThan(44);

    expect(tts.characterTimestamps).toHaveLength(text.length);
    expect(tts.characterTimestamps[0]?.char).toBe('H');
    expect(tts.characterTimestamps[0]?.startSeconds).toBe(0);
    expect(tts.characterTimestamps[text.length - 1]?.endSeconds).toBeCloseTo(
      tts.durationSeconds,
      3,
    );
  });

  it('generates valid SFX and Music WAV audio and supports skipMusic', async () => {
    const mock = new MockProviderAdapter();
    const sfx = await mock.generateSfx({
      prompt: 'soft rustling leaves',
      durationSeconds: 1.5,
    });
    expect(readAscii(sfx.bytes, 0, 4)).toBe('RIFF');
    expect(sfx.durationSeconds).toBe(1.5);

    const music = await mock.generateMusic({
      prompt: 'gentle acoustic kalimba lullaby',
      durationSeconds: 20,
    });
    expect(music.skipped).toBe(false);
    if (!music.skipped) {
      expect(readAscii(music.bytes, 0, 4)).toBe('RIFF');
      expect(music.durationSeconds).toBe(20);
    }

    const skipMock = new MockProviderAdapter({ skipMusic: true });
    const skipped = await skipMock.generateMusic({
      prompt: 'gentle acoustic kalimba lullaby',
      durationSeconds: 20,
    });
    expect(skipped.skipped).toBe(true);
  });

  it('submits, polls, downloads minimal valid MP4 container, and supports cancel', async () => {
    const mock = new MockProviderAdapter({ videoPollsBeforeSuccess: 2 });
    const keyframe = generateDeterministicPng('kf-1', 32, 18);

    const submit = await mock.submitImageToVideo({
      prompt: 'Slow push-in on Luma Leaf',
      keyframeBytes: keyframe,
      keyframeMimeType: 'image/png',
      aspectRatio: '16:9',
      durationSeconds: 5,
    });
    expect(submit.status).toBe('queued');

    const poll1 = await mock.pollVideoJob(submit.jobId);
    expect(poll1.status).toBe('running');

    const poll2 = await mock.pollVideoJob(submit.jobId);
    expect(poll2.status).toBe('succeeded');
    expect(poll2.downloadUrl).toBeTruthy();

    const download = await mock.downloadVideo(submit.jobId);
    expect(download.mimeType).toBe('video/mp4');
    expect(download.width).toBe(1920);
    expect(download.height).toBe(1080);

    // Verify top-level ISO-BMFF boxes: ftyp, moov, mdat
    const boxes: string[] = [];
    let offset = 0;
    while (offset + 8 <= download.bytes.length) {
      const size = readUint32BE(download.bytes, offset);
      const type = readAscii(download.bytes, offset + 4, 4);
      expect(size).toBeGreaterThanOrEqual(8);
      boxes.push(type);
      offset += size;
    }
    expect(offset).toBe(download.bytes.length);
    expect(boxes).toEqual(['ftyp', 'moov', 'mdat']);

    // Cancel flow
    const submit2 = await mock.submitImageToVideo({
      prompt: 'Cancel test clip',
      keyframeBytes: keyframe,
      keyframeMimeType: 'image/png',
      aspectRatio: '9:16',
      durationSeconds: 5,
    });
    expect(await mock.cancelVideoJob(submit2.jobId)).toBe(true);
    const pollCancelled = await mock.pollVideoJob(submit2.jobId);
    expect(pollCancelled.status).toBe('cancelled');
  });

  it('exposes deterministic helpers and provider bundle', async () => {
    const bundle = createMockProviderBundle();
    const voices = await bundle.audio.listVoices();
    expect(voices.length).toBeGreaterThan(0);

    const textRes = await bundle.text.generateText({ prompt: 'Hello grove' });
    expect(textRes.data).toContain('Hello grove');

    const structured = await bundle.text.generateStructured(
      { prompt: 'Plan episode' },
      (raw) => raw as { ok: boolean },
    );
    expect(structured.data.ok).toBe(true);

    const qa = await bundle.vision.evaluateMedia({
      rubric: 'check consistency',
      mediaBytes: generateDeterministicPng('qa', 16, 9),
      mimeType: 'image/png',
    });
    expect(qa.pass).toBe(true);

    expect(buildSyntheticCharacterTimestamps('', 1)).toEqual([]);
    expect(generateDeterministicWav('a', 0.2)).toEqual(generateDeterministicWav('a', 0.2));
    expect(generateMinimalValidMp4('b', 1920, 1080, 5)).toEqual(
      generateMinimalValidMp4('b', 1920, 1080, 5),
    );
  });
});
