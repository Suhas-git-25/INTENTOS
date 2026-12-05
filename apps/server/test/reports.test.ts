import { AppException, assertReportInvariants } from '@webintentos/shared';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import { createClockService } from '../src/services/clock.js';
import { generateReport } from '../src/services/reports.js';

describe('reports service', () => {
  it('generates deterministic reports with invariants, day TZ grouping, excludedCount, and idempotency', () => {
    const cfg = loadConfig({ DEMO_MODE: 'true', DB_PATH: ':memory:' });
    const db = openDatabase(':memory:');
    try {
      seedDatabase(db, cfg.businessTz);
      const clock = createClockService(db, cfg.businessTz);
      const user = { id: 'u_analyst', name: 'Priya', role: 'analyst' as const };

      for (const groupBy of ['failure_code', 'merchant', 'gateway', 'day'] as const) {
        const rep = generateReport(db, clock, cfg, user, {
          period: 'last_7d',
          groupBy,
        });
        assertReportInvariants(rep);
        if (groupBy === 'failure_code') {
          expect(rep.totals.excludedCount).toBeGreaterThan(0);
        }
      }

      // Deterministic across repeated runs and different process TZ
      const prevTz = process.env.TZ;
      try {
        process.env.TZ = 'UTC';
        const rUtc = generateReport(db, clock, cfg, user, { period: 'last_7d', groupBy: 'day' });
        process.env.TZ = 'America/New_York';
        const rNy = generateReport(db, clock, cfg, user, { period: 'last_7d', groupBy: 'day' });
        expect(rNy.rows).toEqual(rUtc.rows);
        expect(rNy.title).toBe(rUtc.title);
      } finally {
        if (prevTz === undefined) delete process.env.TZ;
        else process.env.TZ = prevTz;
      }

      // Idempotency key returns same reportId
      const r1 = generateReport(
        db,
        clock,
        cfg,
        user,
        { period: 'today', groupBy: 'failure_code', filters: { status: 'failed' } },
        'report:int1:s3',
      );
      const r2 = generateReport(
        db,
        clock,
        cfg,
        user,
        { period: 'today', groupBy: 'failure_code', filters: { status: 'failed' } },
        'report:int1:s3',
      );
      expect(r2.reportId).toBe(r1.reportId);

      // Day span > 62 rejected
      expect(() =>
        generateReport(db, clock, cfg, user, {
          period: { from: '2026-08-01', to: '2026-12-01' },
          groupBy: 'day',
        }),
      ).toThrowError(AppException);
    } finally {
      db.close();
    }
  });
});
