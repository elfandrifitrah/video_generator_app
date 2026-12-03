export const REQUIRED_FFMPEG_FILTERS = [
  'loudnorm',
  'sidechaincompress',
  'amix',
  'blackdetect',
  'freezedetect',
] as const;

export const REQUIRED_FFMPEG_ENCODERS = ['libx264'] as const;

export interface FfmpegHealthCheckResult {
  ok: boolean;
  coreMode: 'mt' | 'st';
  missingFilters: string[];
  missingEncoders: string[];
  availableFiltersCount: number;
  availableEncodersCount: number;
}

export type WorkerRequest =
  | { id: string; type: 'init' }
  | { id: string; type: 'healthCheck' }
  | { id: string; type: 'writeFile'; path: string; data: Uint8Array }
  | { id: string; type: 'readFile'; path: string }
  | { id: string; type: 'deleteFile'; path: string }
  | { id: string; type: 'exec'; args: string[] };

export type WorkerResponse =
  | { id: string; type: 'ok'; result?: unknown }
  | { id: string; type: 'error'; message: string }
  | { id: string; type: 'progress'; ratio: number; timeSeconds: number }
  | { id: string; type: 'log'; message: string };

interface FfmpegCoreInstance {
  ret: number;
  setLogger(cb: (data: { type: string; message: string }) => void): void;
  setProgress(cb: (data: { progress: number; time: number }) => void): void;
  setTimeout(timeout: number): void;
  exec(...args: string[]): void;
  reset(): void;
  FS: {
    writeFile(path: string, data: Uint8Array): void;
    readFile(path: string): Uint8Array;
    unlink(path: string): void;
  };
}

type CreateFfmpegCoreFn = (config: {
  mainScriptUrlOrBlob: string;
  locateFile?: (path: string, prefix: string) => string;
}) => Promise<FfmpegCoreInstance>;

/** Parse `time=HH:MM:SS.xx` from FFmpeg stderr log lines. */
export function parseFfmpegTimeSeconds(logLine: string): number | null {
  const match = /time=(\d{2}):(\d{2}):(\d{2})\.(\d{2})/.exec(logLine);
  if (!match) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const centis = Number(match[4]);
  return hours * 3600 + minutes * 60 + seconds + centis / 100;
}

/** Check captured `-filters` and `-encoders` output against required capabilities. */
export function evaluateFfmpegCapabilities(
  filtersOutput: string,
  encodersOutput: string,
  coreMode: 'mt' | 'st',
): FfmpegHealthCheckResult {
  const missingFilters = REQUIRED_FFMPEG_FILTERS.filter(
    (name) => !new RegExp(`\\b${name}\\b`).test(filtersOutput),
  );
  const missingEncoders = REQUIRED_FFMPEG_ENCODERS.filter(
    (name) => !new RegExp(`\\b${name}\\b`).test(encodersOutput),
  );

  const filterLines = filtersOutput
    .split('\n')
    .filter((l) => /^\s*[T.][S.][C.]\s+\S+/.test(l)).length;
  const encoderLines = encodersOutput
    .split('\n')
    .filter((l) => /^\s*[VAS][F.][S.][X.][B.][D.]\s+\S+/.test(l)).length;

  return {
    ok: missingFilters.length === 0 && missingEncoders.length === 0,
    coreMode,
    missingFilters,
    missingEncoders,
    availableFiltersCount: filterLines,
    availableEncodersCount: encoderLines,
  };
}

let coreInstance: FfmpegCoreInstance | null = null;
let loadedMode: 'mt' | 'st' = 'st';
let activeRequestId: string | null = null;
let logCaptureBuffer: string[] | null = null;

async function loadCoreMode(mode: 'mt' | 'st'): Promise<FfmpegCoreInstance> {
  const origin = self.location.origin;
  const baseDir = mode === 'mt' ? `${origin}/ffmpeg/mt` : `${origin}/ffmpeg/st`;
  const coreURL = `${baseDir}/ffmpeg-core.js`;
  const wasmURL = `${baseDir}/ffmpeg-core.wasm`;
  const workerURL = `${baseDir}/ffmpeg-core.worker.js`;

  const mod = (await import(/* @vite-ignore */ coreURL)) as { default?: CreateFfmpegCoreFn };
  if (typeof mod.default !== 'function') {
    throw new Error(`Failed to load self-hosted FFmpeg core from ${coreURL}`);
  }

  const mainScriptUrlOrBlob = `${coreURL}#${btoa(JSON.stringify({ wasmURL, workerURL }))}`;
  return mod.default({
    mainScriptUrlOrBlob,
    locateFile: (path: string) => `${baseDir}/${path}`,
  });
}

async function ensureLoaded(): Promise<FfmpegCoreInstance> {
  if (coreInstance) {
    return coreInstance;
  }

  // Load self-hosted single-threaded FFmpeg core inside this dedicated Web Worker
  // (avoids Emscripten pthread pool deadlocks while keeping the main thread non-blocking).
  const core = await loadCoreMode('st');
  loadedMode = 'st';

  core.setLogger(({ message }) => {
    if (logCaptureBuffer) {
      logCaptureBuffer.push(message);
    }
    if (activeRequestId) {
      const timeSeconds = parseFfmpegTimeSeconds(message);
      if (timeSeconds !== null) {
        self.postMessage({
          id: activeRequestId,
          type: 'progress',
          ratio: 0,
          timeSeconds,
        } satisfies WorkerResponse);
      }
      self.postMessage({
        id: activeRequestId,
        type: 'log',
        message,
      } satisfies WorkerResponse);
    }
  });

  core.setProgress(({ progress, time }) => {
    if (activeRequestId) {
      self.postMessage({
        id: activeRequestId,
        type: 'progress',
        ratio: Math.max(0, Math.min(1, progress)),
        timeSeconds: time / 1_000_000,
      } satisfies WorkerResponse);
    }
  });

  coreInstance = core;
  return core;
}

function execCore(core: FfmpegCoreInstance, args: string[]): number {
  core.setTimeout(-1);
  core.exec(...args);
  const ret = core.ret;
  core.reset();
  return ret;
}

if (typeof self !== 'undefined' && typeof self.addEventListener === 'function') {
  self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
    const req = event.data;
    void (async () => {
      activeRequestId = req.id;
      try {
        const core = await ensureLoaded();
        switch (req.type) {
          case 'init': {
            self.postMessage({
              id: req.id,
              type: 'ok',
              result: { coreMode: loadedMode },
            } satisfies WorkerResponse);
            break;
          }
          case 'healthCheck': {
            logCaptureBuffer = [];
            execCore(core, ['-hide_banner', '-filters']);
            const filtersOut = logCaptureBuffer.join('\n');

            logCaptureBuffer = [];
            execCore(core, ['-hide_banner', '-encoders']);
            const encodersOut = logCaptureBuffer.join('\n');
            logCaptureBuffer = null;

            const result = evaluateFfmpegCapabilities(filtersOut, encodersOut, loadedMode);
            self.postMessage({
              id: req.id,
              type: 'ok',
              result,
            } satisfies WorkerResponse);
            break;
          }
          case 'writeFile': {
            core.FS.writeFile(req.path, req.data);
            self.postMessage({ id: req.id, type: 'ok' } satisfies WorkerResponse);
            break;
          }
          case 'readFile': {
            const bytes = core.FS.readFile(req.path);
            self.postMessage({ id: req.id, type: 'ok', result: bytes } satisfies WorkerResponse);
            break;
          }
          case 'deleteFile': {
            try {
              core.FS.unlink(req.path);
            } catch {
              // Ignore if already deleted
            }
            self.postMessage({ id: req.id, type: 'ok' } satisfies WorkerResponse);
            break;
          }
          case 'exec': {
            logCaptureBuffer = [];
            const exitCode = execCore(core, req.args);
            const logs = logCaptureBuffer.join('\n');
            logCaptureBuffer = null;
            if (exitCode !== 0) {
              throw new Error(`FFmpeg exited with code ${exitCode}: ${logs.slice(-400)}`);
            }
            self.postMessage({
              id: req.id,
              type: 'ok',
              result: { exitCode, logs },
            } satisfies WorkerResponse);
            break;
          }
        }
      } catch (err) {
        logCaptureBuffer = null;
        const message = err instanceof Error ? err.message : String(err);
        self.postMessage({
          id: req.id,
          type: 'error',
          message,
        } satisfies WorkerResponse);
      } finally {
        activeRequestId = null;
      }
    })();
  });
}
