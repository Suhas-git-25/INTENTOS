import {
  AppException,
  ReportInputSchema,
  ReportOutputSchema,
  assertReportInvariants,
  resolveRange,
  toBusinessDateKey,
  type ReportInput,
  type ReportOutput,
  type ReportRow,
  type User,
} from '@webintentos/shared';
import { DateTime } from 'luxon';
import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../config.js';
import type { Db } from '../db/client.js';
import type { ClockService } from './clock.js';

interface ReportTxnRow {
  id: string;
  merchant_id: string;
  merchant_name: string;
  amount_paise: number;
  failure_code: string | null;
  gateway: string;
  created_at: string;
}

const GROUP_LABELS: Record<ReportInput['groupBy'], string> = {
  failure_code: 'failure code',
  merchant: 'merchant',
  gateway: 'gateway',
  day: 'day',
};

function buildReportTitle(input: ReportInput, rangeLabel: string): string {
  const statusPrefix =
    input.filters?.status === 'failed'
      ? 'Failed payments'
      : input.filters?.status
        ? `${input.filters.status} payments`
        : 'Payments';
  return `${statusPrefix} by ${GROUP_LABELS[input.groupBy]} · ${rangeLabel}`;
}

export function generateReport(
  db: Db,
  clock: ClockService,
  config: AppConfig,
  user: User,
  rawInput: ReportInput,
  idempotencyKey?: string,
): ReportOutput {
  if (idempotencyKey) {
    const existing = db
      .prepare('SELECT response_json FROM idempotency_keys WHERE key = ?')
      .get(idempotencyKey) as { response_json: string } | undefined;
    if (existing) {
      return ReportOutputSchema.parse(JSON.parse(existing.response_json));
    }
  }

  const parsed = ReportInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppException(400, 'VALIDATION_ERROR', 'Invalid report input', false, {
      issues: parsed.error.issues,
    });
  }
  const input = parsed.data;
  const nowIso = clock.now();
  const resolvedRange = resolveRange(input.period, nowIso, config.businessTz);

  if (input.groupBy === 'day') {
    const start = DateTime.fromISO(resolvedRange.from, { zone: 'utc' });
    const end = DateTime.fromISO(resolvedRange.to, { zone: 'utc' });
    const spanDays = end.diff(start, 'days').days;
    if (spanDays > 62) {
      throw new AppException(
        400,
        'VALIDATION_ERROR',
        `groupBy='day' requires range span <= 62 days (got ${Math.ceil(spanDays)} days)`,
      );
    }
  }

  const where: string[] = ['t.created_at >= ? AND t.created_at < ?'];
  const params: unknown[] = [resolvedRange.from, resolvedRange.to];
  const f = input.filters;
  if (f?.status) {
    where.push('t.status = ?');
    params.push(f.status);
  }
  if (f?.merchantId) {
    where.push('t.merchant_id = ?');
    params.push(f.merchantId);
  }
  if (f?.minAmountPaise !== undefined) {
    where.push('t.amount_paise >= ?');
    params.push(f.minAmountPaise);
  }
  if (f?.maxAmountPaise !== undefined) {
    where.push('t.amount_paise <= ?');
    params.push(f.maxAmountPaise);
  }
  if (f?.failureCode) {
    where.push('t.failure_code = ?');
    params.push(f.failureCode);
  }
  if (f?.gateway) {
    where.push('t.gateway = ?');
    params.push(f.gateway);
  }

  const rows = db
    .prepare(
      `SELECT t.id, t.merchant_id, m.name AS merchant_name, t.amount_paise, t.failure_code, t.gateway, t.created_at
       FROM transactions t
       JOIN merchants m ON m.id = t.merchant_id
       WHERE ${where.join(' AND ')}
       ORDER BY t.created_at ASC, t.id ASC`,
    )
    .all(...params) as ReportTxnRow[];

  let excludedCount = 0;
  const buckets = new Map<string, { label: string; count: number; amountPaise: number }>();

  for (const row of rows) {
    let key: string;
    let label: string;
    switch (input.groupBy) {
      case 'failure_code':
        if (!row.failure_code) {
          excludedCount++;
          continue;
        }
        key = row.failure_code;
        label = row.failure_code;
        break;
      case 'merchant':
        key = row.merchant_id;
        label = row.merchant_name;
        break;
      case 'gateway':
        key = row.gateway;
        label = row.gateway;
        break;
      case 'day':
        key = toBusinessDateKey(row.created_at, config.businessTz);
        label = key;
        break;
    }

    const bucket = buckets.get(key) ?? { label, count: 0, amountPaise: 0 };
    bucket.count += 1;
    bucket.amountPaise += row.amount_paise;
    buckets.set(key, bucket);
  }

  const sortedEntries = Array.from(buckets.entries()).sort(([ka, va], [kb, vb]) => {
    if (input.groupBy === 'day') {
      return ka.localeCompare(kb);
    }
    return vb.count - va.count || ka.localeCompare(kb);
  });

  const cappedEntries = sortedEntries.slice(0, 200);
  const totalCount = cappedEntries.reduce((acc, [, v]) => acc + v.count, 0);
  const totalAmountPaise = cappedEntries.reduce((acc, [, v]) => acc + v.amountPaise, 0);

  const reportRows: ReportRow[] = cappedEntries.map(([key, v]) => ({
    key,
    label: v.label,
    count: v.count,
    amountPaise: v.amountPaise,
    sharePct: totalCount > 0 ? Math.round((v.count / totalCount) * 1000) / 10 : 0,
  }));

  if (totalCount > 0 && reportRows.length > 0) {
    const shareSum = reportRows.reduce((acc, r) => acc + r.sharePct, 0);
    const diff = Math.round((100 - shareSum) * 10) / 10;
    if (Math.abs(diff) > 0.1) {
      reportRows[0]!.sharePct = Math.round((reportRows[0]!.sharePct + diff) * 10) / 10;
    }
  }

  const reportId = `R-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const report: ReportOutput = {
    reportId,
    title: buildReportTitle(input, resolvedRange.label),
    params: input,
    resolvedRange,
    generatedAt: nowIso,
    rows: reportRows,
    totals: {
      count: totalCount,
      amountPaise: totalAmountPaise,
      groupCount: reportRows.length,
      excludedCount,
    },
  };

  assertReportInvariants(report);

  const persistTx = db.transaction(() => {
    db.prepare(
      `INSERT INTO reports(id, title, params_json, resolved_range_json, rows_json, totals_json, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      report.reportId,
      report.title,
      JSON.stringify(report.params),
      JSON.stringify(report.resolvedRange),
      JSON.stringify(report.rows),
      JSON.stringify(report.totals),
      report.generatedAt,
      user.id,
    );

    if (idempotencyKey) {
      db.prepare('INSERT INTO idempotency_keys(key, response_json, created_at) VALUES (?, ?, ?)').run(
        idempotencyKey,
        JSON.stringify(report),
        nowIso,
      );
    }
  });
  persistTx();

  return report;
}

export function getReportById(db: Db, reportId: string): ReportOutput {
  const row = db
    .prepare(
      `SELECT id, title, params_json, resolved_range_json, rows_json, totals_json, created_at
       FROM reports WHERE id = ?`,
    )
    .get(reportId) as
    | {
        id: string;
        title: string;
        params_json: string;
        resolved_range_json: string;
        rows_json: string;
        totals_json: string;
        created_at: string;
      }
    | undefined;

  if (!row) {
    throw new AppException(404, 'NOT_FOUND', `Report ${reportId} not found`);
  }

  return ReportOutputSchema.parse({
    reportId: row.id,
    title: row.title,
    params: JSON.parse(row.params_json),
    resolvedRange: JSON.parse(row.resolved_range_json),
    generatedAt: row.created_at,
    rows: JSON.parse(row.rows_json),
    totals: JSON.parse(row.totals_json),
  });
}

export function formatReportExport(
  report: ReportOutput,
  format: 'csv' | 'json',
): { filename: string; contentType: string; body: string } {
  if (format === 'json') {
    return {
      filename: `${report.reportId}.json`,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(report, null, 2),
    };
  }
  const header = 'key,label,count,amount_paise,share_pct';
  const lines = report.rows.map(
    (r) =>
      `${csvEscape(r.key)},${csvEscape(r.label)},${r.count},${r.amountPaise},${r.sharePct}`,
  );
  return {
    filename: `${report.reportId}.csv`,
    contentType: 'text/csv; charset=utf-8',
    body: [header, ...lines].join('\n'),
  };
}

function csvEscape(val: string): string {
  if (/[",\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}
