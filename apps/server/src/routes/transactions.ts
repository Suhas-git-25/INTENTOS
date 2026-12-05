import {
  AppException,
  DateRangeEnumSchema,
  TransactionFiltersSchema,
  resolveRange,
  type DateRangeSpec,
  type Merchant,
  type PaymentEvent,
  type Transaction,
} from '@webintentos/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { Db } from '../db/client.js';
import type { ChaosService } from '../services/chaos.js';
import type { ClockService } from '../services/clock.js';
import { issueRefund, retryPayment } from '../services/payments.js';
import { requirePermission, resolveRequestUser } from '../services/rbac.js';

const TxnQuerySchema = z.object({
  status: z.string().optional(),
  dateRange: DateRangeEnumSchema.optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  merchantId: z.string().optional(),
  minAmountPaise: z.coerce.number().int().nonnegative().optional(),
  maxAmountPaise: z.coerce.number().int().nonnegative().optional(),
  failureCode: z.string().optional(),
  gateway: z.string().optional(),
  limit: z.coerce.number().int().positive().max(1000).optional(),
});

interface RawTxnRow {
  id: string;
  merchant_id: string;
  merchant_name: string;
  customer_ref: string;
  amount_paise: number;
  currency: string;
  status: Transaction['status'];
  failure_code: Transaction['failureCode'];
  gateway: Transaction['gateway'];
  method: Transaction['method'];
  attempts: number;
  created_at: string;
  refunded_paise: number;
}

function mapTxn(row: RawTxnRow): Transaction {
  return {
    id: row.id,
    merchantId: row.merchant_id,
    merchantName: row.merchant_name,
    customerRef: row.customer_ref,
    amountPaise: row.amount_paise,
    currency: row.currency,
    status: row.status,
    failureCode: row.failure_code,
    gateway: row.gateway,
    method: row.method,
    attempts: row.attempts,
    createdAt: row.created_at,
    refundedPaise: row.refunded_paise,
  };
}

export function registerTransactionRoutes(
  app: FastifyInstance,
  db: Db,
  clock: ClockService,
  config: AppConfig,
  chaos: ChaosService,
): void {
  app.get('/api/merchants', async (req) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'read');
    const merchants = db.prepare('SELECT id, name, category FROM merchants ORDER BY name ASC').all() as Merchant[];
    return { merchants };
  });

  app.get('/api/transactions', async (req) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'read');

    const parsed = TxnQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Invalid transaction query parameters', false, {
        issues: parsed.error.issues,
      });
    }

    const q = parsed.data;
    const filterCheck = TransactionFiltersSchema.safeParse({
      status: q.status || undefined,
      merchantId: q.merchantId || undefined,
      minAmountPaise: q.minAmountPaise,
      maxAmountPaise: q.maxAmountPaise,
      failureCode: q.failureCode || undefined,
      gateway: q.gateway || undefined,
    });
    if (!filterCheck.success) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Invalid filter values', false, {
        issues: filterCheck.error.issues,
      });
    }

    let rangeSpec: DateRangeSpec | undefined;
    if (q.dateRange) {
      rangeSpec = q.dateRange;
    } else if (q.from && q.to) {
      rangeSpec = { from: q.from, to: q.to };
    } else if (q.from || q.to) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Both from and to are required for custom date range');
    }

    const resolvedRange = rangeSpec
      ? resolveRange(rangeSpec, clock.now(), config.businessTz)
      : null;

    const where: string[] = [];
    const params: unknown[] = [];

    if (filterCheck.data.status) {
      where.push('t.status = ?');
      params.push(filterCheck.data.status);
    }
    if (filterCheck.data.merchantId) {
      where.push('t.merchant_id = ?');
      params.push(filterCheck.data.merchantId);
    }
    if (filterCheck.data.minAmountPaise !== undefined) {
      where.push('t.amount_paise >= ?');
      params.push(filterCheck.data.minAmountPaise);
    }
    if (filterCheck.data.maxAmountPaise !== undefined) {
      where.push('t.amount_paise <= ?');
      params.push(filterCheck.data.maxAmountPaise);
    }
    if (filterCheck.data.failureCode) {
      where.push('t.failure_code = ?');
      params.push(filterCheck.data.failureCode);
    }
    if (filterCheck.data.gateway) {
      where.push('t.gateway = ?');
      params.push(filterCheck.data.gateway);
    }
    if (resolvedRange) {
      where.push('t.created_at >= ? AND t.created_at < ?');
      params.push(resolvedRange.from, resolvedRange.to);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const limit = q.limit ?? 750;

    const sql = `
      SELECT t.*, m.name AS merchant_name,
             COALESCE((SELECT SUM(r.amount_paise) FROM refunds r WHERE r.transaction_id = t.id), 0) AS refunded_paise
      FROM transactions t
      JOIN merchants m ON m.id = t.merchant_id
      ${whereClause}
      ORDER BY t.created_at DESC, t.id ASC
      LIMIT ?
    `;

    const rows = db.prepare(sql).all(...params, limit) as RawTxnRow[];
    const transactions = rows.map(mapTxn);
    return { transactions, resolvedRange, count: transactions.length };
  });

  app.get('/api/transactions/:id', async (req) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'read');
    const { id } = req.params as { id: string };
    const row = db
      .prepare(
        `SELECT t.*, m.name AS merchant_name,
                COALESCE((SELECT SUM(r.amount_paise) FROM refunds r WHERE r.transaction_id = t.id), 0) AS refunded_paise
         FROM transactions t
         JOIN merchants m ON m.id = t.merchant_id
         WHERE t.id = ?`,
      )
      .get(id) as RawTxnRow | undefined;

    if (!row) {
      throw new AppException(404, 'NOT_FOUND', `Transaction ${id} not found`);
    }
    return { transaction: mapTxn(row) };
  });

  app.get('/api/transactions/:id/events', async (req) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'read');
    const { id } = req.params as { id: string };
    const exists = db.prepare('SELECT id FROM transactions WHERE id = ?').get(id);
    if (!exists) {
      throw new AppException(404, 'NOT_FOUND', `Transaction ${id} not found`);
    }
    const events = db
      .prepare(
        `SELECT id, transaction_id AS transactionId, ts, kind, detail, gateway
         FROM payment_events
         WHERE transaction_id = ?
         ORDER BY ts ASC, id ASC`,
      )
      .all(id) as PaymentEvent[];
    return { events };
  });

  app.get('/api/transactions/:id/refunds', async (req) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'read');
    const { id } = req.params as { id: string };
    const refunds = db
      .prepare(
        `SELECT id, transaction_id AS transactionId, amount_paise AS amountPaise, status, created_at AS createdAt, created_by AS createdBy
         FROM refunds
         WHERE transaction_id = ?
         ORDER BY created_at ASC`,
      )
      .all(id);
    return { refunds };
  });

  app.post('/api/transactions/:id/retry', async (req) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'write_payment');
    const { id } = req.params as { id: string };
    const idemHeader = req.headers['idempotency-key'];
    const idempotencyKey =
      typeof idemHeader === 'string' && idemHeader.trim().length > 0
        ? `retry:${idemHeader.trim()}`
        : undefined;
    return retryPayment(db, clock, chaos, id, user, idempotencyKey);
  });

  const RefundBodySchema = z
    .object({
      amountPaise: z.number().int().positive().optional(),
    })
    .strict()
    .optional();

  app.post('/api/transactions/:id/refund', async (req) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'write_payment');
    const { id } = req.params as { id: string };
    const parsed = RefundBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Invalid refund payload', false, {
        issues: parsed.error.issues,
      });
    }
    const idemHeader = req.headers['idempotency-key'];
    const idempotencyKey =
      typeof idemHeader === 'string' && idemHeader.trim().length > 0
        ? `refund:${idemHeader.trim()}`
        : undefined;
    return issueRefund(db, clock, id, user, parsed.data?.amountPaise, idempotencyKey);
  });
}
