import { type UiContext } from '@webintentos/shared';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildServer } from '../src/index.js';
import type { LlmProvider } from '../src/llm/provider.js';
import { clarificationCacheKey, initialCacheKey } from '../src/planner/cache.js';
import { authHeadersFor } from './helpers.js';

const UI_CTX: UiContext = {
  view: 'transactions',
  filters: {},
  openTransactionId: null,
  recentSummaries: [],
};

describe('intents clarification lifecycle, CAS, TTL, and cache keys', () => {
  it('produces distinct, stable cache keys by role and answer, ignoring intentId/uiContext', () => {
    const kAnalyst = initialCacheKey('Refund the Acme payment', 'analyst');
    const kAdmin = initialCacheKey('Refund the Acme payment', 'admin');
    expect(kAnalyst).not.toBe(kAdmin);
    expect(initialCacheKey('  refund the   ACME payment!! ', 'admin')).toBe(kAdmin);

    const c1 = clarificationCacheKey('Refund the Acme payment', 'admin', 'T-1043');
    const c2 = clarificationCacheKey('Refund the Acme payment', 'admin', 'T-1050');
    expect(c1).not.toBe(c2);
  });

  it('runs the 4 scripted demo intents offline in DEMO_MODE=true and resumes clarification on same intentId', async () => {
    const cfg = loadConfig({ DEMO_MODE: 'true', DB_PATH: ':memory:' });
    const ctx = buildServer(cfg, null);
    try {
      seedDatabase(ctx.db, cfg.businessTz);
      ctx.clock.refreshAnchor();

      // Intent A (analyst)
      const resA = await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_analyst'),
        payload: {
          text: "Find why today's failed payments over ₹5,000 failed and prepare a report",
          uiContext: UI_CTX,
        },
      });
      expect(resA.statusCode).toBe(200);
      expect(resA.json().status).toBe('ready');
      expect(resA.json().plan.steps.length).toBe(3);

      // Intent B (analyst -> denied with alternative)
      const resB = await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_analyst'),
        payload: { text: 'Refund transaction T-1042', uiContext: UI_CTX },
      });
      expect(resB.statusCode).toBe(200);
      expect(resB.json().status).toBe('denied');
      expect(resB.json().alternative.steps.map((s: { action: string }) => s.action)).toEqual([
        'open_transaction',
      ]);

      // Intent C (admin -> ready)
      const resC = await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: { text: 'Retry the failed payment T-2001', uiContext: UI_CTX },
      });
      expect(resC.statusCode).toBe(200);
      expect(resC.json().status).toBe('ready');

      // Intent D (admin -> needs_clarification -> resume T-1043 on same intentId)
      const resD1 = await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: { text: 'Refund the Acme payment', uiContext: UI_CTX },
      });
      expect(resD1.statusCode).toBe(200);
      const bodyD1 = resD1.json();
      expect(bodyD1.status).toBe('needs_clarification');
      expect(bodyD1.question.options.map((o: { value: string }) => o.value)).toEqual([
        'T-1042',
        'T-1043',
        'T-1050',
      ]);

      // GET /api/intents/:id restores pending question
      const restored = await ctx.app.inject({
        method: 'GET',
        url: `/api/intents/${bodyD1.intentId}`,
        headers: authHeadersFor(ctx, 'u_admin'),
      });
      expect(restored.statusCode).toBe(200);
      expect(restored.json().question.id).toBe(bodyD1.question.id);

      // Stale questionId rejected with 409 STALE_QUESTION
      const stale = await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: {
          intentId: bodyD1.intentId,
          clarification: { questionId: 'q_wrong', kind: 'option', value: 'T-1043' },
          uiContext: UI_CTX,
        },
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().code).toBe('STALE_QUESTION');

      // Option not in stored options rejected with 422
      const badOpt = await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: {
          intentId: bodyD1.intentId,
          clarification: { questionId: bodyD1.question.id, kind: 'option', value: 'T-2001' },
          uiContext: UI_CTX,
        },
      });
      expect(badOpt.statusCode).toBe(422);

      // Double submit yields one plan and one 409
      const [cont1, cont2] = await Promise.all([
        ctx.app.inject({
          method: 'POST',
          url: '/api/intents',
          headers: authHeadersFor(ctx, 'u_admin'),
          payload: {
            intentId: bodyD1.intentId,
            clarification: { questionId: bodyD1.question.id, kind: 'option', value: 'T-1043' },
            uiContext: UI_CTX,
          },
        }),
        ctx.app.inject({
          method: 'POST',
          url: '/api/intents',
          headers: authHeadersFor(ctx, 'u_admin'),
          payload: {
            intentId: bodyD1.intentId,
            clarification: { questionId: bodyD1.question.id, kind: 'option', value: 'T-1043' },
            uiContext: UI_CTX,
          },
        }),
      ]);
      const statuses = [cont1.statusCode, cont2.statusCode].sort();
      expect(statuses).toEqual([200, 409]);
      const winner = cont1.statusCode === 200 ? cont1.json() : cont2.json();
      expect(winner.intentId).toBe(bodyD1.intentId);
      expect(winner.planVersion).toBe(2);
      expect(winner.status).toBe('ready');
      expect(winner.plan.steps[1].requiresConfirmation).toBe(true);
    } finally {
      await ctx.app.close();
    }
  });

  it('handles expiry, supersede, cancel, round limit, and cache bypass when candidates change', async () => {
    const cfg = loadConfig({ DEMO_MODE: 'true', DB_PATH: ':memory:', CLARIFY_TTL_MS: '600000' });
    let llmCalls = 0;
    const mockLlm: LlmProvider = {
      async generatePlanJson() {
        llmCalls++;
        return {
          rawText: JSON.stringify({
            status: 'needs_clarification',
            summary: 'Still ambiguous',
            steps: [],
            question: { text: 'Which one?', options: [{ label: 'T-1042', value: 'T-1042' }] },
          }),
          latencyMs: 5,
        };
      },
    };
    const ctx = buildServer(cfg, mockLlm);
    try {
      seedDatabase(ctx.db, cfg.businessTz);
      ctx.clock.refreshAnchor();

      // 1. Create pending clarification and expire it
      const r1 = await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: { text: 'Refund the Acme payment', uiContext: UI_CTX },
      });
      const id1 = r1.json().intentId as string;
      const q1 = r1.json().question.id as string;

      // Force expires_at in the past
      ctx.db
        .prepare("UPDATE intents SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?")
        .run(id1);
      const expiredRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: {
          intentId: id1,
          clarification: { questionId: q1, kind: 'option', value: 'T-1042' },
          uiContext: UI_CTX,
        },
      });
      expect(expiredRes.statusCode).toBe(410);
      expect(expiredRes.json().code).toBe('INTENT_EXPIRED');

      // 2. Supersede when starting a new intent while one is awaiting_clarification
      const r2 = await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: { text: 'Refund the Acme payment', uiContext: UI_CTX },
      });
      const id2 = r2.json().intentId as string;
      await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: { text: 'Retry the failed payment T-2001', uiContext: UI_CTX },
      });
      const supersededRow = ctx.db.prepare('SELECT status FROM intents WHERE id = ?').get(id2) as {
        status: string;
      };
      expect(supersededRow.status).toBe('cancelled');

      // 3. Round limit (max 2 rounds -> unsupported clarification_limit) via free text
      const r3 = await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: { text: 'Refund the Acme payment', uiContext: UI_CTX },
      });
      const id3 = r3.json().intentId as string;
      const q3Round1 = r3.json().question.id as string;

      const contRound2 = await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: {
          intentId: id3,
          clarification: { questionId: q3Round1, kind: 'free_text', value: 'the morning one' },
          uiContext: UI_CTX,
        },
      });
      expect(contRound2.statusCode).toBe(200);
      expect(contRound2.json().status).toBe('needs_clarification');
      expect(contRound2.json().question.round).toBe(2);

      const contRound3 = await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: {
          intentId: id3,
          clarification: {
            questionId: contRound2.json().question.id,
            kind: 'free_text',
            value: 'still unclear',
          },
          uiContext: UI_CTX,
        },
      });
      expect(contRound3.statusCode).toBe(200);
      expect(contRound3.json().status).toBe('unsupported');
      expect(contRound3.json().unsupportedReason).toBe('clarification_limit');

      // 4. Cancel endpoint
      const r4 = await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: { text: 'Refund the Acme payment', uiContext: UI_CTX },
      });
      const cancelRes = await ctx.app.inject({
        method: 'POST',
        url: `/api/intents/${r4.json().intentId}/cancel`,
        headers: authHeadersFor(ctx, 'u_admin'),
      });
      expect(cancelRes.statusCode).toBe(200);
      expect(cancelRes.json().status).toBe('cancelled');

      // 5. Cache bypass when Acme hero candidates removed
      const callsBefore = llmCalls;
      ctx.db.prepare("DELETE FROM payment_events WHERE transaction_id = 'T-1050'").run();
      ctx.db.prepare("DELETE FROM transactions WHERE id = 'T-1050'").run();
      await ctx.app.inject({
        method: 'POST',
        url: '/api/intents',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: { text: 'Refund the Acme payment', uiContext: UI_CTX },
      });
      expect(llmCalls).toBe(callsBefore + 1);
    } finally {
      await ctx.app.close();
    }
  });
});
