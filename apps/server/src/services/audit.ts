import { createHash, randomUUID } from 'node:crypto';
import type { AuditEvent, AuditEventType, Role } from '@webintentos/shared';
import type { Db } from '../db/client.js';
import type { ClockService } from './clock.js';

export const GENESIS_PREV_HASH = '0'.repeat(64);

/**
 * Deterministic canonical JSON serialization (recursively sorted object keys).
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const entries = keys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`);
  return `{${entries.join(',')}}`;
}

export function computeAuditHash(
  prevHash: string,
  fields: {
    seq: number;
    ts: string;
    intent_id: string;
    plan_version: number;
    actor: string;
    role: Role;
    type: AuditEventType;
    payload: Record<string, unknown>;
  },
): string {
  return createHash('sha256')
    .update(prevHash + canonicalJson(fields))
    .digest('hex');
}

export interface AppendAuditInput {
  intentId: string;
  planVersion?: number;
  actor: string;
  role: Role;
  type: AuditEventType;
  payload: Record<string, unknown>;
}

export interface AuditVerifyResult {
  ok: boolean;
  total: number;
  brokenAt?: number;
}

interface RawAuditRow {
  seq: number;
  id: string;
  ts: string;
  intent_id: string;
  plan_version: number;
  actor: string;
  role: Role;
  type: AuditEventType;
  payload_json: string;
  prev_hash: string;
  hash: string;
}

export interface AuditService {
  append(input: AppendAuditInput): AuditEvent;
  list(intentId?: string): AuditEvent[];
  verifyChain(): AuditVerifyResult;
}

function mapRow(row: RawAuditRow): AuditEvent {
  return {
    seq: row.seq,
    id: row.id,
    ts: row.ts,
    intentId: row.intent_id,
    planVersion: row.plan_version,
    actor: row.actor,
    role: row.role,
    type: row.type,
    payload: JSON.parse(row.payload_json) as Record<string, unknown>,
    prevHash: row.prev_hash,
    hash: row.hash,
  };
}

/**
 * Single authoritative writer and verifier for the hash-chained audit_events table.
 */
export function createAuditService(db: Db, clock: ClockService): AuditService {
  const appendTx = db.transaction((input: AppendAuditInput): AuditEvent => {
    const last = db
      .prepare('SELECT seq, hash FROM audit_events ORDER BY seq DESC LIMIT 1')
      .get() as { seq: number; hash: string } | undefined;

    const seqRow = db
      .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'audit_events'")
      .get() as { seq: number } | undefined;

    const nextSeq = Math.max(last?.seq ?? 0, seqRow?.seq ?? 0) + 1;
    const prevHash = last?.hash ?? GENESIS_PREV_HASH;
    const id = `aud_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const ts = clock.now();
    const planVersion = input.planVersion ?? 1;
    const payloadJson = canonicalJson(input.payload);
    const canonicalPayload = JSON.parse(payloadJson) as Record<string, unknown>;

    const hash = computeAuditHash(prevHash, {
      seq: nextSeq,
      ts,
      intent_id: input.intentId,
      plan_version: planVersion,
      actor: input.actor,
      role: input.role,
      type: input.type,
      payload: canonicalPayload,
    });

    db.prepare(
      `INSERT INTO audit_events(seq, id, ts, intent_id, plan_version, actor, role, type, payload_json, prev_hash, hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      nextSeq,
      id,
      ts,
      input.intentId,
      planVersion,
      input.actor,
      input.role,
      input.type,
      payloadJson,
      prevHash,
      hash,
    );

    return {
      seq: nextSeq,
      id,
      ts,
      intentId: input.intentId,
      planVersion,
      actor: input.actor,
      role: input.role,
      type: input.type,
      payload: canonicalPayload,
      prevHash,
      hash,
    };
  });

  return {
    append(input: AppendAuditInput): AuditEvent {
      return appendTx(input);
    },
    list(intentId?: string): AuditEvent[] {
      const rows = intentId
        ? (db
            .prepare('SELECT * FROM audit_events WHERE intent_id = ? ORDER BY seq ASC')
            .all(intentId) as RawAuditRow[])
        : (db.prepare('SELECT * FROM audit_events ORDER BY seq ASC').all() as RawAuditRow[]);
      return rows.map(mapRow);
    },
    verifyChain(): AuditVerifyResult {
      const rows = db
        .prepare('SELECT * FROM audit_events ORDER BY seq ASC')
        .all() as RawAuditRow[];
      let expectedPrev = GENESIS_PREV_HASH;
      for (const row of rows) {
        if (row.prev_hash !== expectedPrev) {
          return { ok: false, total: rows.length, brokenAt: row.seq };
        }
        let parsedPayload: Record<string, unknown>;
        try {
          parsedPayload = JSON.parse(row.payload_json) as Record<string, unknown>;
        } catch {
          return { ok: false, total: rows.length, brokenAt: row.seq };
        }
        const expectedHash = computeAuditHash(row.prev_hash, {
          seq: row.seq,
          ts: row.ts,
          intent_id: row.intent_id,
          plan_version: row.plan_version,
          actor: row.actor,
          role: row.role,
          type: row.type,
          payload: parsedPayload,
        });
        if (row.hash !== expectedHash) {
          return { ok: false, total: rows.length, brokenAt: row.seq };
        }
        expectedPrev = row.hash;
      }
      return { ok: true, total: rows.length };
    },
  };
}
