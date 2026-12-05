import { describe, expect, it } from 'vitest';
import {
  ACTION_NAMES,
  AnalyzeFailuresInputSchema,
  ReportInputSchema,
  assertReportInvariants,
  buildRegistryDigest,
  checkReportInvariants,
  effectiveView,
  resolveOutputPathExists,
  getActionDef,
  type ReportOutput,
} from '../src/index.js';

describe('shared reports, registry, and effectiveView', () => {
  it('rejects unknown keys, min > max, and invalid ranges on ReportInputSchema', () => {
    expect(
      ReportInputSchema.safeParse({
        period: 'today',
        groupBy: 'failure_code',
        extraField: true,
      }).success,
    ).toBe(false);

    expect(
      ReportInputSchema.safeParse({
        period: 'today',
        groupBy: 'merchant',
        filters: { minAmountPaise: 500000, maxAmountPaise: 100000 },
      }).success,
    ).toBe(false);

    expect(
      AnalyzeFailuresInputSchema.safeParse({ transactionIds: ['T-2001'], fromFilter: true }).success,
    ).toBe(false);
  });

  it('enforces assertReportInvariants', () => {
    const valid: ReportOutput = {
      reportId: 'R-1',
      title: 'Failed payments by failure code · Today',
      params: { period: 'today', groupBy: 'failure_code' },
      resolvedRange: {
        from: '2026-12-03T18:30:00.000Z',
        to: '2026-12-04T18:30:00.000Z',
        label: 'Today · 4 Dec (IST)',
        tz: 'Asia/Kolkata',
      },
      generatedAt: '2026-12-04T10:00:00.000Z',
      rows: [
        { key: 'GATEWAY_TIMEOUT', label: 'GATEWAY_TIMEOUT', count: 2, amountPaise: 100000, sharePct: 66.7 },
        { key: 'CARD_DECLINED', label: 'CARD_DECLINED', count: 1, amountPaise: 50000, sharePct: 33.3 },
      ],
      totals: { count: 3, amountPaise: 150000, groupCount: 2, excludedCount: 0 },
    };
    expect(() => assertReportInvariants(valid)).not.toThrow();

    const broken: ReportOutput = {
      ...valid,
      totals: { ...valid.totals, count: 99 },
    };
    expect(checkReportInvariants(broken).ok).toBe(false);
    expect(() => assertReportInvariants(broken)).toThrow(/Report invariant failed/);
  });

  it('computes effectiveView and validates registry digest and $ref output paths', () => {
    expect(ACTION_NAMES.length).toBe(10);
    expect(effectiveView({ action: 'navigate_to', args: { view: 'reports' } })).toBe('reports');
    expect(effectiveView({ action: 'filter_transactions', args: {} })).toBe('transactions');
    expect(effectiveView({ action: 'generate_report', args: {} })).toBe('reports');
    expect(effectiveView({ action: 'export_report', args: {} })).toBeNull();

    const digest = buildRegistryDigest();
    expect(digest).toContain('minAmountPaise');
    expect(digest).toContain('analyze_failure_cause');

    const filterDef = getActionDef('filter_transactions')!;
    expect(resolveOutputPathExists(filterDef.output, ['transactionIds'])).toBe(true);
    expect(resolveOutputPathExists(filterDef.output, ['nonExistent'])).toBe(false);
  });
});
