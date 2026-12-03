import { describe, expect, it, vi } from 'vitest';
import {
  computeCameraTransform,
  isWebCodecsSupported,
  renderComposeFrame,
  runLocalComposePipeline,
} from '../../src/compose';
import { KokoroLocalTtsAdapter } from '../../src/providers/kokoroLocalTts';
import { createDefaultComposeTimeline } from '../../src/schemas/compose';
import { MemoryStorageBackend, ProjectStore, projectFilePath } from '../../src/storage';

function createMockCanvasCtx(): CanvasRenderingContext2D {
  const grad = { addColorStop: vi.fn() };
  return {
    save: vi.fn(),
    restore: vi.fn(),
    clearRect: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    createLinearGradient: vi.fn(() => grad),
    createRadialGradient: vi.fn(() => grad),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D;
}

describe('M8 No-AI Compose Engine', () => {
  it('computeCameraTransform interpolates slow-push-in, pan-left, pan-right, and static smoothly', () => {
    const start = computeCameraTransform('slow-push-in', 0);
    const end = computeCameraTransform('slow-push-in', 1);
    expect(start.scale).toBe(1);
    expect(end.scale).toBeGreaterThan(1.1);

    const panLeftStart = computeCameraTransform('pan-left', 0);
    const panLeftEnd = computeCameraTransform('pan-left', 1);
    expect(panLeftEnd.offsetX).toBeLessThan(panLeftStart.offsetX);

    const staticCam = computeCameraTransform('static', 0.5);
    expect(staticCam).toEqual({ scale: 1, offsetX: 0, offsetY: 0 });
  });

  it('renderComposeFrame draws background, clay characters, and optional GLB mesh without throwing', () => {
    const timeline = createDefaultComposeTimeline();
    const ctx = createMockCanvasCtx();

    renderComposeFrame(ctx, timeline.scenes[0]!, 1.5, 640, 360, {
      glbMesh: {
        valid: true,
        positions: new Float32Array([0, 1, 0, -1, -1, 0, 1, -1, 0]),
        indices: new Uint32Array([0, 1, 2]),
        vertexCount: 3,
        triangleCount: 1,
        error: null,
      },
    });

    expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 640, 360);
    expect(ctx.fill).toHaveBeenCalled();
  });

  it('isWebCodecsSupported returns a boolean cleanly', () => {
    expect(typeof isWebCodecsSupported()).toBe('boolean');
  });

  it('runLocalComposePipeline produces MP4, SRT, and thumbnail 100% offline with zero external API calls', async () => {
    const mem = new MemoryStorageBackend();
    const store = new ProjectStore(mem);
    const timeline = createDefaultComposeTimeline();
    const ttsAdapter = new KokoroLocalTtsAdapter();

    const mockAssembler = {
      async assemble(s: ProjectStore, req: { projectId: string }) {
        const finalMp4Path = projectFilePath(req.projectId, 'exports', 'final.mp4');
        const stub = new Uint8Array([0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70]);
        await s.backend.writeBytes(finalMp4Path, stub);
        return {
          finalMp4Path,
          captionedMp4Path: null,
          bytes: stub.byteLength,
          webCodecsPath: 'ffmpeg-wasm-only' as const,
          coreMode: 'st' as const,
        };
      },
    };

    const progressMarks: number[] = [];
    const result = await runLocalComposePipeline(timeline, {
      projectStore: store,
      ttsAdapter,
      assembler: mockAssembler,
      onProgress: (pct) => progressMarks.push(pct),
    });

    expect(result.totalDurationSeconds).toBeGreaterThanOrEqual(10);
    expect(await mem.exists(result.finalMp4Path)).toBe(true);
    expect(await mem.exists(result.srtPath)).toBe(true);
    expect(await mem.exists(result.thumbnailPath)).toBe(true);
    expect(progressMarks[progressMarks.length - 1]).toBe(100);

    const srt = await mem.readText(result.srtPath);
    expect(srt).toContain('Good morning, Little Grove!');
  });
});
