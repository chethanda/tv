import { describe, expect, it } from 'vitest';
import {
  enumerateBillingMonths,
  getBillingCycleContext,
  getBillWindowDates,
  getInitialBillingStartMonth,
} from '../src/modules/billing/billing.service';

describe('10th-of-month billing cycle & window calculations (Asia/Kolkata)', () => {
  it('activates current month on the 10th IST and keeps previous month active on 1st-9th', () => {
    // 2027-01-09 23:59 IST -> active cycle is still 2026-12; next bill opens 2027-01-10
    const jan9LateIst = new Date('2027-01-09T18:29:00.000Z');
    const ctxJan9 = getBillingCycleContext(jan9LateIst, 'Asia/Kolkata');
    expect(ctxJan9.currentCalendarMonth).toBe('2027-01');
    expect(ctxJan9.activeBillingMonth).toBe('2026-12');
    expect(ctxJan9.nextBillDate).toBe('2027-01-10');
    expect(ctxJan9.isCollectionWindow).toBe(false);

    // 2027-01-10 00:05 IST (2027-01-09 18:35Z) -> active cycle switches to 2027-01
    const jan10EarlyIst = new Date('2027-01-09T18:35:00.000Z');
    const ctxJan10 = getBillingCycleContext(jan10EarlyIst, 'Asia/Kolkata');
    expect(ctxJan10.activeBillingMonth).toBe('2027-01');
    expect(ctxJan10.nextBillDate).toBe('2027-02-10');
    expect(ctxJan10.isCollectionWindow).toBe(true);
  });

  it('tracks 10th-20th collection window and overdue boundary accurately', () => {
    const dec18 = new Date('2026-12-18T05:00:00.000Z');
    const ctx18 = getBillingCycleContext(dec18, 'Asia/Kolkata');
    expect(ctx18.isCollectionWindow).toBe(true);
    expect(ctx18.isOverduePeriod).toBe(false);

    const dec21 = new Date('2026-12-21T05:00:00.000Z');
    const ctx21 = getBillingCycleContext(dec21, 'Asia/Kolkata');
    expect(ctx21.isCollectionWindow).toBe(false);
    expect(ctx21.isOverduePeriod).toBe(true);
  });

  it('assigns initial billingStartMonth so day 1-9 new customers open on the upcoming 10th', () => {
    const jan4 = new Date('2027-01-04T06:00:00.000Z');
    const startJan4 = getInitialBillingStartMonth(jan4, 'Asia/Kolkata');
    const ctxJan4 = getBillingCycleContext(jan4, 'Asia/Kolkata');
    expect(startJan4).toBe('2027-01');
    expect(ctxJan4.activeBillingMonth).toBe('2026-12');
    expect(enumerateBillingMonths(startJan4, ctxJan4.activeBillingMonth!)).toEqual([]);

    // On Jan 10, that same customer is immediately billable for 2027-01
    const jan10 = new Date('2027-01-10T06:00:00.000Z');
    const ctxJan10 = getBillingCycleContext(jan10, 'Asia/Kolkata');
    expect(enumerateBillingMonths(startJan4, ctxJan10.activeBillingMonth!)).toEqual(['2027-01']);
  });

  it('enumerates skipped months and produces 10th-20th IST window timestamps', () => {
    expect(enumerateBillingMonths('2026-12', '2027-03')).toEqual([
      '2026-12',
      '2027-01',
      '2027-02',
      '2027-03',
    ]);
    const w = getBillWindowDates('2027-01', 'Asia/Kolkata');
    expect(w.monthLabel).toBe('Jan 2027');
    expect(w.windowLabel).toBe('10–20 Jan 2027');
    expect(w.cycleStartDate.toISOString()).toBe('2027-01-09T18:30:00.000Z');
    expect(w.dueEndDate.toISOString()).toBe('2027-01-20T18:29:59.999Z');
  });
});
