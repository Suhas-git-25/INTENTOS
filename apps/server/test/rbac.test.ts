import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildServer } from '../src/index.js';
import { requirePermission } from '../src/services/rbac.js';
import { authHeadersFor } from './helpers.js';

describe('server RBAC, transactions, and audit endpoints', () => {
  it('enforces permissions, resolves today range, and logs audit events', async () => {
    const cfg = loadConfig({ DEMO_MODE: 'true', DB_PATH: ':memory:' });
    const ctx = buildServer(cfg);
    try {
      seedDatabase(ctx.db, cfg.businessTz);
      ctx.clock.refreshAnchor();

      const meRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/me',
        headers: authHeadersFor(ctx, 'u_analyst'),
      });
      expect(meRes.statusCode).toBe(200);
      expect(meRes.json().user.role).toBe('analyst');

      expect(() =>
        requirePermission({ id: 'u_analyst', name: 'Priya', role: 'analyst' }, 'write_payment'),
      ).toThrow(/lacks permission/);

      const txRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/transactions?status=failed&dateRange=today&minAmountPaise=500000',
        headers: authHeadersFor(ctx, 'u_analyst'),
      });
      expect(txRes.statusCode).toBe(200);
      const txBody = txRes.json();
      expect(txBody.resolvedRange.tz).toBe('Asia/Kolkata');
      expect(txBody.transactions.length).toBeGreaterThanOrEqual(8);

      const postAudit = await ctx.app.inject({
        method: 'POST',
        url: '/api/audit',
        headers: authHeadersFor(ctx, 'u_analyst'),
        payload: {
          intentId: 'int_test',
          planVersion: 1,
          type: 'step_start',
          payload: { stepId: 's1' },
        },
      });
      expect(postAudit.statusCode).toBe(201);

      const verifyRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/audit/verify',
        headers: authHeadersFor(ctx, 'u_analyst'),
      });
      expect(verifyRes.statusCode).toBe(200);
      expect(verifyRes.json()).toEqual({ ok: true, total: 1 });
    } finally {
      await ctx.app.close();
    }
  });
});
