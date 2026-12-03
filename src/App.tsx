import { lazy, Suspense, useEffect, useState } from 'react';
import { probeMp4 } from './assembly/mp4Probe';
import { PipelineOrchestrator } from './pipeline/orchestrator';
import { createInitialSteps } from './pipeline/stateMachine';
import { createMockProviderBundle } from './providers/mockProvider';
import { CURRENT_SCHEMA_VERSION, type Project } from './schemas/index';
import { useWorkspaceStore } from './store';
import { MemoryStorageBackend, ProjectStore, projectFilePath } from './storage';
import { Layout } from './ui/Layout';
import { DashboardScreen } from './ui/screens/DashboardScreen';

const NewVideoScreen = lazy(() =>
  import('./ui/screens/NewVideoScreen').then((m) => ({ default: m.NewVideoScreen })),
);
const ComposeScreen = lazy(() =>
  import('./ui/screens/ComposeScreen').then((m) => ({ default: m.ComposeScreen })),
);
const ProductionRunScreen = lazy(() =>
  import('./ui/screens/ProductionRunScreen').then((m) => ({ default: m.ProductionRunScreen })),
);
const AssetsScreen = lazy(() =>
  import('./ui/screens/AssetsScreen').then((m) => ({ default: m.AssetsScreen })),
);
const PreviewScreen = lazy(() =>
  import('./ui/screens/PreviewScreen').then((m) => ({ default: m.PreviewScreen })),
);
const SettingsScreen = lazy(() =>
  import('./ui/screens/SettingsScreen').then((m) => ({ default: m.SettingsScreen })),
);
const LogsScreen = lazy(() =>
  import('./ui/screens/LogsScreen').then((m) => ({ default: m.LogsScreen })),
);

const DRAFT_STORAGE_KEY = 'grovestudio:m4-draft-project';

function createDefaultDraftProject(): Project {
  const now = new Date().toISOString();
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'draft-demo-1',
    createdAt: now,
    updatedAt: now,
    input: {
      title: 'Luma Leaf and the Rolling Seed',
      prompt: 'Luma Leaf discovers a rolling seed on a sunny mossy path in Little Grove.',
      seriesId: 'little-grove-tales',
      presetEpisodeId: null,
      platformPreset: 'youtube-long-16x9',
      aspectRatio: '16:9',
      targetDurationSeconds: 10,
      clipLengthSeconds: 5,
      draftMode: true,
      language: 'en-US',
      narratorVoiceId: 'mock-voice-warm-narrator',
      narratorEngine: 'mock',
      audience: 'made_for_kids',
      storyShape: 'curious_discovery',
      requireKeyframeApprovalG1: false,
      exportCaptionedMp4: false,
    },
    characters: [
      {
        id: 'luma_leaf',
        token: 'LUMA_LEAF',
        name: 'Luma Leaf',
        description: 'Friendly small green leaf sprite with warm eyes.',
        isBuiltIn: true,
        canonicalReferencePath: null,
      },
    ],
    beats: [],
    references: [],
    keyframes: [],
    clips: [],
    audioTracks: [],
    renderJob: null,
    steps: createInitialSteps(),
    costEstimate: null,
    qaReports: [],
    manifest: [],
    humanContribution: null,
    varietyReport: null,
    rightsLedger: null,
  };
}

export function App() {
  const activeScreen = useWorkspaceStore((s) => s.activeScreen);
  const setFolderReconnectRequired = useWorkspaceStore((s) => s.setFolderReconnectRequired);
  const setUnsupportedBrowserWarning = useWorkspaceStore((s) => s.setUnsupportedBrowserWarning);

  const [status, setStatus] = useState<'idle' | 'running' | 'completed' | 'error'>('idle');
  const [step, setStep] = useState('idle');
  const [ffmpegStatus, setFfmpegStatus] = useState('not-checked');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [mp4ProbeSummary, setMp4ProbeSummary] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [srtPreview, setSrtPreview] = useState('');
  const [providerCallCount, setProviderCallCount] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('simulatePermissionLoss') === '1') setFolderReconnectRequired(true);
    if (
      params.get('simulateUnsupported') === '1' ||
      typeof WebAssembly === 'undefined' ||
      typeof Worker === 'undefined'
    ) {
      setUnsupportedBrowserWarning(
        'Your browser is missing required WebAssembly or Web Worker support for local FFmpeg rendering.',
      );
    }
  }, [setFolderReconnectRequired, setUnsupportedBrowserWarning]);

  async function runDraftPipeline(isResume: boolean): Promise<void> {
    setStatus('running');
    setErrorMessage(null);
    let calls = 0;

    try {
      const backend = new MemoryStorageBackend();
      const projectStore = new ProjectStore(backend);
      const providers = createMockProviderBundle();
      const origSubmit = providers.video.submitImageToVideo.bind(providers.video);
      providers.video.submitImageToVideo = async (req, sig) => {
        calls += 1;
        return origSubmit(req, sig);
      };

      const savedRaw = isResume ? window.localStorage.getItem(DRAFT_STORAGE_KEY) : null;
      const initialProject: Project = savedRaw
        ? (JSON.parse(savedRaw) as Project)
        : createDefaultDraftProject();

      const worker = new Worker(new URL('./assembly/ffmpeg.worker.ts', import.meta.url), {
        type: 'module',
      });
      const callWorker = <T,>(payload: Record<string, unknown>) =>
        new Promise<T>((resolve, reject) => {
          const id = `e2e-${Math.random().toString(36).slice(2)}`;
          const onMsg = (ev: MessageEvent) => {
            const d = ev.data as { id: string; type: string; result?: T; message?: string };
            if (d.id !== id) return;
            if (d.type === 'ok' || d.type === 'error') {
              worker.removeEventListener('message', onMsg);
              worker.removeEventListener('error', onErr);
              if (d.type === 'ok') resolve(d.result as T);
              else reject(new Error(d.message ?? 'FFmpeg worker error'));
            }
          };
          const onErr = (ev: ErrorEvent) => {
            worker.removeEventListener('message', onMsg);
            worker.removeEventListener('error', onErr);
            reject(new Error(ev.message || 'FFmpeg worker crashed'));
          };
          worker.addEventListener('message', onMsg);
          worker.addEventListener('error', onErr);
          worker.postMessage({ ...payload, id });
        });

      let coreMode: 'mt' | 'st' = 'st';
      if (!isResume) {
        setStep('healthCheck');
        const health = await callWorker<{ ok: boolean; coreMode: 'mt' | 'st' }>({
          type: 'healthCheck',
        });
        coreMode = health.coreMode;
        setFfmpegStatus(`${health.ok ? 'ok' : 'failed'} (${health.coreMode})`);
      }

      const e2eAssembler = {
        async assemble(store: ProjectStore, req: { projectId: string }) {
          setStep('ffmpeg-exec');
          await callWorker({
            type: 'exec',
            args: [
              '-f',
              'lavfi',
              '-i',
              'color=c=0x5c8a58:s=320x180:d=1:r=30',
              '-f',
              'lavfi',
              '-i',
              'sine=frequency=440:duration=1',
              '-c:v',
              'libx264',
              '-preset',
              'ultrafast',
              '-pix_fmt',
              'yuv420p',
              '-c:a',
              'aac',
              '-movflags',
              '+faststart',
              '-y',
              'draft_out.mp4',
            ],
          });
          setStep('ffmpeg-readFile');
          const mp4Bytes = await callWorker<Uint8Array>({
            type: 'readFile',
            path: 'draft_out.mp4',
          });
          const finalMp4Path = projectFilePath(req.projectId, 'exports', 'final.mp4');
          await store.backend.writeBytes(finalMp4Path, mp4Bytes);
          return {
            finalMp4Path,
            captionedMp4Path: null,
            bytes: mp4Bytes.byteLength,
            webCodecsPath: 'ffmpeg-wasm-only' as const,
            coreMode,
          };
        },
      };

      try {
        setStep('orchestrator-run');
        const orchestrator = new PipelineOrchestrator({
          projectStore,
          providers,
          assembler: e2eAssembler,
        });
        const result = await orchestrator.run(initialProject, { stopAfterStage: 'S14' });
        setStep('post-run');
        window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(result.project));
        setProviderCallCount(calls);

        const mp4Path = result.project.renderJob?.outputMp4Path;
        if (mp4Path && (await backend.exists(mp4Path))) {
          const mp4Bytes = await backend.readBytes(mp4Path);
          const probed = probeMp4(mp4Bytes);
          setMp4ProbeSummary(
            `valid=${probed.valid} codec=${probed.codec ?? 'unknown'} ${probed.width ?? 0}x${probed.height ?? 0} duration=${probed.durationSeconds ?? 0}s bytes=${mp4Bytes.byteLength}`,
          );
          const copy = new Uint8Array(mp4Bytes.byteLength);
          copy.set(mp4Bytes);
          setVideoUrl(URL.createObjectURL(new Blob([copy], { type: 'video/mp4' })));
        }
        const thumbPath = result.project.renderJob?.thumbnailPath;
        if (thumbPath && (await backend.exists(thumbPath))) {
          const tb = await backend.readBytes(thumbPath);
          const copy = new Uint8Array(tb.byteLength);
          copy.set(tb);
          setThumbnailUrl(URL.createObjectURL(new Blob([copy], { type: 'image/png' })));
        }
        const srtPath = result.project.renderJob?.srtPath;
        if (srtPath && (await backend.exists(srtPath))) {
          setSrtPreview(await backend.readText(srtPath));
        }
        setStatus('completed');
      } finally {
        worker.terminate();
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
      setStatus('error');
    }
  }

  return (
    <Layout>
      {activeScreen === 'dashboard' && (
        <div className="space-y-6">
          <DashboardScreen />
          <section className="rounded-2xl border border-grove-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="text-base font-semibold text-grove-800 dark:text-grove-200">
              Quick Offline Draft Runner
            </h3>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                data-testid="run-draft-btn"
                disabled={status === 'running'}
                onClick={() => void runDraftPipeline(false)}
                className="rounded-lg bg-grove-700 px-4 py-2 text-xs font-medium text-white hover:bg-grove-800 disabled:opacity-50"
              >
                {status === 'running' ? 'Running Draft...' : 'Run Offline Draft'}
              </button>
              <button
                type="button"
                data-testid="resume-draft-btn"
                disabled={status === 'running'}
                onClick={() => void runDraftPipeline(true)}
                className="rounded-lg border border-grove-300 bg-cream-50 px-4 py-2 text-xs font-medium text-grove-800 hover:bg-cream-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
              >
                Resume Saved Draft
              </button>
              <span data-testid="draft-status" className="text-xs font-medium text-grove-700">
                Status: {status} ({step})
              </span>
              <span data-testid="ffmpeg-health" className="text-xs text-grove-600">
                FFmpeg: {ffmpegStatus}
              </span>
              <span data-testid="provider-calls" className="text-xs text-grove-600">
                Video submissions: {providerCallCount}
              </span>
            </div>
            {errorMessage && (
              <p data-testid="draft-error" className="mt-2 text-xs text-red-700">
                {errorMessage}
              </p>
            )}
            {videoUrl && (
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div>
                  <video
                    data-testid="draft-video-player"
                    src={videoUrl}
                    controls
                    className="w-full rounded-lg border border-grove-200"
                  />
                  {mp4ProbeSummary && (
                    <p data-testid="mp4-probe-summary" className="mt-1 text-xs text-grove-600">
                      {mp4ProbeSummary}
                    </p>
                  )}
                </div>
                <div className="space-y-3">
                  {thumbnailUrl && (
                    <img
                      data-testid="draft-thumbnail"
                      src={thumbnailUrl}
                      alt="Draft episode thumbnail"
                      className="h-24 rounded-lg border border-grove-200 object-cover"
                    />
                  )}
                  {srtPreview && (
                    <pre
                      data-testid="draft-srt"
                      className="max-h-32 overflow-auto rounded-lg bg-cream-50 p-2 text-xs text-grove-800"
                    >
                      {srtPreview}
                    </pre>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
      <Suspense fallback={<div className="p-6 text-sm text-grove-700">Loading screen...</div>}>
        {activeScreen === 'new-video' && <NewVideoScreen />}
        {activeScreen === 'compose' && <ComposeScreen />}
        {activeScreen === 'production-run' && <ProductionRunScreen />}
        {activeScreen === 'assets' && <AssetsScreen />}
        {activeScreen === 'preview' && <PreviewScreen />}
        {activeScreen === 'settings' && <SettingsScreen />}
        {activeScreen === 'logs' && <LogsScreen />}
      </Suspense>
    </Layout>
  );
}
