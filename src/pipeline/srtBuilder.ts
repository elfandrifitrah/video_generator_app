import type { CharacterTimestamp } from '../schemas/project.js';

export interface SrtBeatInput {
  readonly beatId: string;
  readonly text: string;
  readonly beatOffsetSeconds: number;
  readonly durationSeconds: number;
  readonly timestamps?: readonly CharacterTimestamp[];
}

export interface SrtCue {
  readonly index: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly text: string;
}

const MAX_CUE_CHARS = 42;

export function formatSrtTimestamp(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const totalMs = Math.round(clamped * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const seconds = Math.floor((totalMs % 60_000) / 1000);
  const millis = totalMs % 1000;

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const mmm = String(millis).padStart(3, '0');

  return `${hh}:${mm}:${ss},${mmm}`;
}

interface WordSpan {
  readonly word: string;
  readonly startSeconds: number;
  readonly endSeconds: number;
}

function extractWordSpans(
  timestamps: readonly CharacterTimestamp[],
  offsetSeconds: number,
): WordSpan[] {
  const spans: WordSpan[] = [];
  let currentWord = '';
  let wordStart: number | null = null;
  let wordEnd = 0;

  for (const item of timestamps) {
    if (/\s/.test(item.char)) {
      if (currentWord.length > 0 && wordStart !== null) {
        spans.push({
          word: currentWord,
          startSeconds: offsetSeconds + wordStart,
          endSeconds: offsetSeconds + wordEnd,
        });
        currentWord = '';
        wordStart = null;
      }
    } else {
      if (wordStart === null) {
        wordStart = item.startSeconds;
      }
      currentWord += item.char;
      wordEnd = item.endSeconds;
    }
  }

  if (currentWord.length > 0 && wordStart !== null) {
    spans.push({
      word: currentWord,
      startSeconds: offsetSeconds + wordStart,
      endSeconds: offsetSeconds + wordEnd,
    });
  }

  return spans;
}

function chunkWordSpans(spans: readonly WordSpan[]): Omit<SrtCue, 'index'>[] {
  const cues: Omit<SrtCue, 'index'>[] = [];
  let line = '';
  let cueStart: number | null = null;
  let cueEnd = 0;

  for (const span of spans) {
    const candidate = line ? `${line} ${span.word}` : span.word;
    if (line && candidate.length > MAX_CUE_CHARS && cueStart !== null) {
      cues.push({
        startSeconds: cueStart,
        endSeconds: Math.max(cueEnd, cueStart + 0.2),
        text: line,
      });
      line = span.word;
      cueStart = span.startSeconds;
      cueEnd = span.endSeconds;
    } else {
      if (cueStart === null) {
        cueStart = span.startSeconds;
      }
      line = candidate;
      cueEnd = span.endSeconds;
    }
  }

  if (line && cueStart !== null) {
    cues.push({
      startSeconds: cueStart,
      endSeconds: Math.max(cueEnd, cueStart + 0.2),
      text: line,
    });
  }

  return cues;
}

/**
 * S12 SRT Builder:
 * Builds valid SubRip (`.srt`) cues from ElevenLabs character timestamps +
 * beat offsets, falling back cleanly to measured beat durations when
 * character timestamps are unavailable (e.g., local Kokoro TTS).
 */
export function buildSrtCues(beats: readonly SrtBeatInput[]): SrtCue[] {
  const rawCues: Omit<SrtCue, 'index'>[] = [];

  for (const beat of beats) {
    const trimmed = beat.text.trim();
    if (!trimmed) continue;

    if (beat.timestamps && beat.timestamps.length > 0) {
      const spans = extractWordSpans(beat.timestamps, beat.beatOffsetSeconds);
      if (spans.length > 0) {
        rawCues.push(...chunkWordSpans(spans));
        continue;
      }
    }

    // Fallback: use measured beat duration
    rawCues.push({
      startSeconds: beat.beatOffsetSeconds,
      endSeconds: beat.beatOffsetSeconds + Math.max(0.5, beat.durationSeconds),
      text: trimmed,
    });
  }

  return rawCues.map((cue, idx) => ({
    index: idx + 1,
    ...cue,
  }));
}

export function buildSrtText(beats: readonly SrtBeatInput[]): string {
  const cues = buildSrtCues(beats);
  if (cues.length === 0) {
    return '';
  }

  return (
    cues
      .map(
        (cue) =>
          `${cue.index}\n${formatSrtTimestamp(cue.startSeconds)} --> ${formatSrtTimestamp(cue.endSeconds)}\n${cue.text}`,
      )
      .join('\n\n') + '\n'
  );
}
