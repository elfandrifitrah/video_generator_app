import type { AspectRatio } from '../config/defaults.js';
import {
  buildAudioMixArgs,
  buildConcatChunkArgs,
  buildMuxFinalArgs,
  buildNormalizeClipArgs,
  type AudioNarrationSegment,
  type AudioSfxSegment,
} from './commandBuilders.js';

export interface FallbackRenderBundleInput {
  readonly projectId: string;
  readonly title: string;
  readonly aspectRatio: AspectRatio;
  readonly clipPaths: readonly string[];
  readonly narrations: readonly AudioNarrationSegment[];
  readonly musicPath?: string | null;
  readonly sfx?: readonly AudioSfxSegment[];
  readonly reason: string;
  readonly generatedAt?: string;
}

export interface FallbackRenderBundle {
  readonly manifestJson: string;
  readonly renderSh: string;
  readonly renderBat: string;
}

function quotePosix(arg: string): string {
  if (/^[A-Za-z0-9_./:@=+-]+$/.test(arg)) {
    return arg;
  }
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

function quoteWin(arg: string): string {
  if (/^[A-Za-z0-9_./:@=+-]+$/.test(arg)) {
    return arg;
  }
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function formatCommand(args: readonly string[], platform: 'posix' | 'win'): string {
  const quote = platform === 'posix' ? quotePosix : quoteWin;
  return `ffmpeg ${args.map(quote).join(' ')}`;
}

/**
 * Generates a self-contained native FFmpeg fallback bundle (`manifest.json`,
 * `render.sh`, `render.bat`) whenever browser FFmpeg.wasm encounters an OOM
 * or fatal render error, preserving 100% of generated project assets.
 */
export function buildFallbackRenderBundle(input: FallbackRenderBundleInput): FallbackRenderBundle {
  const commands: string[][] = [];
  const normalizedPaths: string[] = [];

  input.clipPaths.forEach((clipPath, idx) => {
    const out = `exports/norm_clip_${idx + 1}.mp4`;
    normalizedPaths.push(out);
    commands.push(
      buildNormalizeClipArgs({
        inputPath: clipPath,
        outputPath: out,
        aspectRatio: input.aspectRatio,
      }),
    );
  });

  const concatListPath = 'exports/concat_list.txt';
  const videoConcatPath = 'exports/video_concat.mp4';
  const audioMixPath = 'exports/audio_mix.m4a';
  const finalMp4Path = 'exports/final.mp4';

  commands.push(buildConcatChunkArgs(concatListPath, videoConcatPath, false));
  commands.push(
    buildAudioMixArgs({
      narrations: input.narrations,
      musicPath: input.musicPath,
      sfx: input.sfx,
      outputPath: audioMixPath,
    }),
  );
  commands.push(
    buildMuxFinalArgs({
      videoPath: videoConcatPath,
      audioPath: audioMixPath,
      outputPath: finalMp4Path,
      title: input.title,
    }),
  );

  const manifestObj = {
    projectId: input.projectId,
    title: input.title,
    aspectRatio: input.aspectRatio,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    fallbackReason: input.reason,
    clipPaths: input.clipPaths,
    outputPath: finalMp4Path,
    commands,
  };

  const shLines = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    `# GroveStudio AI Native FFmpeg Fallback Render (${input.projectId})`,
    'mkdir -p exports',
    `cat <<'EOF' > ${concatListPath}`,
    ...normalizedPaths.map((p) => `file '../${p}'`),
    'EOF',
    ...commands.map((cmd) => formatCommand(cmd, 'posix')),
    `echo "Render complete: ${finalMp4Path}"`,
    '',
  ];

  const batLines = [
    '@echo off',
    'setlocal enabledelayedexpansion',
    `REM GroveStudio AI Native FFmpeg Fallback Render (${input.projectId})`,
    'if not exist exports mkdir exports',
    `type nul > ${concatListPath}`,
    ...normalizedPaths.map((p) => `echo file '../${p}'>> ${concatListPath}`),
    ...commands.map((cmd) => `${formatCommand(cmd, 'win')} || exit /b 1`),
    `echo Render complete: ${finalMp4Path}`,
    '',
  ];

  return {
    manifestJson: `${JSON.stringify(manifestObj, null, 2)}\n`,
    renderSh: shLines.join('\n'),
    renderBat: batLines.join('\r\n'),
  };
}
