import { z } from 'zod';
import { ViewSchema, type View } from '../schemas/domain.js';
import { analyzeFailureCauseDef } from './defs/analyzeFailureCause.js';
import { compareTransactionsDef } from './defs/compareTransactions.js';
import { exportReportDef } from './defs/exportReport.js';
import { filterTransactionsDef } from './defs/filterTransactions.js';
import { generateReportDef } from './defs/generateReport.js';
import { getRelatedEventsDef } from './defs/getRelatedEvents.js';
import { issueRefundDef } from './defs/issueRefund.js';
import { navigateToDef } from './defs/navigateTo.js';
import { openTransactionDef } from './defs/openTransaction.js';
import { retryPaymentDef } from './defs/retryPayment.js';
import type { ActionDefinition, ActionMetadata } from './types.js';

export * from './types.js';

export const ACTION_DEFINITIONS = [
  navigateToDef,
  filterTransactionsDef,
  openTransactionDef,
  getRelatedEventsDef,
  analyzeFailureCauseDef,
  compareTransactionsDef,
  generateReportDef,
  exportReportDef,
  retryPaymentDef,
  issueRefundDef,
] as const;

export const ACTION_NAMES = [
  'navigate_to',
  'filter_transactions',
  'open_transaction',
  'get_related_events',
  'analyze_failure_cause',
  'compare_transactions',
  'generate_report',
  'export_report',
  'retry_payment',
  'issue_refund',
] as const;

export type ActionName = (typeof ACTION_NAMES)[number];

export const ACTION_REGISTRY: Record<ActionName, ActionDefinition<unknown, unknown>> = {
  navigate_to: navigateToDef as ActionDefinition<unknown, unknown>,
  filter_transactions: filterTransactionsDef as ActionDefinition<unknown, unknown>,
  open_transaction: openTransactionDef as ActionDefinition<unknown, unknown>,
  get_related_events: getRelatedEventsDef as ActionDefinition<unknown, unknown>,
  analyze_failure_cause: analyzeFailureCauseDef as ActionDefinition<unknown, unknown>,
  compare_transactions: compareTransactionsDef as ActionDefinition<unknown, unknown>,
  generate_report: generateReportDef as ActionDefinition<unknown, unknown>,
  export_report: exportReportDef as ActionDefinition<unknown, unknown>,
  retry_payment: retryPaymentDef as ActionDefinition<unknown, unknown>,
  issue_refund: issueRefundDef as ActionDefinition<unknown, unknown>,
};

export function getActionDef(name: string): ActionDefinition<unknown, unknown> | undefined {
  if (name in ACTION_REGISTRY) {
    return ACTION_REGISTRY[name as ActionName];
  }
  return undefined;
}

/**
 * Resolves the effective UI view for a step using declared setsView or args.view for navigate_to ('from_args').
 */
export function effectiveView(step: {
  action: string;
  args?: Record<string, unknown>;
}): View | null {
  const def = getActionDef(step.action);
  if (!def) return null;
  if (def.setsView === 'from_args') {
    const parsed = ViewSchema.safeParse(step.args?.view);
    return parsed.success ? parsed.data : null;
  }
  return def.setsView;
}

function unwrapZod(schema: z.ZodTypeAny): { inner: z.ZodTypeAny; optional: boolean; description?: string } {
  let curr: z.ZodTypeAny = schema;
  let optional = false;
  let description = curr.description;

  while (true) {
    if (curr instanceof z.ZodOptional || curr instanceof z.ZodNullable || curr instanceof z.ZodDefault) {
      if (curr instanceof z.ZodOptional) optional = true;
      curr = curr._def.innerType;
      description = description ?? curr.description;
    } else if (curr instanceof z.ZodEffects) {
      curr = curr._def.schema;
      description = description ?? curr.description;
    } else {
      break;
    }
  }
  return { inner: curr, optional, description };
}

export function describeZodType(schema: z.ZodTypeAny): string {
  const { inner, description } = unwrapZod(schema);
  if (inner instanceof z.ZodEnum) {
    return (inner._def.values as string[]).map((v) => `'${v}'`).join(' | ');
  }
  if (inner instanceof z.ZodString) return 'string';
  if (inner instanceof z.ZodNumber) return 'number';
  if (inner instanceof z.ZodBoolean) return 'boolean';
  if (inner instanceof z.ZodArray) return `${describeZodType(inner._def.type)}[]`;
  if (inner instanceof z.ZodUnion) {
    return (inner._def.options as z.ZodTypeAny[]).map((o) => describeZodType(o)).join(' | ');
  }
  if (inner instanceof z.ZodObject) {
    const shape = inner._def.shape() as Record<string, z.ZodTypeAny>;
    const parts = Object.entries(shape).map(([key, val]) => {
      const info = unwrapZod(val);
      const q = info.optional ? '?' : '';
      const desc = info.description ? ` /* ${info.description} */` : '';
      return `${key}${q}: ${describeZodType(val)}${desc}`;
    });
    return `{ ${parts.join(', ')} }`;
  }
  return description ?? 'unknown';
}

export function listRegistryMetadata(): ActionMetadata[] {
  return ACTION_DEFINITIONS.map((def) => ({
    name: def.name,
    description: def.description,
    permission: def.permission,
    risk: def.risk,
    idempotent: def.idempotent,
    manualClicks: def.manualClicks,
    setsView: def.setsView,
    preconditions: def.preconditions,
    uiEffect: def.uiEffect,
    argsSummary: describeZodType(def.args),
    outputSummary: describeZodType(def.output),
  }));
}

export function buildRegistryDigest(): string {
  return listRegistryMetadata()
    .map(
      (m) =>
        `- ${m.name} [perm=${m.permission}, risk=${m.risk}, setsView=${String(m.setsView)}]: ${m.description}\n  args: ${m.argsSummary}\n  output: ${m.outputSummary}`,
    )
    .join('\n');
}

/**
 * Checks whether a dot-path like "transactionIds" or "transaction.id" exists in a Zod output schema.
 */
export function resolveOutputPathExists(schema: z.ZodTypeAny, pathParts: string[]): boolean {
  if (pathParts.length === 0) return true;
  const { inner } = unwrapZod(schema);
  if (!(inner instanceof z.ZodObject)) return false;
  const shape = inner._def.shape() as Record<string, z.ZodTypeAny>;
  const head = pathParts[0]!;
  const cleanHead = head.replace(/\[\d+\]$/, '');
  const fieldSchema = shape[cleanHead];
  if (!fieldSchema) return false;
  if (pathParts.length === 1) return true;

  let next = unwrapZod(fieldSchema).inner;
  if (head.endsWith(']') && next instanceof z.ZodArray) {
    next = unwrapZod(next._def.type).inner;
  }
  return resolveOutputPathExists(next, pathParts.slice(1));
}
