import { AppException, type ValidatedStep } from '@webintentos/shared';

export type StepStatus =
  | 'pending'
  | 'running'
  | 'awaiting_confirm'
  | 'verifying'
  | 'retrying'
  | 'replanning'
  | 'verified'
  | 'failed'
  | 'skipped';

export type PlanExecutionStatus =
  | 'idle'
  | 'planning'
  | 'awaiting_clarification'
  | 'awaiting_approval'
  | 'running'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'denied'
  | 'cancelled'
  | 'expired'
  | 'unsupported';

export type ErrorClass =
  | 'transient'
  | 'precondition'
  | 'permission'
  | 'validation'
  | 'verification'
  | 'cancelled'
  | 'fatal';

export interface ExecutionStepState {
  step: ValidatedStep;
  status: StepStatus;
  retryAttempt: number;
  durationMs?: number;
  result?: unknown;
  resultSummary?: string;
  verifyDetail?: string;
  error?: { errorClass: ErrorClass; code: string; message: string };
  auditSeq?: number;
}

export type StepEvent =
  | { type: 'START' }
  | { type: 'AWAIT_CONFIRM' }
  | { type: 'RESUME_CONFIRMED' }
  | { type: 'START_VERIFY' }
  | { type: 'RETRY'; attempt: number }
  | { type: 'REPLAN' }
  | { type: 'VERIFY_PASS'; detail: string; result: unknown; resultSummary: string; durationMs: number }
  | { type: 'FAIL'; error: { errorClass: ErrorClass; code: string; message: string }; durationMs?: number }
  | { type: 'SKIP'; reason?: string };

export function createInitialStepState(step: ValidatedStep): ExecutionStepState {
  return {
    step,
    status: 'pending',
    retryAttempt: 0,
  };
}

export function transitionStep(
  current: ExecutionStepState,
  event: StepEvent,
): ExecutionStepState {
  switch (event.type) {
    case 'START':
      if (current.status !== 'pending' && current.status !== 'retrying') return current;
      return { ...current, status: 'running', error: undefined };
    case 'AWAIT_CONFIRM':
      if (current.status !== 'running') return current;
      return { ...current, status: 'awaiting_confirm' };
    case 'RESUME_CONFIRMED':
      if (current.status !== 'awaiting_confirm') return current;
      return { ...current, status: 'running' };
    case 'START_VERIFY':
      if (current.status !== 'running') return current;
      return { ...current, status: 'verifying' };
    case 'RETRY':
      return { ...current, status: 'retrying', retryAttempt: event.attempt };
    case 'REPLAN':
      return { ...current, status: 'replanning' };
    case 'VERIFY_PASS':
      return {
        ...current,
        status: 'verified',
        verifyDetail: event.detail,
        result: event.result,
        resultSummary: event.resultSummary,
        durationMs: event.durationMs,
        error: undefined,
      };
    case 'FAIL':
      return {
        ...current,
        status: 'failed',
        error: event.error,
        durationMs: event.durationMs ?? current.durationMs,
      };
    case 'SKIP':
      if (current.status === 'verified' || current.status === 'failed') return current;
      return {
        ...current,
        status: 'skipped',
        verifyDetail: event.reason ?? current.verifyDetail,
      };
  }
}

export function classifyError(err: unknown): {
  errorClass: ErrorClass;
  code: string;
  message: string;
} {
  if (err instanceof AppException) {
    const code = err.appError.code;
    const status = err.statusCode;
    if (code === 'USER_CANCELLED') {
      return { errorClass: 'cancelled', code, message: err.message };
    }
    if (err.appError.retryable || code === 'GATEWAY_TIMEOUT' || status === 503 || status === 504) {
      return { errorClass: 'transient', code, message: err.message };
    }
    if (status === 403 || code === 'FORBIDDEN') {
      return { errorClass: 'permission', code, message: err.message };
    }
    if (code === 'PRECONDITION_FAILED' || code === 'NO_FAILED_TRANSACTIONS') {
      return { errorClass: 'precondition', code, message: err.message };
    }
    if (status === 400 || status === 422 || code === 'VALIDATION_ERROR') {
      return { errorClass: 'validation', code, message: err.message };
    }
    return { errorClass: 'fatal', code, message: err.message };
  }
  const msg = err instanceof Error ? err.message : String(err);
  return { errorClass: 'fatal', code: 'INTERNAL_ERROR', message: msg };
}

export function derivePlanTerminalStatus(
  steps: ExecutionStepState[],
  cancelled: boolean,
): 'completed' | 'partial' | 'failed' | 'cancelled' {
  if (cancelled) return 'cancelled';
  const verifiedCount = steps.filter((s) => s.status === 'verified').length;
  if (verifiedCount === steps.length && steps.length > 0) return 'completed';
  if (verifiedCount > 0) return 'partial';
  return 'failed';
}

export interface PartialSummary {
  done: string[];
  notDone: Array<{ stepId: string; action: string; reason: string }>;
}

export function buildPartialSummary(steps: ExecutionStepState[]): PartialSummary {
  const done = steps
    .filter((s) => s.status === 'verified')
    .map((s) => `${s.step.id} (${s.step.action}): ${s.resultSummary ?? 'completed'}`);

  const notDone = steps
    .filter((s) => s.status !== 'verified')
    .map((s) => ({
      stepId: s.step.id,
      action: s.step.action,
      reason: s.error?.message ?? s.verifyDetail ?? s.status,
    }));

  return { done, notDone };
}
