import { z } from 'zod';
import { PlanTierSchema, ProviderIdSchema } from './providers.js';

export const Sha256Schema = z
  .string()
  .regex(/^[a-f0-9]{64}$/i, 'Expected a 64-character hexadecimal SHA-256 hash');

export const ParameterValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const ManifestEntrySchema = z.object({
  path: z.string().min(1),
  sha256: Sha256Schema,
  bytes: z.number().int().nonnegative(),
  provider: ProviderIdSchema,
  model: z.string().min(1),
  requestOrJobId: z.string().nullable(),
  prompt: z.string(),
  promptHash: Sha256Schema,
  parameters: z.record(z.string(), ParameterValueSchema),
  timestamp: z.string().datetime(),
  costUnits: z.number().nonnegative(),
  licenseNote: z.string(),
  synthIdNote: z.string().nullable(),
  providerPlanTier: PlanTierSchema,
  declaredAt: z.string().datetime().nullable(),
  isBetaOrPreview: z.boolean(),
});
export type ManifestEntry = z.infer<typeof ManifestEntrySchema>;

export const AssetLogSchema = z.object({
  projectId: z.string().min(1),
  updatedAt: z.string().datetime(),
  entries: z.array(ManifestEntrySchema),
});
export type AssetLog = z.infer<typeof AssetLogSchema>;
