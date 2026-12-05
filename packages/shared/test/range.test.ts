import { describe, expect, it } from 'vitest';
import {
  AppException,
  DEFAULT_BUSINESS_TZ,
  businessWallClockToUtc,
  formatInBusinessTz,
  resolveRange,
} from '../src/index.js';

describe('resolveRange', () => {
  it('resolves today, yesterday, last_7d, and last_month at 00:00, 00:01, and 23:59 IST', () => {
    const instants = [
      '2026-12-03T18:30:00.000Z', // 2026-12-04 00:00:00 IST
      '2026-12-03T18:31:00.000Z', // 2026-12-04 00:01:00 IST
      '2026-12-04T18:29:00.000Z', // 2026-12-04 23:59:00 IST
    ];

    for (const now of instants) {
      const today = resolveRange('today', now, DEFAULT_BUSINESS_TZ);
      expect(today.from).toBe('2026-12-03T18:30:00.000Z');
      expect(today.to).toBe('2026-12-04T18:30:00.000Z');
      expect(today.tz).toBe('Asia/Kolkata');

      const yesterday = resolveRange('yesterday', now, DEFAULT_BUSINESS_TZ);
      expect(yesterday.from).toBe('2026-12-02T18:30:00.000Z');
      expect(yesterday.to).toBe('2026-12-03T18:30:00.000Z');

      const last7 = resolveRange('last_7d', now, DEFAULT_BUSINESS_TZ);
      expect(last7.from).toBe('2026-11-27T18:30:00.000Z');
      expect(last7.to).toBe('2026-12-04T18:30:00.000Z');

      const lastMonth = resolveRange('last_month', now, DEFAULT_BUSINESS_TZ);
      expect(lastMonth.from).toBe('2026-10-31T18:30:00.000Z');
      expect(lastMonth.to).toBe('2026-11-30T18:30:00.000Z');
    }
  });

  it('handles month and year boundaries accurately in IST', () => {
    // 2026-03-01 00:15 IST = 2026-02-28T18:45:00.000Z
    const mar1 = '2026-02-28T18:45:00.000Z';
    const lastMonth = resolveRange('last_month', mar1, DEFAULT_BUSINESS_TZ);
    expect(lastMonth.from).toBe('2026-01-31T18:30:00.000Z');
    expect(lastMonth.to).toBe('2026-02-28T18:30:00.000Z');

    // 2026-01-01 01:00 IST = 2025-12-31T19:30:00.000Z
    const jan1 = '2025-12-31T19:30:00.000Z';
    const dec = resolveRange('last_month', jan1, DEFAULT_BUSINESS_TZ);
    expect(dec.from).toBe('2025-11-30T18:30:00.000Z');
    expect(dec.to).toBe('2025-12-31T18:30:00.000Z');
  });

  it('produces identical results regardless of process.env.TZ', () => {
    const prevTz = process.env.TZ;
    try {
      const now = '2026-12-04T09:30:00.000Z'; // 15:00 IST
      process.env.TZ = 'UTC';
      const utcToday = resolveRange('today', now, DEFAULT_BUSINESS_TZ);
      const utc7d = resolveRange('last_7d', now, DEFAULT_BUSINESS_TZ);

      process.env.TZ = 'America/New_York';
      const nyToday = resolveRange('today', now, DEFAULT_BUSINESS_TZ);
      const ny7d = resolveRange('last_7d', now, DEFAULT_BUSINESS_TZ);

      expect(nyToday).toEqual(utcToday);
      expect(ny7d).toEqual(utc7d);
    } finally {
      if (prevTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = prevTz;
      }
    }
  });

  it('supports custom date-only and offset datetimes while rejecting naive datetimes and bad bounds', () => {
    const now = '2026-12-04T09:30:00.000Z';
    const dateOnly = resolveRange(
      { from: '2026-12-01', to: '2026-12-04' },
      now,
      DEFAULT_BUSINESS_TZ,
    );
    expect(dateOnly.from).toBe('2026-11-30T18:30:00.000Z');
    expect(dateOnly.to).toBe('2026-12-03T18:30:00.000Z');

    const withOffsets = resolveRange(
      { from: '2026-12-04T10:00:00+05:30', to: '2026-12-04T11:00:00Z' },
      now,
      DEFAULT_BUSINESS_TZ,
    );
    expect(withOffsets.from).toBe('2026-12-04T04:30:00.000Z');
    expect(withOffsets.to).toBe('2026-12-04T11:00:00.000Z');

    expect(() =>
      resolveRange({ from: '2026-12-04T10:00:00', to: '2026-12-04T12:00:00Z' }, now),
    ).toThrowError(AppException);

    expect(() =>
      resolveRange({ from: '2026-12-04', to: '2026-12-04' }, now),
    ).toThrowError(AppException);

    expect(() =>
      resolveRange({ from: '2025-01-01', to: '2026-12-04' }, now),
    ).toThrowError(AppException);
  });

  it('formats UTC timestamps in business timezone with IST zone label', () => {
    const utc = businessWallClockToUtc('2026-12-04', 10, 12);
    expect(utc).toBe('2026-12-04T04:42:00.000Z');
    const formatted = formatInBusinessTz(utc, {
      tz: DEFAULT_BUSINESS_TZ,
      nowUtcIso: '2026-12-04T09:30:00.000Z',
    });
    expect(formatted).toContain('Today');
    expect(formatted).toContain('10:12');
    expect(formatted).toContain('(IST)');
  });
});
