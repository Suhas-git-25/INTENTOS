import { DateTime } from 'luxon';
import type { Db } from '../db/client.js';

export interface ClockService {
  now(): string;
  todayYmd(businessTz?: string): string;
  refreshAnchor(): void;
}

/**
 * Anchored clock backed by meta.clock_anchor + real elapsed ms.
 * Guarantees seeded "today" hero records are always on the current business day and not in the future.
 */
export function createClockService(db: Db, businessTz = 'Asia/Kolkata'): ClockService {
  let anchorMs: number | null = null;
  let bootedRealMs = Date.now();

  const loadAnchor = (): number => {
    const row = db
      .prepare("SELECT value FROM meta WHERE key = 'clock_anchor'")
      .get() as { value: string } | undefined;
    if (row) {
      const parsed = Date.parse(row.value);
      if (!Number.isNaN(parsed)) {
        return parsed;
      }
    }
    return Date.now();
  };

  const getAnchorMs = (): number => {
    if (anchorMs === null) {
      anchorMs = loadAnchor();
      bootedRealMs = Date.now();
    }
    return anchorMs;
  };

  return {
    refreshAnchor() {
      anchorMs = loadAnchor();
      bootedRealMs = Date.now();
    },
    now(): string {
      const base = getAnchorMs();
      const elapsed = Math.max(0, Date.now() - bootedRealMs);
      return new Date(base + elapsed).toISOString();
    },
    todayYmd(tz = businessTz): string {
      return DateTime.fromISO(this.now(), { zone: 'utc' }).setZone(tz).toFormat('yyyy-MM-dd');
    },
  };
}
