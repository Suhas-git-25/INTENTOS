import {
  AppException,
  type TransactionStatus,
  type User,
} from '@webintentos/shared';
import { randomUUID } from 'node:crypto';
import type { Db } from '../db/client.js';
import type { ChaosService } from './chaos.js';
import type { ClockService } from './clock.js';

const RETRYABLE_FAILURE_CODES = new Set(['GATEWAY_TIMEOUT', 'BANK_DOWNTIME']);

export interface RetryResult {
  transactionId: string;
  newStatus: TransactionStatus;
  attemptNo: number;
}

export interface RefundResult {
  refundId: string;
  amountPaise: number;
  status: TransactionStatus;
}

interface RawTxnForMutation {
  id: string;
  amount_paise: number;
  status: TransactionStatus;
  failure_code: string | null;
  gateway: string;
  attempts: number;
}

export function retryPayment(
  db: Db,
  clock: ClockService,
  chaos: ChaosService,
  transactionId: string,
  _user: User,
  idempotencyKey?: string,
): RetryResult {
  if (idempotencyKey) {
    const cached = db
      .prepare('SELECT response_json FROM idempotency_keys WHERE key = ?')
      .get(idempotencyKey) as { response_json: string } | undefined;
    if (cached) {
      return JSON.parse(cached.response_json) as RetryResult;
    }
  }

  const txn = db
    .prepare('SELECT id, amount_paise, status, failure_code, gateway, attempts FROM transactions WHERE id = ?')
    .get(transactionId) as RawTxnForMutation | undefined;

  if (!txn) {
    throw new AppException(404, 'NOT_FOUND', `Transaction ${transactionId} not found`);
  }

  if (txn.status !== 'failed' || !txn.failure_code || !RETRYABLE_FAILURE_CODES.has(txn.failure_code)) {
    throw new AppException(
      422,
      'PRECONDITION_FAILED',
      `Transaction ${transactionId} (status=${txn.status}, failureCode=${txn.failure_code ?? 'none'}) is not eligible for retry.`,
      false,
      { status: txn.status, failureCode: txn.failure_code },
    );
  }

  const chaosEffect = chaos.consumeRetryEffect();
  if (chaosEffect === 'gateway_timeout') {
    throw new AppException(
      503,
      'GATEWAY_TIMEOUT',
      `Gateway ${txn.gateway} timed out while retrying ${transactionId}`,
      true,
      { gateway: txn.gateway, transactionId },
    );
  }
  if (chaosEffect === 'verify_fail') {
    // Silent write drop: returns 200 without modifying DB or writing idempotency_keys
    return {
      transactionId: txn.id,
      newStatus: 'success',
      attemptNo: txn.attempts + 1,
    };
  }

  const nowIso = clock.now();
  const nextAttempt = txn.attempts + 1;
  const result: RetryResult = {
    transactionId: txn.id,
    newStatus: 'success',
    attemptNo: nextAttempt,
  };

  const applyTx = db.transaction(() => {
    db.prepare(
      `UPDATE transactions SET status = 'success', failure_code = NULL, attempts = ? WHERE id = ?`,
    ).run(nextAttempt, txn.id);

    db.prepare(
      `INSERT INTO payment_events(id, transaction_id, ts, kind, detail, gateway)
       VALUES (?, ?, ?, 'retry_succeeded', ?, ?)`,
    ).run(
      `EV-${randomUUID().replace(/-/g, '').slice(0, 8)}`,
      txn.id,
      nowIso,
      `Retry attempt #${nextAttempt} succeeded via ${txn.gateway}`,
      txn.gateway,
    );

    if (idempotencyKey) {
      db.prepare('INSERT INTO idempotency_keys(key, response_json, created_at) VALUES (?, ?, ?)').run(
        idempotencyKey,
        JSON.stringify(result),
        nowIso,
      );
    }
  });
  applyTx();

  return result;
}

export function issueRefund(
  db: Db,
  clock: ClockService,
  transactionId: string,
  user: User,
  requestedAmountPaise?: number,
  idempotencyKey?: string,
): RefundResult {
  if (idempotencyKey) {
    const cached = db
      .prepare('SELECT response_json FROM idempotency_keys WHERE key = ?')
      .get(idempotencyKey) as { response_json: string } | undefined;
    if (cached) {
      return JSON.parse(cached.response_json) as RefundResult;
    }
  }

  const txn = db
    .prepare('SELECT id, amount_paise, status, failure_code, gateway, attempts FROM transactions WHERE id = ?')
    .get(transactionId) as RawTxnForMutation | undefined;

  if (!txn) {
    throw new AppException(404, 'NOT_FOUND', `Transaction ${transactionId} not found`);
  }

  if (txn.status !== 'success' && txn.status !== 'partially_refunded') {
    throw new AppException(
      422,
      'PRECONDITION_FAILED',
      `Transaction ${transactionId} (status=${txn.status}) cannot be refunded.`,
      false,
      { status: txn.status },
    );
  }

  const sumRow = db
    .prepare('SELECT COALESCE(SUM(amount_paise), 0) AS total FROM refunds WHERE transaction_id = ?')
    .get(transactionId) as { total: number };

  const remaining = txn.amount_paise - sumRow.total;
  if (remaining <= 0) {
    throw new AppException(422, 'PRECONDITION_FAILED', `Transaction ${transactionId} has no remaining refundable amount.`);
  }

  const amountPaise = requestedAmountPaise ?? remaining;
  if (amountPaise <= 0 || amountPaise > remaining) {
    throw new AppException(
      422,
      'PRECONDITION_FAILED',
      `Requested refund ${amountPaise} paise exceeds remaining refundable ${remaining} paise.`,
      false,
      { requestedAmountPaise: amountPaise, remainingPaise: remaining },
    );
  }

  const nextStatus: TransactionStatus =
    amountPaise === remaining ? 'refunded' : 'partially_refunded';
  const nowIso = clock.now();
  const refundId = `RFD-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const result: RefundResult = {
    refundId,
    amountPaise,
    status: nextStatus,
  };

  const applyTx = db.transaction(() => {
    db.prepare(
      `INSERT INTO refunds(id, transaction_id, amount_paise, status, created_at, created_by)
       VALUES (?, ?, ?, 'succeeded', ?, ?)`,
    ).run(refundId, txn.id, amountPaise, nowIso, user.id);

    db.prepare('UPDATE transactions SET status = ? WHERE id = ?').run(nextStatus, txn.id);

    db.prepare(
      `INSERT INTO payment_events(id, transaction_id, ts, kind, detail, gateway)
       VALUES (?, ?, ?, 'refund_issued', ?, ?)`,
    ).run(
      `EV-${randomUUID().replace(/-/g, '').slice(0, 8)}`,
      txn.id,
      nowIso,
      `Refund ${refundId} issued for ${amountPaise} paise (${nextStatus})`,
      txn.gateway,
    );

    if (idempotencyKey) {
      db.prepare('INSERT INTO idempotency_keys(key, response_json, created_at) VALUES (?, ?, ?)').run(
        idempotencyKey,
        JSON.stringify(result),
        nowIso,
      );
    }
  });
  applyTx();

  return result;
}
