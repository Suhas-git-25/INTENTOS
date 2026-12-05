import {
  checkReportInvariants,
  effectiveView,
  type AnalyzeFailuresInput,
  type AnalyzeFailuresOutput,
  type PaymentEvent,
  type ReportOutput,
  type Transaction,
} from '@webintentos/shared';
import type { ActiveFilterState } from '../store/appStore.js';
import type { ActionVerify, ExecCtx } from './types.js';

function assertEffectiveView(
  action: string,
  args: Record<string, unknown>,
  ctx: ExecCtx,
): { ok: boolean; detail: string } | null {
  const expected = effectiveView({ action, args });
  if (expected === null) return null;
  const actual = ctx.getAppState().view;
  if (actual !== expected) {
    return { ok: false, detail: `Expected view '${expected}', got '${actual}'` };
  }
  return null;
}

export const navigateToVerify: ActionVerify<{ view: string }, { view: string }> = async (
  args,
  _result,
  ctx,
) => {
  const viewErr = assertEffectiveView('navigate_to', args, ctx);
  if (viewErr) return viewErr;
  return { ok: true, detail: `Active view is '${args.view}'` };
};

export const filterTransactionsVerify: ActionVerify<
  ActiveFilterState,
  { transactionIds: string[]; count: number }
> = async (args, result, ctx) => {
  const viewErr = assertEffectiveView('filter_transactions', args as Record<string, unknown>, ctx);
  if (viewErr) return viewErr;

  const state = ctx.getAppState();
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined) continue;
    const actualVal = state.filters[k as keyof ActiveFilterState];
    if (JSON.stringify(actualVal) !== JSON.stringify(v)) {
      return { ok: false, detail: `Store filter mismatch on '${k}'` };
    }
  }
  const tableIds = state.transactions.map((t) => t.id);
  if (
    tableIds.length !== result.transactionIds.length ||
    tableIds.some((id, idx) => id !== result.transactionIds[idx])
  ) {
    return { ok: false, detail: 'Table rows do not match returned transaction IDs' };
  }
  return { ok: true, detail: `Verified ${tableIds.length} filtered rows in table` };
};

export const openTransactionVerify: ActionVerify<{ id: string }, { transaction: Transaction }> = async (
  args,
  _result,
  ctx,
) => {
  const viewErr = assertEffectiveView('open_transaction', args, ctx);
  if (viewErr) return viewErr;
  const drawer = ctx.getAppState().drawer;
  if (!drawer.open || drawer.id !== args.id || drawer.transaction?.id !== args.id) {
    return { ok: false, detail: `Drawer is not showing transaction ${args.id}` };
  }
  return { ok: true, detail: `Drawer open with ${args.id}` };
};

export const getRelatedEventsVerify: ActionVerify<
  { transactionId: string },
  { events: PaymentEvent[] }
> = async (args, result, ctx) => {
  const viewErr = assertEffectiveView('get_related_events', args, ctx);
  if (viewErr) return viewErr;
  const drawer = ctx.getAppState().drawer;
  if (drawer.id !== args.transactionId || drawer.events.length !== result.events.length) {
    return {
      ok: false,
      detail: `Drawer events (${drawer.events.length}) !== returned (${result.events.length})`,
    };
  }
  return { ok: true, detail: `Rendered ${drawer.events.length} events for ${args.transactionId}` };
};

export const analyzeFailureCauseVerify: ActionVerify<
  AnalyzeFailuresInput,
  AnalyzeFailuresOutput
> = async (args, result, ctx) => {
  const viewErr = assertEffectiveView('analyze_failure_cause', args, ctx);
  if (viewErr) return viewErr;
  const state = ctx.getAppState();
  if (state.inlinePanel !== 'analysis' || state.analysis?.id !== result.id) {
    return { ok: false, detail: 'AnalysisCard is not active for the returned analysis id' };
  }
  const groupSum = result.groups.reduce((acc, g) => acc + g.count, 0);
  if (groupSum !== result.analyzedCount) {
    return { ok: false, detail: `Group count sum (${groupSum}) !== analyzedCount (${result.analyzedCount})` };
  }
  if (result.analyzedCount + result.skippedIds.length !== args.transactionIds.length) {
    return { ok: false, detail: 'analyzedCount + skippedIds.length !== input transactionIds length' };
  }
  return {
    ok: true,
    detail: `AnalysisCard active (topCause=${result.topCause}, analyzed=${result.analyzedCount})`,
  };
};

export const compareTransactionsVerify: ActionVerify<
  { ids: string[] },
  { rows: Transaction[] }
> = async (args, _result, ctx) => {
  const viewErr = assertEffectiveView('compare_transactions', args, ctx);
  if (viewErr) return viewErr;
  const state = ctx.getAppState();
  if (state.inlinePanel !== 'compare' || !state.compare) {
    return { ok: false, detail: 'CompareView is not active' };
  }
  const shownIds = new Set(state.compare.rows.map((r) => r.id));
  const missing = args.ids.filter((id) => !shownIds.has(id));
  if (missing.length > 0) {
    return { ok: false, detail: `CompareView missing IDs: ${missing.join(', ')}` };
  }
  return { ok: true, detail: `CompareView displays ${args.ids.length} transactions` };
};

export const generateReportVerify: ActionVerify<Record<string, unknown>, ReportOutput> = async (
  args,
  result,
  ctx,
) => {
  const viewErr = assertEffectiveView('generate_report', args, ctx);
  if (viewErr) return viewErr;
  const state = ctx.getAppState();
  if (state.report?.reportId !== result.reportId) {
    return { ok: false, detail: `ReportPanel does not show ${result.reportId}` };
  }
  const serverReport = await ctx.apiFetch<ReportOutput>(
    `/api/reports/${encodeURIComponent(result.reportId)}`,
  );
  if (serverReport.reportId !== result.reportId) {
    return { ok: false, detail: 'Server report mismatch' };
  }
  const inv = checkReportInvariants(serverReport);
  if (!inv.ok) return inv;
  return { ok: true, detail: `Report ${result.reportId} verified on server and panel` };
};

export const exportReportVerify: ActionVerify<
  { reportId: string; format: 'csv' | 'json' },
  { filename: string; bytes: number }
> = async (args, result) => {
  const expectedPrefix = `${args.reportId}.${args.format}`;
  if (result.bytes <= 0 || result.filename !== expectedPrefix) {
    return {
      ok: false,
      detail: `Expected non-empty file '${expectedPrefix}', got '${result.filename}' (${result.bytes}B)`,
    };
  }
  return { ok: true, detail: `Exported ${result.filename} (${result.bytes} bytes)` };
};

export const retryPaymentVerify: ActionVerify<
  { transactionId: string },
  { transactionId: string }
> = async (args, _result, ctx) => {
  const viewErr = assertEffectiveView('retry_payment', args, ctx);
  if (viewErr) return viewErr;
  const { transaction } = await ctx.apiFetch<{ transaction: Transaction }>(
    `/api/transactions/${encodeURIComponent(args.transactionId)}`,
  );
  if (transaction.status !== 'success' && transaction.status !== 'pending') {
    return {
      ok: false,
      detail: `Transaction ${args.transactionId} server status is '${transaction.status}' (expected success/pending)`,
    };
  }
  const rowInStore = ctx.getAppState().transactions.find((t) => t.id === args.transactionId);
  if (rowInStore && rowInStore.status !== transaction.status) {
    return { ok: false, detail: `Table row for ${args.transactionId} not refreshed` };
  }
  return { ok: true, detail: `Verified ${args.transactionId} status='${transaction.status}'` };
};

export const issueRefundVerify: ActionVerify<
  { transactionId: string },
  { refundId: string; amountPaise: number; status: string }
> = async (args, result, ctx) => {
  const viewErr = assertEffectiveView('issue_refund', args, ctx);
  if (viewErr) return viewErr;
  const { transaction } = await ctx.apiFetch<{ transaction: Transaction }>(
    `/api/transactions/${encodeURIComponent(args.transactionId)}`,
  );
  if (transaction.status !== 'refunded' && transaction.status !== 'partially_refunded') {
    return {
      ok: false,
      detail: `Transaction ${args.transactionId} status is '${transaction.status}' (expected refunded/partially_refunded)`,
    };
  }
  const { refunds } = await ctx.apiFetch<{ refunds: Array<{ id: string }> }>(
    `/api/transactions/${encodeURIComponent(args.transactionId)}/refunds`,
  );
  if (!refunds.some((r) => r.id === result.refundId)) {
    return { ok: false, detail: `Refund row ${result.refundId} missing on server` };
  }
  return {
    ok: true,
    detail: `Verified ${args.transactionId} status='${transaction.status}' and refund ${result.refundId}`,
  };
};
