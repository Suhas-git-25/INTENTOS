import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildServer } from '../src/index.js';
import { canonicalJson, createAuditService } from '../src/services/audit.js';
import { createClockService } from '../src/services/clock.js';
import { authHeadersFor } from './helpers.js';

describe('audit hash chain', () => {
  it('canonicalizes object keys deterministically regardless of insertion order', () => {
    const a = canonicalJson({ b: 2, a: { z: true, y: [1, { d: 4, c: 3 }] } });
    const b = canonicalJson({ a: { y: [1, { c: 3, d: 4 }], z: true }, b: 2 });
    expect(a).toBe(b);
  });

  it('appends hash-chained events with plan_version and detects tampering at exact seq', () => {
    const db = openDatabase(':memory:');
    try {
      seedDatabase(db, 'Asia/Kolkata');
      const clock = createClockService(db, 'Asia/Kolkata');
      const audit = createAuditService(db, clock);

      const e1 = audit.append({
        intentId: 'int_1',
        planVersion: 1,
        actor: 'u_analyst',
        role: 'analyst',
        type: 'intent',
        payload: { text: 'Find failed payments', z: 1, a: 2 },
      });
      const e2 = audit.append({
        intentId: 'int_1',
        planVersion: 2,
        actor: 'u_analyst',
        role: 'analyst',
        type: 'plan',
        payload: { steps: ['s1', 's2'] },
      });
      const e3 = audit.append({
        intentId: 'int_1',
        planVersion: 2,
        actor: 'u_analyst',
        role: 'analyst',
        type: 'completion',
        payload: { ok: true },
      });

      expect(e1.seq).toBe(1);
      expect(e2.prevHash).toBe(e1.hash);
      expect(e3.prevHash).toBe(e2.hash);
      expect(e2.planVersion).toBe(2);
      expect(audit.verifyChain()).toEqual({ ok: true, total: 3 });

      // Tamper with seq 2 payload
      db.prepare("UPDATE audit_events SET payload_json = '{\"steps\":[\"tampered\"]}' WHERE seq = 2").run();
      expect(audit.verifyChain()).toEqual({ ok: false, total: 3, brokenAt: 2 });
    } finally {
      db.close();
    }
  });

  it('supports GET /api/audit/export and tamper endpoint when ENABLE_DEV_ENDPOINTS=true', async () => {
    const cfg = loadConfig({
      DEMO_MODE: 'true',
      DB_PATH: ':memory:',
      ENABLE_DEV_ENDPOINTS: 'true',
    });
    const ctx = buildServer(cfg, null);
    try {
      seedDatabase(ctx.db, cfg.businessTz);
      ctx.clock.refreshAnchor();

      ctx.audit.append({
        intentId: 'int_export',
        planVersion: 1,
        actor: 'u_analyst',
        role: 'analyst',
        type: 'intent',
        payload: { text: 'test' },
      });

      const exp = await ctx.app.inject({
        method: 'GET',
        url: '/api/audit/export?intentId=int_export',
        headers: authHeadersFor(ctx, 'u_analyst'),
      });
      expect(exp.statusCode).toBe(200);
      expect(exp.headers['content-disposition']).toContain('audit-int_export.json');
      const body = exp.json();
      expect(body.verify.ok).toBe(true);
      expect(body.events.length).toBe(1);

      await ctx.app.inject({
        method: 'POST',
        url: '/api/dev/tamper/1',
        headers: authHeadersFor(ctx, 'u_analyst'),
      });

      const broken = await ctx.app.inject({
        method: 'GET',
        url: '/api/audit/verify',
        headers: authHeadersFor(ctx, 'u_analyst'),
      });
      expect(broken.json()).toEqual({ ok: false, total: 1, brokenAt: 1 });
    } finally {
      await ctx.app.close();
    }
  });
});
