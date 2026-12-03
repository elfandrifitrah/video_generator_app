import {
  DEFAULT_LOUDNESS_TARGET,
  DEFAULT_VIDEO_SPEC,
  type AspectRatio,
} from '../config/defaults.js';

export interface NormalizeClipOptions {
  readonly inputPath: string;
  readonly outputPath: string;
  readonly aspectRatio: AspectRatio;
  readonly fps?: number;
  readonly crf?: number;
}

export interface AudioNarrationSegment {
  readonly inputPath: string;
  readonly offsetSeconds: number;
  readonly speedFactor?: number;
}

export interface AudioSfxSegment {
  readonly inputPath: string;
  readonly offsetSeconds: number;
  readonly volumeDb?: number;
}

export interface AudioMixOptions {
  readonly narrations: readonly AudioNarrationSegment[];
  readonly musicPath?: string | null;
  readonly sfx?: readonly AudioSfxSegment[];
  readonly outputPath: string;
  readonly supportsSidechainCompress?: boolean;
  readonly targetLufs?: number;
  readonly truePeakDbtp?: number;
  readonly lra?: number;
  readonly loudnormPass?: 1 | 2;
  readonly measuredLoudnorm?: {
    readonly measuredI: string;
    readonly measuredTp: string;
    readonly measuredLra: string;
    readonly measuredThresh: string;
    readonly offset: string;
  };
}

export interface MuxFinalOptions {
  readonly videoPath: string;
  readonly audioPath: string;
  readonly outputPath: string;
  readonly title?: string;
  readonly aiDisclosureTag?: string;
}

export interface BurnCaptionsOptions {
  readonly inputMp4Path: string;
  readonly srtPath: string;
  readonly outputMp4Path: string;
  readonly aspectRatio: AspectRatio;
}

export function getTargetDimensions(aspectRatio: AspectRatio): {
  readonly width: number;
  readonly height: number;
} {
  return aspectRatio === '9:16' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
}

/**
 * Normalizes a single video clip to target resolution (1920x1080 or 1080x1920),
 * 30 fps, yuv420p, H.264, stripping any source audio.
 */
export function buildNormalizeClipArgs(opts: NormalizeClipOptions): string[] {
  const { width, height } = getTargetDimensions(opts.aspectRatio);
  const fps = opts.fps ?? DEFAULT_VIDEO_SPEC.fps;
  const crf = opts.crf ?? 20;

  return [
    '-y',
    '-i',
    opts.inputPath,
    '-vf',
    `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,fps=${fps},format=${DEFAULT_VIDEO_SPEC.pixelFormat}`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    String(crf),
    '-pix_fmt',
    DEFAULT_VIDEO_SPEC.pixelFormat,
    '-an',
    opts.outputPath,
  ];
}

/**
 * Concatenates normalized clips using the concat demuxer (`-c copy` by default,
 * or re-encode fallback when codec parameters differ).
 */
export function buildConcatChunkArgs(
  concatListPath: string,
  outputPath: string,
  reencode = false,
): string[] {
  if (!reencode) {
    return ['-y', '-f', 'concat', '-safe', '0', '-i', concatListPath, '-c', 'copy', outputPath];
  }

  return [
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    concatListPath,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    DEFAULT_VIDEO_SPEC.pixelFormat,
    '-an',
    outputPath,
  ];
}

/**
 * Builds the audio-only mix command:
 * - Beat-offset narration tracks (with optional ±8% `atempo`)
 * - Optional background music ducked via `sidechaincompress` (or gentle volume fallback)
 * - Optional low-level SFX cues
 * - Two-pass EBU R128 `loudnorm` (-14 LUFS, -1 dBTP)
 * - AAC 48 kHz stereo output
 */
export function buildAudioMixArgs(opts: AudioMixOptions): string[] {
  const args: string[] = ['-y'];
  const filters: string[] = [];

  let inputIdx = 0;
  const narrationLabels: string[] = [];

  for (const seg of opts.narrations) {
    args.push('-i', seg.inputPath);
    const delayMs = Math.max(0, Math.round(seg.offsetSeconds * 1000));
    const speed = seg.speedFactor ?? 1;
    const chain: string[] = [];
    if (Math.abs(speed - 1) > 0.001) {
      chain.push(`atempo=${speed.toFixed(3)}`);
    }
    chain.push(`adelay=${delayMs}|${delayMs}`);
    const label = `nar${inputIdx}`;
    filters.push(`[${inputIdx}:a]${chain.join(',')}[${label}]`);
    narrationLabels.push(`[${label}]`);
    inputIdx += 1;
  }

  let musicInputIdx: number | null = null;
  if (opts.musicPath) {
    args.push('-i', opts.musicPath);
    musicInputIdx = inputIdx;
    inputIdx += 1;
  }

  const sfxLabels: string[] = [];
  for (const sfx of opts.sfx ?? []) {
    args.push('-i', sfx.inputPath);
    const delayMs = Math.max(0, Math.round(sfx.offsetSeconds * 1000));
    const volDb = sfx.volumeDb ?? -14;
    const label = `sfx${inputIdx}`;
    filters.push(`[${inputIdx}:a]volume=${volDb}dB,adelay=${delayMs}|${delayMs}[${label}]`);
    sfxLabels.push(`[${label}]`);
    inputIdx += 1;
  }

  // Mix narration bus
  if (narrationLabels.length === 1) {
    filters.push(`${narrationLabels[0]}anull[nar_bus]`);
  } else if (narrationLabels.length > 1) {
    filters.push(
      `${narrationLabels.join('')}amix=inputs=${narrationLabels.length}:normalize=0[nar_bus]`,
    );
  } else {
    filters.push('anullsrc=r=48000:cl=stereo[nar_bus]');
  }

  const finalMixInputs: string[] = [];

  if (musicInputIdx !== null) {
    if (opts.supportsSidechainCompress !== false) {
      filters.push('[nar_bus]asplit=2[nar_out][nar_sc]');
      filters.push(
        `[${musicInputIdx}:a]volume=-12dB[mus_base];[mus_base][nar_sc]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=350[mus_ducked]`,
      );
      finalMixInputs.push('[nar_out]', '[mus_ducked]');
    } else {
      filters.push(`[${musicInputIdx}:a]volume=-18dB[mus_ducked]`);
      finalMixInputs.push('[nar_bus]', '[mus_ducked]');
    }
  } else {
    finalMixInputs.push('[nar_bus]');
  }

  for (const sfxLabel of sfxLabels) {
    finalMixInputs.push(sfxLabel);
  }

  if (finalMixInputs.length === 1) {
    filters.push(`${finalMixInputs[0]}anull[pre_norm]`);
  } else {
    filters.push(
      `${finalMixInputs.join('')}amix=inputs=${finalMixInputs.length}:normalize=0[pre_norm]`,
    );
  }

  const targetI = opts.targetLufs ?? DEFAULT_LOUDNESS_TARGET.integratedLufs;
  const targetTp = opts.truePeakDbtp ?? DEFAULT_LOUDNESS_TARGET.truePeakDbtp;
  const targetLra = opts.lra ?? DEFAULT_LOUDNESS_TARGET.lra;

  if (opts.loudnormPass === 1) {
    filters.push(
      `[pre_norm]loudnorm=I=${targetI}:TP=${targetTp}:LRA=${targetLra}:print_format=json[aout]`,
    );
    args.push('-filter_complex', filters.join(';'), '-map', '[aout]', '-f', 'null', '-');
    return args;
  }

  if (opts.loudnormPass === 2 && opts.measuredLoudnorm) {
    const m = opts.measuredLoudnorm;
    filters.push(
      `[pre_norm]loudnorm=I=${targetI}:TP=${targetTp}:LRA=${targetLra}:measured_I=${m.measuredI}:measured_TP=${m.measuredTp}:measured_LRA=${m.measuredLra}:measured_thresh=${m.measuredThresh}:offset=${m.offset}:linear=true[aout]`,
    );
  } else {
    filters.push(`[pre_norm]loudnorm=I=${targetI}:TP=${targetTp}:LRA=${targetLra}[aout]`);
  }

  args.push(
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[aout]',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    String(DEFAULT_VIDEO_SPEC.audioSampleRateHz),
    '-ac',
    String(DEFAULT_VIDEO_SPEC.audioChannels),
    opts.outputPath,
  );

  return args;
}

/**
 * Final MP4 mux with `+faststart` and AI-generated disclosure metadata.
 */
export function buildMuxFinalArgs(opts: MuxFinalOptions): string[] {
  const disclosure =
    opts.aiDisclosureTag ?? 'AI-generated children storybook video created with GroveStudio AI';
  const args = [
    '-y',
    '-i',
    opts.videoPath,
    '-i',
    opts.audioPath,
    '-c:v',
    'copy',
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    '-metadata',
    `comment=${disclosure}`,
  ];

  if (opts.title) {
    args.push('-metadata', `title=${opts.title}`);
  }

  args.push('-shortest', opts.outputPath);
  return args;
}

/**
 * Opt-in secondary export burning safe-zone subtitles onto an MP4
 * (default OFF in UI; primary MP4 stays strictly clean).
 */
export function buildBurnCaptionsArgs(opts: BurnCaptionsOptions): string[] {
  const marginV = opts.aspectRatio === '9:16' ? 220 : 64;
  const fontSize = opts.aspectRatio === '9:16' ? 18 : 22;
  const style = `FontName=Fredoka,FontSize=${fontSize},PrimaryColour=&H00FFFFFF,OutlineColour=&H00222222,BorderStyle=1,Outline=2,Shadow=1,Alignment=2,MarginV=${marginV}`;

  return [
    '-y',
    '-i',
    opts.inputMp4Path,
    '-vf',
    `subtitles=${opts.srtPath}:force_style='${style}'`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    DEFAULT_VIDEO_SPEC.pixelFormat,
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    opts.outputMp4Path,
  ];
}

export function buildBlackdetectArgs(
  inputPath: string,
  minDurationSeconds = 0.5,
  pixelThreshold = 0.1,
): string[] {
  return [
    '-i',
    inputPath,
    '-vf',
    `blackdetect=d=${minDurationSeconds}:pix_th=${pixelThreshold}`,
    '-an',
    '-f',
    'null',
    '-',
  ];
}

export function buildFreezedetectArgs(
  inputPath: string,
  noiseDb = -60,
  minDurationSeconds = 1.5,
): string[] {
  return [
    '-i',
    inputPath,
    '-vf',
    `freezedetect=n=${noiseDb}dB:d=${minDurationSeconds}`,
    '-an',
    '-f',
    'null',
    '-',
  ];
}
