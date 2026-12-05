import { DateTime } from 'luxon';
import type { DateRangeSpec, ResolvedRange } from '../schemas/domain.js';
import { AppException } from '../schemas/errors.js';

export const DEFAULT_BUSINESS_TZ = 'Asia/Kolkata';
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const OFFSET_DATETIME_RE = /(?:Z|[+-]\d{2}:?\d{2})$/;
const MAX_RANGE_DAYS = 366;

function tzZoneLabel(tz: string, dt: DateTime): string {
  if (tz === 'Asia/Kolkata') return 'IST';
  return dt.offsetNameShort ?? tz;
}

function parseBoundary(raw: string, tz: string, field: 'from' | 'to'): DateTime {
  if (DATE_ONLY_RE.test(raw)) {
    const dt = DateTime.fromISO(raw, { zone: tz }).startOf('day');
    if (!dt.isValid) {
      throw new AppException(400, 'VALIDATION_ERROR', `Invalid date for ${field}: ${raw}`);
    }
    return dt;
  }

  if (!OFFSET_DATETIME_RE.test(raw)) {
    throw new AppException(
      400,
      'VALIDATION_ERROR',
      `Naive datetime without timezone offset or Z is rejected for ${field}: ${raw}`,
    );
  }

  const dt = DateTime.fromISO(raw, { setZone: true });
  if (!dt.isValid) {
    throw new AppException(400, 'VALIDATION_ERROR', `Invalid datetime for ${field}: ${raw}`);
  }
  return dt.setZone(tz);
}

/**
 * Resolves a DateRangeSpec into a half-open UTC interval [from, to) anchored in businessTz.
 */
export function resolveRange(
  spec: DateRangeSpec,
  nowUtcIso: string,
  businessTz = DEFAULT_BUSINESS_TZ,
): ResolvedRange {
  const nowUtc = DateTime.fromISO(nowUtcIso, { zone: 'utc' });
  if (!nowUtc.isValid) {
    throw new AppException(500, 'INTERNAL_ERROR', `Invalid clock timestamp: ${nowUtcIso}`);
  }
  const nowLocal = nowUtc.setZone(businessTz);
  const zoneLabel = tzZoneLabel(businessTz, nowLocal);

  if (typeof spec === 'string') {
    const todayStart = nowLocal.startOf('day');
    let start: DateTime;
    let end: DateTime;
    let label: string;

    switch (spec) {
      case 'today':
        start = todayStart;
        end = todayStart.plus({ days: 1 });
        label = `Today · ${start.toFormat('d LLL')} (${zoneLabel})`;
        break;
      case 'yesterday':
        start = todayStart.minus({ days: 1 });
        end = todayStart;
        label = `Yesterday · ${start.toFormat('d LLL')} (${zoneLabel})`;
        break;
      case 'last_7d':
        start = todayStart.minus({ days: 6 });
        end = todayStart.plus({ days: 1 });
        label = `Last 7 days · ${start.toFormat('d LLL')}–${todayStart.toFormat('d LLL')} (${zoneLabel})`;
        break;
      case 'last_month': {
        const firstOfThisMonth = todayStart.startOf('month');
        start = firstOfThisMonth.minus({ months: 1 });
        end = firstOfThisMonth;
        label = `${start.toFormat('LLL yyyy')} (${zoneLabel})`;
        break;
      }
    }

    return {
      from: start.toUTC().toISO({ suppressMilliseconds: false })!,
      to: end.toUTC().toISO({ suppressMilliseconds: false })!,
      label,
      tz: businessTz,
    };
  }

  const start = parseBoundary(spec.from, businessTz, 'from');
  const end = parseBoundary(spec.to, businessTz, 'to');
  if (start >= end) {
    throw new AppException(400, 'VALIDATION_ERROR', 'Date range must satisfy from < to');
  }
  const spanDays = end.diff(start, 'days').days;
  if (spanDays > MAX_RANGE_DAYS) {
    throw new AppException(
      400,
      'VALIDATION_ERROR',
      `Date range span (${Math.ceil(spanDays)} days) exceeds maximum ${MAX_RANGE_DAYS} days`,
    );
  }

  return {
    from: start.toUTC().toISO({ suppressMilliseconds: false })!,
    to: end.toUTC().toISO({ suppressMilliseconds: false })!,
    label: `${start.toFormat('d LLL HH:mm')}–${end.toFormat('d LLL HH:mm')} (${zoneLabel})`,
    tz: businessTz,
  };
}

/**
 * Formats an ISO-8601 UTC timestamp for display in businessTz with its zone label.
 */
export function formatInBusinessTz(
  isoUtc: string,
  options?: {
    tz?: string;
    nowUtcIso?: string;
    includeTime?: boolean;
  },
): string {
  const tz = options?.tz ?? DEFAULT_BUSINESS_TZ;
  const dt = DateTime.fromISO(isoUtc, { zone: 'utc' }).setZone(tz);
  if (!dt.isValid) return isoUtc;
  const zoneLabel = tzZoneLabel(tz, dt);
  const includeTime = options?.includeTime ?? true;

  let prefix = '';
  if (options?.nowUtcIso) {
    const nowLocal = DateTime.fromISO(options.nowUtcIso, { zone: 'utc' }).setZone(tz);
    if (nowLocal.isValid) {
      if (dt.hasSame(nowLocal, 'day')) {
        prefix = 'Today · ';
      } else if (dt.hasSame(nowLocal.minus({ days: 1 }), 'day')) {
        prefix = 'Yesterday · ';
      }
    }
  }

  const datePart = includeTime ? dt.toFormat('d LLL, HH:mm') : dt.toFormat('d LLL');
  return `${prefix}${datePart} (${zoneLabel})`;
}

/**
 * Returns YYYY-MM-DD calendar date in businessTz for a UTC ISO timestamp.
 */
export function toBusinessDateKey(isoUtc: string, tz = DEFAULT_BUSINESS_TZ): string {
  const dt = DateTime.fromISO(isoUtc, { zone: 'utc' }).setZone(tz);
  if (!dt.isValid) return isoUtc.slice(0, 10);
  return dt.toFormat('yyyy-MM-dd');
}

/**
 * Converts an IST/businessTz wall-clock date + HH:mm into an ISO-8601 UTC string.
 */
export function businessWallClockToUtc(
  businessDateYmd: string,
  hour: number,
  minute: number,
  second = 0,
  tz = DEFAULT_BUSINESS_TZ,
): string {
  const dt = DateTime.fromISO(businessDateYmd, { zone: tz }).set({
    hour,
    minute,
    second,
    millisecond: 0,
  });
  return dt.toUTC().toISO({ suppressMilliseconds: false })!;
}
