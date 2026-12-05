import { AppException } from '@webintentos/shared';
import { describe, expect, it } from 'vitest';
import { resolveRefs } from '../src/executor/resolveRefs.js';

describe('resolveRefs', () => {
  it('resolves nested $ref paths and array indexes from prior step results', () => {
    const resolved = resolveRefs(
      {
        transactionIds: { $ref: 'steps.s1.result.transactionIds' },
        firstId: { $ref: 'steps.s1.result.transactionIds[0]' },
        nested: { id: { $ref: 'steps.s2.result.reportId' } },
      },
      {
        s1: { transactionIds: ['T-2001', 'T-2002'], count: 2 },
        s2: { reportId: 'R-123' },
      },
    );

    expect(resolved).toEqual({
      transactionIds: ['T-2001', 'T-2002'],
      firstId: 'T-2001',
      nested: { id: 'R-123' },
    });
  });

  it('throws validation AppException when referenced step or path is missing', () => {
    expect(() =>
      resolveRefs({ transactionIds: { $ref: 'steps.s9.result.transactionIds' } }, {}),
    ).toThrowError(AppException);

    expect(() =>
      resolveRefs({ transactionIds: { $ref: 'steps.s1.result.missing' } }, { s1: {} }),
    ).toThrowError(AppException);
  });
});
