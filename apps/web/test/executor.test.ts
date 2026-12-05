import type { IntentResponse, ValidatedPlan } from '@webintentos/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../server/src/config.js';
import { seedDatabase } from '../../server/src/db/seed.js';
import { buildServer } from '../../server/src/index.js';
import type { LlmProvider } from '../../server/src/llm/provider.js';
import { signAccessToken } from '../../server/src/services/auth.js';
import { ApiClientError, setApiFetchImpl } from '../src/api/client.js';
import { executePlan } from '../src/executor/executor.js';
import { useAppStore } from '../src/store/appStore.js';
import { useExecutionStore } from '../src/store/executionStore.js';
import { useSessionStore } from '../src/store/sessionStore.js';

function createServerApiFetch(ctx: ReturnType<typeof buildServer>) {
  return async function serverFetch<T>(
    path: string,
    options?: RequestInit & { idempotencyKey?: string },
  ): Promise<T> {
    const user = useSessionStore.getState().user;
    const nowEpochSec = Math.floor(Date.parse(ctx.clock.now()) / 1000);
    const token = signAccessToken(
      user,
      ctx.config.jwtSecret,
      nowEpochSec,
      ctx.config.accessTokenTtlSec,
    );
    const headers: Record<string, string> = {
      authorization: `Bearer ${token}`,
    };
    if (options?.idempotencyKey) {
      headers['idempotency-key'] = options.idempotencyKey;
    }
    if (options?.body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    const res = await ctx.app.inject({
      method: (options?.method ?? 'GET') as 'GET' | 'POST',
      url: path,
      headers,
      payload: options?.body ? JSON.parse(String(options.body)) : undefined,
    });
    const json = res.body ? JSON.parse(res.body) : null;
    if (res.statusCode >= 400) {
      throw new ApiClientError(res.statusCode, json);
    }
    return json as T;
  };
}

describe('client executor end-to-end with real Fastify server + Zustand store', () => {
  beforeEach(() => {
    useAppStore.setState({
      view: 'transactions',
      filters: {},
      resolvedRange: null,
      transactions: [],
      inlinePanel: null,
      analysis: null,
      compare: null,
      report: null,
      drawer: { open: false, id: null, transaction: null, events: [], loading: false },
    });
    useExecutionStore.getState().resetExecution();
    useSessionStore.setState({
      user: { id: 'u_analyst', name: 'Priya Sharma', role: 'analyst' },
      role: 'analyst',
    });
  });

  it('executes Scene 1 happy path end-to-end with every step verified and clicks saved', async () => {
    const cfg = loadConfig({ DEMO_MODE: 'true', DB_PATH: ':memory:' });
    const ctx = buildServer(cfg, null);
    const apiFetch = createServerApiFetch(ctx);
    setApiFetchImpl(apiFetch);
    try {
      seedDatabase(ctx.db, cfg.businessTz);
      ctx.clock.refreshAnchor();

      const intentRes = await apiFetch<IntentResponse>('/api/intents', {
        method: 'POST',
        body: JSON.stringify({
          text: "Find why today's failed payments over ₹5,000 failed and prepare a report",
          uiContext: { view: 'transactions', filters: {}, openTransactionId: null, recentSummaries: [] },
        }),
      });
      expect(intentRes.status).toBe('ready');

      useExecutionStore.getState().setReadyPlan({
        intentId: intentRes.intentId,
        planVersion: intentRes.planVersion,
        summary: intentRes.summary,
        plan: intentRes.plan!,
        awaitApproval: false,
      });

      await executePlan(intentRes.intentId, intentRes.planVersion, intentRes.plan!, {
        apiFetch,
        stepDelayMs: 0,
        backoffMs: [1, 1],
        sleep: async () => {},
      });

      const execState = useExecutionStore.getState();
      expect(execState.status).toBe('completed');
      expect(execState.steps.every((s) => s.status === 'verified')).toBe(true);
      expect(execState.clicksSaved).toBe(16); // 4 + 6 + 7 - 1
      expect(useAppStore.getState().view).toBe('reports');
      expect(useAppStore.getState().report?.reportId).toBeTruthy();
      expect(ctx.audit.verifyChain().ok).toBe(true);
    } finally {
      setApiFetchImpl(null);
      await ctx.app.close();
    }
  });

  it('recovers from gateway_timeout (2 retries) and verify_fail chaos modes', async () => {
    const cfg = loadConfig({
      DEMO_MODE: 'true',
      DB_PATH: ':memory:',
      ENABLE_DEV_ENDPOINTS: 'true',
    });
    const ctx = buildServer(cfg, null);
    const apiFetch = createServerApiFetch(ctx);
    setApiFetchImpl(apiFetch);
    try {
      seedDatabase(ctx.db, cfg.businessTz);
      ctx.clock.refreshAnchor();

      useSessionStore.setState({
        user: { id: 'u_admin', name: 'Ravi Verma', role: 'admin' },
        role: 'admin',
      });

      // 1. Chaos gateway_timeout on T-2001
      await apiFetch('/api/dev/chaos', {
        method: 'POST',
        body: JSON.stringify({ mode: 'gateway_timeout' }),
      });

      const intentRes = await apiFetch<IntentResponse>('/api/intents', {
        method: 'POST',
        body: JSON.stringify({
          text: 'Retry the failed payment T-2001',
          uiContext: { view: 'transactions', filters: {}, openTransactionId: null, recentSummaries: [] },
        }),
      });
      useExecutionStore.getState().setReadyPlan({
        intentId: intentRes.intentId,
        planVersion: intentRes.planVersion,
        summary: intentRes.summary,
        plan: intentRes.plan!,
        awaitApproval: false,
      });

      const sleepCalls: number[] = [];
      await executePlan(intentRes.intentId, intentRes.planVersion, intentRes.plan!, {
        apiFetch,
        stepDelayMs: 0,
        backoffMs: [500, 1000],
        sleep: async (ms) => {
          sleepCalls.push(ms);
        },
      });

      expect(useExecutionStore.getState().status).toBe('completed');
      expect(useExecutionStore.getState().steps[1]!.retryAttempt).toBe(2);
      expect(sleepCalls.filter((ms) => ms > 0)).toEqual([500, 1000]);

      // 2. Chaos verify_fail on another failed GATEWAY_TIMEOUT txn (T-2002)
      await apiFetch('/api/dev/chaos', {
        method: 'POST',
        body: JSON.stringify({ mode: 'verify_fail' }),
      });
      const vfPlan: ValidatedPlan = {
        manualClicksTotal: 4,
        steps: [
          {
            id: 's1',
            action: 'retry_payment',
            args: { transactionId: 'T-2002' },
            rationale: 'Retry T-2002',
            dependsOn: [],
            requiresConfirmation: false,
            manualClicks: 4,
            effectiveView: 'transactions',
          },
        ],
      };
      useExecutionStore.getState().setReadyPlan({
        intentId: 'int_vf',
        planVersion: 1,
        summary: 'Retry T-2002',
        plan: vfPlan,
        awaitApproval: false,
      });
      await executePlan('int_vf', 1, vfPlan, {
        apiFetch,
        stepDelayMs: 0,
        backoffMs: [1, 1],
        sleep: async () => {},
      });
      expect(useExecutionStore.getState().status).toBe('completed');
      expect(useExecutionStore.getState().steps[0]!.retryAttempt).toBe(1);
    } finally {
      setApiFetchImpl(null);
      await ctx.app.close();
    }
  });

  it('triggers single replan on precondition failure skipping completed steps, and handles cancel/confirm decline', async () => {
    const cfg = loadConfig({ DEMO_MODE: 'true', DB_PATH: ':memory:' });
    const mockReplanLlm: LlmProvider = {
      async generatePlanJson() {
        return {
          rawText: JSON.stringify({
            status: 'ready',
            summary: 'Fallback: get events for T-1042',
            steps: [
              {
                id: 's1',
                action: 'get_related_events',
                args: { transactionId: 'T-1042' },
                rationale: 'Inspect events instead of retry',
                dependsOn: [],
              },
            ],
          }),
          latencyMs: 5,
        };
      },
    };
    const ctx = buildServer(cfg, mockReplanLlm);
    const apiFetch = createServerApiFetch(ctx);
    setApiFetchImpl(apiFetch);
    try {
      seedDatabase(ctx.db, cfg.businessTz);
      ctx.clock.refreshAnchor();

      useSessionStore.setState({
        user: { id: 'u_admin', name: 'Ravi Verma', role: 'admin' },
        role: 'admin',
      });

      // Seed an intent row for replan
      const intentRes = await apiFetch<IntentResponse>('/api/intents', {
        method: 'POST',
        body: JSON.stringify({
          text: 'Retry the failed payment T-2001',
          uiContext: { view: 'transactions', filters: {}, openTransactionId: null, recentSummaries: [] },
        }),
      });

      // Force a plan where s1 opens T-1042 (succeeds) and s2 tries retry_payment on T-1042 (success txn -> precondition failure!)
      const badPlan: ValidatedPlan = {
        manualClicksTotal: 6,
        steps: [
          {
            id: 's1',
            action: 'open_transaction',
            args: { id: 'T-1042' },
            rationale: 'Open T-1042',
            dependsOn: [],
            requiresConfirmation: false,
            manualClicks: 2,
            effectiveView: 'transactions',
          },
          {
            id: 's2',
            action: 'retry_payment',
            args: { transactionId: 'T-1042' },
            rationale: 'Attempt retry on non-failed txn',
            dependsOn: ['s1'],
            requiresConfirmation: false,
            manualClicks: 4,
            effectiveView: 'transactions',
          },
        ],
      };

      useExecutionStore.getState().setReadyPlan({
        intentId: intentRes.intentId,
        planVersion: 1,
        summary: 'Replan test',
        plan: badPlan,
        awaitApproval: false,
      });

      await executePlan(intentRes.intentId, 1, badPlan, {
        apiFetch,
        stepDelayMs: 0,
        backoffMs: [1, 1],
        sleep: async () => {},
      });

      const steps = useExecutionStore.getState().steps;
      // s1 verified, s2 failed, s3 (offset after failed s2) verified
      expect(steps.map((s) => `${s.step.id}:${s.step.action}:${s.status}`)).toEqual([
        's1:open_transaction:verified',
        's2:retry_payment:failed',
        's3:get_related_events:verified',
      ]);
      expect(useExecutionStore.getState().planVersion).toBe(2);

      // Confirmation declined cancels plan and marks refund step skipped
      const refundPlan: ValidatedPlan = {
        manualClicksTotal: 6,
        steps: [
          {
            id: 's1',
            action: 'issue_refund',
            args: { transactionId: 'T-1042' },
            rationale: 'Refund T-1042',
            dependsOn: [],
            requiresConfirmation: true,
            manualClicks: 6,
            effectiveView: 'transactions',
          },
        ],
      };
      useExecutionStore.getState().setReadyPlan({
        intentId: intentRes.intentId,
        planVersion: 1,
        summary: 'Confirm decline test',
        plan: refundPlan,
        awaitApproval: false,
      });
      await executePlan(intentRes.intentId, 1, refundPlan, {
        apiFetch,
        stepDelayMs: 0,
        backoffMs: [1, 1],
        sleep: async () => {},
        requestConfirm: async () => false,
      });
      expect(useExecutionStore.getState().status).toBe('cancelled');
      expect(useExecutionStore.getState().steps[0]!.status).toBe('skipped');
    } finally {
      setApiFetchImpl(null);
      await ctx.app.close();
    }
  });
});
