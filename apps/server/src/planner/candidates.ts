import { formatInBusinessTz, resolveRange } from '@webintentos/shared';
import type { Db } from '../db/client.js';
import type { ClockService } from '../services/clock.js';

export interface CandidateRecord {
  id: string;
  merchantId: string;
  merchantName: string;
  amountPaise: number;
  status: string;
  failureCode: string | null;
  gateway: string;
  timeIst: string;
}

function sanitizeField(val: string): string {
  return val.replace(/[\r\n\t`]/g, ' ').slice(0, 80);
}

export function extractLiteralTxnIds(text: string): string[] {
  const matches = text.match(/\bT-\d+\b/gi) ?? [];
  return Array.from(new Set(matches.map((m) => m.toUpperCase())));
}

export function lookupCandidates(
  db: Db,
  clock: ClockService,
  businessTz: string,
  text: string,
  storedCandidateIds?: string[],
): CandidateRecord[] {
  const nowIso = clock.now();

  if (storedCandidateIds && storedCandidateIds.length > 0) {
    const placeholders = storedCandidateIds.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT t.id, t.merchant_id, m.name AS merchant_name, t.amount_paise, t.status, t.failure_code, t.gateway, t.created_at
         FROM transactions t
         JOIN merchants m ON m.id = t.merchant_id
         WHERE t.id IN (${placeholders})
         ORDER BY t.created_at ASC, t.id ASC`,
      )
      .all(...storedCandidateIds) as Array<{
      id: string;
      merchant_id: string;
      merchant_name: string;
      amount_paise: number;
      status: string;
      failure_code: string | null;
      gateway: string;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      merchantId: r.merchant_id,
      merchantName: sanitizeField(r.merchant_name),
      amountPaise: r.amount_paise,
      status: r.status,
      failureCode: r.failure_code,
      gateway: r.gateway,
      timeIst: formatInBusinessTz(r.created_at, { tz: businessTz, nowUtcIso: nowIso }),
    }));
  }

  const lower = text.toLowerCase();
  const literalIds = extractLiteralTxnIds(text);
  const results = new Map<string, CandidateRecord>();

  if (literalIds.length > 0) {
    const placeholders = literalIds.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT t.id, t.merchant_id, m.name AS merchant_name, t.amount_paise, t.status, t.failure_code, t.gateway, t.created_at
         FROM transactions t
         JOIN merchants m ON m.id = t.merchant_id
         WHERE t.id IN (${placeholders})`,
      )
      .all(...literalIds) as Array<{
      id: string;
      merchant_id: string;
      merchant_name: string;
      amount_paise: number;
      status: string;
      failure_code: string | null;
      gateway: string;
      created_at: string;
    }>;
    for (const r of rows) {
      results.set(r.id, {
        id: r.id,
        merchantId: r.merchant_id,
        merchantName: sanitizeField(r.merchant_name),
        amountPaise: r.amount_paise,
        status: r.status,
        failureCode: r.failure_code,
        gateway: r.gateway,
        timeIst: formatInBusinessTz(r.created_at, { tz: businessTz, nowUtcIso: nowIso }),
      });
    }
  }

  // Match merchant names (including first token like "Acme" -> "Acme Retail")
  const merchants = db.prepare('SELECT id, name FROM merchants').all() as Array<{
    id: string;
    name: string;
  }>;
  const matchedMerchantIds = merchants
    .filter((m) => {
      const mLower = m.name.toLowerCase();
      const firstWord = mLower.split(/\s+/)[0] ?? mLower;
      return lower.includes(mLower) || (firstWord.length >= 3 && lower.includes(firstWord));
    })
    .map((m) => m.id);

  if (matchedMerchantIds.length > 0) {
    const todayRange = resolveRange('today', nowIso, businessTz);
    const placeholders = matchedMerchantIds.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT t.id, t.merchant_id, m.name AS merchant_name, t.amount_paise, t.status, t.failure_code, t.gateway, t.created_at
         FROM transactions t
         JOIN merchants m ON m.id = t.merchant_id
         WHERE t.merchant_id IN (${placeholders})
           AND t.created_at >= ? AND t.created_at < ?
         ORDER BY t.created_at ASC, t.id ASC
         LIMIT 15`,
      )
      .all(...matchedMerchantIds, todayRange.from, todayRange.to) as Array<{
      id: string;
      merchant_id: string;
      merchant_name: string;
      amount_paise: number;
      status: string;
      failure_code: string | null;
      gateway: string;
      created_at: string;
    }>;
    for (const r of rows) {
      results.set(r.id, {
        id: r.id,
        merchantId: r.merchant_id,
        merchantName: sanitizeField(r.merchant_name),
        amountPaise: r.amount_paise,
        status: r.status,
        failureCode: r.failure_code,
        gateway: r.gateway,
        timeIst: formatInBusinessTz(r.created_at, { tz: businessTz, nowUtcIso: nowIso }),
      });
    }
  }

  return Array.from(results.values());
}
