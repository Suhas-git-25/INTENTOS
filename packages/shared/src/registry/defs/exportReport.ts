import { z } from 'zod';
import type { ActionDefinition } from '../types.js';

export const ExportReportArgsSchema = z
  .object({
    reportId: z.string().min(1).describe('Report ID to download'),
    format: z.enum(['csv', 'json']).describe("Export format: 'csv' | 'json'"),
  })
  .strict();

export const ExportReportOutputSchema = z.object({
  filename: z.string(),
  bytes: z.number().int().nonnegative(),
});

export const exportReportDef: ActionDefinition<
  z.infer<typeof ExportReportArgsSchema>,
  z.infer<typeof ExportReportOutputSchema>
> = {
  name: 'export_report',
  description: 'Download a generated report as CSV or JSON without changing the active view.',
  args: ExportReportArgsSchema,
  output: ExportReportOutputSchema,
  permission: 'export',
  risk: 'low',
  idempotent: true,
  manualClicks: 3,
  setsView: null,
  preconditions: [{ kind: 'dynamic', description: 'Report must exist' }],
  uiEffect: 'Downloads report file',
};
