import { z } from 'zod';
import { ACTION_NAMES, type ActionName } from '../registry/index.js';
import { PermissionSchema, ViewSchema, type View } from './domain.js';

export const RefSchema = z
  .object({
    $ref: z.string().regex(/^steps\.[a-z0-9_]+\.result(\.[A-Za-z0-9_\[\]]+)*$/),
  })
  .strict();

export type RefValue = z.infer<typeof RefSchema>;

export function isRefValue(val: unknown): val is RefValue {
  return (
    typeof val === 'object' &&
    val !== null &&
    '$ref' in val &&
    typeof (val as { $ref: unknown }).$ref === 'string' &&
    Object.keys(val).length === 1
  );
}

export const StepSchema = z.object({
  id: z.string().regex(/^s[0-9]+$/),
  action: z.enum(ACTION_NAMES),
  args: z.record(z.string(), z.unknown()),
  rationale: z.string().max(160),
  dependsOn: z.array(z.string()).default([]),
});
export type PlanStep = z.infer<typeof StepSchema>;

export const PlannerQuestionOptionSchema = z.object({
  label: z.string(),
  value: z.string(),
});

export const PlannerOutputSchema = z.object({
  status: z.enum(['ready', 'needs_clarification', 'unsupported']),
  summary: z.string().max(200),
  steps: z.array(StepSchema).max(8),
  question: z
    .object({
      text: z.string(),
      options: z.array(PlannerQuestionOptionSchema).max(4),
    })
    .optional(),
  unsupportedReason: z.string().optional(),
});
export type PlannerOutput = z.infer<typeof PlannerOutputSchema>;

export interface ValidatedStep extends PlanStep {
  requiresConfirmation: boolean;
  manualClicks: number;
  effectiveView: View | null;
}

export interface ValidatedPlan {
  steps: ValidatedStep[];
  manualClicksTotal: number;
}

export const DeniedStepInfoSchema = z.object({
  stepId: z.string(),
  action: z.enum(ACTION_NAMES),
  requiredPermission: PermissionSchema,
  reason: z.string(),
});
export type DeniedStepInfo = z.infer<typeof DeniedStepInfoSchema>;

export const ServerQuestionSchema = z.object({
  id: z.string(),
  text: z.string(),
  options: z.array(PlannerQuestionOptionSchema).max(4),
  round: z.number().int().positive(),
  expiresAt: z.string(),
});
export type ServerQuestion = z.infer<typeof ServerQuestionSchema>;

export const UiContextSchema = z.object({
  view: ViewSchema.default('transactions'),
  filters: z.record(z.string(), z.unknown()).default({}),
  openTransactionId: z.string().nullable().default(null),
  recentSummaries: z.array(z.string()).max(5).default([]),
});
export type UiContext = z.infer<typeof UiContextSchema>;

export const ClarificationAnswerSchema = z
  .object({
    questionId: z.string().min(1),
    kind: z.enum(['option', 'free_text']),
    value: z.string().min(1).max(200),
  })
  .strict();
export type ClarificationAnswer = z.infer<typeof ClarificationAnswerSchema>;

export const CreateIntentBodySchema = z
  .object({
    text: z.string().min(1).max(500),
    uiContext: UiContextSchema.default({
      view: 'transactions',
      filters: {},
      openTransactionId: null,
      recentSummaries: [],
    }),
  })
  .strict();

export const ContinueIntentBodySchema = z
  .object({
    intentId: z.string().min(1),
    clarification: ClarificationAnswerSchema,
    text: z.string().optional(),
    uiContext: UiContextSchema.default({
      view: 'transactions',
      filters: {},
      openTransactionId: null,
      recentSummaries: [],
    }),
  })
  .strict();

export interface IntentResponse {
  intentId: string;
  planVersion: number;
  status: 'ready' | 'needs_clarification' | 'denied' | 'unsupported' | 'cancelled' | 'expired';
  summary: string;
  plan?: ValidatedPlan;
  denied?: DeniedStepInfo[];
  alternative?: ValidatedPlan | null;
  question?: ServerQuestion;
  unsupportedReason?: string;
}

export interface ReplanRequestBody {
  failedStepId: string;
  error: {
    errorClass: string;
    code: string;
    message: string;
  };
  completed: Array<{
    id: string;
    action: ActionName;
    resultSummary: string;
  }>;
  uiContext: UiContext;
}
