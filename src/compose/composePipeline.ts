import type { VideoAssemblerLike } from '../pipeline/orchestrator';
import { buildSrtText } from '../pipeline/srtBuilder';
import type { AudioAdapter } from '../providers/types';
import type { ComposeTimeline } from '../schemas/compose';
import { projectFilePath, type ProjectStore } from '../storage';
import { isWebCodecsSupported, recordComposeScene } from './frameRecorder';

export interface LocalComposePipelineDeps {
  readonly projectStore: ProjectStore;
  readonly ttsAdapter: AudioAdapter;
  readonly assembler: VideoAssemblerLike;
  readonly onProgress?: (percent: number, message: string) => void;
}

export interface LocalComposePipelineResult {
  readonly projectId: string;
  readonly finalMp4Path: string;
  readonly srtPath: string;
  readonly thumbnailPath: string;
  readonly totalDurationSeconds: number;
  readonly webCodecsSupported: boolean;
}

const TINY_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

/**
 * 100% local Compose Engine pipeline — zero external API keys, zero cloud spend.
 * Synthesizes narration (Kokoro Local TTS or Mock), builds SRT from measured durations,
 * records soft-3D clay scenes, and assembles final MP4 + SRT + thumbnail.
 */
export async function runLocalComposePipeline(
  timeline: ComposeTimeline,
  deps: LocalComposePipelineDeps,
): Promise<LocalComposePipelineResult> {
  const { projectStore, ttsAdapter, assembler, onProgress } = deps;
  const projectId = timeline.id;

  onProgress?.(5, 'Scaffolding local compose project...');
  await projectStore.scaffoldProject(projectId);

  const clipPaths: string[] = [];
  const narrations: Array<{ inputPath: string; offsetSeconds: number }> = [];
  const srtInputs: Array<{
    beatId: string;
    beatOffsetSeconds: number;
    durationSeconds: number;
    text: string;
  }> = [];

  let offsetSeconds = 0;

  for (let i = 0; i < timeline.scenes.length; i += 1) {
    const scene = timeline.scenes[i]!;
    const pct = 10 + Math.round(((i + 1) / timeline.scenes.length) * 55);
    onProgress?.(pct, `Synthesizing & rendering scene ${i + 1}/${timeline.scenes.length}...`);

    // 1. Local TTS synthesis (measured duration)
    const tts = await ttsAdapter.generateTts({
      text: scene.narration,
      voiceId: 'af_heart',
      language: 'en-US',
    });
    const audioPath = projectFilePath(projectId, 'audio', `scene_${i + 1}.wav`);
    await projectStore.backend.writeBytes(audioPath, tts.bytes);

    const effectiveDuration = Math.max(scene.durationSeconds, tts.durationSeconds);
    narrations.push({ inputPath: audioPath, offsetSeconds });
    srtInputs.push({
      beatId: scene.id,
      beatOffsetSeconds: offsetSeconds,
      durationSeconds: effectiveDuration,
      text: scene.narration,
    });

    // 2. Record scene clip locally
    const recorded = await recordComposeScene(
      { ...scene, durationSeconds: effectiveDuration },
      timeline.aspectRatio,
      timeline.fps,
    );
    const clipPath = projectFilePath(projectId, 'clips', `scene_${i + 1}.mp4`);
    await projectStore.backend.writeBytes(clipPath, recorded.bytes);
    clipPaths.push(clipPath);

    offsetSeconds += effectiveDuration;
  }

  onProgress?.(72, 'Generating SRT subtitles & thumbnail...');
  const srtText = buildSrtText(srtInputs);
  const srtPath = projectFilePath(projectId, 'captions', 'subtitles.srt');
  await projectStore.backend.writeText(srtPath, srtText);

  const thumbnailPath = projectFilePath(projectId, 'thumbnails', 'thumbnail.png');
  await projectStore.backend.writeBytes(thumbnailPath, TINY_PNG_BYTES);

  onProgress?.(82, 'Assembling final MP4 locally...');
  const assembled = await assembler.assemble(projectStore, {
    projectId,
    title: timeline.title,
    aspectRatio: timeline.aspectRatio,
    clipPaths,
    narrations,
    musicPath: timeline.musicPath ?? null,
    sfx: [],
  });

  onProgress?.(100, 'Local compose render complete!');
  return {
    projectId,
    finalMp4Path: assembled.finalMp4Path,
    srtPath,
    thumbnailPath,
    totalDurationSeconds: Math.round(offsetSeconds * 1000) / 1000,
    webCodecsSupported: isWebCodecsSupported(),
  };
}
