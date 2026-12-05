import { describe, expect, it } from 'vitest';
import { optimizeSteps } from '../src/planner/optimizer.js';

describe('optimizer navigate_to and effectiveView rules', () => {
  it('keeps a plan that is only navigate_to when target differs from currentView', () => {
    const res = optimizeSteps(
      [{ id: 's1', action: 'navigate_to', args: { view: 'reports' }, rationale: 'Go reports', dependsOn: [] }],
      'transactions',
    );
    expect(res.steps.map((s) => s.action)).toEqual(['navigate_to']);
    expect(res.steps[0]!.effectiveView).toBe('reports');
    expect(res.manualClicksTotal).toBe(1);
  });

  it('drops navigate_to when targeting the current view with no prior view change', () => {
    const res = optimizeSteps(
      [{ id: 's1', action: 'navigate_to', args: { view: 'transactions' }, rationale: 'Already here', dependsOn: [] }],
      'transactions',
    );
    expect(res.steps).toEqual([]);
    expect(res.manualClicksTotal).toBe(0);
  });

  it('collapses consecutive navigate_to steps into the last one', () => {
    const res = optimizeSteps(
      [
        { id: 's1', action: 'navigate_to', args: { view: 'reports' }, rationale: 'Go reports', dependsOn: [] },
        { id: 's2', action: 'navigate_to', args: { view: 'audit' }, rationale: 'Go audit', dependsOn: [] },
      ],
      'transactions',
    );
    expect(res.steps.length).toBe(1);
    expect(res.steps[0]!.args.view).toBe('audit');
  });

  it('drops navigate_to followed by a view-setting action, but keeps trailing navigate_to', () => {
    const dropped = optimizeSteps(
      [
        { id: 's1', action: 'navigate_to', args: { view: 'transactions' }, rationale: 'Open tab', dependsOn: [] },
        {
          id: 's2',
          action: 'filter_transactions',
          args: { status: 'failed', dateRange: 'today' },
          rationale: 'Filter',
          dependsOn: ['s1'],
        },
      ],
      'reports',
    );
    expect(dropped.steps.map((s) => s.action)).toEqual(['filter_transactions']);
    expect(dropped.steps[0]!.dependsOn).toEqual([]);

    const keptTrailing = optimizeSteps(
      [
        {
          id: 's1',
          action: 'filter_transactions',
          args: { status: 'failed', dateRange: 'today' },
          rationale: 'Filter',
          dependsOn: [],
        },
        { id: 's2', action: 'navigate_to', args: { view: 'audit' }, rationale: 'View audit', dependsOn: ['s1'] },
      ],
      'transactions',
    );
    expect(keptTrailing.steps.map((s) => s.action)).toEqual(['filter_transactions', 'navigate_to']);
  });

  it('drops duplicate steps and merges consecutive filter_transactions', () => {
    const res = optimizeSteps(
      [
        { id: 's1', action: 'filter_transactions', args: { status: 'failed' }, rationale: 'Filter status', dependsOn: [] },
        { id: 's2', action: 'filter_transactions', args: { dateRange: 'today' }, rationale: 'Filter today', dependsOn: ['s1'] },
        { id: 's3', action: 'open_transaction', args: { id: 'T-2001' }, rationale: 'Open 1', dependsOn: [] },
        { id: 's4', action: 'open_transaction', args: { id: 'T-2001' }, rationale: 'Open 2', dependsOn: [] },
      ],
      'transactions',
    );
    expect(res.steps.length).toBe(2);
    expect(res.steps[0]!.args).toEqual({ status: 'failed', dateRange: 'today' });
    expect(res.steps[1]!.id).toBe('s3');
  });
});
