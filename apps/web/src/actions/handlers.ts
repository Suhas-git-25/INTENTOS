import {
  AppException,
  effectiveView,
  type AnalyzeFailuresInput,
  type AnalyzeFailuresOutput,
  type PaymentEvent,
  type ReportInput,
  type ReportOutput,
  type Transaction,
} from '@webintentos/shared';
import { serializeFilters, type ActiveFilterState } from '../store/appStore.js';
import type { ActionHandler } from './types.js';

function applyEffectiveView(action: string, args: Record<string, unknown>, ctx: Parameters<ActionHandler>[1]): void {
  const target = effectiveView({ action, args });
  if (target !== null) {
    ctx.getAppState().setView(target);
  }
}

export const navigateToHandler: ActionHandler<{ view: 'transactions' | 'reports' | 'audit' }, { view: string }> = async (
  args,
  ctx,
) => {
  applyEffectiveView('navigate_to', args, ctx);
  await ctx.sleep(ctx.stepDelayMs);
  return { view: args.view };
};

export const filterTransactionsHandler: ActionHandler<
  ActiveFilterState,
  { transactionIds: string[]; count: number; totalAmount: number; resolvedRange: unknown }
> = async (args, ctx) => {
  applyEffectiveView('filter_transactions', args as Record<string, unknown>, ctx);
  const txns = await ctx.getAppState().applyFilters(args);
  await ctx.sleep(ctx.stepDelayMs);
  const totalAmount = txns.reduce((sum, t) => sum + t.amountPaise, 0);
  return {
    transactionIds: txns.map((t) => t.id),
    count: txns.length,
    totalAmount,
    resolvedRange: ctx.getAppState().resolvedRange,
  };
};

export const openTransactionHandler: ActionHandler<{ id: string }, { transaction: Transaction }> = async (
  args,
  ctx,
) => {
  applyEffectiveView('open_transaction', args, ctx);
  const transaction = await ctx.getAppState().openTransaction(args.id);
  await ctx.sleep(ctx.stepDelayMs);
  return { transaction };
};

export const getRelatedEventsHandler: ActionHandler<{ transactionId: string }, { events: PaymentEvent[] }> = async (
  args,
  ctx,
) => {
  applyEffectiveView('get_related_events', args, ctx);
  if (ctx.getAppState().drawer.id !== args.transactionId || !ctx.getAppState().drawer.open) {
    await ctx.getAppState().openTransaction(args.transactionId);
  }
  const events = await ctx.getAppState().loadRelatedEvents(args.transactionId);
  await ctx.sleep(ctx.stepDelayMs);
  return { events };
};

export const analyzeFailureCauseHandler: ActionHandler<AnalyzeFailuresInput, AnalyzeFailuresOutput> = async (
  args,
  ctx,
) => {
  applyEffectiveView('analyze_failure_cause', args, ctx);
  const result = await ctx.apiFetch<AnalyzeFailuresOutput>('/api/analysis/failures', {
    method: 'POST',
    body: JSON.stringify(args),
  });
  ctx.getAppState().setAnalysis(result);
  await ctx.sleep(ctx.stepDelayMs);
  return result;
};

export const compareTransactionsHandler: ActionHandler<
  { ids: string[] },
  { rows: Transaction[]; differingFields: string[] }
> = async (args, ctx) => {
  applyEffectiveView('compare_transactions', args, ctx);
  const rows = await Promise.all(
    args.ids.map(async (id) => {
      const res = await ctx.apiFetch<{ transaction: Transaction }>(
        `/api/transactions/${encodeURIComponent(id)}`,
      );
      return res.transaction;
    }),
  );
  const fields: Array<keyof Transaction> = [
    'merchantId',
    'amountPaise',
    'status',
    'failureCode',
    'gateway',
    'method',
    'attempts',
  ];
  const differingFields = fields.filter((field) => {
    const first = rows[0]?.[field];
    return rows.some((r) => r[field] !== first);
  });
  const result = { rows, differingFields };
  ctx.getAppState().setCompare(result);
  await ctx.sleep(ctx.stepDelayMs);
  return result;
};

export const generateReportHandler: ActionHandler<ReportInput, ReportOutput> = async (args, ctx) => {
  applyEffectiveView('generate_report', args as unknown as Record<string, unknown>, ctx);
  const idemKey = `${ctx.intentId}:${ctx.stepId}`;
  const report = await ctx.apiFetch<ReportOutput>('/api/reports', {
    method: 'POST',
    body: JSON.stringify(args),
    idempotencyKey: idemKey,
  });
  const filterSnap = serializeFilters({
    ...(args.filters ?? {}),
    dateRange: args.period,
  });
  ctx.getAppState().setReport({ ...report, filtersSnapshot: filterSnap });
  await ctx.sleep(ctx.stepDelayMs);
  return report;
};

export const exportReportHandler: ActionHandler<
  { reportId: string; format: 'csv' | 'json' },
  { filename: string; bytes: number }
> = async (args, ctx) => {
  // setsView is null: never changes active view
  const path = `/api/reports/${encodeURIComponent(args.reportId)}/export?format=${args.format}`;
  const filename = `${args.reportId}.${args.format}`;
  const res = await ctx.downloadUrl(path, filename);
  await ctx.sleep(ctx.stepDelayMs);
  return res;
};

export const retryPaymentHandler: ActionHandler<
  { transactionId: string },
  { transactionId: string; newStatus: string; attemptNo: number }
> = async (args, ctx) => {
  applyEffectiveView('retry_payment', args, ctx);
  const idemKey = `${ctx.intentId}:${ctx.stepId}`;
  const res = await ctx.apiFetch<{ transactionId: string; newStatus: string; attemptNo: number }>(
    `/api/transactions/${encodeURIComponent(args.transactionId)}/retry`,
    {
      method: 'POST',
      idempotencyKey: idemKey,
    },
  );
  // Refresh table and drawer state from server (important so verify() sees real server state, including on verify_fail chaos)
  await ctx.getAppState().applyFilters(ctx.getAppState().filters);
  if (ctx.getAppState().drawer.open && ctx.getAppState().drawer.id === args.transactionId) {
    await ctx.getAppState().openTransaction(args.transactionId);
    await ctx.getAppState().loadRelatedEvents(args.transactionId);
  }
  ctx.getAppState().flashTransaction(args.transactionId);
  await ctx.sleep(ctx.stepDelayMs);
  return res;
};

export const issueRefundHandler: ActionHandler<
  { transactionId: string; amountPaise?: number },
  { refundId: string; amountPaise: number; status: string }
> = async (args, ctx) => {
  applyEffectiveView('issue_refund', args, ctx);
  const { transaction } = await ctx.apiFetch<{ transaction: Transaction }>(
    `/api/transactions/${encodeURIComponent(args.transactionId)}`,
  );
  const alreadyRefunded = transaction.refundedPaise ?? 0;
  const remaining = Math.max(0, transaction.amountPaise - alreadyRefunded);
  const amountToRefund = args.amountPaise ?? remaining;

  if (ctx.requestConfirm) {
    const confirmed = await ctx.requestConfirm({
      transactionId: transaction.id,
      amountPaise: amountToRefund,
      merchantName: transaction.merchantName ?? transaction.merchantId,
    });
    if (!confirmed) {
      throw new AppException(499, 'USER_CANCELLED', 'Refund cancelled by user');
    }
  }

  const idemKey = `${ctx.intentId}:${ctx.stepId}`;
  const res = await ctx.apiFetch<{ refundId: string; amountPaise: number; status: string }>(
    `/api/transactions/${encodeURIComponent(args.transactionId)}/refund`,
    {
      method: 'POST',
      body: JSON.stringify(args.amountPaise !== undefined ? { amountPaise: args.amountPaise } : {}),
      idempotencyKey: idemKey,
    },
  );
  await ctx.getAppState().applyFilters(ctx.getAppState().filters);
  if (ctx.getAppState().drawer.open && ctx.getAppState().drawer.id === args.transactionId) {
    await ctx.getAppState().openTransaction(args.transactionId);
    await ctx.getAppState().loadRelatedEvents(args.transactionId);
  }
  ctx.getAppState().flashTransaction(args.transactionId);
  await ctx.sleep(ctx.stepDelayMs);
  return res;
};
