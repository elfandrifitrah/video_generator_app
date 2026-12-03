import { z } from 'zod';

export const QaCheckStatusSchema = z.enum(['pass', 'warn', 'fail', 'unknown']);
export type QaCheckStatus = z.infer<typeof QaCheckStatusSchema>;

export const QaPrimitiveValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const RejectionNoteSchema = z.object({
  timestamp: z.string().datetime(),
  stage: z.string().min(1),
  assetId: z.string().min(1),
  reason: z.string().min(1),
  confidence: z.number().min(0).max(1).optional(),
  attempt: z.number().int().min(1),
});
export type RejectionNote = z.infer<typeof RejectionNoteSchema>;

export const QaCheckResultSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  status: QaCheckStatusSchema,
  message: z.string().min(1),
  confidence: z.number().min(0).max(1).optional(),
  details: z.record(z.string(), QaPrimitiveValueSchema).optional(),
});
export type QaCheckResult = z.infer<typeof QaCheckResultSchema>;

export const QaReportSchema = z.object({
  stage: z.string().min(1),
  evaluatedAt: z.string().datetime(),
  overallStatus: QaCheckStatusSchema,
  checks: z.array(QaCheckResultSchema),
  rejectionNotes: z.array(RejectionNoteSchema).default([]),
});
export type QaReport = z.infer<typeof QaReportSchema>;
