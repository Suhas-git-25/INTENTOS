import {
  AppException,
  PlannerOutputSchema,
  RefSchema,
  getActionDef,
  isRefValue,
  resolveOutputPathExists,
  resolveRange,
  type DeniedStepInfo,
  type PlanStep,
  type PlannerOutput,
  type Role,
  type UiContext,
  type ValidatedPlan,
} from '@webintentos/shared';
import { DateTime } from 'luxon';
import type { Db } from '../db/client.js';
import type { ClockService } from '../services/clock.js';
import { hasPermission } from '../services/rbac.js';
import { extractLiteralTxnIds } from './candidates.js';
import { optimizeSteps } from './optimizer.js';

export interface ValidationContext {
  role: Role;
  uiContext: UiContext;
  db: Db;
  clock: ClockService;
  businessTz: string;
  candidateIds: string[];
  chosenOptionValue?: string;
  originalText: string;
  clarificationAnswer?: string;
}

export type ValidationOutcome =
  | {
      kind: 'ready';
      summary: string;
      plan: ValidatedPlan;
    }
  | {
      kind: 'denied';
      summary: string;
      denied: DeniedStepInfo[];
      alternative: ValidatedPlan | null;
    }
  | {
      kind: 'needs_clarification';
      summary: string;
      question: NonNullable<PlannerOutput['question']>;
    }
  | {
      kind: 'unsupported';
      summary: string;
      unsupportedReason: string;
    };

function topologicalSort(steps: PlanStep[]): PlanStep[] {
  if (steps.length > 8) {
    throw new AppException(422, 'VALIDATION_ERROR', `Plan exceeds maximum 8 steps (${steps.length})`);
  }

  const byId = new Map<string, PlanStep>();
  for (const s of steps) {
    if (byId.has(s.id)) {
      throw new AppException(422, 'VALIDATION_ERROR', `Duplicate step id '${s.id}'`);
    }
    byId.set(s.id, s);
  }

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const s of steps) {
    inDegree.set(s.id, 0);
    dependents.set(s.id, []);
  }

  for (const s of steps) {
    for (const dep of s.dependsOn) {
      if (!byId.has(dep)) {
        throw new AppException(422, 'VALIDATION_ERROR', `Step '${s.id}' depends on unknown step '${dep}'`);
      }
      if (dep === s.id) {
        throw new AppException(422, 'VALIDATION_ERROR', `Step '${s.id}' cannot depend on itself`);
      }
      inDegree.set(s.id, (inDegree.get(s.id) ?? 0) + 1);
      dependents.get(dep)!.push(s.id);
    }
  }

  const queue: string[] = [];
  for (const s of steps) {
    if ((inDegree.get(s.id) ?? 0) === 0) queue.push(s.id);
  }

  const ordered: PlanStep[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    ordered.push(byId.get(id)!);
    for (const nextId of dependents.get(id) ?? []) {
      const deg = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, deg);
      if (deg === 0) queue.push(nextId);
    }
  }

  if (ordered.length !== steps.length) {
    throw new AppException(422, 'VALIDATION_ERROR', 'Plan contains a dependency cycle');
  }
  return ordered;
}

function collectRefsAndSubstitute(
  value: unknown,
  step: PlanStep,
  stepMap: Map<string, PlanStep>,
  pathPrefix = '',
): unknown {
  if (isRefValue(value)) {
    const parsedRef = RefSchema.safeParse(value);
    if (!parsedRef.success) {
      throw new AppException(422, 'VALIDATION_ERROR', `Invalid $ref syntax in step ${step.id}.${pathPrefix}`);
    }
    const parts = parsedRef.data.$ref.split('.'); // ['steps', 's1', 'result', ...]
    const targetStepId = parts[1]!;
    const fieldParts = parts.slice(3);
    if (!step.dependsOn.includes(targetStepId)) {
      throw new AppException(
        422,
        'VALIDATION_ERROR',
        `Step '${step.id}' uses $ref to '${targetStepId}' without listing it in dependsOn`,
      );
    }
    const targetStep = stepMap.get(targetStepId);
    if (!targetStep) {
      throw new AppException(
        422,
        'VALIDATION_ERROR',
        `Step '${step.id}' references unknown step '${targetStepId}'`,
      );
    }
    const targetDef = getActionDef(targetStep.action);
    if (!targetDef || !resolveOutputPathExists(targetDef.output, fieldParts)) {
      throw new AppException(
        422,
        'VALIDATION_ERROR',
        `Invalid $ref output path '${parsedRef.data.$ref}' on action '${targetStep.action}'`,
      );
    }

    // Substitute type-compatible dummy for Zod arg schema check
    const lastField = fieldParts[fieldParts.length - 1] ?? '';
    if (lastField.includes('Ids') || lastField === 'ids' || lastField === 'rows' || lastField === 'events') {
      return ['T-000'];
    }
    if (lastField.includes('Paise') || lastField === 'count' || lastField === 'totalAmount') {
      return 100;
    }
    return 'placeholder';
  }

  if (Array.isArray(value)) {
    return value.map((item, idx) =>
      collectRefsAndSubstitute(item, step, stepMap, `${pathPrefix}[${idx}]`),
    );
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = collectRefsAndSubstitute(v, step, stepMap, pathPrefix ? `${pathPrefix}.${k}` : k);
    }
    return out;
  }
  return value;
}

export function validatePlannerOutput(
  raw: unknown,
  ctx: ValidationContext,
): ValidationOutcome {
  // Stage 1: Zod schema
  const parsed = PlannerOutputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppException(422, 'VALIDATION_ERROR', 'Planner output failed PlanSchema validation', false, {
      issues: parsed.error.issues,
    });
  }
  const output = parsed.data;

  if (output.status === 'unsupported') {
    return {
      kind: 'unsupported',
      summary: output.summary,
      unsupportedReason: output.unsupportedReason ?? 'Request is outside supported actions.',
    };
  }

  if (output.status === 'needs_clarification') {
    if (!output.question) {
      throw new AppException(422, 'VALIDATION_ERROR', 'needs_clarification output missing question');
    }
    return {
      kind: 'needs_clarification',
      summary: output.summary,
      question: output.question,
    };
  }

  if (output.steps.length === 0) {
    throw new AppException(422, 'VALIDATION_ERROR', 'ready plan must contain at least one step');
  }

  // Stage 2: Registry check
  for (const step of output.steps) {
    if (!getActionDef(step.action)) {
      throw new AppException(422, 'VALIDATION_ERROR', `Unknown action '${step.action}' in step '${step.id}'`);
    }
  }

  // Stage 4 (DAG check early so stepMap & order are valid for $ref validation)
  const orderedSteps = topologicalSort(output.steps);
  const stepMap = new Map(orderedSteps.map((s) => [s.id, s]));

  // Stage 3: Per-step arg schema + static $ref path validation
  for (const step of orderedSteps) {
    const def = getActionDef(step.action)!;
    const substitutedArgs = collectRefsAndSubstitute(step.args, step, stepMap);
    const argCheck = def.args.safeParse(substitutedArgs);
    if (!argCheck.success) {
      throw new AppException(
        422,
        'VALIDATION_ERROR',
        `Invalid args for action '${step.action}' in step '${step.id}': ${argCheck.error.issues
          .map((i) => `${i.path.join('.') || 'args'}: ${i.message}`)
          .join('; ')}`,
        false,
        { stepId: step.id, issues: argCheck.error.issues },
      );
    }
  }

  // Stage 5: RBAC check
  const denied: DeniedStepInfo[] = [];
  const deniedIds = new Set<string>();
  for (const step of orderedSteps) {
    const def = getActionDef(step.action)!;
    if (!hasPermission(ctx.role, def.permission)) {
      deniedIds.add(step.id);
      denied.push({
        stepId: step.id,
        action: step.action,
        requiredPermission: def.permission,
        reason: `Your role (${ctx.role}) cannot execute '${step.action}'. Requires '${def.permission}'.`,
      });
    }
  }

  if (denied.length > 0) {
    // Alternative = plan minus denied steps and transitive dependents
    const blocked = new Set<string>(deniedIds);
    let changed = true;
    while (changed) {
      changed = false;
      for (const s of orderedSteps) {
        if (!blocked.has(s.id) && s.dependsOn.some((d) => blocked.has(d))) {
          blocked.add(s.id);
          changed = true;
        }
      }
    }
    const permittedSteps = orderedSteps.filter((s) => !blocked.has(s.id));
    const alternative =
      permittedSteps.length > 0 ? optimizeSteps(permittedSteps, ctx.uiContext.view) : null;

    return {
      kind: 'denied',
      summary: output.summary,
      denied,
      alternative,
    };
  }

  // Stage 6: Allowed IDs check for write actions
  const allowedIds = new Set<string>([
    ...ctx.candidateIds.map((id) => id.toUpperCase()),
    ...extractLiteralTxnIds(ctx.originalText),
    ...(ctx.clarificationAnswer ? extractLiteralTxnIds(ctx.clarificationAnswer) : []),
    ...(ctx.chosenOptionValue ? [ctx.chosenOptionValue.toUpperCase()] : []),
  ]);

  for (const step of orderedSteps) {
    const def = getActionDef(step.action)!;
    if (def.permission === 'write_payment') {
      const txnIdArg = step.args.transactionId;
      if (typeof txnIdArg === 'string' && !allowedIds.has(txnIdArg.toUpperCase())) {
        throw new AppException(
          422,
          'VALIDATION_ERROR',
          `Write action '${step.action}' targets unlisted transaction '${txnIdArg}' not present in prompt or candidates.`,
          false,
          { stepId: step.id, transactionId: txnIdArg },
        );
      }
    }
  }

  // Stage 7: Static preconditions
  for (const step of orderedSteps) {
    if (step.action === 'issue_refund') {
      const txnId = step.args.transactionId;
      const amt = step.args.amountPaise;
      if (typeof txnId === 'string' && typeof amt === 'number') {
        const row = ctx.db
          .prepare(
            `SELECT t.amount_paise, t.status, COALESCE((SELECT SUM(r.amount_paise) FROM refunds r WHERE r.transaction_id = t.id), 0) AS refunded
             FROM transactions t WHERE t.id = ?`,
          )
          .get(txnId) as { amount_paise: number; status: string; refunded: number } | undefined;
        if (row) {
          const remaining = row.amount_paise - row.refunded;
          if (amt > remaining) {
            throw new AppException(
              422,
              'PRECONDITION_FAILED',
              `Refund amount ${amt} exceeds remaining refundable ${remaining} for ${txnId}`,
            );
          }
        }
      }
    }

    if (step.action === 'generate_report' && step.args.groupBy === 'day' && step.args.period) {
      const resolved = resolveRange(
        step.args.period as Parameters<typeof resolveRange>[0],
        ctx.clock.now(),
        ctx.businessTz,
      );
      const span = DateTime.fromISO(resolved.to, { zone: 'utc' }).diff(
        DateTime.fromISO(resolved.from, { zone: 'utc' }),
        'days',
      ).days;
      if (span > 62) {
        throw new AppException(
          422,
          'PRECONDITION_FAILED',
          `groupBy='day' report span (${Math.ceil(span)} days) exceeds 62 days`,
        );
      }
    }
  }

  // Stage 8 & 9: Optimizer + Risk annotation
  const plan = optimizeSteps(orderedSteps, ctx.uiContext.view);
  return {
    kind: 'ready',
    summary: output.summary,
    plan,
  };
}
