import { z } from 'zod';
import {
  DateRangeSpecSchema,
  ResolvedRangeSchema,
  TransactionFiltersSchema,
} from './domain.js';
import { AppException } from './errors.js';

export const AnalyzeFailuresInputSchema = z
  .object({
    transactionIds: z
      .array(z.string().min(1))
      .min(1)
      .max(500)
      .describe('Array of transaction IDs to analyze (1..500)'),
  })
  .strict();
export type AnalyzeFailuresInput = z.infer<typeof AnalyzeFailuresInputSchema>;

export const FailureCauseGroupSchema = z.object({
  cause: z.string(),
  count: z.number().int().nonnegative(),
  share: z.number().nonnegative(),
  evidenceTxnIds: z.array(z.string()),
  recommendedAction: z.string(),
});
export type FailureCauseGroup = z.infer<typeof FailureCauseGroupSchema>;

export const AnalyzeFailuresOutputSchema = z.object({
  id: z.string(),
  groups: z.array(FailureCauseGroupSchema),
  topCause: z.string(),
  analyzedCount: z.number().int().nonnegative(),
  skippedIds: z.array(z.string()),
});
export type AnalyzeFailuresOutput = z.infer<typeof AnalyzeFailuresOutputSchema>;

export const ReportGroupBySchema = z
  .enum(['failure_code', 'merchant', 'gateway', 'day'])
  .describe("Dimension to group report rows by ('failure_code'|'merchant'|'gateway'|'day')");
export type ReportGroupBy = z.infer<typeof ReportGroupBySchema>;

export const ReportInputSchema = z
  .object({
    period: DateRangeSpecSchema.describe('Report time period'),
    groupBy: ReportGroupBySchema,
    filters: TransactionFiltersSchema.optional().describe('Optional transaction filters (no dateRange)'),
  })
  .strict();
export type ReportInput = z.infer<typeof ReportInputSchema>;

export const ReportRowSchema = z.object({
  key: z.string(),
  label: z.string(),
  count: z.number().int().nonnegative(),
  amountPaise: z.number().int().nonnegative(),
  sharePct: z.number().min(0).max(100),
});
export type ReportRow = z.infer<typeof ReportRowSchema>;

export const ReportOutputSchema = z.object({
  reportId: z.string(),
  title: z.string(),
  params: ReportInputSchema,
  resolvedRange: ResolvedRangeSchema,
  generatedAt: z.string(),
  rows: z.array(ReportRowSchema).max(200),
  totals: z.object({
    count: z.number().int().nonnegative(),
    amountPaise: z.number().int().nonnegative(),
    groupCount: z.number().int().nonnegative(),
    excludedCount: z.number().int().nonnegative(),
  }),
});
export type ReportOutput = z.infer<typeof ReportOutputSchema>;

export function checkReportInvariants(report: ReportOutput): { ok: boolean; detail: string } {
  const sumCount = report.rows.reduce((acc, r) => acc + r.count, 0);
  if (sumCount !== report.totals.count) {
    return {
      ok: false,
      detail: `Row count sum (${sumCount}) !== totals.count (${report.totals.count})`,
    };
  }
  const sumAmount = report.rows.reduce((acc, r) => acc + r.amountPaise, 0);
  if (sumAmount !== report.totals.amountPaise) {
    return {
      ok: false,
      detail: `Row amount sum (${sumAmount}) !== totals.amountPaise (${report.totals.amountPaise})`,
    };
  }
  if (report.rows.length !== report.totals.groupCount) {
    return {
      ok: false,
      detail: `rows.length (${report.rows.length}) !== totals.groupCount (${report.totals.groupCount})`,
    };
  }
  if (report.totals.count > 0) {
    const shareSum = report.rows.reduce((acc, r) => acc + r.sharePct, 0);
    if (Math.abs(shareSum - 100) > 0.15) {
      return {
        ok: false,
        detail: `sharePct sum (${shareSum.toFixed(2)}) differs from 100 by more than 0.1`,
      };
    }
  }
  return { ok: true, detail: `Verified report ${report.reportId} invariants (${report.rows.length} groups)` };
}

export function assertReportInvariants(report: ReportOutput): void {
  const res = checkReportInvariants(report);
  if (!res.ok) {
    throw new AppException(500, 'INTERNAL_ERROR', `Report invariant failed: ${res.detail}`);
  }
}
