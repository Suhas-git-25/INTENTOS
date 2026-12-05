import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildServer } from '../src/index.js';
import { authHeadersFor } from './helpers.js';

describe('payments retry, refund, idempotency, and chaos', () => {
  it('enforces RBAC 403 for analyst, idempotency on refund/retry, and chaos modes', async () => {
    const cfg = loadConfig({
      DEMO_MODE: 'true',
      DB_PATH: ':memory:',
      ENABLE_DEV_ENDPOINTS: 'true',
    });
    const ctx = buildServer(cfg);
    try {
      seedDatabase(ctx.db, cfg.businessTz);
      ctx.clock.refreshAnchor();

      // Analyst cannot retry or refund (VAL-05)
      const analystRetry = await ctx.app.inject({
        method: 'POST',
        url: '/api/transactions/T-2001/retry',
        headers: authHeadersFor(ctx, 'u_analyst', { 'idempotency-key': 'k1' }),
      });
      expect(analystRetry.statusCode).toBe(403);

      // Admin refund double-submit with same Idempotency-Key -> single refund row
      const r1 = await ctx.app.inject({
        method: 'POST',
        url: '/api/transactions/T-1042/refund',
        headers: authHeadersFor(ctx, 'u_admin', { 'idempotency-key': 'idem-ref-1' }),
        payload: {},
      });
      const r2 = await ctx.app.inject({
        method: 'POST',
        url: '/api/transactions/T-1042/refund',
        headers: authHeadersFor(ctx, 'u_admin', { 'idempotency-key': 'idem-ref-1' }),
        payload: {},
      });
      expect(r1.statusCode).toBe(200);
      expect(r2.statusCode).toBe(200);
      expect(r2.json().refundId).toBe(r1.json().refundId);

      const refundRows = ctx.db
        .prepare("SELECT * FROM refunds WHERE transaction_id = 'T-1042'")
        .all();
      expect(refundRows.length).toBe(1);

      // Retry non-retryable failed txn (INSUFFICIENT_FUNDS) -> 422
      const insTxn = ctx.db
        .prepare("SELECT id FROM transactions WHERE failure_code = 'INSUFFICIENT_FUNDS' LIMIT 1")
        .get() as { id: string };
      const badRetry = await ctx.app.inject({
        method: 'POST',
        url: `/api/transactions/${insTxn.id}/retry`,
        headers: authHeadersFor(ctx, 'u_admin', { 'idempotency-key': 'bad-retry' }),
      });
      expect(badRetry.statusCode).toBe(422);

      // Chaos verify_fail: first call returns 200 without updating DB or writing idempotency_keys; second succeeds
      await ctx.app.inject({
        method: 'POST',
        url: '/api/dev/chaos',
        headers: authHeadersFor(ctx, 'u_admin'),
        payload: { mode: 'verify_fail' },
      });
      const vf1 = await ctx.app.inject({
        method: 'POST',
        url: '/api/transactions/T-2001/retry',
        headers: authHeadersFor(ctx, 'u_admin', { 'idempotency-key': 'retry-2001' }),
      });
      expect(vf1.statusCode).toBe(200);
      const afterVf1 = ctx.db
        .prepare("SELECT status FROM transactions WHERE id = 'T-2001'")
        .get() as { status: string };
      expect(afterVf1.status).toBe('failed');

      const vf2 = await ctx.app.inject({
        method: 'POST',
        url: '/api/transactions/T-2001/retry',
        headers: authHeadersFor(ctx, 'u_admin', { 'idempotency-key': 'retry-2001' }),
      });
      expect(vf2.statusCode).toBe(200);
      const afterVf2 = ctx.db
        .prepare("SELECT status FROM transactions WHERE id = 'T-2001'")
        .get() as { status: string };
      expect(afterVf2.status).toBe('success');
    } finally {
      await ctx.app.close();
    }
  });
});
