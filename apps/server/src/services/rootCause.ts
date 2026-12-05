import {
  AnalyzeFailuresInputSchema,
  AppException,
  type AnalyzeFailuresInput,
  type AnalyzeFailuresOutput,
  type FailureCauseGroup,
  type FailureCode,
  type TransactionStatus,
} from '@webintentos/shared';
import { randomUUID } from 'node:crypto';
import type { Db } from '../db/client.js';

interface TxnRow {
  id: string;
  status: TransactionStatus;
  failure_code: FailureCode | null;
  gateway: string;
  created_at: string;
}

const CAUSE_RECOMMENDATIONS: Record<string, string> = {
  'Gateway incident': 'Retry after incident clears; admin can retry affected payments.',
  'Issuer/bank downtime': 'Retry later once bank rail stabilizes.',
  'Customer funds': 'No retry action; notify customer to fund account.',
  'Issuer decline': 'Ask customer to try another card or payment method.',
  'Authentication failure': 'Check 3DS flow and ask customer to re-authenticate.',
  'Risk rule block': 'Send to manual risk review before retrying.',
  Unknown: 'Inspect gateway events for details.',
};

const THIRTY_MIN_MS = 30 * 60 * 1000;

export function analyzeFailures(db: Db, rawInput: AnalyzeFailuresInput): AnalyzeFailuresOutput {
  const parsed = AnalyzeFailuresInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppException(400, 'VALIDATION_ERROR', 'Invalid failure analysis input', false, {
      issues: parsed.error.issues,
    });
  }

  const uniqueIds = Array.from(new Set(parsed.data.transactionIds));
  const placeholders = uniqueIds.map(() => '?').join(', ');
  const rows = db
    .prepare(`SELECT id, status, failure_code, gateway, created_at FROM transactions WHERE id IN (${placeholders})`)
    .all(...uniqueIds) as TxnRow[];

  const byId = new Map(rows.map((r) => [r.id, r]));
  const missingIds = uniqueIds.filter((id) => !byId.has(id));
  if (missingIds.length > 0) {
    throw new AppException(
      400,
      'VALIDATION_ERROR',
      `Unknown transaction IDs: ${missingIds.join(', ')}`,
      false,
      { missingIds },
    );
  }

  const skippedIds: string[] = [];
  const failedRows: TxnRow[] = [];
  for (const id of uniqueIds) {
    const row = byId.get(id)!;
    if (row.status === 'failed') {
      failedRows.push(row);
    } else {
      skippedIds.push(id);
    }
  }

  if (failedRows.length === 0) {
    throw new AppException(
      422,
      'NO_FAILED_TRANSACTIONS',
      'None of the selected transactions have status=failed.',
      false,
      { skippedIds },
    );
  }

  // Load all GATEWAY_TIMEOUT failed txns to evaluate 30-minute gateway cluster rule
  const gatewayTimeouts = db
    .prepare(
      `SELECT id, gateway, created_at FROM transactions
       WHERE status = 'failed' AND failure_code = 'GATEWAY_TIMEOUT'`,
    )
    .all() as Array<{ id: string; gateway: string; created_at: string }>;

  const timeoutsByGateway = new Map<string, Array<{ id: string; ms: number }>>();
  for (const row of gatewayTimeouts) {
    const arr = timeoutsByGateway.get(row.gateway) ?? [];
    arr.push({ id: row.id, ms: Date.parse(row.created_at) });
    timeoutsByGateway.set(row.gateway, arr);
  }

  const grouped = new Map<string, string[]>();
  for (const row of failedRows) {
    let cause = 'Unknown';
    switch (row.failure_code) {
      case 'GATEWAY_TIMEOUT': {
        const rowMs = Date.parse(row.created_at);
        const peers = timeoutsByGateway.get(row.gateway) ?? [];
        const otherCount = peers.filter(
          (p) => p.id !== row.id && Math.abs(p.ms - rowMs) <= THIRTY_MIN_MS,
        ).length;
        cause = otherCount >= 5 ? 'Gateway incident' : 'Unknown';
        break;
      }
      case 'BANK_DOWNTIME':
        cause = 'Issuer/bank downtime';
        break;
      case 'INSUFFICIENT_FUNDS':
        cause = 'Customer funds';
        break;
      case 'CARD_DECLINED':
        cause = 'Issuer decline';
        break;
      case '3DS_FAILED':
        cause = 'Authentication failure';
        break;
      case 'RISK_BLOCKED':
        cause = 'Risk rule block';
        break;
      default:
        cause = 'Unknown';
    }
    const list = grouped.get(cause) ?? [];
    list.push(row.id);
    grouped.set(cause, list);
  }

  const analyzedCount = failedRows.length;
  const groups: FailureCauseGroup[] = Array.from(grouped.entries())
    .map(([cause, ids]) => ({
      cause,
      count: ids.length,
      share: Math.round((ids.length / analyzedCount) * 1000) / 10,
      evidenceTxnIds: ids.slice(0, 5),
      recommendedAction: CAUSE_RECOMMENDATIONS[cause] ?? CAUSE_RECOMMENDATIONS.Unknown!,
    }))
    .sort((a, b) => b.count - a.count || a.cause.localeCompare(b.cause));

  return {
    id: `anl_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
    groups,
    topCause: groups[0]!.cause,
    analyzedCount,
    skippedIds,
  };
}
