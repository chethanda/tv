import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { CustomerStatus, MonthlyBillStatus, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { getAppTimeZone } from '../../utils/dateRange';

dayjs.extend(utc);
dayjs.extend(timezone);

export const MIN_BILLING_START_MONTH = '2026-12';
const BILLING_CYCLE_DAY = 10;
const BILLING_WINDOW_END_DAY = 20;
const BILL_ENSURE_CACHE_TTL_MS = 60_000;

let cachedEnsuredMonth: string | null = null;
let cachedEnsuredAtMs = 0;

export function invalidateBillingCycleCache() {
  cachedEnsuredMonth = null;
  cachedEnsuredAtMs = 0;
}

export interface BillingCycleContext {
  currentCalendarMonth: string;
  activeBillingMonth: string | null;
  todayDay: number;
  isCollectionWindow: boolean;
  isOverduePeriod: boolean;
  nextBillDate: string;
}

/**
 * Resolves the active 10th-of-month billing cycle in APP_TIMEZONE (Asia/Kolkata).
 * On days 10..end, active cycle is current month. On days 1..9, active cycle is previous month.
 */
export function getBillingCycleContext(
  referenceNow?: Date,
  timeZone = getAppTimeZone(),
): BillingCycleContext {
  const nowInTz = referenceNow ? dayjs(referenceNow).tz(timeZone) : dayjs().tz(timeZone);
  const todayDay = nowInTz.date();
  const currentCalendarMonth = nowInTz.format('YYYY-MM');

  const candidateActive =
    todayDay >= BILLING_CYCLE_DAY
      ? currentCalendarMonth
      : nowInTz.subtract(1, 'month').format('YYYY-MM');

  const activeBillingMonth =
    candidateActive >= MIN_BILLING_START_MONTH ? candidateActive : null;

  const nextBillDate =
    todayDay >= BILLING_CYCLE_DAY
      ? nowInTz.add(1, 'month').date(BILLING_CYCLE_DAY).format('YYYY-MM-DD')
      : nowInTz.date(BILLING_CYCLE_DAY).format('YYYY-MM-DD');

  return {
    currentCalendarMonth,
    activeBillingMonth,
    todayDay,
    isCollectionWindow: todayDay >= BILLING_CYCLE_DAY && todayDay <= BILLING_WINDOW_END_DAY,
    isOverduePeriod: todayDay > BILLING_WINDOW_END_DAY,
    nextBillDate:
      nextBillDate < `${MIN_BILLING_START_MONTH}-10`
        ? `${MIN_BILLING_START_MONTH}-10`
        : nextBillDate,
  };
}

/**
 * Customers created/imported on days 10..end start in current month immediately;
 * customers created/imported on days 1..9 start in current month and open on the upcoming 10th.
 */
export function getInitialBillingStartMonth(
  referenceNow?: Date,
  timeZone = getAppTimeZone(),
): string {
  const nowInTz = referenceNow ? dayjs(referenceNow).tz(timeZone) : dayjs().tz(timeZone);
  const currentMonth = nowInTz.format('YYYY-MM');
  return currentMonth >= MIN_BILLING_START_MONTH ? currentMonth : MIN_BILLING_START_MONTH;
}

export function enumerateBillingMonths(startMonth: string, endMonth: string): string[] {
  const effectiveStart = startMonth >= MIN_BILLING_START_MONTH ? startMonth : MIN_BILLING_START_MONTH;
  if (effectiveStart > endMonth) return [];

  const [sy, sm] = effectiveStart.split('-').map(Number);
  const [ey, em] = endMonth.split('-').map(Number);
  if (!sy || !sm || !ey || !em) return [];

  const months: string[] = [];
  let year = sy;
  let month = sm;
  let guard = 0;

  while ((year < ey || (year === ey && month <= em)) && guard < 120) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    guard += 1;
  }

  return months;
}

export function getBillWindowDates(billingMonth: string, timeZone = getAppTimeZone()) {
  const cycleStart = dayjs.tz(`${billingMonth}-10`, timeZone).startOf('day');
  const dueEnd = dayjs.tz(`${billingMonth}-20`, timeZone).endOf('day');
  return {
    cycleStartDate: cycleStart.toDate(),
    dueEndDate: dueEnd.toDate(),
    monthLabel: cycleStart.format('MMM YYYY'),
    windowLabel: `10–20 ${cycleStart.format('MMM YYYY')}`,
  };
}

/**
 * Ensures monthly bills exist for all active, non-archived customers from their billingStartMonth
 * through the current active 10th-of-month billing cycle. Uses set-based SQL INSERT ... ON CONFLICT DO NOTHING.
 */
export async function ensureActiveMonthlyBills(
  referenceNow?: Date,
  timeZone = getAppTimeZone(),
): Promise<BillingCycleContext> {
  const ctx = getBillingCycleContext(referenceNow, timeZone);
  if (!ctx.activeBillingMonth) return ctx;

  const nowMs = Date.now();
  if (
    !referenceNow &&
    cachedEnsuredMonth === ctx.activeBillingMonth &&
    nowMs - cachedEnsuredAtMs < BILL_ENSURE_CACHE_TTL_MS
  ) {
    return ctx;
  }

  const earliestStartRow = await prisma.$queryRaw<Array<{ minMonth: string | null }>>`
    SELECT MIN(c.billing_start_month) AS "minMonth"
    FROM customers c
    WHERE c.is_archived = false
      AND c.status = 'ACTIVE'
      AND c.billing_start_month <= ${ctx.activeBillingMonth}
  `;
  const minMonth = earliestStartRow[0]?.minMonth;
  if (!minMonth) {
    if (!referenceNow) {
      cachedEnsuredMonth = ctx.activeBillingMonth;
      cachedEnsuredAtMs = nowMs;
    }
    return ctx;
  }

  const months = enumerateBillingMonths(minMonth, ctx.activeBillingMonth);
  if (months.length > 0) {
    const cycleStarts = months.map((m) => getBillWindowDates(m, timeZone).cycleStartDate);
    const dueEnds = months.map((m) => getBillWindowDates(m, timeZone).dueEndDate);

    await prisma.$executeRaw`
      WITH target_months AS (
        SELECT
          m.billing_month,
          m.cycle_start_date,
          m.due_end_date
        FROM unnest(
          ${months}::text[],
          ${cycleStarts}::timestamp[],
          ${dueEnds}::timestamp[]
        ) AS m(billing_month, cycle_start_date, due_end_date)
      )
      INSERT INTO customer_monthly_bills (
        id,
        customer_id,
        billing_month,
        cycle_start_date,
        due_end_date,
        billed_amount,
        paid_amount,
        status,
        created_at,
        updated_at
      )
      SELECT
        gen_random_uuid(),
        c.id,
        tm.billing_month,
        tm.cycle_start_date,
        tm.due_end_date,
        c.price,
        0,
        CASE
          WHEN c.price = 0 THEN 'PAID'::"MonthlyBillStatus"
          ELSE 'UNPAID'::"MonthlyBillStatus"
        END,
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP
      FROM customers c
      CROSS JOIN target_months tm
      WHERE c.is_archived = false
        AND c.status = 'ACTIVE'
        AND c.billing_start_month <= tm.billing_month
      ON CONFLICT (customer_id, billing_month) DO NOTHING
    `;
  }

  if (!referenceNow) {
    cachedEnsuredMonth = ctx.activeBillingMonth;
    cachedEnsuredAtMs = nowMs;
  }
  return ctx;
}

/**
 * Ensures bills for a single customer inside an active transaction and optionally syncs
 * the current active cycle's billedAmount if customer price changed.
 */
export async function ensureCustomerBillsInTx(
  tx: Prisma.TransactionClient,
  customer: {
    id: string;
    price: Prisma.Decimal | number;
    status: CustomerStatus;
    isArchived: boolean;
    billingStartMonth: string;
  },
  options?: { syncCurrentCyclePrice?: boolean; referenceNow?: Date },
): Promise<BillingCycleContext> {
  const ctx = getBillingCycleContext(options?.referenceNow);
  if (!ctx.activeBillingMonth || customer.isArchived || customer.status !== CustomerStatus.ACTIVE) {
    return ctx;
  }

  const months = enumerateBillingMonths(customer.billingStartMonth, ctx.activeBillingMonth);
  if (months.length === 0) return ctx;

  const existing = await tx.customerMonthlyBill.findMany({
    where: { customerId: customer.id, billingMonth: { in: months } },
  });
  const existingMap = new Map(existing.map((b) => [b.billingMonth, b]));
  const priceNum = Number(customer.price);

  const missingData = months
    .filter((m) => !existingMap.has(m))
    .map((m) => {
      const { cycleStartDate, dueEndDate } = getBillWindowDates(m);
      return {
        customerId: customer.id,
        billingMonth: m,
        cycleStartDate,
        dueEndDate,
        billedAmount: priceNum,
        paidAmount: 0,
        status: priceNum === 0 ? MonthlyBillStatus.PAID : MonthlyBillStatus.UNPAID,
      };
    });

  if (missingData.length > 0) {
    await tx.customerMonthlyBill.createMany({
      data: missingData,
      skipDuplicates: true,
    });
  }

  if (options?.syncCurrentCyclePrice && ctx.activeBillingMonth) {
    const currentBill = existingMap.get(ctx.activeBillingMonth);
    if (
      currentBill &&
      currentBill.status !== MonthlyBillStatus.FROZEN &&
      currentBill.status !== MonthlyBillStatus.WAIVED &&
      Number(currentBill.billedAmount) !== priceNum
    ) {
      const paidNum = Number(currentBill.paidAmount);
      const nextStatus =
        priceNum === 0 || paidNum >= priceNum
          ? MonthlyBillStatus.PAID
          : paidNum > 0
            ? MonthlyBillStatus.PARTIAL
            : MonthlyBillStatus.UNPAID;

      await tx.customerMonthlyBill.update({
        where: { id: currentBill.id },
        data: {
          billedAmount: priceNum,
          status: nextStatus,
        },
      });
    }
  }

  return ctx;
}

/**
 * Records FROZEN ($0) placeholder rows for months elapsed while a customer was frozen/disconnected
 * so unfreezing or restoring resumes billing cleanly from the current cycle without retroactive charges.
 */
export async function markSkippedFrozenMonthsInTx(
  tx: Prisma.TransactionClient,
  customerId: string,
  fromMonth: string,
  toMonthExclusive: string,
) {
  if (!fromMonth || fromMonth >= toMonthExclusive) return;
  const allMonths = enumerateBillingMonths(fromMonth, toMonthExclusive).filter(
    (m) => m < toMonthExclusive,
  );
  if (allMonths.length === 0) return;

  await tx.customerMonthlyBill.createMany({
    data: allMonths.map((m) => {
      const { cycleStartDate, dueEndDate } = getBillWindowDates(m);
      return {
        customerId,
        billingMonth: m,
        cycleStartDate,
        dueEndDate,
        billedAmount: 0,
        paidAmount: 0,
        status: MonthlyBillStatus.FROZEN,
      };
    }),
    skipDuplicates: true,
  });
}

export interface DueMonthItem {
  billId: string;
  billingMonth: string;
  monthLabel: string;
  windowLabel: string;
  cycleStartDate: string;
  dueEndDate: string;
  billedAmount: number;
  paidAmount: number;
  dueAmount: number;
  status: MonthlyBillStatus;
  isOverdue: boolean;
}

export interface CustomerBillingSummary {
  expectedAmount: number;
  collectedAmount: number;
  outstandingAmount: number;
  totalDue: number;
  paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID';
  canCollect: boolean;
  isUpToDate: boolean;
  unpaidMonthsCount: number;
  nextBillDate: string;
  isCollectionWindow: boolean;
  activeBillingMonth: string | null;
  dueMonths: DueMonthItem[];
}

export async function getCustomersBillingSummaryMap(
  customers: Array<{
    id: string;
    price: Prisma.Decimal | number;
    status: CustomerStatus;
    isArchived: boolean;
  }>,
  referenceNow?: Date,
): Promise<Map<string, CustomerBillingSummary>> {
  const ctx = getBillingCycleContext(referenceNow);
  const now = referenceNow ?? new Date();
  const ids = customers.map((c) => c.id);
  const result = new Map<string, CustomerBillingSummary>();
  if (ids.length === 0) return result;

  const bills = await prisma.customerMonthlyBill.findMany({
    where: {
      customerId: { in: ids },
      ...(ctx.activeBillingMonth ? { billingMonth: { lte: ctx.activeBillingMonth } } : {}),
    },
    orderBy: { billingMonth: 'asc' },
  });

  const billsByCustomer = new Map<string, typeof bills>();
  for (const b of bills) {
    const arr = billsByCustomer.get(b.customerId) ?? [];
    arr.push(b);
    billsByCustomer.set(b.customerId, arr);
  }

  for (const cust of customers) {
    const custBills = billsByCustomer.get(cust.id) ?? [];
    let expectedAmount = 0;
    let collectedAmount = 0;
    let totalDue = 0;
    let hasPartial = false;
    const dueMonths: DueMonthItem[] = [];

    for (const b of custBills) {
      if (b.status === MonthlyBillStatus.FROZEN || b.status === MonthlyBillStatus.WAIVED) {
        continue;
      }
      const billed = Number(b.billedAmount);
      const paid = Number(b.paidAmount);
      const due = Math.max(0, Number((billed - paid).toFixed(2)));
      expectedAmount += billed;
      collectedAmount += paid;

      if (due > 0 && (b.status === MonthlyBillStatus.UNPAID || b.status === MonthlyBillStatus.PARTIAL)) {
        totalDue += due;
        if (paid > 0) hasPartial = true;
        const { monthLabel, windowLabel } = getBillWindowDates(b.billingMonth);
        dueMonths.push({
          billId: b.id,
          billingMonth: b.billingMonth,
          monthLabel,
          windowLabel,
          cycleStartDate: b.cycleStartDate.toISOString(),
          dueEndDate: b.dueEndDate.toISOString(),
          billedAmount: Number(billed.toFixed(2)),
          paidAmount: Number(paid.toFixed(2)),
          dueAmount: due,
          status: b.status,
          isOverdue: now.getTime() > b.dueEndDate.getTime(),
        });
      }
    }

    const totalDueRounded = Number(totalDue.toFixed(2));
    const expectedRounded = Number(expectedAmount.toFixed(2));
    const collectedRounded = Number(collectedAmount.toFixed(2));
    const paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID' =
      totalDueRounded === 0 ? 'PAID' : hasPartial ? 'PARTIAL' : 'UNPAID';

    const canCollect =
      !cust.isArchived && cust.status !== CustomerStatus.DISCONNECTED && totalDueRounded > 0;
    const isUpToDate =
      !cust.isArchived && cust.status === CustomerStatus.ACTIVE && totalDueRounded === 0;

    result.set(cust.id, {
      expectedAmount: expectedRounded,
      collectedAmount: collectedRounded,
      outstandingAmount: totalDueRounded,
      totalDue: totalDueRounded,
      paymentStatus,
      canCollect,
      isUpToDate,
      unpaidMonthsCount: dueMonths.length,
      nextBillDate: ctx.nextBillDate,
      isCollectionWindow: ctx.isCollectionWindow,
      activeBillingMonth: ctx.activeBillingMonth,
      dueMonths,
    });
  }

  return result;
}
