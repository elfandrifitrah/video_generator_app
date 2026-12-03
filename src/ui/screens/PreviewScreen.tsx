import { useEffect, useRef, useState } from 'react';
import { buildPublishPack, checkCommercialRightsGate } from '../../pipeline/publishPack';
import {
  DEFAULT_THUMBNAIL_OVERLAY_OPTIONS,
  THUMBNAIL_COLOR_PRESETS,
  drawThumbnailOverlayOnCanvas,
  type ThumbnailColorPresetId,
  type ThumbnailTitlePosition,
} from '../../pipeline/thumbnailCanvas';
import type { ProviderConfig } from '../../schemas/providers';
import { usePipelineStore, useSettingsStore, useWorkspaceStore } from '../../store';
import { createStreamingProjectZip } from '../../storage';

export function PreviewScreen() {
  const projects = useWorkspaceStore((s) => s.projects);
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const projectStore = useWorkspaceStore((s) => s.projectStore);
  const setActiveScreen = useWorkspaceStore((s) => s.setActiveScreen);
  const createVerticalTeaser = usePipelineStore((s) => s.createVerticalTeaser);
  const planTiers = useSettingsStore((s) => s.planTiers);
  const baseUrls = useSettingsStore((s) => s.baseUrls);
  const proxyUrls = useSettingsStore((s) => s.proxyUrls);
  const concurrency = useSettingsStore((s) => s.concurrency);

  const project = projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;

  const activeProviderConfigs: ProviderConfig[] = [
    {
      provider: 'gemini',
      enabled: true,
      baseUrl: baseUrls.gemini,
      proxyUrl: proxyUrls.gemini || null,
      concurrency: concurrency.gemini,
      planTier: planTiers.gemini.tier,
      declaredAt: planTiers.gemini.declaredAt,
    },
    {
      provider: 'kling',
      enabled: true,
      baseUrl: baseUrls.kling,
      proxyUrl: proxyUrls.kling || null,
      concurrency: concurrency.kling,
      planTier: planTiers.kling.tier,
      declaredAt: planTiers.kling.declaredAt,
    },
    {
      provider: 'elevenlabs',
      enabled: true,
      baseUrl: baseUrls.elevenlabs,
      proxyUrl: proxyUrls.elevenlabs || null,
      concurrency: concurrency.elevenLabs,
      planTier: planTiers.elevenlabs.tier,
      declaredAt: planTiers.elevenlabs.declaredAt,
    },
  ];

  const commercialGate = checkCommercialRightsGate(activeProviderConfigs, project?.manifest ?? []);

  const [titleOverlayEnabled, setTitleOverlayEnabled] = useState(
    DEFAULT_THUMBNAIL_OVERLAY_OPTIONS.enabled,
  );
  const [titleText, setTitleText] = useState(project?.input.title ?? '');
  const [titlePosition, setTitlePosition] = useState<ThumbnailTitlePosition>(
    DEFAULT_THUMBNAIL_OVERLAY_OPTIONS.position,
  );
  const [colorPreset, setColorPreset] = useState<ThumbnailColorPresetId>(
    DEFAULT_THUMBNAIL_OVERLAY_OPTIONS.colorPreset,
  );
  const [exportCaptionedMp4, setExportCaptionedMp4] = useState(false);
  const [selectedTeaserBeats, setSelectedTeaserBeats] = useState<string[]>([]);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#3b5d42';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    drawThumbnailOverlayOnCanvas(ctx, canvas.width, canvas.height, {
      enabled: titleOverlayEnabled,
      title: titleText,
      position: titlePosition,
      colorPreset,
      fontFamily: 'Fredoka, sans-serif',
    });
  }, [titleOverlayEnabled, titleText, titlePosition, colorPreset]);

  async function handleStreamingZipExport(): Promise<void> {
    if (!project) return;
    const res = createStreamingProjectZip(projectStore.backend, project.id);
    const blob = await res.blob();
    setExportMessage(`Prepared streaming ZIP export (${blob.size} bytes) locally.`);
  }

  async function handleExportPublishPack(): Promise<void> {
    if (!project || !commercialGate.allowed) return;
    const result = await buildPublishPack(projectStore, project, activeProviderConfigs);
    setExportMessage(
      `Commercial Publish Pack exported locally (${result.filesWritten.length} files in exports/publish-pack/).`,
    );
  }

  async function handleCreateTeaser(): Promise<void> {
    if (!project) return;
    const beatIds =
      selectedTeaserBeats.length > 0
        ? selectedTeaserBeats
        : project.beats.slice(0, 4).map((b) => b.id);
    const teaser = await createVerticalTeaser(project.id, beatIds, 30);
    if (teaser) {
      setActiveScreen('production-run');
    }
  }

  const latestQa = project?.qaReports[project.qaReports.length - 1] ?? null;

  return (
    <div className="space-y-6" data-testid="screen-preview">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-grove-900 dark:text-zinc-100">
            Preview &amp; Local Export
          </h2>
          <p className="text-sm text-grove-700 dark:text-zinc-400">
            Review your rendered video, QA report, and thumbnail studio. All exports stay strictly
            local on your device.
          </p>
        </div>
      </div>

      {!project ? (
        <section className="rounded-2xl border border-grove-200 bg-white p-6 text-sm text-grove-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
          No project selected yet. Create a new video or open an existing project from the
          Dashboard.
        </section>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            {/* Video Player */}
            <section className="rounded-2xl border border-grove-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
              <h3 className="text-base font-semibold text-grove-900 dark:text-zinc-100">
                {project.input.title}
              </h3>
              <div className="mt-3 overflow-hidden rounded-xl border border-grove-200 bg-zinc-950 dark:border-zinc-800">
                <video
                  data-testid="preview-video-player"
                  controls
                  className="aspect-video w-full"
                />
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-sm text-grove-800 dark:text-zinc-200">
                  <input
                    type="checkbox"
                    checked={exportCaptionedMp4}
                    onChange={(e) => setExportCaptionedMp4(e.target.checked)}
                    className="h-4 w-4 rounded border-grove-300 text-grove-700 focus:ring-grove-600"
                  />
                  Also export captioned MP4 (burned-in safe-zone subtitles)
                </label>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setExportMessage('Clean MP4 ready for local download.')}
                    className="rounded-lg bg-grove-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-grove-800 focus:outline-none focus:ring-2 focus:ring-grove-600"
                  >
                    Download MP4
                  </button>
                  <button
                    type="button"
                    onClick={() => setExportMessage('SRT captions ready for local download.')}
                    className="rounded-lg border border-grove-300 px-3 py-1.5 text-xs font-medium text-grove-800 hover:bg-cream-100 dark:border-zinc-700 dark:text-zinc-200"
                  >
                    Download SRT
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleStreamingZipExport()}
                    className="rounded-lg border border-grove-300 px-3 py-1.5 text-xs font-medium text-grove-800 hover:bg-cream-100 dark:border-zinc-700 dark:text-zinc-200"
                  >
                    Export Project ZIP
                  </button>
                  <button
                    type="button"
                    data-testid="export-publish-pack-btn"
                    disabled={!commercialGate.allowed}
                    onClick={() => void handleExportPublishPack()}
                    className="rounded-lg bg-grove-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-grove-900 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Export Publish Pack (Commercial)
                  </button>
                </div>
              </div>

              {!commercialGate.allowed && (
                <div
                  data-testid="commercial-gate-blocked"
                  className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  <strong>Commercial Export Disabled:</strong>{' '}
                  {commercialGate.blockingReasons.join(' ')}
                </div>
              )}

              {exportMessage && (
                <p className="mt-3 text-xs text-grove-700 dark:text-grove-300">{exportMessage}</p>
              )}
            </section>

            {/* QA Report */}
            <section className="rounded-2xl border border-grove-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-grove-900 dark:text-zinc-100">
                  QA Report
                </h3>
                <span className="rounded-full bg-cream-100 px-2.5 py-0.5 text-xs font-medium uppercase text-grove-800 dark:bg-zinc-800 dark:text-zinc-200">
                  {latestQa ? latestQa.overallStatus : 'unknown'}
                </span>
              </div>
              {latestQa ? (
                <ul className="mt-3 space-y-2 text-sm">
                  {latestQa.checks.map((chk) => (
                    <li
                      key={chk.id}
                      className="flex items-start justify-between gap-2 rounded-lg bg-cream-50 px-3 py-2 dark:bg-zinc-800/60"
                    >
                      <div>
                        <span className="font-medium text-grove-900 dark:text-zinc-100">
                          {chk.name}
                        </span>
                        <p className="text-xs text-grove-700 dark:text-zinc-400">{chk.message}</p>
                      </div>
                      <span className="rounded px-2 py-0.5 text-xs font-semibold uppercase text-grove-800 dark:text-zinc-200">
                        {chk.status}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-grove-700 dark:text-zinc-400">
                  Run the pipeline to generate S9/S13 QA checks.
                </p>
              )}
            </section>
          </div>

          {/* Right Column: Canvas Thumbnail Studio & 9:16 Teaser Wizard */}
          <div className="space-y-6">
            <section className="rounded-2xl border border-grove-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
              <h3 className="text-base font-semibold text-grove-900 dark:text-zinc-100">
                Canvas Thumbnail Studio
              </h3>
              <canvas
                ref={canvasRef}
                width={320}
                height={180}
                aria-label="Thumbnail preview canvas"
                className="mt-3 w-full rounded-lg border border-grove-200 dark:border-zinc-700"
              />
              <div className="mt-3 space-y-3 text-sm">
                <label className="flex items-center gap-2 text-grove-800 dark:text-zinc-200">
                  <input
                    type="checkbox"
                    checked={titleOverlayEnabled}
                    onChange={(e) => setTitleOverlayEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-grove-300"
                  />
                  Show title overlay (Fredoka font)
                </label>

                <div>
                  <label
                    htmlFor="thumb-title-input"
                    className="block text-xs font-medium text-grove-700 dark:text-zinc-400"
                  >
                    Overlay Title
                  </label>
                  <input
                    id="thumb-title-input"
                    type="text"
                    value={titleText}
                    onChange={(e) => setTitleText(e.target.value)}
                    disabled={!titleOverlayEnabled}
                    className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 px-3 py-1.5 text-sm text-grove-900 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="thumb-position"
                      className="block text-xs font-medium text-grove-700 dark:text-zinc-400"
                    >
                      Position
                    </label>
                    <select
                      id="thumb-position"
                      value={titlePosition}
                      onChange={(e) => setTitlePosition(e.target.value as ThumbnailTitlePosition)}
                      disabled={!titleOverlayEnabled}
                      className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 px-2 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
                    >
                      <option value="top">Top</option>
                      <option value="center">Center</option>
                      <option value="bottom">Bottom</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="thumb-preset"
                      className="block text-xs font-medium text-grove-700 dark:text-zinc-400"
                    >
                      Color Preset
                    </label>
                    <select
                      id="thumb-preset"
                      value={colorPreset}
                      onChange={(e) => setColorPreset(e.target.value as ThumbnailColorPresetId)}
                      disabled={!titleOverlayEnabled}
                      className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 px-2 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
                    >
                      {Object.values(THUMBNAIL_COLOR_PRESETS).map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            </section>

            {/* Create 9:16 Teaser from Episode */}
            <section className="rounded-2xl border border-grove-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
              <h3 className="text-base font-semibold text-grove-900 dark:text-zinc-100">
                Create 9:16 Teaser from Episode
              </h3>
              <p className="mt-1 text-xs text-grove-700 dark:text-zinc-400">
                Reuses this episode&apos;s locked references to create a linked 9:16 short-form
                project.
              </p>
              {project.beats.length > 0 && (
                <div className="mt-3 max-h-32 space-y-1 overflow-auto">
                  {project.beats.map((beat) => (
                    <label
                      key={beat.id}
                      className="flex items-center gap-2 text-xs text-grove-800 dark:text-zinc-200"
                    >
                      <input
                        type="checkbox"
                        checked={selectedTeaserBeats.includes(beat.id)}
                        onChange={(e) =>
                          setSelectedTeaserBeats((prev) =>
                            e.target.checked
                              ? [...prev, beat.id]
                              : prev.filter((id) => id !== beat.id),
                          )
                        }
                      />
                      <span className="truncate">{beat.narrationText}</span>
                    </label>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={() => void handleCreateTeaser()}
                className="mt-3 w-full rounded-lg bg-grove-700 px-3 py-2 text-xs font-medium text-white hover:bg-grove-800"
              >
                Create 9:16 Teaser Project
              </button>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
