import { resolveRange } from '@webintentos/shared';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import { createClockService } from '../src/services/clock.js';

describe('seedDatabase', () => {
  it('places all hero records inside resolveRange("today") and never in the future relative to clock.now()', () => {
    // Test both morning (09:00 IST -> anchored to 15:00 IST) and afternoon (16:15 IST -> real now)
    const testTimes = [
      new Date('2026-12-04T03:30:00.000Z'), // 09:00 IST
      new Date('2026-12-04T10:45:00.000Z'), // 16:15 IST
    ];

    for (const realNow of testTimes) {
      const db = openDatabase(':memory:');
      try {
        const seedRes = seedDatabase(db, 'Asia/Kolkata', realNow);
        expect(seedRes.transactionCount).toBeGreaterThanOrEqual(600);

        const statuses = db
          .prepare('SELECT DISTINCT status FROM transactions')
          .all() as Array<{ status: string }>;
        expect(statuses.map((s) => s.status).sort()).toEqual([
          'failed',
          'partially_refunded',
          'pending',
          'refunded',
          'success',
        ]);

        const failureCodes = db
          .prepare('SELECT DISTINCT failure_code FROM transactions WHERE failure_code IS NOT NULL')
          .all() as Array<{ failure_code: string }>;
        expect(failureCodes.length).toBe(6);

        const merchants = db
          .prepare('SELECT DISTINCT merchant_id FROM transactions')
          .all() as Array<{ merchant_id: string }>;
        expect(merchants.length).toBe(8);

        const refundCount = db.prepare('SELECT COUNT(*) AS c FROM refunds').get() as { c: number };
        expect(refundCount.c).toBeGreaterThan(20);

        const clock = createClockService(db, 'Asia/Kolkata');
        const nowIso = clock.now();
        const todayRange = resolveRange('today', nowIso, 'Asia/Kolkata');

        const heroIds = ['T-1042', 'T-1043', 'T-1050', 'T-2001'];
        for (const id of heroIds) {
          const row = db
            .prepare('SELECT id, created_at FROM transactions WHERE id = ?')
            .get(id) as { id: string; created_at: string } | undefined;
          expect(row).toBeDefined();
          expect(row!.created_at >= todayRange.from).toBe(true);
          expect(row!.created_at < todayRange.to).toBe(true);
          expect(row!.created_at <= nowIso).toBe(true);
        }

        const clusterRows = db
          .prepare(
            `SELECT id, amount_paise, created_at FROM transactions
             WHERE gateway = 'PAYGATE-A' AND failure_code = 'GATEWAY_TIMEOUT'
               AND created_at >= ? AND created_at < ?`,
          )
          .all(todayRange.from, todayRange.to) as Array<{
          id: string;
          amount_paise: number;
          created_at: string;
        }>;
        expect(clusterRows.length).toBe(14);
        const over5k = clusterRows.filter((r) => r.amount_paise > 500_000);
        expect(over5k.length).toBeGreaterThanOrEqual(8);
        for (const r of clusterRows) {
          expect(r.created_at <= nowIso).toBe(true);
        }
      } finally {
        db.close();
      }
    }
  });
});
