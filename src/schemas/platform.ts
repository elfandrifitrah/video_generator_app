import { z } from 'zod';
import { PlanTierSchema, ProviderIdSchema } from './providers.js';

export const PlatformPresetSchema = z.enum([
  'youtube-long-16x9',
  'youtube-shorts-9x16',
  'instagram-reels-9x16',
  'tiktok-9x16',
]);
export type PlatformPreset = z.infer<typeof PlatformPresetSchema>;

export const AudienceFlagSchema = z.enum(['made_for_kids', 'general']);
export type AudienceFlag = z.infer<typeof AudienceFlagSchema>;

export const StoryShapeSchema = z.enum([
  'quest_and_return',
  'mistake_and_mend',
  'curious_discovery',
  'helping_hand',
  'gentle_rhythm',
]);
export type StoryShape = z.infer<typeof StoryShapeSchema>;

export const HumanEditEntrySchema = z.object({
  timestamp: z.string().datetime(),
  field: z.string().min(1),
  before: z.string(),
  after: z.string(),
});
export type HumanEditEntry = z.infer<typeof HumanEditEntrySchema>;

export const HumanContributionLogSchema = z.object({
  projectId: z.string().min(1),
  userPremise: z.string(),
  directorsPassApproved: z.boolean(),
  approvedAt: z.string().datetime().nullable(),
  edits: z.array(HumanEditEntrySchema),
});
export type HumanContributionLog = z.infer<typeof HumanContributionLogSchema>;

export const VarietyMatchSchema = z.object({
  priorProjectId: z.string().min(1),
  priorTitle: z.string().min(1),
  score: z.number().min(0).max(1),
  reasons: z.array(z.string()),
});
export type VarietyMatch = z.infer<typeof VarietyMatchSchema>;

export const VarietyReportSchema = z.object({
  evaluatedAt: z.string().datetime(),
  isHeuristicNotice: z.literal(true),
  maxSimilarityScore: z.number().min(0).max(1),
  status: z.enum(['pass', 'warn', 'blocked', 'overridden']),
  overrideReason: z.string().nullable(),
  matches: z.array(VarietyMatchSchema),
});
export type VarietyReport = z.infer<typeof VarietyReportSchema>;

export const ProviderRightsRecordSchema = z.object({
  provider: ProviderIdSchema,
  planTier: PlanTierSchema,
  declaredAt: z.string().datetime().nullable(),
  hasBetaOrPreviewModels: z.boolean(),
});
export type ProviderRightsRecord = z.infer<typeof ProviderRightsRecordSchema>;

export const RightsLedgerSchema = z.object({
  projectId: z.string().min(1),
  generatedAt: z.string().datetime(),
  commercialExportAllowed: z.boolean(),
  blockingReasons: z.array(z.string()),
  providers: z.array(ProviderRightsRecordSchema),
  synthIdPresent: z.boolean(),
  thirdPartyAssetCount: z.number().int().nonnegative(),
});
export type RightsLedger = z.infer<typeof RightsLedgerSchema>;
