import {
  effectiveView,
  getActionDef,
  type PlanStep,
  type ValidatedStep,
  type View,
} from '@webintentos/shared';
import { canonicalJson } from '../services/audit.js';

function remapStepReferences(
  steps: PlanStep[],
  fromId: string,
  toId: string | null,
): PlanStep[] {
  const rewriteVal = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(rewriteVal);
    if (val && typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      if (typeof obj.$ref === 'string' && obj.$ref.startsWith(`steps.${fromId}.`)) {
        if (toId === null) return val;
        return { $ref: obj.$ref.replace(`steps.${fromId}.`, `steps.${toId}.`) };
      }
      const next: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        next[k] = rewriteVal(v);
      }
      return next;
    }
    return val;
  };

  return steps.map((step) => {
    const nextDeps = step.dependsOn.flatMap((dep) => {
      if (dep !== fromId) return [dep];
      return toId === null || toId === step.id ? [] : [toId];
    });
    const uniqueDeps = Array.from(new Set(nextDeps));
    return {
      ...step,
      args: rewriteVal(step.args) as Record<string, unknown>,
      dependsOn: uniqueDeps,
    };
  });
}

function hasRefToStep(steps: PlanStep[], targetId: string): boolean {
  const check = (val: unknown): boolean => {
    if (Array.isArray(val)) return val.some(check);
    if (val && typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      if (typeof obj.$ref === 'string' && obj.$ref.startsWith(`steps.${targetId}.`)) {
        return true;
      }
      return Object.values(obj).some(check);
    }
    return false;
  };
  return steps.some((s) => check(s.args));
}

export function optimizeSteps(
  inputSteps: PlanStep[],
  currentView: View,
): { steps: ValidatedStep[]; manualClicksTotal: number } {
  let steps = inputSteps.map((s) => ({
    ...s,
    args: { ...s.args },
    dependsOn: [...s.dependsOn],
  }));

  // 1. Drop duplicate steps (same action + canonical args), remapping references to the kept step
  const seen = new Map<string, string>();
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const sig = `${step.action}:${canonicalJson(step.args)}`;
    const existingId = seen.get(sig);
    if (existingId) {
      steps.splice(i, 1);
      steps = remapStepReferences(steps, step.id, existingId);
      i--;
    } else {
      seen.set(sig, step.id);
    }
  }

  // 2. Merge consecutive filter_transactions steps (when the second has no conflicting refs to first)
  for (let i = 0; i < steps.length - 1; i++) {
    const curr = steps[i]!;
    const next = steps[i + 1]!;
    if (curr.action === 'filter_transactions' && next.action === 'filter_transactions') {
      const mergedArgs = { ...curr.args, ...next.args };
      const mergedDeps = Array.from(
        new Set([...curr.dependsOn, ...next.dependsOn.filter((d) => d !== curr.id)]),
      );
      steps[i + 1] = {
        ...next,
        args: mergedArgs,
        dependsOn: mergedDeps,
      };
      steps.splice(i, 1);
      steps = remapStepReferences(steps, curr.id, next.id);
      i--;
    }
  }

  // 3a. Collapse consecutive navigate_to steps into the last one
  for (let i = 0; i < steps.length - 1; i++) {
    const curr = steps[i]!;
    const next = steps[i + 1]!;
    if (curr.action === 'navigate_to' && next.action === 'navigate_to') {
      steps.splice(i, 1);
      steps = remapStepReferences(steps, curr.id, hasRefToStep(steps, curr.id) ? next.id : null);
      i--;
    }
  }

  // 3b. Apply effectiveView-based navigate_to pruning rules
  let simulatedView: View = currentView;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const stepView = effectiveView(step);

    if (step.action === 'navigate_to') {
      const hasLaterViewSetter = steps.slice(i + 1).some((later) => effectiveView(later) !== null);
      const alreadyAtTarget = stepView !== null && stepView === simulatedView;
      if ((hasLaterViewSetter || alreadyAtTarget) && !hasRefToStep(steps, step.id)) {
        steps.splice(i, 1);
        steps = remapStepReferences(steps, step.id, null);
        i--;
        continue;
      }
    }

    if (stepView !== null) {
      simulatedView = stepView;
    }
  }

  const validatedSteps: ValidatedStep[] = steps.map((step) => {
    const def = getActionDef(step.action)!;
    return {
      ...step,
      requiresConfirmation: def.risk === 'high',
      manualClicks: def.manualClicks,
      effectiveView: effectiveView(step),
    };
  });

  const manualClicksTotal = validatedSteps.reduce((acc, s) => acc + s.manualClicks, 0);
  return { steps: validatedSteps, manualClicksTotal };
}
