import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { BadRequestError } from './errors';

dayjs.extend(utc);
dayjs.extend(timezone);

export const DEFAULT_APP_TIMEZONE = 'Asia/Kolkata';

export function getAppTimeZone(): string {
  const candidate =
    process.env.APP_TIMEZONE ||
    process.env.TZ ||
    DEFAULT_APP_TIMEZONE;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_APP_TIMEZONE;
  }
}

export interface ResolvedDateRange {
  startDate: Date;
  endDate: Date;
  startIso: string;
  endIso: string;
}

function parseDateInTimezone(raw: string, timeZone: string) {
  const trimmed = raw.trim();
  // Explicit UTC/offset strings must preserve their instant before converting to APP_TIMEZONE.
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    return dayjs(trimmed).tz(timeZone);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = dayjs.tz(trimmed, timeZone);
    if (!parsed.isValid() || parsed.format('YYYY-MM-DD') !== trimmed) {
      throw new BadRequestError(`Invalid calendar date: ${trimmed}`);
    }
    return parsed;
  }
  return dayjs.tz(trimmed, timeZone);
}

/**
 * Resolve optional startDate/endDate query params in APP_TIMEZONE (default Asia/Kolkata).
 * Stored PostgreSQL timestamps remain UTC; boundaries align to midnight..23:59:59.999 in APP_TIMEZONE.
 */
export function resolveDateRange(
  startStr?: string,
  endStr?: string,
  referenceNow?: Date,
  timeZone = getAppTimeZone(),
): ResolvedDateRange {
  const nowInTz = referenceNow ? dayjs(referenceNow).tz(timeZone) : dayjs().tz(timeZone);
  const start = startStr
    ? parseDateInTimezone(startStr, timeZone).startOf('day')
    : nowInTz.startOf('month');
  const end = endStr
    ? parseDateInTimezone(endStr, timeZone).endOf('day')
    : nowInTz.endOf('month');

  if (!start.isValid() || !end.isValid()) {
    throw new BadRequestError('Invalid date range supplied');
  }
  if (start.isAfter(end)) {
    throw new BadRequestError('startDate cannot be after endDate');
  }

  return {
    startDate: start.toDate(),
    endDate: end.toDate(),
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

export function getDayBoundsInTimezone(referenceNow?: Date, timeZone = getAppTimeZone()) {
  const nowInTz = referenceNow ? dayjs(referenceNow).tz(timeZone) : dayjs().tz(timeZone);
  return {
    start: nowInTz.startOf('day').toDate(),
    end: nowInTz.endOf('day').toDate(),
  };
}

export function getMonthBoundsInTimezone(referenceNow?: Date, timeZone = getAppTimeZone()) {
  const nowInTz = referenceNow ? dayjs(referenceNow).tz(timeZone) : dayjs().tz(timeZone);
  return {
    start: nowInTz.startOf('month').toDate(),
    end: nowInTz.endOf('month').toDate(),
  };
}

export function getMonthsAgoStartInTimezone(
  monthsAgo: number,
  referenceNow?: Date,
  timeZone = getAppTimeZone(),
): Date {
  const nowInTz = referenceNow ? dayjs(referenceNow).tz(timeZone) : dayjs().tz(timeZone);
  return nowInTz.subtract(monthsAgo, 'month').startOf('month').toDate();
}

export function formatInAppTimezone(
  date: Date,
  format: string,
  timeZone = getAppTimeZone(),
): string {
  return dayjs(date).tz(timeZone).format(format);
}
