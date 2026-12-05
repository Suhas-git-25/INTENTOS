import {
  getActionDef,
  type AuditEvent,
  type IntentResponse,
  type Transaction,
  type UiContext,
  type ValidatedPlan,
  type ValidatedStep,
} from '@webintentos/shared';
import {
  ACTION_IMPLEMENTATIONS,
  EXEC_STEP_DELAY_MS,
  browserDownloadUrl,
  type ConfirmRefundPrompt,
  type ExecCtx,
} from '../actions/index.js';
import { apiFetch } from '../api/client.js';
import { useAppStore } from '../store/appStore.js';
import { useExecutionStore } from '../store/executionStore.js';
import { resolveRefs } from './resolveRefs.js';
import {
  buildPartialSummary,
  classifyError,
  derivePlanTerminalStatus,
} from './stepMachine.js';

export interface ExecutorDeps {
  apiFetch: typeof apiFetch;
  downloadUrl: (path: string, filename: string) => Promise<{ filename: string; bytes: number }>;
  sleep: (ms: number) => Promise<void>;
  stepDelayMs: number;
  backoffMs: [number, number];
  requestConfirm: (prompt: ConfirmRefundPrompt) => Promise<boolean>;
}

const defaultDeps = (): ExecutorDeps => ({
  apiFetch,
  downloadUrl: browserDownloadUrl,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  stepDelayMs: EXEC_STEP_DELAY_MS,
  backoffMs: [500, 1000],
  requestConfirm: (prompt) => useExecutionStore.getState().openConfirmModal(prompt),
});

function summarizeResult(action: string, result: unknown): string {
  if (!result || typeof result !== 'object') return 'done';
  const r = result as Record<string, unknown>;
  switch (action) {
    case 'navigate_to':
      return `Switched to ${String(r.view)}`;
    case 'filter_transactions':
      return `Matched ${String(r.count)} transactions`;
    case 'open_transaction': {
      const txn = r.transaction as { id?: string; status?: string } | undefined;
      return `Opened ${txn?.id ?? ''} (${txn?.status ?? ''})`;
    }
    case 'get_related_events':
      return `Loaded ${Array.isArray(r.events) ? r.events.length : 0} events`;
    case 'analyze_failure_cause':
      return `Top cause: ${String(r.topCause)} (${String(r.analyzedCount)} analyzed)`;
    case 'compare_transactions':
      return `Compared ${Array.isArray(r.rows) ? r.rows.length : 0} rows`;
    case 'generate_report':
      return `Created report ${String(r.reportId)}`;
    case 'export_report':
      return `Exported ${String(r.filename)} (${String(r.bytes)}B)`;
    case 'retry_payment':
      return `Retried ${String(r.transactionId)} -> ${String(r.newStatus)} (attempt ${String(r.attemptNo)})`;
    case 'issue_refund':
      return `Refund ${String(r.refundId)} (${String(r.status)})`;
    default:
      return 'completed';
  }
}

async function emitAudit(
  deps: ExecutorDeps,
  intentId: string,
  planVersion: number,
  type:
    | 'step_start'
    | 'step_result'
    | 'verification'
    | 'failure'
    | 'recovery'
    | 'completion',
  payload: Record<string, unknown>,
): Promise<number | undefined> {
  try {
    const res = await deps.apiFetch<{ event: AuditEvent }>('/api/audit', {
      method: 'POST',
      body: JSON.stringify({ intentId, planVersion, type, payload }),
    });
    return res.event.seq;
  } catch {
    return undefined;
  }
}

export function getCurrentUiContext(): UiContext {
  const app = useAppStore.getState();
  const hist = useExecutionStore.getState().history;
  return {
    view: app.view,
    filters: app.filters as Record<string, unknown>,
    openTransactionId: app.drawer.open ? app.drawer.id : null,
    recentSummaries: hist.slice(0, 3).map((h) => h.text),
  };
}

export async function executePlan(
  intentId: string,
  initialPlanVersion: number,
  initialPlan: ValidatedPlan,
  depsOverride?: Partial<ExecutorDeps>,
): Promise<void> {
  const deps: ExecutorDeps = { ...defaultDeps(), ...depsOverride };
  const execStore = useExecutionStore.getState();

  const resultsByStepId: Record<string, unknown> = {};
  let currentPlanVersion = initialPlanVersion;
  let replansUsed = 0;

  const queue: ValidatedStep[] = [...initialPlan.steps];

  while (queue.length > 0) {
    if (useExecutionStore.getState().cancelRequested) {
      execStore.skipRemainingSteps('Cancelled by user');
      break;
    }

    const step = queue.shift()!;
    const impl = ACTION_IMPLEMENTATIONS[step.action as keyof typeof ACTION_IMPLEMENTATIONS];
    const def = getActionDef(step.action);

    if (!impl || !def) {
      execStore.dispatchStep(step.id, {
        type: 'FAIL',
        error: { errorClass: 'validation', code: 'UNKNOWN_ACTION', message: `Unknown action ${step.action}` },
      });
      execStore.skipRemainingSteps('Dependency failed');
      break;
    }

    // Skip if a dependency did not verify
    const depFailed = step.dependsOn.some((depId) => {
      const st = useExecutionStore.getState().steps.find((s) => s.step.id === depId);
      return !st || st.status !== 'verified';
    });
    if (depFailed) {
      execStore.dispatchStep(step.id, { type: 'SKIP', reason: 'Skipped because dependency failed' });
      continue;
    }

    execStore.dispatchStep(step.id, { type: 'START' });
    const startSeq = await emitAudit(deps, intentId, currentPlanVersion, 'step_start', {
      stepId: step.id,
      action: step.action,
      args: step.args,
    });
    if (startSeq !== undefined) {
      execStore.setStepAuditSeq(step.id, startSeq);
    }

    let resolvedArgs: Record<string, unknown>;
    try {
      resolvedArgs = resolveRefs(step.args, resultsByStepId);
    } catch (err) {
      const classified = classifyError(err);
      execStore.dispatchStep(step.id, { type: 'FAIL', error: classified });
      await emitAudit(deps, intentId, currentPlanVersion, 'failure', {
        stepId: step.id,
        ...classified,
      });
      execStore.skipRemainingSteps('Reference resolution failed');
      break;
    }

    // High-risk confirmation pause (every issue_refund)
    if (step.requiresConfirmation) {
      execStore.dispatchStep(step.id, { type: 'AWAIT_CONFIRM' });
      let prompt: ConfirmRefundPrompt = {
        transactionId: String(resolvedArgs.transactionId ?? ''),
        amountPaise: typeof resolvedArgs.amountPaise === 'number' ? resolvedArgs.amountPaise : 0,
        merchantName: 'Merchant',
      };
      try {
        const { transaction } = await deps.apiFetch<{ transaction: Transaction }>(
          `/api/transactions/${encodeURIComponent(prompt.transactionId)}`,
        );
        const remaining = Math.max(0, transaction.amountPaise - (transaction.refundedPaise ?? 0));
        prompt = {
          transactionId: transaction.id,
          amountPaise:
            typeof resolvedArgs.amountPaise === 'number' ? resolvedArgs.amountPaise : remaining,
          merchantName: transaction.merchantName ?? transaction.merchantId,
        };
      } catch {
        // Fallback to raw prompt if prefetch fails
      }

      const confirmed = await deps.requestConfirm(prompt);
      if (!confirmed) {
        execStore.dispatchStep(step.id, { type: 'SKIP', reason: 'Cancelled during confirmation' });
        execStore.requestCancel();
        execStore.skipRemainingSteps('Cancelled by user');
        try {
          await deps.apiFetch(`/api/intents/${encodeURIComponent(intentId)}/cancel`, {
            method: 'POST',
          });
        } catch {
          // ignore
        }
        break;
      }
      execStore.dispatchStep(step.id, { type: 'RESUME_CONFIRMED' });
    }

    const ctx: ExecCtx = {
      getAppState: () => useAppStore.getState(),
      apiFetch: deps.apiFetch,
      downloadUrl: deps.downloadUrl,
      sleep: deps.sleep,
      stepDelayMs: deps.stepDelayMs,
      intentId,
      stepId: step.id,
      // Confirmation already handled by executor state machine above
      requestConfirm: undefined,
    };

    const startedAt = performance.now();
    let stepResult: unknown;
    let verifyPassed = false;
    let verifyDetail = '';
    let terminalStepError: { errorClass: ReturnType<typeof classifyError>['errorClass']; code: string; message: string } | null = null;
    let transientRetries = 0;
    let verifyRetries = 0;

    while (true) {
      if (useExecutionStore.getState().cancelRequested) {
        execStore.dispatchStep(step.id, { type: 'SKIP', reason: 'Cancelled by user' });
        break;
      }

      try {
        stepResult = await impl.handler(resolvedArgs, ctx);
        await emitAudit(deps, intentId, currentPlanVersion, 'step_result', {
          stepId: step.id,
          action: step.action,
          ok: true,
          summary: summarizeResult(step.action, stepResult),
        });

        execStore.dispatchStep(step.id, { type: 'START_VERIFY' });
        const vRes = await impl.verify(resolvedArgs, stepResult, ctx);
        await emitAudit(deps, intentId, currentPlanVersion, 'verification', {
          stepId: step.id,
          ok: vRes.ok,
          detail: vRes.detail,
        });

        if (vRes.ok) {
          verifyPassed = true;
          verifyDetail = vRes.detail;
          break;
        }

        // Verification failure counts as failure (VER-02)
        const vErr = {
          errorClass: 'verification' as const,
          code: 'VERIFY_FAILED',
          message: vRes.detail,
        };
        await emitAudit(deps, intentId, currentPlanVersion, 'failure', {
          stepId: step.id,
          ...vErr,
        });

        if (def.idempotent && verifyRetries < 1) {
          verifyRetries++;
          execStore.dispatchStep(step.id, { type: 'RETRY', attempt: verifyRetries });
          await emitAudit(deps, intentId, currentPlanVersion, 'recovery', {
            stepId: step.id,
            strategy: 'verify_retry',
            attempt: verifyRetries,
          });
          await deps.sleep(deps.backoffMs[0]);
          execStore.dispatchStep(step.id, { type: 'START' });
          continue;
        }

        terminalStepError = vErr;
        break;
      } catch (err) {
        const classified = classifyError(err);
        await emitAudit(deps, intentId, currentPlanVersion, 'failure', {
          stepId: step.id,
          ...classified,
        });

        if (classified.errorClass === 'transient' && transientRetries < 2) {
          transientRetries++;
          execStore.dispatchStep(step.id, { type: 'RETRY', attempt: transientRetries });
          await emitAudit(deps, intentId, currentPlanVersion, 'recovery', {
            stepId: step.id,
            strategy: 'transient_retry',
            attempt: transientRetries,
          });
          const waitMs = deps.backoffMs[transientRetries - 1] ?? 1000;
          await deps.sleep(waitMs);
          execStore.dispatchStep(step.id, { type: 'START' });
          continue;
        }

        terminalStepError = classified;
        break;
      }
    }

    if (useExecutionStore.getState().cancelRequested) {
      execStore.skipRemainingSteps('Cancelled by user');
      break;
    }

    const durationMs = Math.round(performance.now() - startedAt);
    if (verifyPassed) {
      const summary = summarizeResult(step.action, stepResult);
      resultsByStepId[step.id] = stepResult;
      execStore.dispatchStep(step.id, {
        type: 'VERIFY_PASS',
        detail: verifyDetail,
        result: stepResult,
        resultSummary: summary,
        durationMs,
      });
      continue;
    }

    const finalErr = terminalStepError ?? {
      errorClass: 'fatal' as const,
      code: 'UNKNOWN',
      message: 'Step failed',
    };

    // Single replan for non-transient / exhausted failures (FAI-02)
    if (
      replansUsed < 1 &&
      finalErr.errorClass !== 'permission' &&
      finalErr.errorClass !== 'cancelled'
    ) {
      replansUsed++;
      execStore.dispatchStep(step.id, { type: 'REPLAN' });
      try {
        const completed = useExecutionStore
          .getState()
          .steps.filter((s) => s.status === 'verified')
          .map((s) => ({
            id: s.step.id,
            action: s.step.action,
            resultSummary: s.resultSummary ?? 'completed',
          }));

        const replanRes = await deps.apiFetch<IntentResponse>(
          `/api/intents/${encodeURIComponent(intentId)}/replan`,
          {
            method: 'POST',
            body: JSON.stringify({
              failedStepId: step.id,
              error: finalErr,
              completed,
              uiContext: getCurrentUiContext(),
            }),
          },
        );

        execStore.dispatchStep(step.id, { type: 'FAIL', error: finalErr, durationMs });

        if (replanRes.status === 'ready' && replanRes.plan) {
          currentPlanVersion = replanRes.planVersion;
          execStore.appendReplannedSteps(replanRes.planVersion, replanRes.plan);
          queue.length = 0;
          queue.push(...replanRes.plan.steps);
          continue;
        }

        if (replanRes.status === 'needs_clarification' && replanRes.question) {
          execStore.setClarificationNeeded({
            intentId,
            planVersion: replanRes.planVersion,
            summary: replanRes.summary,
            question: replanRes.question,
          });
          return;
        }
      } catch {
        // Fall through to terminal failure
      }
    }

    execStore.dispatchStep(step.id, { type: 'FAIL', error: finalErr, durationMs });
    execStore.skipRemainingSteps(`Stopped after ${step.id} failed`);
    break;
  }

  const finalSteps = useExecutionStore.getState().steps;
  const cancelled = useExecutionStore.getState().cancelRequested;
  const terminalStatus = derivePlanTerminalStatus(finalSteps, cancelled);
  const partialSummary =
    terminalStatus === 'completed' ? null : buildPartialSummary(finalSteps);

  const verifiedClicks = finalSteps
    .filter((s) => s.status === 'verified')
    .reduce((sum, s) => sum + s.step.manualClicks, 0);
  const clicksSaved =
    terminalStatus === 'completed' ? Math.max(0, verifiedClicks - 1) : null;

  await emitAudit(deps, intentId, currentPlanVersion, 'completion', {
    status: terminalStatus,
    verifiedSteps: finalSteps.filter((s) => s.status === 'verified').length,
    totalSteps: finalSteps.length,
    clicksSaved,
  });

  execStore.finishExecution(terminalStatus, partialSummary, clicksSaved);
}
