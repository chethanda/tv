import { describe, expect, it } from 'vitest';
import {
  formatInAppTimezone,
  getDayBoundsInTimezone,
  getMonthBoundsInTimezone,
  getMonthsAgoStartInTimezone,
  resolveDateRange,
} from '../src/utils/dateRange';

describe('Asia/Kolkata production timezone date boundaries', () => {
  it('resolves IST midnight boundaries correctly regardless of UTC day shift', () => {
    // 2026-12-17 00:00:00.000 +05:30 === 2026-12-16 18:30:00.000Z
    // 2026-12-17 23:59:59.999 +05:30 === 2026-12-17 18:29:59.999Z
    const range = resolveDateRange('2026-12-17', '2026-12-17', undefined, 'Asia/Kolkata');
    expect(range.startIso).toBe('2026-12-16T18:30:00.000Z');
    expect(range.endIso).toBe('2026-12-17T18:29:59.999Z');
  });

  it('classifies early-morning IST payments (before 05:30 IST / UTC midnight) into the right IST day', () => {
    // 2026-12-17 00:05:00 IST == 2026-12-16 18:35:00Z
    const earlyMorningIst = new Date('2026-12-16T18:35:00.000Z');
    const bounds = getDayBoundsInTimezone(earlyMorningIst, 'Asia/Kolkata');

    expect(bounds.start.toISOString()).toBe('2026-12-16T18:30:00.000Z');
    expect(bounds.end.toISOString()).toBe('2026-12-17T18:29:59.999Z');
    expect(formatInAppTimezone(earlyMorningIst, 'YYYY-MM-DD HH:mm', 'Asia/Kolkata')).toBe(
      '2026-12-17 00:05',
    );
    // Stored timestamp instant must remain untouched
    expect(earlyMorningIst.toISOString()).toBe('2026-12-16T18:35:00.000Z');
  });

  it('resolves month boundaries in IST including month-start before 05:30 IST', () => {
    // Instant is 2026-12-01 01:00 IST (still Nov 30 19:30 UTC!)
    const dec1EarlyIst = new Date('2026-11-30T19:30:00.000Z');
    const monthBounds = getMonthBoundsInTimezone(dec1EarlyIst, 'Asia/Kolkata');

    expect(monthBounds.start.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(monthBounds.end.toISOString()).toBe('2026-12-31T18:29:59.999Z');
  });

  it('handles historical leap-year & year-end date ranges without double conversion', () => {
    const leapRange = resolveDateRange('2024-02-29', '2024-02-29', undefined, 'Asia/Kolkata');
    expect(leapRange.startIso).toBe('2024-02-28T18:30:00.000Z');
    expect(leapRange.endIso).toBe('2024-02-29T18:29:59.999Z');

    const decYearEnd = resolveDateRange(
      '2025-12-31T19:00:00.000Z', // 2026-01-01 00:30 IST!
      '2025-12-31T19:00:00.000Z',
      undefined,
      'Asia/Kolkata',
    );
    expect(decYearEnd.startIso).toBe('2025-12-31T18:30:00.000Z');
    expect(decYearEnd.endIso).toBe('2026-01-01T18:29:59.999Z');

    const sixMonthsAgo = getMonthsAgoStartInTimezone(
      5,
      new Date('2026-12-17T10:00:00.000Z'),
      'Asia/Kolkata',
    );
    expect(sixMonthsAgo.toISOString()).toBe('2026-06-30T18:30:00.000Z');
  });
});
