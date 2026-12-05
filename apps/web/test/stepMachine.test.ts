import { AppException, type ValidatedStep } from '@webintentos/shared';
import { describe, expect, it } from 'vitest';
import {
  buildPartialSummary,
  classifyError,
  createInitialStepState,
  derivePlanTerminalStatus,
  transitionStep,
} from '../src/executor/stepMachine.js';

const SAMPLE_STEP: ValidatedStep = {
  id: 's1',
  action: 'retry_payment',
  args: { transactionId: 'T-2001' },
  rationale: 'Retry',
  dependsOn: [],
  requiresConfirmation: false,
  manualClicks: 4,
  effectiveView: 'transactions',
};

describe('stepMachine pure transitions and error classification', () => {
  it('transitions cleanly through retry -> verify -> verified and skip/fail paths', () => {
    let s = createInitialStepState(SAMPLE_STEP);
    expect(s.status).toBe('pending');

    s = transitionStep(s, { type: 'START' });
    expect(s.status).toBe('running');

    s = transitionStep(s, { type: 'RETRY', attempt: 1 });
    expect(s.status).toBe('retrying');
    expect(s.retryAttempt).toBe(1);

    s = transitionStep(s, { type: 'START' });
    s = transitionStep(s, { type: 'START_VERIFY' });
    expect(s.status).toBe('verifying');

    s = transitionStep(s, {
      type: 'VERIFY_PASS',
      detail: 'Verified success',
      result: { newStatus: 'success' },
      resultSummary: 'Retried T-2001',
      durationMs: 42,
    });
    expect(s.status).toBe('verified');

    const s2 = transitionStep(createInitialStepState({ ...SAMPLE_STEP, id: 's2' }), {
      type: 'SKIP',
      reason: 'Cancelled',
    });
    expect(s2.status).toBe('skipped');

    expect(derivePlanTerminalStatus([s, s2], false)).toBe('partial');
    expect(derivePlanTerminalStatus([s], false)).toBe('completed');
    expect(derivePlanTerminalStatus([s, s2], true)).toBe('cancelled');

    const partial = buildPartialSummary([s, s2]);
    expect(partial.done.length).toBe(1);
    expect(partial.notDone.length).toBe(1);
  });

  it('classifies transient, permission, precondition, and validation errors', () => {
    expect(classifyError(new AppException(503, 'GATEWAY_TIMEOUT', 'timeout', true)).errorClass).toBe(
      'transient',
    );
    expect(classifyError(new AppException(403, 'FORBIDDEN', 'denied', false)).errorClass).toBe(
      'permission',
    );
    expect(
      classifyError(new AppException(422, 'NO_FAILED_TRANSACTIONS', 'none', false)).errorClass,
    ).toBe('precondition');
    expect(classifyError(new AppException(400, 'VALIDATION_ERROR', 'bad', false)).errorClass).toBe(
      'validation',
    );
  });
});
