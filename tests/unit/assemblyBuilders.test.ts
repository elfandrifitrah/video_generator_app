import { describe, expect, it } from 'vitest';
import { probeMp4 } from '../../src/assembly/mp4Probe.js';
import {
  buildAudioMixArgs,
  buildBlackdetectArgs,
  buildBurnCaptionsArgs,
  buildConcatChunkArgs,
  buildFreezedetectArgs,
  buildMuxFinalArgs,
  buildNormalizeClipArgs,
} from '../../src/assembly/commandBuilders.js';
import { buildFallbackRenderBundle } from '../../src/assembly/renderBundle.js';
import { buildSrtText, formatSrtTimestamp } from '../../src/pipeline/srtBuilder.js';
import {
  DEFAULT_THUMBNAIL_OVERLAY_OPTIONS,
  computeThumbnailTextLayout,
} from '../../src/pipeline/thumbnailCanvas.js';

function makeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.byteLength, false);
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(payload, 8);
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function buildSyntheticMp4(
  width: number,
  height: number,
  durationSeconds: number,
  fps: number,
): Uint8Array {
  const ftypPayload = new Uint8Array(8);
  ftypPayload.set([0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]); // isom
  const ftyp = makeBox('ftyp', ftypPayload);

  // mvhd v0: timescale 1000, duration = durationSeconds * 1000
  const mvhdPayload = new Uint8Array(24);
  const mvhdView = new DataView(mvhdPayload.buffer);
  mvhdView.setUint32(12, 1000, false);
  mvhdView.setUint32(16, Math.round(durationSeconds * 1000), false);
  const mvhd = makeBox('mvhd', mvhdPayload);

  // tkhd v0: width/height at +76/+80 (16.16 fixed point)
  const tkhdPayload = new Uint8Array(84);
  const tkhdView = new DataView(tkhdPayload.buffer);
  tkhdView.setUint32(76, width << 16, false);
  tkhdView.setUint32(80, height << 16, false);
  const tkhd = makeBox('tkhd', tkhdPayload);

  // mdhd v0: timescale 30000
  const mdhdPayload = new Uint8Array(24);
  const mdhdView = new DataView(mdhdPayload.buffer);
  mdhdView.setUint32(12, 30000, false);
  mdhdView.setUint32(16, Math.round(durationSeconds * 30000), false);
  const mdhd = makeBox('mdhd', mdhdPayload);

  // stsd with avc1
  const stsdPayload = new Uint8Array(48);
  const stsdView = new DataView(stsdPayload.buffer);
  stsdView.setUint32(4, 1, false); // entry count
  stsdView.setUint32(8, 40, false); // entry size
  stsdPayload.set([0x61, 0x76, 0x63, 0x31], 12); // avc1
  const stsd = makeBox('stsd', stsdPayload);

  // stts: 1 entry, delta = 30000 / fps
  const sttsPayload = new Uint8Array(16);
  const sttsView = new DataView(sttsPayload.buffer);
  sttsView.setUint32(4, 1, false);
  sttsView.setUint32(8, Math.round(durationSeconds * fps), false);
  sttsView.setUint32(12, Math.round(30000 / fps), false);
  const stts = makeBox('stts', sttsPayload);

  const stbl = makeBox('stbl', concatBytes(stsd, stts));
  const minf = makeBox('minf', stbl);
  const mdia = makeBox('mdia', concatBytes(mdhd, minf));
  const trak = makeBox('trak', concatBytes(tkhd, mdia));
  const moov = makeBox('moov', concatBytes(mvhd, trak));

  return concatBytes(ftyp, moov);
}

describe('Pure-TS MP4 Box Parser (mp4Probe)', () => {
  it('extracts width, height, duration, fps, codec, and pixelFormat from an MP4', () => {
    const mp4 = buildSyntheticMp4(1920, 1080, 5, 30);
    const info = probeMp4(mp4);

    expect(info.valid).toBe(true);
    expect(info.majorBrand).toBe('isom');
    expect(info.width).toBe(1920);
    expect(info.height).toBe(1080);
    expect(info.durationSeconds).toBe(5);
    expect(info.fps).toBe(30);
    expect(info.codec).toBe('avc1');
    expect(info.pixelFormat).toBe('yuv420p');
  });

  it('returns valid: false on truncated or non-MP4 buffers', () => {
    const info = probeMp4(new Uint8Array([1, 2, 3]));
    expect(info.valid).toBe(false);
    expect(info.width).toBeNull();
  });
});

describe('FFmpeg Command Builders (Golden Strings)', () => {
  it('builds 16:9 and 9:16 single-clip normalization args', () => {
    const args16x9 = buildNormalizeClipArgs({
      inputPath: 'clips/beat-1.mp4',
      outputPath: 'norm-1.mp4',
      aspectRatio: '16:9',
    });
    expect(args16x9.join(' ')).toBe(
      '-y -i clips/beat-1.mp4 -vf scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps=30,format=yuv420p -c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p -an norm-1.mp4',
    );

    const args9x16 = buildNormalizeClipArgs({
      inputPath: 'clips/beat-1.mp4',
      outputPath: 'norm-1.mp4',
      aspectRatio: '9:16',
    });
    expect(args9x16).toContain(
      'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,fps=30,format=yuv420p',
    );
  });

  it('builds concat demuxer args with -c copy', () => {
    expect(buildConcatChunkArgs('list.txt', 'chunk.mp4').join(' ')).toBe(
      '-y -f concat -safe 0 -i list.txt -c copy chunk.mp4',
    );
  });

  it('builds audio mix args with sidechaincompress ducking and volume fallback', () => {
    const withSidechain = buildAudioMixArgs({
      narrations: [
        { inputPath: 'nar1.wav', offsetSeconds: 0, speedFactor: 1.05 },
        { inputPath: 'nar2.wav', offsetSeconds: 5 },
      ],
      musicPath: 'music.mp3',
      sfx: [{ inputPath: 'sfx1.wav', offsetSeconds: 2.5 }],
      outputPath: 'audio_mix.m4a',
      supportsSidechainCompress: true,
    });
    const fcIndex = withSidechain.indexOf('-filter_complex');
    const fc = withSidechain[fcIndex + 1] ?? '';
    expect(fc).toContain('atempo=1.050,adelay=0|0');
    expect(fc).toContain('adelay=5000|5000');
    expect(fc).toContain('sidechaincompress=');
    expect(fc).toContain('loudnorm=I=-14:TP=-1:LRA=11');
    expect(withSidechain).toContain('aac');

    const fallback = buildAudioMixArgs({
      narrations: [{ inputPath: 'nar1.wav', offsetSeconds: 0 }],
      musicPath: 'music.mp3',
      outputPath: 'audio_mix.m4a',
      supportsSidechainCompress: false,
    });
    const fallbackFc = fallback[fallback.indexOf('-filter_complex') + 1] ?? '';
    expect(fallbackFc).not.toContain('sidechaincompress');
    expect(fallbackFc).toContain('volume=-18dB[mus_ducked]');
  });

  it('builds final mux, burn-captions, blackdetect, and freezedetect args', () => {
    const mux = buildMuxFinalArgs({
      videoPath: 'video.mp4',
      audioPath: 'audio.m4a',
      outputPath: 'final.mp4',
      title: 'Luma Leaf',
    });
    expect(mux).toContain('+faststart');
    expect(mux).toContain('title=Luma Leaf');
    expect(mux.some((a) => a.startsWith('comment=AI-generated'))).toBe(true);

    const captions = buildBurnCaptionsArgs({
      inputMp4Path: 'final.mp4',
      srtPath: 'captions.srt',
      outputMp4Path: 'final-captioned.mp4',
      aspectRatio: '9:16',
    });
    expect(captions.join(' ')).toContain('MarginV=220');

    expect(buildBlackdetectArgs('final.mp4').join(' ')).toBe(
      '-i final.mp4 -vf blackdetect=d=0.5:pix_th=0.1 -an -f null -',
    );
    expect(buildFreezedetectArgs('final.mp4').join(' ')).toBe(
      '-i final.mp4 -vf freezedetect=n=-60dB:d=1.5 -an -f null -',
    );
  });
});

describe('Fallback Render Bundle, SRT Builder & Thumbnail Layout', () => {
  it('generates manifest.json, render.sh, and render.bat on OOM fallback', () => {
    const bundle = buildFallbackRenderBundle({
      projectId: 'proj-42',
      title: 'Luma Leaf',
      aspectRatio: '16:9',
      clipPaths: ['clips/beat-1.mp4', 'clips/beat-2.mp4'],
      narrations: [{ inputPath: 'audio/beat-1.wav', offsetSeconds: 0 }],
      musicPath: 'music/theme.mp3',
      reason: 'WASM OOM',
      generatedAt: '2026-12-03T12:00:00.000Z',
    });

    const parsed = JSON.parse(bundle.manifestJson) as {
      projectId: string;
      fallbackReason: string;
      commands: string[][];
    };
    expect(parsed.projectId).toBe('proj-42');
    expect(parsed.fallbackReason).toBe('WASM OOM');
    expect(parsed.commands.length).toBeGreaterThanOrEqual(5);
    expect(bundle.renderSh).toContain('#!/usr/bin/env bash');
    expect(bundle.renderSh).toContain('ffmpeg ');
    expect(bundle.renderBat).toContain('@echo off');
    expect(bundle.renderBat).toContain('ffmpeg ');
  });

  it('builds valid SRT from ElevenLabs character timestamps and fallback durations', () => {
    expect(formatSrtTimestamp(65.432)).toBe('00:01:05,432');

    const srt = buildSrtText([
      {
        beatId: 'beat-1',
        text: 'Hi Luma',
        beatOffsetSeconds: 0,
        durationSeconds: 3,
        timestamps: [
          { char: 'H', startSeconds: 0.1, endSeconds: 0.2 },
          { char: 'i', startSeconds: 0.2, endSeconds: 0.3 },
          { char: ' ', startSeconds: 0.3, endSeconds: 0.4 },
          { char: 'L', startSeconds: 0.4, endSeconds: 0.5 },
          { char: 'u', startSeconds: 0.5, endSeconds: 0.6 },
          { char: 'm', startSeconds: 0.6, endSeconds: 0.7 },
          { char: 'a', startSeconds: 0.7, endSeconds: 0.8 },
        ],
      },
      {
        beatId: 'beat-2',
        text: 'The seed rolled down the sunny hill.',
        beatOffsetSeconds: 5,
        durationSeconds: 3.5,
      },
    ]);

    expect(srt).toContain('1\n00:00:00,100 --> 00:00:00,800\nHi Luma');
    expect(srt).toContain('2\n00:00:05,000 --> 00:00:08,500\nThe seed rolled down the sunny hill.');
  });

  it('defaults thumbnail title overlay to OFF and computes centered multi-line layout', () => {
    expect(DEFAULT_THUMBNAIL_OVERLAY_OPTIONS.enabled).toBe(false);
    const layout = computeThumbnailTextLayout(
      1920,
      1080,
      'Luma Leaf and the Rolling Seed',
      'bottom',
    );
    expect(layout.centerX).toBe(960);
    expect(layout.lines.length).toBeGreaterThanOrEqual(2);
    expect(layout.startY).toBeGreaterThan(540);
  });
});
