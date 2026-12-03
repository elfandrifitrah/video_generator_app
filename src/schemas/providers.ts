import { z } from 'zod';

export const ProviderIdSchema = z.enum(['gemini', 'kling', 'elevenlabs', 'kokoro', 'mock']);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const PlanTierSchema = z.enum(['free', 'paid', 'unknown']);
export type PlanTier = z.infer<typeof PlanTierSchema>;

export const HealthStatusSchema = z.enum(['ok', 'failed', 'unverified']);
export type HealthStatus = z.infer<typeof HealthStatusSchema>;

/**
 * Provider configuration persisted in Settings or project metadata.
 * NEVER holds API keys, secrets, or tokens.
 */
export const ProviderConfigSchema = z.object({
  provider: ProviderIdSchema,
  baseUrl: z.string().url(),
  proxyUrl: z.string().url().nullable().default(null),
  planTier: PlanTierSchema.default('unknown'),
  declaredAt: z.string().datetime().nullable().default(null),
  enabled: z.boolean().default(true),
  concurrency: z.number().int().min(1).max(16).default(2),
});
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>;

export const CostLineItemSchema = z.object({
  provider: ProviderIdSchema,
  label: z.string().min(1),
  quantity: z.number().nonnegative(),
  unit: z.string().min(1),
  unitPriceUsd: z.number().nonnegative(),
  subtotalUsd: z.number().nonnegative(),
});
export type CostLineItem = z.infer<typeof CostLineItemSchema>;

export const CostEstimateSchema = z.object({
  currency: z.literal('USD'),
  items: z.array(CostLineItemSchema),
  totalUsd: z.number().nonnegative(),
  budgetCapUsd: z.number().nonnegative(),
  exceedsBudgetCap: z.boolean(),
  estimatedAt: z.string().datetime(),
});
export type CostEstimate = z.infer<typeof CostEstimateSchema>;
