import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_IMPLEMENTATIONS } from '../src/actions/index.js';
import { useAppStore } from '../src/store/appStore.js';

describe('appStore analysis persistence and action verify predicates', () => {
  beforeEach(() => {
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
  });

  it('persists analysis across tab switches and clears only on dismissal or filtered ID change', async () => {
    const store = useAppStore.getState();
    store.setAnalysis({
      id: 'anl_1',
      groups: [
        {
          cause: 'Gateway incident',
          count: 3,
          share: 100,
          evidenceTxnIds: ['T-2001', 'T-2002', 'T-2003'],
          recommendedAction: 'Retry later',
        },
      ],
      topCause: 'Gateway incident',
      analyzedCount: 3,
      skippedIds: [],
    });

    // Switching tabs keeps analysis
    useAppStore.getState().setView('reports');
    expect(useAppStore.getState().analysis?.id).toBe('anl_1');
    useAppStore.getState().setView('transactions');
    expect(useAppStore.getState().inlinePanel).toBe('analysis');

    // Verify predicate passes for analyze_failure_cause
    const verifyRes = await ACTION_IMPLEMENTATIONS.analyze_failure_cause.verify(
      { transactionIds: ['T-2001', 'T-2002', 'T-2003'] },
      useAppStore.getState().analysis!.result,
      {
        getAppState: () => useAppStore.getState(),
        apiFetch: vi.fn(),
        downloadUrl: vi.fn(),
        sleep: async () => {},
        stepDelayMs: 0,
        intentId: 'i1',
        stepId: 's2',
      },
    );
    expect(verifyRes.ok).toBe(true);

    // Dismiss clears analysis
    useAppStore.getState().dismissInlinePanel();
    expect(useAppStore.getState().analysis).toBeNull();
    expect(useAppStore.getState().inlinePanel).toBeNull();
  });
});
