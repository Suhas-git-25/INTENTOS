import {
  AnalyzeFailuresInputSchema,
  AnalyzeFailuresOutputSchema,
} from '../../schemas/reports.js';
import type { ActionDefinition } from '../types.js';

export const analyzeFailureCauseDef: ActionDefinition<
  ReturnType<typeof AnalyzeFailuresInputSchema.parse>,
  ReturnType<typeof AnalyzeFailuresOutputSchema.parse>
> = {
  name: 'analyze_failure_cause',
  description: 'Classify failed transactions by root cause and render the failure analysis card.',
  args: AnalyzeFailuresInputSchema,
  output: AnalyzeFailuresOutputSchema,
  permission: 'analyze',
  risk: 'low',
  idempotent: true,
  manualClicks: 6,
  setsView: 'transactions',
  preconditions: [
    { kind: 'static', description: '1 <= transactionIds.length <= 500' },
    { kind: 'dynamic', description: 'At least one input transaction must be failed' },
  ],
  uiEffect: 'Analyzes failure root causes and displays AnalysisCard',
};
