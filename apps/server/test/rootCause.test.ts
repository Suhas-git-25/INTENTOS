import { AppException } from '@webintentos/shared';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import { analyzeFailures } from '../src/services/rootCause.js';

describe('rootCause service', () => {
  it('classifies seeded PAYGATE-A cluster as Gateway incident and handles mixed/unknown/empty inputs', () => {
    const db = openDatabase(':memory:');
    try {
      seedDatabase(db, 'Asia/Kolkata');

      // Mixed failed + success IDs (T-1042 is success)
      const res = analyzeFailures(db, {
        transactionIds: ['T-2001', 'T-2002', 'T-2003', 'T-1042'],
      });
      expect(res.topCause).toBe('Gateway incident');
      expect(res.analyzedCount).toBe(3);
      expect(res.skippedIds).toEqual(['T-1042']);
      expect(res.groups[0]!.cause).toBe('Gateway incident');
      expect(res.groups[0]!.count).toBe(3);

      // Unknown IDs rejected with validation error
      expect(() =>
        analyzeFailures(db, { transactionIds: ['T-2001', 'T-DOES-NOT-EXIST'] }),
      ).toThrowError(AppException);

      // Non-failed only -> NO_FAILED_TRANSACTIONS
      try {
        analyzeFailures(db, { transactionIds: ['T-1042', 'T-1043'] });
        expect.fail('Expected NO_FAILED_TRANSACTIONS');
      } catch (err) {
        expect(err).toBeInstanceOf(AppException);
        expect((err as AppException).appError.code).toBe('NO_FAILED_TRANSACTIONS');
        expect((err as AppException).statusCode).toBe(422);
      }
    } finally {
      db.close();
    }
  });
});
