import { z } from 'zod';
import { Sha256Schema } from './manifest.js';

export const AssetSourceSchema = z.enum([
  'openverse',
  'freesound',
  'polypizza',
  'pixabay',
  'pexels',
  'local-pack',
]);
export type AssetSource = z.infer<typeof AssetSourceSchema>;

export const AssetKindSchema = z.enum(['image', 'audio', 'sfx', 'music', 'model3d', 'video']);
export type AssetKind = z.infer<typeof AssetKindSchema>;

export const AssetRecordSchema = z.object({
  id: z.string().min(1),
  source: AssetSourceSchema,
  sourceUrl: z.string().url(),
  creator: z.string().min(1),
  title: z.string().min(1),
  tags: z.array(z.string()).default([]),
  licenseName: z.string().min(1),
  licenseUrl: z.string().url().nullable(),
  attributionText: z.string(),
  retrievedAt: z.string().datetime(),
  licenseSnapshot: z.string().min(1),
  sha256: Sha256Schema,
  modifiedByApp: z.boolean().default(false),
  kind: AssetKindSchema,
  localPath: z.string().min(1),
  overrideReason: z.string().nullable().optional(),
});
export type AssetRecord = z.infer<typeof AssetRecordSchema>;

export const LicensePolicyConfigSchema = z.object({
  allowedLicenses: z.array(z.string().min(1)),
  blockedLicenseTokens: z.array(z.string().min(1)),
  requireAttributionForCcBy: z.boolean().default(true),
  requirePromptGuardClean: z.boolean().default(true),
});
export type LicensePolicyConfig = z.infer<typeof LicensePolicyConfigSchema>;

export const LicenseDecisionStatusSchema = z.enum(['allowed', 'blocked', 'overridden']);
export type LicenseDecisionStatus = z.infer<typeof LicenseDecisionStatusSchema>;

export const LicenseDecisionSchema = z.object({
  status: LicenseDecisionStatusSchema,
  allowed: z.boolean(),
  reasons: z.array(z.string()),
  requiresAttribution: z.boolean(),
  overrideReason: z.string().nullable(),
});
export type LicenseDecision = z.infer<typeof LicenseDecisionSchema>;
