import { describe, expect, it } from 'vitest';
import {
  AssemblyCancelledError,
  AssemblyFallbackError,
  FfmpegWasmAssembler,
  type FfmpegWorkerLike,
} from '../../src/assembly/assembler';
import {
  evaluateFfmpegCapabilities,
  parseFfmpegTimeSeconds,
  type WorkerRequest,
  type WorkerResponse,
} from '../../src/assembly/ffmpeg.worker';
import { MemoryStorageBackend, ProjectStore } from '../../src/storage';

function createMockWorker(
  handler: (req: WorkerRequest, emit: (res: WorkerResponse) => void) => void | Promise<void>,
): { worker: FfmpegWorkerLike; wasTerminated: () => boolean } {
  let terminated = false;
  const listeners = new Set<(event: MessageEvent<WorkerResponse>) => void>();

  const emit = (res: WorkerResponse) => {
    for (const listener of listeners) {
      listener({ data: res } as MessageEvent<WorkerResponse>);
    }
  };

  const worker: FfmpegWorkerLike = {
    postMessage(message: WorkerRequest) {
      queueMicrotask(() => {
        if (!terminated) {
          void handler(message, emit);
        }
      });
    },
    addEventListener(_type, listener) {
      listeners.add(listener);
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener);
    },
    terminate() {
      terminated = true;
      listeners.clear();
    },
  };

  return {
    worker,
    wasTerminated: () => terminated,
  };
}

describe('FfmpegWasmAssembler & worker protocol', () => {
  it('evaluateFfmpegCapabilities detects required filters & encoders and reports missing ones', () => {
    const fullFilters =
      ' T.. loudnorm\n T.. sidechaincompress\n T.. amix\n T.. blackdetect\n T.. freezedetect\n';
    const fullEncoders = ' V..... libx264\n';

    const okRes = evaluateFfmpegCapabilities(fullFilters, fullEncoders, 'mt');
    expect(okRes.ok).toBe(true);
    expect(okRes.missingFilters).toEqual([]);
    expect(okRes.missingEncoders).toEqual([]);

    const missingRes = evaluateFfmpegCapabilities(' T.. amix\n', '', 'st');
    expect(missingRes.ok).toBe(false);
    expect(missingRes.missingFilters).toContain('loudnorm');
    expect(missingRes.missingEncoders).toContain('libx264');
  });

  it('parseFfmpegTimeSeconds parses FFmpeg progress timestamps', () => {
    expect(parseFfmpegTimeSeconds('frame= 120 fps= 30 time=00:01:05.50 bitrate=1000kbits/s')).toBe(
      65.5,
    );
    expect(parseFfmpegTimeSeconds('no timestamp here')).toBeNull();
  });

  it('healthCheck returns worker capability report and cancel() terminates worker', async () => {
    const { worker, wasTerminated } = createMockWorker((req, emit) => {
      if (req.type === 'healthCheck') {
        emit({
          id: req.id,
          type: 'ok',
          result: {
            ok: true,
            coreMode: 'mt',
            missingFilters: [],
            missingEncoders: [],
            availableFiltersCount: 5,
            availableEncodersCount: 1,
          },
        });
      }
      // Leave `exec` hanging to test cancel()
    });

    const assembler = new FfmpegWasmAssembler({ workerFactory: () => worker });
    const health = await assembler.healthCheck();
    expect(health.ok).toBe(true);
    expect(health.coreMode).toBe('mt');

    const mem = new MemoryStorageBackend();
    const store = new ProjectStore(mem);
    await mem.writeBytes('projects/ep-cancel/clips/c1.mp4', new Uint8Array([1, 2, 3, 4]));

    const assemblePromise = assembler.assemble(store, {
      projectId: 'ep-cancel',
      title: 'Cancel Test',
      aspectRatio: '16:9',
      clipPaths: ['projects/ep-cancel/clips/c1.mp4'],
      narrations: [],
    });

    // Cancel immediately while init is hanging
    assembler.cancel();
    await expect(assemblePromise).rejects.toBeInstanceOf(AssemblyCancelledError);
    expect(wasTerminated()).toBe(true);
  });

  it('writes native fallback render bundle on OOM/error without deleting generated assets', async () => {
    const { worker } = createMockWorker((req, emit) => {
      if (req.type === 'init') {
        emit({ id: req.id, type: 'ok', result: { coreMode: 'st' } });
      } else if (req.type === 'writeFile') {
        emit({ id: req.id, type: 'ok' });
      } else if (req.type === 'exec') {
        emit({
          id: req.id,
          type: 'error',
          message: 'RuntimeError: memory access out of bounds (OOM)',
        });
      }
    });

    const mem = new MemoryStorageBackend();
    const store = new ProjectStore(mem);
    const clipPath = 'projects/ep-oom/clips/clip1.mp4';
    await mem.writeBytes(clipPath, new Uint8Array([0x00, 0x00, 0x00, 0x18]));

    const assembler = new FfmpegWasmAssembler({ workerFactory: () => worker });

    try {
      await assembler.assemble(store, {
        projectId: 'ep-oom',
        title: 'OOM Fallback Test',
        aspectRatio: '16:9',
        clipPaths: [clipPath],
        narrations: [],
      });
      expect.unreachable('Expected AssemblyFallbackError');
    } catch (err) {
      expect(err).toBeInstanceOf(AssemblyFallbackError);
      const fallbackErr = err as AssemblyFallbackError;
      expect(await mem.exists(fallbackErr.fallbackManifestPath)).toBe(true);
      expect(await mem.exists(fallbackErr.fallbackRenderShPath)).toBe(true);
      expect(await mem.exists(fallbackErr.fallbackRenderBatPath)).toBe(true);
      // Original generated asset must still be intact
      expect(await mem.exists(clipPath)).toBe(true);
    }
  });
});
