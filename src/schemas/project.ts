import { z } from 'zod';
import { ManifestEntrySchema, Sha256Schema } from './manifest.js';
import {
  AudienceFlagSchema,
  HumanContributionLogSchema,
  PlatformPresetSchema,
  RightsLedgerSchema,
  StoryShapeSchema,
  VarietyReportSchema,
} from './platform.js';
import { CostEstimateSchema } from './providers.js';
import { QaReportSchema } from './qa.js';

export const PipelineStageIdSchema = z.enum([
  'S0',
  'S1',
  'S2',
  'S3',
  'S4',
  'S5',
  'S6',
  'S7',
  'S8',
  'S9',
  'S10',
  'S11',
  'S12',
  'S13',
  'S14',
]);
export type PipelineStageId = z.infer<typeof PipelineStageIdSchema>;

export const StepStatusSchema = z.enum([
  'queued',
  'running',
  'awaiting_approval',
  'succeeded',
  'failed',
  'skipped',
  'cancelled',
  'uncertain',
]);
export type StepStatus = z.infer<typeof StepStatusSchema>;

export const AspectRatioSchema = z.enum(['16:9', '9:16']);

export const CharacterSchema = z.object({
  id: z.string().min(1),
  token: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  isBuiltIn: z.boolean(),
  canonicalReferencePath: z.string().nullable(),
});
export type Character = z.infer<typeof CharacterSchema>;

export const EpisodeInputSchema = z.object({
  title: z.string().min(1),
  prompt: z.string().min(1),
  seriesId: z.string().min(1),
  presetEpisodeId: z.string().nullable(),
  platformPreset: PlatformPresetSchema,
  aspectRatio: AspectRatioSchema,
  targetDurationSeconds: z.number().int().positive(),
  clipLengthSeconds: z.union([z.literal(5), z.literal(10)]),
  draftMode: z.boolean(),
  language: z.string().min(2),
  narratorVoiceId: z.string(),
  narratorEngine: z.enum(['elevenlabs', 'kokoro', 'mock']),
  audience: AudienceFlagSchema,
  storyShape: StoryShapeSchema,
  requireKeyframeApprovalG1: z.boolean(),
  exportCaptionedMp4: z.boolean(),
  sourceProjectId: z.string().nullable().optional(),
});
export type EpisodeInput = z.infer<typeof EpisodeInputSchema>;

export const BeatSchema = z.object({
  index: z.number().int().nonnegative(),
  id: z.string().min(1),
  narrationText: z.string().min(1),
  visualPromptEn: z.string().min(1),
  motionPromptEn: z.string().min(1),
  sfxCue: z.string().nullable(),
  characterIds: z.array(z.string()),
  targetDurationSeconds: z.number().positive(),
  estimatedSpeechSeconds: z.number().nonnegative().optional(),
});
export type Beat = z.infer<typeof BeatSchema>;

export const ReferenceAssetSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['character', 'set']),
  characterId: z.string().nullable(),
  path: z.string().min(1),
  sha256: Sha256Schema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fromCastLibrary: z.boolean(),
});
export type ReferenceAsset = z.infer<typeof ReferenceAssetSchema>;

export const KeyframeSchema = z.object({
  beatId: z.string().min(1),
  path: z.string().min(1),
  sha256: Sha256Schema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  approved: z.boolean(),
  attempts: z.number().int().min(1),
});
export type Keyframe = z.infer<typeof KeyframeSchema>;

export const ClipSchema = z.object({
  beatId: z.string().min(1),
  path: z.string().min(1),
  sha256: Sha256Schema,
  providerJobId: z.string().nullable(),
  durationSeconds: z.number().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().positive(),
  attempts: z.number().int().min(1),
});
export type Clip = z.infer<typeof ClipSchema>;

export const CharacterTimestampSchema = z.object({
  char: z.string(),
  startSeconds: z.number().nonnegative(),
  endSeconds: z.number().nonnegative(),
});
export type CharacterTimestamp = z.infer<typeof CharacterTimestampSchema>;

export const AudioTrackSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['narration', 'music', 'sfx']),
  beatId: z.string().nullable(),
  path: z.string().min(1),
  sha256: Sha256Schema,
  durationSeconds: z.number().nonnegative(),
  speedFactor: z.number().positive().optional(),
  timestamps: z.array(CharacterTimestampSchema).optional(),
});
export type AudioTrack = z.infer<typeof AudioTrackSchema>;

export const RenderJobSchema = z.object({
  id: z.string().min(1),
  status: StepStatusSchema,
  outputMp4Path: z.string().nullable(),
  captionedMp4Path: z.string().nullable(),
  srtPath: z.string().nullable(),
  thumbnailPath: z.string().nullable(),
  progressPercent: z.number().min(0).max(100),
  startedAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable(),
  errorMessage: z.string().nullable(),
});
export type RenderJob = z.infer<typeof RenderJobSchema>;

export const PipelineStepSchema = z.object({
  stage: PipelineStageIdSchema,
  status: StepStatusSchema,
  attempts: z.number().int().nonnegative(),
  startedAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable(),
  errorMessage: z.string().nullable(),
  activeJobIds: z.record(z.string(), z.string()).default({}),
  uncertainItems: z.array(z.string()).default([]),
});
export type PipelineStep = z.infer<typeof PipelineStepSchema>;

export const ProjectSchema = z.object({
  schemaVersion: z.number().int().positive(),
  id: z.string().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  input: EpisodeInputSchema,
  characters: z.array(CharacterSchema),
  beats: z.array(BeatSchema),
  references: z.array(ReferenceAssetSchema),
  keyframes: z.array(KeyframeSchema),
  clips: z.array(ClipSchema),
  audioTracks: z.array(AudioTrackSchema),
  renderJob: RenderJobSchema.nullable(),
  steps: z.record(PipelineStageIdSchema, PipelineStepSchema),
  costEstimate: CostEstimateSchema.nullable(),
  qaReports: z.array(QaReportSchema),
  manifest: z.array(ManifestEntrySchema),
  humanContribution: HumanContributionLogSchema.nullable(),
  varietyReport: VarietyReportSchema.nullable(),
  rightsLedger: RightsLedgerSchema.nullable(),
});
export type Project = z.infer<typeof ProjectSchema>;
