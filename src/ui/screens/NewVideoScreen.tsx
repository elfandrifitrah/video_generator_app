import { useMemo, useState } from 'react';
import {
  DURATION_PRESETS,
  SUPPORTED_LANGUAGES,
  type AspectRatio,
  type SupportedLanguageCode,
} from '../../config/defaults';
import {
  DEFAULT_EPISODE_PRESET,
  SERIES_PRESETS,
  WONDER_GROVE_EPISODES,
} from '../../config/presets';
import { estimateProductionCost } from '../../pipeline/costEstimator';
import type { EpisodeInput, PlatformPreset } from '../../schemas';
import { usePipelineStore, useSettingsStore, useWorkspaceStore } from '../../store';

export function NewVideoScreen() {
  const unitPrices = useSettingsStore((s) => s.unitPrices);
  const budgetCapUsd = useSettingsStore((s) => s.budgetCapUsd);
  const availableVoices = useSettingsStore((s) => s.availableElevenLabsVoices);
  const defaultVoiceId = useSettingsStore((s) => s.models.narratorVoiceId);

  const setActiveScreen = useWorkspaceStore((s) => s.setActiveScreen);
  const createProject = usePipelineStore((s) => s.createProject);
  const startRun = usePipelineStore((s) => s.startRun);

  const [seriesId, setSeriesId] = useState<'little-grove-tales' | 'wonder-grove'>(
    'little-grove-tales',
  );
  const [presetEpisodeId, setPresetEpisodeId] = useState<string>('');
  const [title, setTitle] = useState<string>(DEFAULT_EPISODE_PRESET.title);
  const [prompt, setPrompt] = useState<string>(DEFAULT_EPISODE_PRESET.premise);
  const [platformPreset, setPlatformPreset] = useState<PlatformPreset>('youtube-long-16x9');
  const [durationSeconds, setDurationSeconds] = useState<number>(20);
  const [language, setLanguage] = useState<SupportedLanguageCode>('en-US');
  const [voiceId, setVoiceId] = useState<string>(defaultVoiceId);
  const [draftMode, setDraftMode] = useState<boolean>(true);
  const [requireG1, setRequireG1] = useState<boolean>(false);

  const aspectRatio: AspectRatio = platformPreset === 'youtube-long-16x9' ? '16:9' : '9:16';
  const durationOptions = DURATION_PRESETS[aspectRatio].optionsSeconds;

  const costEstimate = useMemo(() => {
    const effectiveDuration = draftMode ? 20 : durationSeconds;
    const beatCount = Math.max(1, Math.round(effectiveDuration / 5));
    return estimateProductionCost({
      beatCount,
      clipLengthSeconds: 5,
      isDraft: draftMode,
      newReferenceCount: 2,
      includeSetImage: true,
      includeThumbnail: true,
      includeMusic: true,
      sfxCount: 2,
      estimatedNarrationChars: beatCount * 85,
      narratorEngine: 'mock',
      unitPrices,
      budgetCapUsd,
    });
  }, [draftMode, durationSeconds, unitPrices, budgetCapUsd]);

  function handlePlatformChange(next: PlatformPreset): void {
    setPlatformPreset(next);
    const nextAspect: AspectRatio = next === 'youtube-long-16x9' ? '16:9' : '9:16';
    const allowed = DURATION_PRESETS[nextAspect].optionsSeconds;
    if (!allowed.includes(durationSeconds)) {
      setDurationSeconds(draftMode ? 20 : DURATION_PRESETS[nextAspect].defaultSeconds);
    }
  }

  function handleEpisodePresetChange(id: string): void {
    setPresetEpisodeId(id);
    const found = WONDER_GROVE_EPISODES.find((ep) => ep.id === id);
    if (found) {
      setSeriesId('wonder-grove');
      setTitle(found.title);
      setPrompt(found.premise);
    }
  }

  async function handleGenerate(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const input: EpisodeInput = {
      title: title.trim() || 'Untitled Episode',
      prompt: prompt.trim(),
      seriesId,
      presetEpisodeId: presetEpisodeId || null,
      platformPreset,
      aspectRatio,
      targetDurationSeconds: draftMode ? 20 : durationSeconds,
      clipLengthSeconds: 5,
      draftMode,
      language,
      narratorVoiceId: voiceId,
      narratorEngine: 'mock',
      audience: 'made_for_kids',
      storyShape: 'curious_discovery',
      requireKeyframeApprovalG1: requireG1,
      exportCaptionedMp4: false,
    };

    const project = await createProject(input);
    setActiveScreen('production-run');
    void startRun(project.id, { budgetApproved: true });
  }

  return (
    <form
      onSubmit={(e) => void handleGenerate(e)}
      data-testid="screen-new-video"
      className="space-y-6 rounded-2xl border border-grove-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div>
        <h2 className="font-display text-xl font-semibold text-grove-900 dark:text-grove-200">
          Create New Episode
        </h2>
        <p className="mt-1 text-sm text-grove-700 dark:text-zinc-400">
          Describe your storybook episode below. Visual prompts stay in English for model
          consistency while narration & captions use your selected language.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="block text-sm font-medium">
          Series
          <select
            value={seriesId}
            onChange={(e) => setSeriesId(e.target.value as 'little-grove-tales' | 'wonder-grove')}
            className="mt-1 w-full rounded-lg border border-grove-300 bg-cream-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800"
          >
            {SERIES_PRESETS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm font-medium">
          Episode Preset (Optional)
          <select
            value={presetEpisodeId}
            onChange={(e) => handleEpisodePresetChange(e.target.value)}
            className="mt-1 w-full rounded-lg border border-grove-300 bg-cream-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800"
          >
            <option value="">Custom / Default (Luma Leaf and the Rolling Seed)</option>
            {WONDER_GROVE_EPISODES.map((ep) => (
              <option key={ep.id} value={ep.id}>
                {ep.id} — {ep.title}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block text-sm font-medium">
        Episode Title
        <input
          type="text"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="mt-1 w-full rounded-lg border border-grove-300 bg-cream-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800"
        />
      </label>

      <label className="block text-sm font-medium">
        Story Prompt
        <textarea
          required
          rows={4}
          data-testid="new-video-prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe the story, characters, gentle lesson, and setting..."
          className="mt-1 w-full rounded-lg border border-grove-300 bg-cream-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800"
        />
      </label>

      <div className="grid gap-4 md:grid-cols-4">
        <label className="block text-sm font-medium">
          Platform Preset
          <select
            data-testid="platform-preset-select"
            value={platformPreset}
            onChange={(e) => handlePlatformChange(e.target.value as PlatformPreset)}
            className="mt-1 w-full rounded-lg border border-grove-300 bg-cream-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800"
          >
            <option value="youtube-long-16x9">YouTube Long (16:9)</option>
            <option value="youtube-shorts-9x16">YouTube Shorts (9:16)</option>
            <option value="instagram-reels-9x16">Instagram Reels (9:16)</option>
            <option value="tiktok-9x16">TikTok (9:16)</option>
          </select>
        </label>

        <label className="block text-sm font-medium">
          Duration ({aspectRatio})
          <select
            data-testid="duration-select"
            value={draftMode ? 20 : durationSeconds}
            disabled={draftMode}
            onChange={(e) => setDurationSeconds(Number(e.target.value))}
            className="mt-1 w-full rounded-lg border border-grove-300 bg-cream-50 px-3 py-2 text-sm disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-800"
          >
            {durationOptions.map((sec) => (
              <option key={sec} value={sec}>
                {sec >= 60 ? `${sec / 60} min (${sec}s)` : `${sec}s`}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm font-medium">
          Language
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as SupportedLanguageCode)}
            className="mt-1 w-full rounded-lg border border-grove-300 bg-cream-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800"
          >
            {SUPPORTED_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm font-medium">
          Narrator Voice
          <select
            value={voiceId}
            onChange={(e) => setVoiceId(e.target.value)}
            className="mt-1 w-full rounded-lg border border-grove-300 bg-cream-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800"
          >
            {availableVoices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap gap-6">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={draftMode}
            onChange={(e) => {
              setDraftMode(e.target.checked);
              if (!e.target.checked) {
                setRequireG1(true);
              }
            }}
          />
          Draft Mode (20s · 4 clips × 5s)
        </label>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={requireG1}
            onChange={(e) => setRequireG1(e.target.checked)}
          />
          Gate G1: Review Keyframes Before Video Generation
        </label>
      </div>

      <div
        data-testid="live-cost-estimate"
        className="rounded-xl border border-grove-200 bg-cream-50 p-4 text-sm dark:border-zinc-700 dark:bg-zinc-800/60"
      >
        <div className="flex items-center justify-between">
          <span className="font-semibold text-grove-900 dark:text-grove-200">
            Live Estimated Cost
          </span>
          <span className="font-mono font-semibold">
            ${costEstimate.estimate.totalUsd.toFixed(4)} USD
          </span>
        </div>
        <p className="mt-1 text-xs text-grove-700 dark:text-zinc-400">
          Calculated from your Settings unit prices (budget cap: ${budgetCapUsd.toFixed(2)}).
          {costEstimate.requiresConfirmation && ' Confirmation required before live spend.'}
        </p>
      </div>

      <p className="text-xs text-grove-700 dark:text-zinc-400">
        <strong>Provider Data Notice:</strong> In Live mode, your prompt, reference images, and
        narration text are sent directly from your browser to Google Gemini, Kling, and ElevenLabs
        (or your configured proxy) using your own API keys. No data is sent to any GroveStudio
        server.
      </p>

      <button
        type="submit"
        data-testid="generate-video-btn"
        className="rounded-xl bg-grove-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-grove-800 focus:outline-none focus:ring-2 focus:ring-grove-500"
      >
        Generate Video
      </button>
    </form>
  );
}
