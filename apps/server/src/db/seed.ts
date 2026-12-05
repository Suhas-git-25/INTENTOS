import {
  DEFAULT_BUSINESS_TZ,
  businessWallClockToUtc,
  type FailureCode,
  type Gateway,
  type PaymentMethod,
  type TransactionStatus,
} from '@webintentos/shared';
import { DateTime } from 'luxon';
import { loadConfig } from '../config.js';
import { hashPassword } from '../services/auth.js';
import { openDatabase, type Db } from './client.js';

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!;
}

export function computeClockAnchor(nowRealUtc: Date, businessTz = DEFAULT_BUSINESS_TZ): string {
  const local = DateTime.fromJSDate(nowRealUtc, { zone: 'utc' }).setZone(businessTz);
  const minutesOfDay = local.hour * 60 + local.minute;
  const startWindow = 14 * 60 + 30; // 14:30 IST
  const endWindow = 23 * 60 + 30;   // 23:30 IST
  if (minutesOfDay >= startWindow && minutesOfDay <= endWindow) {
    return local.toUTC().toISO({ suppressMilliseconds: false })!;
  }
  const anchored = local.set({ hour: 15, minute: 0, second: 0, millisecond: 0 });
  return anchored.toUTC().toISO({ suppressMilliseconds: false })!;
}

const MERCHANTS = [
  { id: 'M-ACME', name: 'Acme Retail', category: 'E-commerce' },
  { id: 'M-ZENITH', name: 'Zenith Foods', category: 'Food & Delivery' },
  { id: 'M-NORTH', name: 'Northwind Travel', category: 'Travel' },
  { id: 'M-CLOUD', name: 'CloudNine SaaS', category: 'Software' },
  { id: 'M-METRO', name: 'Metro Mart', category: 'Groceries' },
  { id: 'M-PIXEL', name: 'PixelPay Digital', category: 'Gaming' },
  { id: 'M-PULSE', name: 'Pulse Health', category: 'Healthcare' },
  { id: 'M-ORBIT', name: 'Orbit Logistics', category: 'Logistics' },
] as const;

const GATEWAYS: readonly Gateway[] = ['PAYGATE-A', 'PAYGATE-B', 'UPI-RAIL'];
const METHODS: readonly PaymentMethod[] = ['card', 'upi', 'netbanking'];
const FAILURE_CODES: readonly FailureCode[] = [
  'GATEWAY_TIMEOUT',
  'INSUFFICIENT_FUNDS',
  'CARD_DECLINED',
  '3DS_FAILED',
  'RISK_BLOCKED',
  'BANK_DOWNTIME',
];

export function seedDatabase(
  db: Db,
  businessTz = DEFAULT_BUSINESS_TZ,
  nowReal = new Date(),
): { clockAnchor: string; transactionCount: number } {
  const rng = createRng(42);
  const clockAnchor = computeClockAnchor(nowReal, businessTz);
  const todayYmd = DateTime.fromISO(clockAnchor, { zone: 'utc' })
    .setZone(businessTz)
    .toFormat('yyyy-MM-dd');

  const run = db.transaction(() => {
    db.exec(`
      DELETE FROM audit_events;
      DELETE FROM idempotency_keys;
      DELETE FROM refresh_tokens;
      DELETE FROM intents;
      DELETE FROM refunds;
      DELETE FROM reports;
      DELETE FROM payment_events;
      DELETE FROM transactions;
      DELETE FROM merchants;
      DELETE FROM users;
      DELETE FROM meta;
    `);

    db.prepare('INSERT INTO meta(key, value) VALUES (?, ?)').run('clock_anchor', clockAnchor);

    const analystPasswordHash = hashPassword('Analyst@123', 'webintentos_seed_analyst_v1');
    const adminPasswordHash = hashPassword('Admin@123', 'webintentos_seed_admin_v1');
    const insertUser = db.prepare(
      'INSERT INTO users(id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    insertUser.run(
      'u_analyst',
      'analyst@webintentos.dev',
      'Priya Sharma',
      'analyst',
      analystPasswordHash,
      clockAnchor,
    );
    insertUser.run(
      'u_admin',
      'admin@webintentos.dev',
      'Ravi Verma',
      'admin',
      adminPasswordHash,
      clockAnchor,
    );

    const insertMerchant = db.prepare('INSERT INTO merchants(id, name, category) VALUES (?, ?, ?)');
    for (const m of MERCHANTS) {
      insertMerchant.run(m.id, m.name, m.category);
    }

    const insertTxn = db.prepare(
      `INSERT INTO transactions(id, merchant_id, customer_ref, amount_paise, currency, status, failure_code, gateway, method, attempts, created_at)
       VALUES (?, ?, ?, ?, 'INR', ?, ?, ?, ?, ?, ?)`,
    );
    const insertEvent = db.prepare(
      `INSERT INTO payment_events(id, transaction_id, ts, kind, detail, gateway)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    const insertRefund = db.prepare(
      `INSERT INTO refunds(id, transaction_id, amount_paise, status, created_at, created_by)
       VALUES (?, ?, ?, 'succeeded', ?, 'u_admin')`,
    );

    let eventCounter = 1;
    let refundCounter = 1;

    const addSuccessEvents = (txnId: string, tsIso: string, gateway: Gateway) => {
      const t0 = DateTime.fromISO(tsIso, { zone: 'utc' });
      insertEvent.run(
        `EV-${eventCounter++}`,
        txnId,
        t0.minus({ seconds: 4 }).toISO({ suppressMilliseconds: false })!,
        'auth_request',
        `Initiated authorization via ${gateway}`,
        gateway,
      );
      insertEvent.run(
        `EV-${eventCounter++}`,
        txnId,
        tsIso,
        'capture_succeeded',
        'Payment captured and settled',
        gateway,
      );
    };

    const addPendingEvents = (txnId: string, tsIso: string, gateway: Gateway) => {
      const t0 = DateTime.fromISO(tsIso, { zone: 'utc' });
      insertEvent.run(
        `EV-${eventCounter++}`,
        txnId,
        t0.minus({ seconds: 6 }).toISO({ suppressMilliseconds: false })!,
        'auth_request',
        `Initiated authorization via ${gateway}`,
        gateway,
      );
      insertEvent.run(
        `EV-${eventCounter++}`,
        txnId,
        tsIso,
        'pending_settlement',
        `Awaiting final rail confirmation from ${gateway}`,
        gateway,
      );
    };

    const addRefundEvents = (
      txnId: string,
      tsIso: string,
      gateway: Gateway,
      refundPaise: number,
      partial: boolean,
    ) => {
      addSuccessEvents(txnId, tsIso, gateway);
      const rTs = DateTime.fromISO(tsIso, { zone: 'utc' }).plus({ minutes: 12 }).toISO({
        suppressMilliseconds: false,
      })!;
      const refundId = `RFD-SEED-${String(refundCounter++).padStart(4, '0')}`;
      insertRefund.run(refundId, txnId, refundPaise, rTs);
      insertEvent.run(
        `EV-${eventCounter++}`,
        txnId,
        rTs,
        'refund_issued',
        `${partial ? 'Partial' : 'Full'} refund ${refundId} issued (${refundPaise} paise)`,
        gateway,
      );
    };

    const addFailureEvents = (
      txnId: string,
      tsIso: string,
      gateway: Gateway,
      code: FailureCode,
    ) => {
      const t0 = DateTime.fromISO(tsIso, { zone: 'utc' });
      const evCount = 2 + Math.floor(rng() * 3); // 2-4 events
      insertEvent.run(
        `EV-${eventCounter++}`,
        txnId,
        t0.minus({ seconds: 12 }).toISO({ suppressMilliseconds: false })!,
        'auth_request',
        `Authorization sent to ${gateway}`,
        gateway,
      );
      const midKind =
        code === 'GATEWAY_TIMEOUT'
          ? 'gateway_timeout'
          : code === 'RISK_BLOCKED'
            ? 'risk_flag'
            : 'issuer_response';
      insertEvent.run(
        `EV-${eventCounter++}`,
        txnId,
        t0.minus({ seconds: 4 }).toISO({ suppressMilliseconds: false })!,
        midKind,
        `Failure signal ${code} received from ${gateway}`,
        gateway,
      );
      if (evCount >= 3) {
        insertEvent.run(
          `EV-${eventCounter++}`,
          txnId,
          tsIso,
          code === 'GATEWAY_TIMEOUT' || code === 'BANK_DOWNTIME' ? 'retry_scheduled' : 'attempt_failed',
          code === 'GATEWAY_TIMEOUT' || code === 'BANK_DOWNTIME'
            ? 'Eligible for automated or operator retry'
            : `Terminal failure code: ${code}`,
          gateway,
        );
      }
      if (evCount === 4) {
        insertEvent.run(
          `EV-${eventCounter++}`,
          txnId,
          t0.plus({ seconds: 2 }).toISO({ suppressMilliseconds: false })!,
          'merchant_webhook',
          `Webhook delivered with status=failed (${code})`,
          gateway,
        );
      }
    };

    let txnCount = 0;

    // Hero records (today IST wall-clock times, all <= 14:25 IST so <= clockAnchor >= 14:30 IST)
    const addHero = (
      id: string,
      merchantId: string,
      customerRef: string,
      amountPaise: number,
      status: TransactionStatus,
      failureCode: FailureCode | null,
      gateway: Gateway,
      method: PaymentMethod,
      hour: number,
      minute: number,
    ) => {
      const ts = businessWallClockToUtc(todayYmd, hour, minute, 0, businessTz);
      insertTxn.run(id, merchantId, customerRef, amountPaise, status, failureCode, gateway, method, 1, ts);
      if (status === 'failed' && failureCode) {
        addFailureEvents(id, ts, gateway, failureCode);
      } else {
        addSuccessEvents(id, ts, gateway);
      }
      txnCount++;
    };

    addHero('T-1042', 'M-ACME', 'cust_9012', 1240000, 'success', null, 'PAYGATE-A', 'card', 10, 12);
    addHero('T-1043', 'M-ACME', 'cust_9013', 215000, 'success', null, 'UPI-RAIL', 'upi', 11, 40);
    addHero('T-1050', 'M-ACME', 'cust_9050', 89900, 'success', null, 'PAYGATE-B', 'card', 14, 5);
    addHero('T-2001', 'M-ZENITH', 'cust_2001', 780000, 'failed', 'GATEWAY_TIMEOUT', 'PAYGATE-A', 'card', 10, 8);

    const nonAcmeMerchants = MERCHANTS.filter((m) => m.id !== 'M-ACME');

    // Remaining 13 of 14 GATEWAY_TIMEOUT incident cluster on PAYGATE-A today (10:05..10:25 IST)
    // T-2001 is > 5000 INR; ensure >= 8 total are > ₹5,000 (500000 paise)
    const clusterAmounts = [
      920000, 640000, 1150000, 580000, 830000, 710000, 540000, 1490000,
      320000, 410000, 275000, 195000, 450000,
    ];
    for (let i = 0; i < clusterAmounts.length; i++) {
      const id = `T-20${String(i + 2).padStart(2, '0')}`;
      const minute = 5 + ((i * 2) % 21); // 10:05 .. 10:25 IST
      const merchant = nonAcmeMerchants[i % nonAcmeMerchants.length]!.id;
      const method = i % 2 === 0 ? 'card' : 'netbanking';
      addHero(id, merchant, `cust_c_${i}`, clusterAmounts[i]!, 'failed', 'GATEWAY_TIMEOUT', 'PAYGATE-A', method, 10, minute);
    }

    // Today's other failure counts: 9 INSUFFICIENT_FUNDS, 6 CARD_DECLINED, 4 3DS_FAILED, 3 RISK_BLOCKED, 4 BANK_DOWNTIME
    const todayFailurePlan: Array<{ code: FailureCode; count: number; minAmt: number; maxAmt: number }> = [
      { code: 'INSUFFICIENT_FUNDS', count: 9, minAmt: 120000, maxAmt: 750000 },
      { code: 'CARD_DECLINED', count: 6, minAmt: 180000, maxAmt: 950000 },
      { code: '3DS_FAILED', count: 4, minAmt: 250000, maxAmt: 620000 },
      { code: 'RISK_BLOCKED', count: 3, minAmt: 400000, maxAmt: 1100000 },
      { code: 'BANK_DOWNTIME', count: 4, minAmt: 220000, maxAmt: 890000 },
    ];
    let seqId = 2100;
    for (const group of todayFailurePlan) {
      for (let i = 0; i < group.count; i++) {
        const id = `T-${seqId++}`;
        const hour = 8 + (i % 6); // 08..13 IST
        const minute = (i * 11 + Math.floor(rng() * 10)) % 60;
        const amount = Math.round((group.minAmt + rng() * (group.maxAmt - group.minAmt)) / 100) * 100;
        const gw: Gateway =
          group.code === 'INSUFFICIENT_FUNDS'
            ? i % 2 === 0
              ? 'UPI-RAIL'
              : 'PAYGATE-B'
            : GATEWAYS[i % GATEWAYS.length]!;
        const method: PaymentMethod =
          gw === 'UPI-RAIL' ? 'upi' : group.code === 'BANK_DOWNTIME' ? 'netbanking' : 'card';
        addHero(
          id,
          nonAcmeMerchants[(seqId + i) % nonAcmeMerchants.length]!.id,
          `cust_f_${seqId}`,
          amount,
          'failed',
          group.code,
          gw,
          method,
          hour,
          minute,
        );
      }
    }

    // Today's refunded (5), partially_refunded (4), and pending (3) transactions (excluding M-ACME)
    for (let i = 0; i < 12; i++) {
      const id = `T-${seqId++}`;
      const hour = 8 + (i % 6);
      const minute = (i * 7 + 5) % 60;
      const ts = businessWallClockToUtc(todayYmd, hour, minute, 0, businessTz);
      const gw = GATEWAYS[i % GATEWAYS.length]!;
      const method: PaymentMethod = gw === 'UPI-RAIL' ? 'upi' : i % 2 === 0 ? 'card' : 'netbanking';
      const merchantId = nonAcmeMerchants[i % nonAcmeMerchants.length]!.id;
      const amount = (1500 + ((i * 1350) % 18000)) * 100;

      if (i < 5) {
        insertTxn.run(id, merchantId, `cust_tr_${seqId}`, amount, 'refunded', null, gw, method, 1, ts);
        addRefundEvents(id, ts, gw, amount, false);
      } else if (i < 9) {
        const partialAmt = Math.round((amount * (0.35 + (i % 3) * 0.15)) / 100) * 100;
        insertTxn.run(id, merchantId, `cust_tp_${seqId}`, amount, 'partially_refunded', null, gw, method, 1, ts);
        addRefundEvents(id, ts, gw, partialAmt, true);
      } else {
        insertTxn.run(id, merchantId, `cust_tq_${seqId}`, amount, 'pending', null, gw, method, 1, ts);
        addPendingEvents(id, ts, gw);
      }
      txnCount++;
    }

    // 55 successful transactions today (08:00..14:20 IST), evenly distributed across non-Acme merchants, gateways & methods
    for (let i = 0; i < 55; i++) {
      const id = `T-${seqId++}`;
      const hour = 8 + (i % 6); // 08..13 IST
      const minute = (i * 9 + Math.floor(rng() * 5)) % 60;
      const amount = (350 + Math.floor(rng() * 24000)) * 100;
      const gw = GATEWAYS[i % GATEWAYS.length]!;
      const method: PaymentMethod = gw === 'UPI-RAIL' ? 'upi' : i % 3 === 0 ? 'netbanking' : 'card';
      const merchantId = nonAcmeMerchants[i % nonAcmeMerchants.length]!.id;
      addHero(id, merchantId, `cust_t_${seqId}`, amount, 'success', null, gw, method, hour, minute);
    }

    // Historical 530 transactions across days 1..34 ago (total = 640 transactions, homogeneous across merchants, gateways, methods & statuses)
    const todayStartLocal = DateTime.fromISO(todayYmd, { zone: businessTz });
    for (let i = 0; i < 530; i++) {
      const id = `T-${seqId++}`;
      const daysAgo = 1 + (i % 34); // Evenly spread across all 34 prior days (~15-16/day)
      const dayYmd = todayStartLocal.minus({ days: daysAgo }).toFormat('yyyy-MM-dd');
      const hour = 7 + (i % 15);
      const minute = Math.floor(rng() * 60);
      const ts = businessWallClockToUtc(dayYmd, hour, minute, Math.floor(rng() * 60), businessTz);
      const merchantId = MERCHANTS[i % MERCHANTS.length]!.id;
      const gw = GATEWAYS[(i + Math.floor(i / MERCHANTS.length)) % GATEWAYS.length]!;
      const method: PaymentMethod = gw === 'UPI-RAIL' ? 'upi' : i % 3 === 0 ? 'netbanking' : 'card';
      const amount = (250 + Math.floor(rng() * 32000)) * 100;

      const bucket = i % 20; // Deterministic homogeneous status distribution: 14 success (70%), 3 failed (15%), 1 refunded (5%), 1 partially_refunded (5%), 1 pending (5%)
      if (bucket >= 14 && bucket <= 16) {
        const code = FAILURE_CODES[(Math.floor(i / 20) + bucket) % FAILURE_CODES.length]!;
        insertTxn.run(id, merchantId, `cust_h_${seqId}`, amount, 'failed', code, gw, method, 1, ts);
        addFailureEvents(id, ts, gw, code);
      } else if (bucket === 17) {
        insertTxn.run(id, merchantId, `cust_h_${seqId}`, amount, 'refunded', null, gw, method, 1, ts);
        addRefundEvents(id, ts, gw, amount, false);
      } else if (bucket === 18) {
        const partialAmt = Math.round((amount * (0.3 + (i % 4) * 0.1)) / 100) * 100;
        insertTxn.run(id, merchantId, `cust_h_${seqId}`, amount, 'partially_refunded', null, gw, method, 1, ts);
        addRefundEvents(id, ts, gw, partialAmt, true);
      } else if (bucket === 19) {
        insertTxn.run(id, merchantId, `cust_h_${seqId}`, amount, 'pending', null, gw, method, 1, ts);
        addPendingEvents(id, ts, gw);
      } else {
        const attempts = i % 11 === 0 ? 2 : 1;
        insertTxn.run(id, merchantId, `cust_h_${seqId}`, amount, 'success', null, gw, method, attempts, ts);
        addSuccessEvents(id, ts, gw);
      }
      txnCount++;
    }

    return txnCount;
  });

  const transactionCount = run();
  return { clockAnchor, transactionCount };
}

const isCli =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() ?? '');

if (isCli && process.argv[1]?.includes('seed')) {
  const cfg = loadConfig({ ...process.env, DEMO_MODE: process.env.DEMO_MODE ?? 'true' });
  const db = openDatabase(cfg.dbPath);
  try {
    const res = seedDatabase(db, cfg.businessTz);
    console.log(
      `Seeded ${res.transactionCount} transactions (clock_anchor=${res.clockAnchor}, tz=${cfg.businessTz})`,
    );
  } finally {
    db.close();
  }
}
