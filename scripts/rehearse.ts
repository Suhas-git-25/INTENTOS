import type { IntentResponse } from '@webintentos/shared';
import { loadConfig } from '../apps/server/src/config.js';
import { seedDatabase } from '../apps/server/src/db/seed.js';
import { buildServer } from '../apps/server/src/index.js';
import { ApiClientError, setApiFetchImpl } from '../apps/web/src/api/client.js';
import { executePlan } from '../apps/web/src/executor/executor.js';
import { useAppStore } from '../apps/web/src/store/appStore.js';
import { useExecutionStore } from '../apps/web/src/store/executionStore.js';
import { useSessionStore } from '../apps/web/src/store/sessionStore.js';

function createInjectedFetch(ctx: ReturnType<typeof buildServer>) {
  return async function injectedFetch<T>(
    path: string,
    options?: RequestInit & { idempotencyKey?: string },
  ): Promise<T> {
    const headers: Record<string, string> = {
      'x-user-id': useSessionStore.getState().user.id,
    };
    if (options?.idempotencyKey) headers['idempotency-key'] = options.idempotencyKey;
    if (options?.body !== undefined) headers['content-type'] = 'application/json';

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

function resetClientStores(role: 'analyst' | 'admin') {
  useSessionStore.setState({
    user: {
      id: role === 'admin' ? 'u_admin' : 'u_analyst',
      name: role === 'admin' ? 'Ravi Verma' : 'Priya Sharma',
      role,
    },
    role,
  });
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
}

async function runFourScenesOnce(demoMode: boolean): Promise<{ elapsedMs: number }> {
  const start = performance.now();
  const cfg = loadConfig({
    ...process.env,
    DEMO_MODE: demoMode ? 'true' : 'false',
    PLAN_CACHE: demoMode ? 'on' : 'off',
    DB_PATH: ':memory:',
    ENABLE_DEV_ENDPOINTS: 'true',
    LOG_LEVEL: 'silent',
  });
  const ctx = buildServer(cfg);
  const apiFetch = createInjectedFetch(ctx);
  setApiFetchImpl(apiFetch);

  const uiContext = {
    view: 'transactions' as const,
    filters: {},
    openTransactionId: null,
    recentSummaries: [],
  };

  try {
    seedDatabase(ctx.db, cfg.businessTz);
    ctx.clock.refreshAnchor();

    // Scene 1: Happy path (Analyst)
    resetClientStores('analyst');
    const res1 = await apiFetch<IntentResponse>('/api/intents', {
      method: 'POST',
      body: JSON.stringify({
        text: "Find why today's failed payments over ₹5,000 failed and prepare a report",
        uiContext,
      }),
    });
    if (res1.status !== 'ready' || !res1.plan) {
      throw new Error(`Scene 1 expected ready plan, got ${res1.status}`);
    }
    useExecutionStore.getState().setReadyPlan({
      intentId: res1.intentId,
      planVersion: res1.planVersion,
      summary: res1.summary,
      plan: res1.plan,
      awaitApproval: false,
    });
    await executePlan(res1.intentId, res1.planVersion, res1.plan, {
      apiFetch,
      stepDelayMs: 0,
      backoffMs: [1, 1],
      sleep: async () => {},
    });
    if (useExecutionStore.getState().status !== 'completed') {
      throw new Error(`Scene 1 failed with status=${useExecutionStore.getState().status}`);
    }

    // Scene 2 & 3: Permission denial (Analyst) -> run permitted part -> Admin refund with confirm
    resetClientStores('analyst');
    const res2 = await apiFetch<IntentResponse>('/api/intents', {
      method: 'POST',
      body: JSON.stringify({ text: 'Refund transaction T-1042', uiContext }),
    });
    if (res2.status !== 'denied' || !res2.alternative || res2.alternative.steps.length === 0) {
      throw new Error(`Scene 2 expected denied with alternative, got ${res2.status}`);
    }
    useExecutionStore.getState().setReadyPlan({
      intentId: res2.intentId,
      planVersion: res2.planVersion,
      summary: res2.summary,
      plan: res2.alternative,
      awaitApproval: false,
    });
    await executePlan(res2.intentId, res2.planVersion, res2.alternative, {
      apiFetch,
      stepDelayMs: 0,
      backoffMs: [1, 1],
      sleep: async () => {},
    });
    if (useExecutionStore.getState().status !== 'completed') {
      throw new Error(`Scene 2 permitted alternative failed`);
    }

    resetClientStores('admin');
    const res3 = await apiFetch<IntentResponse>('/api/intents', {
      method: 'POST',
      body: JSON.stringify({ text: 'Refund transaction T-1042', uiContext }),
    });
    if (res3.status !== 'ready' || !res3.plan) {
      throw new Error(`Scene 3 expected ready plan, got ${res3.status}`);
    }
    let confirmSeen = false;
    useExecutionStore.getState().setReadyPlan({
      intentId: res3.intentId,
      planVersion: res3.planVersion,
      summary: res3.summary,
      plan: res3.plan,
      awaitApproval: false,
    });
    await executePlan(res3.intentId, res3.planVersion, res3.plan, {
      apiFetch,
      stepDelayMs: 0,
      backoffMs: [1, 1],
      sleep: async () => {},
      requestConfirm: async () => {
        confirmSeen = true;
        return true;
      },
    });
    if (!confirmSeen || useExecutionStore.getState().status !== 'completed') {
      throw new Error(`Scene 3 refund failed (confirmSeen=${confirmSeen})`);
    }

    // Scene 4: Chaos gateway_timeout recovery on T-2001
    await apiFetch('/api/dev/chaos', {
      method: 'POST',
      body: JSON.stringify({ mode: 'gateway_timeout' }),
    });
    const res4 = await apiFetch<IntentResponse>('/api/intents', {
      method: 'POST',
      body: JSON.stringify({ text: 'Retry the failed payment T-2001', uiContext }),
    });
    if (res4.status !== 'ready' || !res4.plan) {
      throw new Error(`Scene 4 expected ready plan, got ${res4.status}`);
    }
    useExecutionStore.getState().setReadyPlan({
      intentId: res4.intentId,
      planVersion: res4.planVersion,
      summary: res4.summary,
      plan: res4.plan,
      awaitApproval: false,
    });
    await executePlan(res4.intentId, res4.planVersion, res4.plan, {
      apiFetch,
      stepDelayMs: 0,
      backoffMs: [1, 1],
      sleep: async () => {},
    });
    if (useExecutionStore.getState().status !== 'completed') {
      throw new Error(`Scene 4 retry recovery failed`);
    }

    // Scene 5: Clarification -> pick T-1043 -> confirm refund
    const res5a = await apiFetch<IntentResponse>('/api/intents', {
      method: 'POST',
      body: JSON.stringify({ text: 'Refund the Acme payment', uiContext }),
    });
    if (res5a.status !== 'needs_clarification' || !res5a.question) {
      throw new Error(`Scene 5 expected needs_clarification, got ${res5a.status}`);
    }
    const res5b = await apiFetch<IntentResponse>('/api/intents', {
      method: 'POST',
      body: JSON.stringify({
        intentId: res5a.intentId,
        clarification: { questionId: res5a.question.id, kind: 'option', value: 'T-1043' },
        uiContext,
      }),
    });
    if (res5b.status !== 'ready' || !res5b.plan) {
      throw new Error(`Scene 5 continuation expected ready plan, got ${res5b.status}`);
    }
    useExecutionStore.getState().setReadyPlan({
      intentId: res5b.intentId,
      planVersion: res5b.planVersion,
      summary: res5b.summary,
      plan: res5b.plan,
      awaitApproval: false,
    });
    await executePlan(res5b.intentId, res5b.planVersion, res5b.plan, {
      apiFetch,
      stepDelayMs: 0,
      backoffMs: [1, 1],
      sleep: async () => {},
      requestConfirm: async () => true,
    });
    if (useExecutionStore.getState().status !== 'completed') {
      throw new Error(`Scene 5 execution failed`);
    }

    // Scene 6: Audit hash chain integrity
    const auditCheck = ctx.audit.verifyChain();
    if (!auditCheck.ok) {
      throw new Error(`Audit chain broken at #${auditCheck.brokenAt}`);
    }

    return { elapsedMs: Math.round(performance.now() - start) };
  } finally {
    setApiFetchImpl(null);
    await ctx.app.close();
  }
}

async function main() {
  const demoRuns = 10;
  for (let i = 1; i <= demoRuns; i++) {
    const { elapsedMs } = await runFourScenesOnce(true);
    console.log(`[DEMO_MODE run ${i}/${demoRuns}] PASS (${elapsedMs}ms)`);
  }

  const baseCfg = loadConfig({ ...process.env, DEMO_MODE: 'true' });
  const hasLiveKey =
    Boolean(baseCfg.geminiApiKey) &&
    Boolean(baseCfg.geminiModel) &&
    baseCfg.geminiModel !== '<your-gemini-model>';

  if (hasLiveKey) {
    const liveRuns = 5;
    for (let i = 1; i <= liveRuns; i++) {
      const { elapsedMs } = await runFourScenesOnce(false);
      console.log(`[LIVE run ${i}/${liveRuns}] PASS (${elapsedMs}ms)`);
    }
  } else {
    console.log(
      'Live rehearsal skipped (GEMINI_API_KEY / GEMINI_MODEL unset). Note: 5 live runs are required whenever a key is present.',
    );
  }
}

main().catch((err) => {
  console.error('Rehearsal FAILED:', err);
  process.exit(1);
});
