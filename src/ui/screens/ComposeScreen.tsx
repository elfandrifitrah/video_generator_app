import { useEffect, useRef, useState } from 'react';
import { FfmpegWasmAssembler } from '../../assembly/assembler';
import { runLocalComposePipeline } from '../../compose/composePipeline';
import { parseGlbMesh, type ParsedGlbMesh } from '../../compose/gltfMiniParser';
import { renderComposeFrame } from '../../compose/sceneRenderer';
import { KokoroLocalTtsAdapter } from '../../providers/kokoroLocalTts';
import { MockProviderAdapter } from '../../providers/mockProvider';
import {
  createDefaultComposeTimeline,
  type ComposeBackgroundPreset,
  type ComposeCameraMove,
  type ComposeScene,
  type ComposeTimeline,
} from '../../schemas/compose';
import { useWorkspaceStore } from '../../store';

const STAGE_CHARACTERS = [
  { id: 'luma-leaf', label: 'Luma Leaf' },
  { id: 'bibo-berry', label: 'Bibo Berry' },
  { id: 'piko-pinecone', label: 'Piko Pinecone' },
  { id: 'dodo-droplet', label: 'Dodo Droplet' },
  { id: 'mimi-mushroom', label: 'Mimi Mushroom' },
  { id: 'koko-carrot', label: 'Koko Carrot' },
] as const;

export function ComposeScreen() {
  const projectStore = useWorkspaceStore((s) => s.projectStore);

  const [timeline, setTimeline] = useState<ComposeTimeline>(() => createDefaultComposeTimeline());
  const [selectedSceneId, setSelectedSceneId] = useState<string>(
    () => timeline.scenes[0]?.id ?? 'scene-1',
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [glbMesh, setGlbMesh] = useState<ParsedGlbMesh | null>(null);
  const [importNote, setImportNote] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderMessage, setRenderMessage] = useState('');
  const [outputPaths, setOutputPaths] = useState<{ mp4: string; srt: string } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeScene: ComposeScene =
    timeline.scenes.find((s) => s.id === selectedSceneId) ?? timeline.scenes[0]!;

  const canvasWidth = timeline.aspectRatio === '9:16' ? 270 : 480;
  const canvasHeight = timeline.aspectRatio === '9:16' ? 480 : 270;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      return;
    }
    if (!ctx) return;
    renderComposeFrame(ctx, activeScene, currentTime, canvasWidth, canvasHeight, { glbMesh });
  }, [activeScene, currentTime, canvasWidth, canvasHeight, glbMesh]);

  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setCurrentTime((prev) => (prev + dt) % activeScene.durationSeconds);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, activeScene.durationSeconds]);

  function updateScene(patch: Partial<ComposeScene>): void {
    setTimeline((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) => (s.id === activeScene.id ? { ...s, ...patch } : s)),
    }));
  }

  function addScene(): void {
    const idx = timeline.scenes.length + 1;
    const newScene: ComposeScene = {
      id: `scene-${Date.now()}-${idx}`,
      title: `Scene ${idx}`,
      narration: 'Luma Leaf smiled at the gentle breeze across the meadow.',
      durationSeconds: 5,
      cameraMove: 'slow-push-in',
      backgroundPreset: 'sunny-grove',
      backgroundImagePath: null,
      glbModelPath: null,
      characters: [{ characterId: 'luma-leaf', x: 0.5, y: 0.68, scale: 1, expression: 'happy' }],
      sfxCue: null,
    };
    setTimeline((prev) => ({ ...prev, scenes: [...prev.scenes, newScene] }));
    setSelectedSceneId(newScene.id);
    setCurrentTime(0);
  }

  function deleteScene(sceneId: string): void {
    if (timeline.scenes.length <= 1) return;
    const remaining = timeline.scenes.filter((s) => s.id !== sceneId);
    setTimeline((prev) => ({ ...prev, scenes: remaining }));
    if (selectedSceneId === sceneId && remaining[0]) {
      setSelectedSceneId(remaining[0].id);
    }
  }

  function toggleCharacter(characterId: string): void {
    const exists = activeScene.characters.some((c) => c.characterId === characterId);
    if (exists) {
      updateScene({
        characters: activeScene.characters.filter((c) => c.characterId !== characterId),
      });
    } else {
      const slot = activeScene.characters.length;
      updateScene({
        characters: [
          ...activeScene.characters,
          {
            characterId,
            x: Math.min(0.85, 0.25 + slot * 0.22),
            y: 0.68,
            scale: 1,
            expression: 'happy',
          },
        ],
      });
    }
  }

  async function handleFileImport(e: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (file.name.toLowerCase().endsWith('.glb')) {
      const parsed = parseGlbMesh(bytes);
      if (parsed.valid) {
        setGlbMesh(parsed);
        setImportNote(
          `Loaded 3D GLB mesh "${file.name}" (${Math.floor(parsed.positions.length / 3)} vertices).`,
        );
      } else {
        setImportNote(`GLB import warning: ${parsed.error ?? 'Unsupported GLB buffer.'}`);
      }
    } else {
      setImportNote(`Attached local 2D backdrop "${file.name}" (${bytes.byteLength} bytes).`);
      updateScene({ backgroundPreset: 'custom-image', backgroundImagePath: file.name });
    }
  }

  async function handleRenderLocal(): Promise<void> {
    setRendering(true);
    setRenderProgress(0);
    setRenderMessage('Starting 100% local compose render...');
    setOutputPaths(null);
    try {
      const ttsAdapter =
        timeline.narratorEngine === 'kokoro'
          ? new KokoroLocalTtsAdapter()
          : new MockProviderAdapter();
      const assembler = new FfmpegWasmAssembler();
      const res = await runLocalComposePipeline(timeline, {
        projectStore,
        ttsAdapter,
        assembler,
        onProgress: (pct, msg) => {
          setRenderProgress(pct);
          setRenderMessage(msg);
        },
      });
      setOutputPaths({ mp4: res.finalMp4Path, srt: res.srtPath });
      setRenderMessage('Local MP4 and SRT ready for download!');
    } catch (err) {
      setRenderMessage(err instanceof Error ? err.message : 'Local render failed.');
    } finally {
      setRendering(false);
    }
  }

  return (
    <div className="space-y-6" data-testid="screen-compose">
      <div
        role="status"
        className="rounded-2xl border border-grove-300 bg-grove-100/80 px-5 py-3 text-sm text-grove-900 dark:border-grove-800 dark:bg-grove-950/60 dark:text-grove-200"
      >
        <strong>100% Local Compose Mode</strong> — Zero API keys, zero cloud spend (Three/3D-style
        clay canvas + Kokoro Local TTS + FFmpeg.wasm).
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Live Canvas Preview & Render Controls */}
        <section className="space-y-4 rounded-2xl border border-grove-200 bg-white p-5 shadow-sm lg:col-span-2 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold text-grove-900 dark:text-zinc-100">
              Live Clay Stage Preview
            </h2>
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Compose aspect ratio"
                data-testid="compose-aspect-select"
                value={timeline.aspectRatio}
                onChange={(e) =>
                  setTimeline((prev) => ({
                    ...prev,
                    aspectRatio: e.target.value as '16:9' | '9:16',
                  }))
                }
                className="rounded-lg border border-grove-200 bg-cream-50 px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
              >
                <option value="16:9">16:9 Landscape</option>
                <option value="9:16">9:16 Vertical</option>
              </select>

              <select
                aria-label="Compose narrator engine"
                value={timeline.narratorEngine}
                onChange={(e) =>
                  setTimeline((prev) => ({
                    ...prev,
                    narratorEngine: e.target.value as 'kokoro' | 'mock',
                  }))
                }
                className="rounded-lg border border-grove-200 bg-cream-50 px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
              >
                <option value="kokoro">Kokoro Local TTS ($0)</option>
                <option value="mock">Offline Mock WAV ($0)</option>
              </select>
            </div>
          </div>

          <div className="flex justify-center rounded-xl bg-cream-100 p-3 dark:bg-zinc-950">
            <canvas
              ref={canvasRef}
              width={canvasWidth}
              height={canvasHeight}
              data-testid="compose-canvas"
              className="max-h-72 rounded-lg border border-grove-200 shadow-sm dark:border-zinc-800"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              className="rounded-lg bg-grove-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-grove-800"
            >
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <input
              type="range"
              aria-label="Scene time scrubber"
              min={0}
              max={activeScene.durationSeconds}
              step={0.1}
              value={currentTime}
              onChange={(e) => setCurrentTime(Number(e.target.value))}
              className="flex-1"
            />
            <span className="font-mono text-xs text-grove-700 dark:text-zinc-400">
              {currentTime.toFixed(1)}s / {activeScene.durationSeconds}s
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-grove-100 pt-4 dark:border-zinc-800">
            <button
              type="button"
              data-testid="render-local-video-btn"
              disabled={rendering}
              onClick={() => void handleRenderLocal()}
              className="rounded-lg bg-grove-800 px-4 py-2 text-xs font-semibold text-white hover:bg-grove-900 disabled:opacity-50"
            >
              {rendering
                ? `Rendering (${renderProgress}%)...`
                : 'Render Local Video (Zero API Keys)'}
            </button>

            {outputPaths && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setRenderMessage(`Saved locally at ${outputPaths.mp4}`)}
                  className="rounded-lg border border-grove-300 px-3 py-1.5 text-xs font-medium text-grove-800 dark:border-zinc-700 dark:text-zinc-200"
                >
                  Download MP4
                </button>
                <button
                  type="button"
                  onClick={() => setRenderMessage(`Saved locally at ${outputPaths.srt}`)}
                  className="rounded-lg border border-grove-300 px-3 py-1.5 text-xs font-medium text-grove-800 dark:border-zinc-700 dark:text-zinc-200"
                >
                  Download SRT
                </button>
              </div>
            )}
          </div>
          {renderMessage && (
            <p className="text-xs text-grove-700 dark:text-grove-300">{renderMessage}</p>
          )}
        </section>

        {/* Beat Timeline & Scene Inspector */}
        <section className="space-y-4 rounded-2xl border border-grove-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-grove-900 dark:text-zinc-100">
              Scenes ({timeline.scenes.length})
            </h3>
            <button
              type="button"
              data-testid="compose-add-scene-btn"
              onClick={addScene}
              className="rounded-lg bg-grove-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-grove-800"
            >
              + Add Scene
            </button>
          </div>

          <div className="space-y-1.5">
            {timeline.scenes.map((scene, idx) => (
              <div
                key={scene.id}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                  scene.id === activeScene.id
                    ? 'border-grove-600 bg-grove-50 font-semibold dark:border-grove-500 dark:bg-zinc-800'
                    : 'border-grove-200 dark:border-zinc-800'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSceneId(scene.id);
                    setCurrentTime(0);
                  }}
                  className="flex-1 text-left"
                >
                  {idx + 1}. {scene.title} ({scene.durationSeconds}s)
                </button>
                {timeline.scenes.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Delete ${scene.title}`}
                    onClick={() => deleteScene(scene.id)}
                    className="ml-2 text-red-700 hover:underline dark:text-red-400"
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="space-y-3 border-t border-grove-100 pt-3 text-xs dark:border-zinc-800">
            <div>
              <label htmlFor="compose-narration" className="block font-medium">
                Scene Narration
              </label>
              <textarea
                id="compose-narration"
                rows={2}
                value={activeScene.narration}
                onChange={(e) => updateScene({ narration: e.target.value })}
                className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 p-2 dark:border-zinc-700 dark:bg-zinc-800"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="compose-duration" className="block font-medium">
                  Duration
                </label>
                <select
                  id="compose-duration"
                  value={activeScene.durationSeconds}
                  onChange={(e) => updateScene({ durationSeconds: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 p-1.5 dark:border-zinc-700 dark:bg-zinc-800"
                >
                  <option value={5}>5 seconds</option>
                  <option value={10}>10 seconds</option>
                </select>
              </div>
              <div>
                <label htmlFor="compose-camera" className="block font-medium">
                  Camera Move
                </label>
                <select
                  id="compose-camera"
                  value={activeScene.cameraMove}
                  onChange={(e) => updateScene({ cameraMove: e.target.value as ComposeCameraMove })}
                  className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 p-1.5 dark:border-zinc-700 dark:bg-zinc-800"
                >
                  <option value="slow-push-in">Slow Push-In</option>
                  <option value="pan-left">Pan Left</option>
                  <option value="pan-right">Pan Right</option>
                  <option value="gentle-zoom-out">Gentle Zoom Out</option>
                  <option value="static">Static</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="compose-bg" className="block font-medium">
                Background Preset
              </label>
              <select
                id="compose-bg"
                value={activeScene.backgroundPreset}
                onChange={(e) =>
                  updateScene({ backgroundPreset: e.target.value as ComposeBackgroundPreset })
                }
                className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 p-1.5 dark:border-zinc-700 dark:bg-zinc-800"
              >
                <option value="sunny-grove">Sunny Grove</option>
                <option value="sunset-meadow">Sunset Meadow</option>
                <option value="starry-night">Starry Night</option>
                <option value="wonder-ruins">Wonder Ruins</option>
              </select>
            </div>

            <div>
              <p className="font-medium">Characters on Stage</p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {STAGE_CHARACTERS.map((char) => {
                  const active = activeScene.characters.some((c) => c.characterId === char.id);
                  return (
                    <button
                      key={char.id}
                      type="button"
                      onClick={() => toggleCharacter(char.id)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
                        active
                          ? 'bg-grove-700 text-white'
                          : 'border border-grove-300 text-grove-800 dark:border-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      {char.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label htmlFor="compose-file-import" className="block font-medium">
                Optional Local Import (.png, .jpg, .glb)
              </label>
              <input
                id="compose-file-import"
                type="file"
                accept=".png,.jpg,.jpeg,.glb"
                onChange={(e) => void handleFileImport(e)}
                className="mt-1 w-full text-[11px]"
              />
              {importNote && <p className="mt-1 text-[11px] text-grove-700">{importNote}</p>}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
