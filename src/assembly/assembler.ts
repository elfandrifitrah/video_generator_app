import type { AspectRatio } from '../config/defaults';
import { projectFilePath, type ProjectStore } from '../storage';
import {
  buildAudioMixArgs,
  buildBurnCaptionsArgs,
  buildConcatChunkArgs,
  buildMuxFinalArgs,
  buildNormalizeClipArgs,
  getTargetDimensions,
  type AudioNarrationSegment,
  type AudioSfxSegment,
} from './commandBuilders';
import type { FfmpegHealthCheckResult, WorkerRequest, WorkerResponse } from './ffmpeg.worker';
import { probeMp4 } from './mp4Probe';
import { buildFallbackRenderBundle } from './renderBundle';

export interface WebCodecsCapability {
  readonly supported: boolean;
  readonly path: 'webcodecs-available' | 'ffmpeg-wasm-only';
}

export function detectWebCodecsSupport(): WebCodecsCapability {
  const supported =
    typeof globalThis !== 'undefined' &&
    'VideoEncoder' in globalThis &&
    'VideoDecoder' in globalThis;
  return {
    supported,
    path: supported ? 'webcodecs-available' : 'ffmpeg-wasm-only',
  };
}

export interface AssemblyProgressEvent {
  readonly stage: 'init' | 'normalize' | 'concat' | 'audio' | 'mux' | 'captions';
  readonly ratio: number;
  readonly timeSeconds: number;
  readonly message: string;
}

export interface AssembleVideoRequest {
  readonly projectId: string;
  readonly title: string;
  readonly aspectRatio: AspectRatio;
  readonly clipPaths: readonly string[];
  readonly narrations: readonly AudioNarrationSegment[];
  readonly musicPath?: string | null;
  readonly sfx?: readonly AudioSfxSegment[];
  readonly burnCaptions?: boolean;
  readonly srtPath?: string | null;
  readonly onProgress?: (event: AssemblyProgressEvent) => void;
}

export interface AssembleVideoResult {
  readonly finalMp4Path: string;
  readonly captionedMp4Path: string | null;
  readonly bytes: number;
  readonly webCodecsPath: WebCodecsCapability['path'];
  readonly coreMode: 'mt' | 'st';
}

export class AssemblyCancelledError extends Error {
  constructor(message = 'Video assembly was cancelled by the user.') {
    super(message);
    this.name = 'AssemblyCancelledError';
  }
}

export class AssemblyFallbackError extends Error {
  readonly fallbackManifestPath: string;
  readonly fallbackRenderShPath: string;
  readonly fallbackRenderBatPath: string;

  constructor(
    message: string,
    paths: { manifestPath: string; renderShPath: string; renderBatPath: string },
  ) {
    super(message);
    this.name = 'AssemblyFallbackError';
    this.fallbackManifestPath = paths.manifestPath;
    this.fallbackRenderShPath = paths.renderShPath;
    this.fallbackRenderBatPath = paths.renderBatPath;
  }
}

export interface FfmpegWorkerLike {
  postMessage(message: WorkerRequest): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<WorkerResponse>) => void): void;
  removeEventListener(
    type: 'message',
    listener: (event: MessageEvent<WorkerResponse>) => void,
  ): void;
  terminate(): void;
}

export interface FfmpegWasmAssemblerOptions {
  readonly workerFactory?: () => FfmpegWorkerLike;
}

/**
 * Main-thread coordinator for the FFmpeg.wasm Web Worker.
 * Handles healthCheck, WebCodecs feature detection, one-clip-at-a-time normalization,
 * chunked concat, separate audio mix, final mux, optional burned-in captions,
 * cancellation via worker termination, and OOM fallback render bundle generation.
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type WorkerRequestPayload = DistributiveOmit<WorkerRequest, 'id'>;

export class FfmpegWasmAssembler {
  private readonly workerFactory: () => FfmpegWorkerLike;
  private worker: FfmpegWorkerLike | null = null;
  private reqCounter = 0;
  private coreMode: 'mt' | 'st' = 'st';
  private pendingReject: ((err: Error) => void) | null = null;

  constructor(options: FfmpegWasmAssemblerOptions = {}) {
    this.workerFactory =
      options.workerFactory ??
      (() =>
        new Worker(new URL('./ffmpeg.worker.ts', import.meta.url), {
          type: 'module',
        }) as unknown as FfmpegWorkerLike);
  }

  private ensureWorker(): FfmpegWorkerLike {
    if (!this.worker) {
      this.worker = this.workerFactory();
    }
    return this.worker;
  }

  private callWorker<T>(
    request: WorkerRequestPayload,
    onProgress?: (ratio: number, timeSeconds: number) => void,
  ): Promise<T> {
    const worker = this.ensureWorker();
    const id = `req-${++this.reqCounter}`;

    return new Promise<T>((resolve, reject) => {
      this.pendingReject = reject;

      const onMessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        if (msg.id !== id) {
          return;
        }
        if (msg.type === 'progress') {
          onProgress?.(msg.ratio, msg.timeSeconds);
          return;
        }
        if (msg.type === 'log') {
          return;
        }
        worker.removeEventListener('message', onMessage);
        this.pendingReject = null;
        if (msg.type === 'ok') {
          resolve(msg.result as T);
        } else {
          reject(new Error(msg.message));
        }
      };

      worker.addEventListener('message', onMessage);
      worker.postMessage({ ...request, id } as WorkerRequest);
    });
  }

  async healthCheck(): Promise<FfmpegHealthCheckResult> {
    const result = await this.callWorker<FfmpegHealthCheckResult>({ type: 'healthCheck' });
    this.coreMode = result.coreMode;
    return result;
  }

  /** Immediately cancel any running FFmpeg job by terminating the Web Worker. */
  cancel(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.pendingReject) {
      const reject = this.pendingReject;
      this.pendingReject = null;
      reject(new AssemblyCancelledError());
    }
  }

  async assemble(
    projectStore: ProjectStore,
    request: AssembleVideoRequest,
  ): Promise<AssembleVideoResult> {
    const webCodecs = detectWebCodecsSupport();
    const { width, height } = getTargetDimensions(request.aspectRatio);

    try {
      request.onProgress?.({
        stage: 'init',
        ratio: 0,
        timeSeconds: 0,
        message: 'Initializing FFmpeg.wasm worker...',
      });

      const initRes = await this.callWorker<{ coreMode: 'mt' | 'st' }>({ type: 'init' });
      this.coreMode = initRes.coreMode;

      // 1. One-clip-at-a-time normalization + VFS cleanup
      const normalizedVfsNames: string[] = [];
      for (let i = 0; i < request.clipPaths.length; i += 1) {
        const clipPath = request.clipPaths[i]!;
        const rawBytes = await projectStore.backend.readBytes(clipPath);
        const probe = probeMp4(rawBytes);

        const inVfs = `in_clip_${i}.mp4`;
        const outVfs = `norm_clip_${i}.mp4`;
        await this.callWorker({ type: 'writeFile', path: inVfs, data: rawBytes });

        const needsNormalize =
          !probe.valid || probe.width !== width || probe.height !== height || probe.fps !== 30;

        if (needsNormalize) {
          const normArgs = buildNormalizeClipArgs({
            inputPath: inVfs,
            outputPath: outVfs,
            aspectRatio: request.aspectRatio,
          });
          await this.callWorker({ type: 'exec', args: normArgs }, (ratio, timeSeconds) => {
            request.onProgress?.({
              stage: 'normalize',
              ratio,
              timeSeconds,
              message: `Normalizing clip ${i + 1}/${request.clipPaths.length}`,
            });
          });
          const normBytes = await this.callWorker<Uint8Array>({ type: 'readFile', path: outVfs });
          await projectStore.backend.writeBytes(
            projectFilePath(request.projectId, 'exports', `norm_clip_${i + 1}.mp4`),
            normBytes,
          );
          await this.callWorker({ type: 'deleteFile', path: inVfs });
          normalizedVfsNames.push(outVfs);
        } else {
          normalizedVfsNames.push(inVfs);
        }
      }

      // 2. Concat demuxer
      const concatListText = `${normalizedVfsNames.map((n) => `file '${n}'`).join('\n')}\n`;
      await this.callWorker({
        type: 'writeFile',
        path: 'concat_list.txt',
        data: new TextEncoder().encode(concatListText),
      });
      await this.callWorker(
        { type: 'exec', args: buildConcatChunkArgs('concat_list.txt', 'video_concat.mp4', false) },
        (ratio, timeSeconds) => {
          request.onProgress?.({
            stage: 'concat',
            ratio,
            timeSeconds,
            message: 'Concatenating video clips...',
          });
        },
      );
      for (const name of normalizedVfsNames) {
        await this.callWorker({ type: 'deleteFile', path: name });
      }

      // 3. Separate audio mix
      const vfsNarrations: AudioNarrationSegment[] = [];
      for (let i = 0; i < request.narrations.length; i += 1) {
        const seg = request.narrations[i]!;
        const vfsName = `narration_${i}.wav`;
        const bytes = await projectStore.backend.readBytes(seg.inputPath);
        await this.callWorker({ type: 'writeFile', path: vfsName, data: bytes });
        vfsNarrations.push({ ...seg, inputPath: vfsName });
      }

      let vfsMusicPath: string | null = null;
      if (request.musicPath) {
        vfsMusicPath = 'music.wav';
        const musicBytes = await projectStore.backend.readBytes(request.musicPath);
        await this.callWorker({ type: 'writeFile', path: vfsMusicPath, data: musicBytes });
      }

      const vfsSfx: AudioSfxSegment[] = [];
      for (let i = 0; i < (request.sfx?.length ?? 0); i += 1) {
        const seg = request.sfx![i]!;
        const vfsName = `sfx_${i}.wav`;
        const bytes = await projectStore.backend.readBytes(seg.inputPath);
        await this.callWorker({ type: 'writeFile', path: vfsName, data: bytes });
        vfsSfx.push({ ...seg, inputPath: vfsName });
      }

      const audioArgs = buildAudioMixArgs({
        narrations: vfsNarrations,
        musicPath: vfsMusicPath,
        sfx: vfsSfx,
        outputPath: 'audio_mix.m4a',
      });
      await this.callWorker({ type: 'exec', args: audioArgs }, (ratio, timeSeconds) => {
        request.onProgress?.({
          stage: 'audio',
          ratio,
          timeSeconds,
          message: 'Mixing & normalizing audio...',
        });
      });

      // 4. Final MP4 mux
      const muxArgs = buildMuxFinalArgs({
        videoPath: 'video_concat.mp4',
        audioPath: 'audio_mix.m4a',
        outputPath: 'final.mp4',
        title: request.title,
      });
      await this.callWorker({ type: 'exec', args: muxArgs }, (ratio, timeSeconds) => {
        request.onProgress?.({
          stage: 'mux',
          ratio,
          timeSeconds,
          message: 'Muxing final MP4...',
        });
      });

      const finalBytes = await this.callWorker<Uint8Array>({ type: 'readFile', path: 'final.mp4' });
      const finalMp4Path = projectFilePath(request.projectId, 'exports', 'final.mp4');
      await projectStore.backend.writeBytes(finalMp4Path, finalBytes);

      // 5. Optional burned-in captioned MP4
      let captionedMp4Path: string | null = null;
      if (request.burnCaptions && request.srtPath) {
        const srtBytes = await projectStore.backend.readBytes(request.srtPath);
        await this.callWorker({ type: 'writeFile', path: 'subtitles.srt', data: srtBytes });
        const burnArgs = buildBurnCaptionsArgs({
          inputMp4Path: 'final.mp4',
          srtPath: 'subtitles.srt',
          outputMp4Path: 'final-captioned.mp4',
          aspectRatio: request.aspectRatio,
        });
        await this.callWorker({ type: 'exec', args: burnArgs }, (ratio, timeSeconds) => {
          request.onProgress?.({
            stage: 'captions',
            ratio,
            timeSeconds,
            message: 'Rendering captioned MP4...',
          });
        });
        const capBytes = await this.callWorker<Uint8Array>({
          type: 'readFile',
          path: 'final-captioned.mp4',
        });
        captionedMp4Path = projectFilePath(request.projectId, 'exports', 'final-captioned.mp4');
        await projectStore.backend.writeBytes(captionedMp4Path, capBytes);
      }

      return {
        finalMp4Path,
        captionedMp4Path,
        bytes: finalBytes.byteLength,
        webCodecsPath: webCodecs.path,
        coreMode: this.coreMode,
      };
    } catch (err) {
      if (err instanceof AssemblyCancelledError) {
        throw err;
      }

      const reason = err instanceof Error ? err.message : String(err);
      const bundle = buildFallbackRenderBundle({
        projectId: request.projectId,
        title: request.title,
        aspectRatio: request.aspectRatio,
        clipPaths: request.clipPaths,
        narrations: request.narrations,
        musicPath: request.musicPath,
        sfx: request.sfx,
        reason,
      });

      const manifestPath = projectFilePath(
        request.projectId,
        'exports',
        'fallback-bundle',
        'manifest.json',
      );
      const renderShPath = projectFilePath(
        request.projectId,
        'exports',
        'fallback-bundle',
        'render.sh',
      );
      const renderBatPath = projectFilePath(
        request.projectId,
        'exports',
        'fallback-bundle',
        'render.bat',
      );

      await projectStore.backend.writeText(manifestPath, bundle.manifestJson);
      await projectStore.backend.writeText(renderShPath, bundle.renderSh);
      await projectStore.backend.writeText(renderBatPath, bundle.renderBat);

      throw new AssemblyFallbackError(
        `Browser FFmpeg.wasm assembly failed (${reason}). A native FFmpeg fallback bundle was saved to exports/fallback-bundle/ and all generated assets were preserved.`,
        { manifestPath, renderShPath, renderBatPath },
      );
    }
  }
}
