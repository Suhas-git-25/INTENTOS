import { ReportInputSchema, ReportOutputSchema } from '../../schemas/reports.js';
import type { ActionDefinition } from '../types.js';

export const generateReportDef: ActionDefinition<
  ReturnType<typeof ReportInputSchema.parse>,
  ReturnType<typeof ReportOutputSchema.parse>
> = {
  name: 'generate_report',
  description: 'Generate a grouped payments report for a calendar period and optional filters.',
  args: ReportInputSchema,
  output: ReportOutputSchema,
  permission: 'analyze',
  risk: 'low',
  idempotent: true,
  manualClicks: 7,
  setsView: 'reports',
  preconditions: [
    { kind: 'dynamic', description: 'groupBy === day requires resolved range span <= 62 days' },
  ],
  uiEffect: 'Generates report and switches to Reports panel',
};
