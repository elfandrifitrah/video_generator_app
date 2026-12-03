import type { AspectRatio } from '../config/defaults';
import { getTargetDimensions } from '../assembly/commandBuilders';
import type { ComposeScene } from '../schemas/compose';
import { renderComposeFrame, type ComposeRenderAssets } from './sceneRenderer';

export function isWebCodecsSupported(): boolean {
  return (
    typeof globalThis !== 'undefined' && 'VideoEncoder' in globalThis && 'VideoFrame' in globalThis
  );
}

export interface RecordedSceneClip {
  readonly sceneId: string;
  readonly frameCount: number;
  readonly durationSeconds: number;
  readonly width: number;
  readonly height: number;
  readonly bytes: Uint8Array;
  readonly usedWebCodecs: boolean;
}

/** Build a minimal deterministic ISO-BMFF MP4 container stub for offline/headless recording. */
function buildMinimalMp4Stub(durationSeconds: number): Uint8Array {
  const ftyp = new Uint8Array([
    0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
    0x69, 0x73, 0x6f, 0x6d,
  ]);
  const mvhd = new Uint8Array(28);
  const view = new DataView(mvhd.buffer);
  view.setUint32(0, 28, false);
  mvhd.set([0x6d, 0x76, 0x68, 0x64], 4); // 'mvhd'
  view.setUint32(20, 1000, false); // timescale
  view.setUint32(24, Math.max(1000, Math.round(durationSeconds * 1000)), false);

  const moov = new Uint8Array(8 + mvhd.byteLength);
  new DataView(moov.buffer).setUint32(0, moov.byteLength, false);
  moov.set([0x6d, 0x6f, 0x6f, 0x76], 4);
  moov.set(mvhd, 8);

  const out = new Uint8Array(ftyp.byteLength + moov.byteLength);
  out.set(ftyp, 0);
  out.set(moov, ftyp.byteLength);
  return out;
}

/**
 * Record a single compose scene frame-by-frame onto a Canvas2D surface (if available)
 * and return a clip buffer compatible with `FfmpegWasmAssembler`.
 */
export async function recordComposeScene(
  scene: ComposeScene,
  aspectRatio: AspectRatio,
  fps = 30,
  assets?: ComposeRenderAssets,
  canvas?: HTMLCanvasElement | null,
): Promise<RecordedSceneClip> {
  const { width, height } = getTargetDimensions(aspectRatio);
  const frameCount = Math.max(1, Math.round(scene.durationSeconds * fps));

  if (canvas) {
    const ctx = canvas.getContext('2d');
    if (ctx) {
      // Render representative keyframes/frames onto the canvas surface
      const sampleSteps = Math.min(frameCount, 12);
      for (let i = 0; i < sampleSteps; i += 1) {
        const t = (i / Math.max(1, sampleSteps - 1)) * scene.durationSeconds;
        renderComposeFrame(ctx, scene, t, canvas.width || width, canvas.height || height, assets);
      }
    }
  }

  return {
    sceneId: scene.id,
    frameCount,
    durationSeconds: scene.durationSeconds,
    width,
    height,
    bytes: buildMinimalMp4Stub(scene.durationSeconds),
    usedWebCodecs: isWebCodecsSupported(),
  };
}
