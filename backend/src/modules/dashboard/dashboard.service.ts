import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { AuthUser, getAccessibleLocalityIds } from '../../middleware/auth';
import {
  getAppTimeZone,
  getDayBoundsInTimezone,
  getMonthBoundsInTimezone,
  getMonthsAgoStartInTimezone,
  resolveDateRange,
} from '../../utils/dateRange';
import { ensureActiveMonthlyBills } from '../billing/billing.service';
import { computeWorkerHandoverStats, getHandoverSummary } from '../handovers/handovers.service';

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function buildAdminCustomerScopeSql(actorId: string, localityIds: string[]): Prisma.Sql {
  if (localityIds.length > 0) {
    return Prisma.sql`c.locality_id = ANY(${localityIds}::uuid[]) AND (c.admin_id = ${actorId}::uuid OR c.admin_id IS NULL)`;
  }
  return Prisma.sql`c.admin_id = ${actorId}::uuid`;
}

export async function getDashboardData(
  actor: AuthUser,
  query: { startDate?: string; endDate?: string },
) {
  const cycleCtx = await ensureActiveMonthlyBills();
  const { startDate, endDate, startIso, endIso } = resolveDateRange(query.startDate, query.endDate);

  if (actor.role === UserRole.SUPER_ADMIN) {
    return getSuperAdminDashboard(startDate, endDate, startIso, endIso, cycleCtx.activeBillingMonth);
  }
  if (actor.role === UserRole.ADMIN) {
    return getAdminDashboard(actor, startDate, endDate, startIso, endIso, cycleCtx.activeBillingMonth);
  }
  return getWorkerDashboard(actor, startDate, endDate, startIso, endIso, cycleCtx.activeBillingMonth);
}

async function getSuperAdminDashboard(
  startDate: Date,
  endDate: Date,
  startIso: string,
  endIso: string,
  activeBillingMonth: string | null,
) {
  const tz = getAppTimeZone();
  const sixMonthsStart = getMonthsAgoStartInTimezone(5, undefined, tz);
  const activeMonthLimitSql = activeBillingMonth
    ? Prisma.sql`AND b.billing_month <= ${activeBillingMonth}`
    : Prisma.sql`AND FALSE`;

  const [
    totalAdmins,
    totalWorkers,
    totalLocalities,
    totalPaymentsCount,
    localityRows,
    adminRows,
    dailyRows,
    monthlyRows,
  ] = await Promise.all([
    prisma.user.count({ where: { role: UserRole.ADMIN, deletedAt: null } }),
    prisma.user.count({ where: { role: UserRole.WORKER, deletedAt: null } }),
    prisma.locality.count({ where: { isActive: true } }),
    prisma.payment.count({
      where: {
        isReversed: false,
        paymentDate: { gte: startDate, lte: endDate },
        customer: { isArchived: false },
      },
    }),
    // FULL OUTER JOIN between active localities and non-archived customer_agg preserves global customer sums
    // even if a non-archived customer sits in an inactive locality, without loading raw rows into Node.js.
    prisma.$queryRaw<
      Array<{
        localityId: string | null;
        localityName: string | null;
        isActive: boolean | null;
        customerCount: number;
        activeCount: number;
        expectedAmount: number;
        collectedAmount: number;
        outstandingAmount: number;
      }>
    >`
      WITH cust_agg AS (
        SELECT
          c.locality_id,
          COUNT(*)::int AS customer_count,
          COUNT(*) FILTER (WHERE c.status = 'ACTIVE')::int AS active_count,
          COALESCE(SUM(CASE WHEN c.status = 'ACTIVE' THEN c.price ELSE 0 END), 0)::float8 AS expected_amount
        FROM customers c
        WHERE c.is_archived = false
        GROUP BY c.locality_id
      ),
      bill_agg AS (
        SELECT
          c.locality_id,
          COALESCE(SUM(GREATEST(0, b.billed_amount - b.paid_amount)) FILTER (WHERE b.status IN ('UNPAID', 'PARTIAL')), 0)::float8 AS outstanding_amount
        FROM customer_monthly_bills b
        INNER JOIN customers c ON c.id = b.customer_id
        WHERE c.is_archived = false
          AND b.status IN ('UNPAID', 'PARTIAL')
          ${activeMonthLimitSql}
        GROUP BY c.locality_id
      ),
      pay_agg AS (
        SELECT
          c.locality_id,
          COALESCE(SUM(p.amount), 0)::float8 AS collected_amount
        FROM payments p
        INNER JOIN customers c ON c.id = p.customer_id
        WHERE p.is_reversed = false
          AND p.payment_date >= ${startDate}
          AND p.payment_date <= ${endDate}
          AND c.is_archived = false
        GROUP BY c.locality_id
      ),
      combined_loc AS (
        SELECT
          COALESCE(ca.locality_id, pa.locality_id, ba.locality_id) AS locality_id,
          COALESCE(ca.customer_count, 0)::int AS customer_count,
          COALESCE(ca.active_count, 0)::int AS active_count,
          COALESCE(ca.expected_amount, 0)::float8 AS expected_amount,
          COALESCE(pa.collected_amount, 0)::float8 AS collected_amount,
          COALESCE(ba.outstanding_amount, 0)::float8 AS outstanding_amount
        FROM cust_agg ca
        FULL OUTER JOIN pay_agg pa ON pa.locality_id = ca.locality_id
        FULL OUTER JOIN bill_agg ba ON ba.locality_id = COALESCE(ca.locality_id, pa.locality_id)
      )
      SELECT
        l.id AS "localityId",
        l.name AS "localityName",
        l.is_active AS "isActive",
        COALESCE(cl.customer_count, 0)::int AS "customerCount",
        COALESCE(cl.active_count, 0)::int AS "activeCount",
        COALESCE(cl.expected_amount, 0)::float8 AS "expectedAmount",
        COALESCE(cl.collected_amount, 0)::float8 AS "collectedAmount",
        COALESCE(cl.outstanding_amount, 0)::float8 AS "outstandingAmount"
      FROM localities l
      FULL OUTER JOIN combined_loc cl ON cl.locality_id = l.id
      WHERE (l.id IS NULL OR l.is_active = true OR cl.locality_id IS NOT NULL)
      ORDER BY l.name ASC NULLS LAST
    `,
    prisma.$queryRaw<
      Array<{
        adminId: string;
        adminName: string;
        isActive: boolean;
        localityCount: number;
        workerCount: number;
        collectedAmount: number;
        paymentCount: number;
      }>
    >`
      WITH pay_agg AS (
        SELECT
          p.admin_id,
          COALESCE(SUM(p.amount), 0)::float8 AS collected_amount,
          COUNT(*)::int AS payment_count
        FROM payments p
        INNER JOIN customers c ON c.id = p.customer_id
        WHERE p.is_reversed = false
          AND p.payment_date >= ${startDate}
          AND p.payment_date <= ${endDate}
          AND p.admin_id IS NOT NULL
          AND c.is_archived = false
        GROUP BY p.admin_id
      ),
      loc_counts AS (
        SELECT al.admin_id, COUNT(*)::int AS locality_count
        FROM admin_localities al
        INNER JOIN localities l ON l.id = al.locality_id
        WHERE l.is_active = true
        GROUP BY al.admin_id
      ),
      wrk_counts AS (
        SELECT parent_admin_id, COUNT(*)::int AS worker_count
        FROM users
        WHERE parent_admin_id IS NOT NULL
          AND role = 'WORKER'
          AND deleted_at IS NULL
        GROUP BY parent_admin_id
      )
      SELECT
        u.id AS "adminId",
        u.name AS "adminName",
        u.is_active AS "isActive",
        COALESCE(lc.locality_count, 0)::int AS "localityCount",
        COALESCE(wc.worker_count, 0)::int AS "workerCount",
        COALESCE(pa.collected_amount, 0)::float8 AS "collectedAmount",
        COALESCE(pa.payment_count, 0)::int AS "paymentCount"
      FROM users u
      LEFT JOIN pay_agg pa ON pa.admin_id = u.id
      LEFT JOIN loc_counts lc ON lc.admin_id = u.id
      LEFT JOIN wrk_counts wc ON wc.parent_admin_id = u.id
      WHERE u.role = 'ADMIN'
        AND u.deleted_at IS NULL
    `,
    prisma.$queryRaw<Array<{ date: string; amount: number; count: number }>>`
      SELECT
        to_char((p.payment_date AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS date,
        COALESCE(SUM(p.amount), 0)::float8 AS amount,
        COUNT(*)::int AS count
      FROM payments p
      INNER JOIN customers c ON c.id = p.customer_id
      WHERE p.is_reversed = false
        AND p.payment_date >= ${startDate}
        AND p.payment_date <= ${endDate}
        AND c.is_archived = false
      GROUP BY 1
      ORDER BY 1 ASC
    `,
    prisma.$queryRaw<Array<{ month: string; amount: number; count: number }>>`
      SELECT
        to_char((p.payment_date AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM') AS month,
        COALESCE(SUM(p.amount), 0)::float8 AS amount,
        COUNT(*)::int AS count
      FROM payments p
      INNER JOIN customers c ON c.id = p.customer_id
      WHERE p.is_reversed = false
        AND p.payment_date >= ${sixMonthsStart}
        AND c.is_archived = false
      GROUP BY 1
      ORDER BY 1 ASC
    `,
  ]);

  let totalCustomers = 0;
  let activeCustomers = 0;
  let expectedCollection = 0;
  let totalCollected = 0;
  let totalOutstanding = 0;
  const localityWiseCollections = [];

  for (const row of localityRows) {
    totalCustomers += Number(row.customerCount);
    activeCustomers += Number(row.activeCount);
    expectedCollection += Number(row.expectedAmount);
    totalCollected += Number(row.collectedAmount);
    totalOutstanding += Number(row.outstandingAmount);

    if (row.localityId && row.isActive) {
      const exp = round2(Number(row.expectedAmount));
      const col = round2(Number(row.collectedAmount));
      const out = round2(Number(row.outstandingAmount));
      localityWiseCollections.push({
        localityId: row.localityId,
        localityName: row.localityName ?? '',
        customerCount: Number(row.customerCount),
        expectedAmount: exp,
        collectedAmount: col,
        outstandingAmount: out,
      });
    }
  }

  const expectedRounded = round2(expectedCollection);
  const collectedRounded = round2(totalCollected);
  const outstandingAmount = round2(totalOutstanding);
  const collectionPercentage =
    expectedRounded > 0 ? round2((collectedRounded / expectedRounded) * 100) : 0;

  return {
    role: UserRole.SUPER_ADMIN,
    dateRange: { startDate: startIso, endDate: endIso },
    summary: {
      totalAdmins,
      totalWorkers,
      totalCustomers,
      activeCustomers,
      totalLocalities,
      expectedCollection: expectedRounded,
      totalCollected: collectedRounded,
      totalPaymentsCount,
      outstandingAmount,
      collectionPercentage,
    },
    localityWiseCollections,
    adminWiseCollections: adminRows.map((a) => ({
      adminId: a.adminId,
      adminName: a.adminName,
      isActive: a.isActive,
      localityCount: Number(a.localityCount),
      workerCount: Number(a.workerCount),
      collectedAmount: round2(Number(a.collectedAmount)),
      paymentCount: Number(a.paymentCount),
    })),
    dailyTrends: dailyRows.map((d) => ({
      date: d.date,
      amount: round2(Number(d.amount)),
      count: Number(d.count),
    })),
    monthlyTrends: monthlyRows.map((m) => ({
      month: m.month,
      amount: round2(Number(m.amount)),
      count: Number(m.count),
    })),
  };
}

async function getAdminDashboard(
  actor: AuthUser,
  startDate: Date,
  endDate: Date,
  startIso: string,
  endIso: string,
  activeBillingMonth: string | null,
) {
  const localityIds = (await getAccessibleLocalityIds(actor)) ?? [];
  const { start: todayStart, end: todayEnd } = getDayBoundsInTimezone();
  const scopeSql = buildAdminCustomerScopeSql(actor.id, localityIds);
  const activeMonthLimitSql = activeBillingMonth
    ? Prisma.sql`AND b.billing_month <= ${activeBillingMonth}`
    : Prisma.sql`AND FALSE`;

  const [workers, localitySummaryRows, collectorRows, personalTodayAgg, adminHandover] =
    await Promise.all([
      prisma.user.findMany({
        where: { role: UserRole.WORKER, parentAdminId: actor.id, deletedAt: null },
        select: { id: true, name: true, isActive: true },
      }),
    prisma.$queryRaw<
      Array<{
        localityId: string | null;
        localityName: string | null;
        customerCount: number;
        paidCustomers: number;
        partiallyPaidCustomers: number;
        unpaidCustomers: number;
        expectedAmount: number;
        collectedAmount: number;
        outstandingAmount: number;
      }>
    >`
      WITH paid_by_cust AS (
        SELECT
          p.customer_id,
          COALESCE(SUM(p.amount), 0)::float8 AS collected_amt
        FROM payments p
        JOIN customers c ON c.id = p.customer_id
        WHERE p.is_reversed = false
          AND p.payment_date >= ${startDate}
          AND p.payment_date <= ${endDate}
          AND c.is_archived = false
          AND (${scopeSql})
        GROUP BY p.customer_id
      ),
      bill_by_cust AS (
        SELECT
          b.customer_id,
          COALESCE(SUM(GREATEST(0, b.billed_amount - b.paid_amount)) FILTER (WHERE b.status IN ('UNPAID', 'PARTIAL')), 0)::float8 AS total_due,
          BOOL_OR(b.status = 'PARTIAL') AS has_partial
        FROM customer_monthly_bills b
        JOIN customers c ON c.id = b.customer_id
        WHERE c.is_archived = false
          AND b.status IN ('UNPAID', 'PARTIAL')
          AND (${scopeSql})
          ${activeMonthLimitSql}
        GROUP BY b.customer_id
      ),
      cust_agg AS (
        SELECT
          c.locality_id,
          COUNT(*)::int AS customer_count,
          COUNT(*) FILTER (WHERE c.status = 'ACTIVE' AND COALESCE(bc.total_due, 0) = 0)::int AS paid_customers,
          COUNT(*) FILTER (WHERE c.status = 'ACTIVE' AND COALESCE(bc.total_due, 0) > 0 AND COALESCE(bc.has_partial, false))::int AS partial_customers,
          COUNT(*) FILTER (WHERE c.status = 'ACTIVE' AND COALESCE(bc.total_due, 0) > 0 AND NOT COALESCE(bc.has_partial, false))::int AS unpaid_customers,
          COALESCE(SUM(CASE WHEN c.status = 'ACTIVE' THEN c.price ELSE 0 END), 0)::float8 AS expected_amount,
          COALESCE(SUM(COALESCE(pc.collected_amt, 0)), 0)::float8 AS collected_amount,
          COALESCE(SUM(COALESCE(bc.total_due, 0)), 0)::float8 AS outstanding_amount
        FROM customers c
        LEFT JOIN paid_by_cust pc ON pc.customer_id = c.id
        LEFT JOIN bill_by_cust bc ON bc.customer_id = c.id
        WHERE c.is_archived = false
          AND (${scopeSql})
        GROUP BY c.locality_id
      )
      SELECT
        l.id AS "localityId",
        l.name AS "localityName",
        COALESCE(ca.customer_count, 0)::int AS "customerCount",
        COALESCE(ca.paid_customers, 0)::int AS "paidCustomers",
        COALESCE(ca.partial_customers, 0)::int AS "partiallyPaidCustomers",
        COALESCE(ca.unpaid_customers, 0)::int AS "unpaidCustomers",
        COALESCE(ca.expected_amount, 0)::float8 AS "expectedAmount",
        COALESCE(ca.collected_amount, 0)::float8 AS "collectedAmount",
        COALESCE(ca.outstanding_amount, 0)::float8 AS "outstandingAmount"
      FROM localities l
      FULL OUTER JOIN cust_agg ca ON ca.locality_id = l.id
      WHERE l.id = ANY(${localityIds}::uuid[]) OR ca.locality_id IS NOT NULL
      ORDER BY l.name ASC NULLS LAST
    `,
    prisma.$queryRaw<
      Array<{
        collectorId: string;
        collectedAmount: number;
        paymentCount: number;
      }>
    >`
      SELECT
        p.collector_id AS "collectorId",
        COALESCE(SUM(p.amount), 0)::float8 AS "collectedAmount",
        COUNT(*)::int AS "paymentCount"
      FROM payments p
      JOIN customers c ON c.id = p.customer_id
      WHERE p.is_reversed = false
        AND p.payment_date >= ${startDate}
        AND p.payment_date <= ${endDate}
        AND (${scopeSql})
      GROUP BY p.collector_id
    `,
    prisma.payment.aggregate({
      where: {
        collectorId: actor.id,
        isReversed: false,
        paymentDate: { gte: todayStart, lte: todayEnd },
      },
      _sum: { amount: true },
      _count: { id: true },
    }),
    getHandoverSummary(actor, {}),
  ]);

  const workerIdSet = new Set(workers.map((w) => w.id));
  const collectedByCollector = new Map<string, { amount: number; count: number }>();
  let personalCollections = 0;
  let personalPaymentsCount = 0;
  let combinedWorkerCollections = 0;
  let totalPaymentsCount = 0;

  for (const row of collectorRows) {
    const amt = Number(row.collectedAmount);
    const cnt = Number(row.paymentCount);
    totalPaymentsCount += cnt;
    collectedByCollector.set(row.collectorId, { amount: amt, count: cnt });

    if (row.collectorId === actor.id) {
      personalCollections += amt;
      personalPaymentsCount += cnt;
    } else if (workerIdSet.has(row.collectorId)) {
      combinedWorkerCollections += amt;
    }
  }

  let totalAssignedCustomers = 0;
  let paidCustomers = 0;
  let unpaidCustomers = 0;
  let partiallyPaidCustomers = 0;
  let expectedCollection = 0;
  let totalCollected = 0;
  let totalOutstanding = 0;
  const localityWiseCollections = [];

  const assignedLocalitySet = new Set(localityIds);
  for (const row of localitySummaryRows) {
    totalAssignedCustomers += Number(row.customerCount);
    paidCustomers += Number(row.paidCustomers);
    unpaidCustomers += Number(row.unpaidCustomers);
    partiallyPaidCustomers += Number(row.partiallyPaidCustomers);
    expectedCollection += Number(row.expectedAmount);
    totalCollected += Number(row.collectedAmount);
    totalOutstanding += Number(row.outstandingAmount);

    if (row.localityId && assignedLocalitySet.has(row.localityId)) {
      const exp = round2(Number(row.expectedAmount));
      const col = round2(Number(row.collectedAmount));
      const out = round2(Number(row.outstandingAmount));
      localityWiseCollections.push({
        localityId: row.localityId,
        localityName: row.localityName ?? '',
        customerCount: Number(row.customerCount),
        expectedAmount: exp,
        collectedAmount: col,
        outstandingAmount: out,
      });
    }
  }

  const expectedRounded = round2(expectedCollection);
  const collectedRounded = round2(totalCollected);
  const outstandingAmount = round2(totalOutstanding);
  const collectionPercentage =
    expectedRounded > 0 ? round2((collectedRounded / expectedRounded) * 100) : 0;

  return {
    role: UserRole.ADMIN,
    dateRange: { startDate: startIso, endDate: endIso },
    summary: {
      totalAssignedCustomers,
      paidCustomers,
      unpaidCustomers,
      partiallyPaidCustomers,
      expectedCollection: expectedRounded,
      totalCollected: collectedRounded,
      totalPaymentsCount,
      outstandingAmount,
      collectionPercentage,
      personalCollections: round2(personalCollections),
      personalPaymentsCount,
      personalTodayCollection: Number(personalTodayAgg._sum.amount ?? 0),
      personalTodayCount: personalTodayAgg._count.id,
      combinedWorkerCollections: round2(combinedWorkerCollections),
    },
    workerWisePerformance: workers.map((w) => {
      const s = collectedByCollector.get(w.id) ?? { amount: 0, count: 0 };
      return {
        workerId: w.id,
        workerName: w.name,
        isActive: w.isActive,
        collectedAmount: round2(s.amount),
        paymentCount: s.count,
      };
    }),
    localityWiseCollections,
    handoverSummary: 'totals' in adminHandover ? adminHandover.totals : null,
  };
}

async function getWorkerDashboard(
  actor: AuthUser,
  startDate: Date,
  endDate: Date,
  startIso: string,
  endIso: string,
  activeBillingMonth: string | null,
) {
  const localityIds = (await getAccessibleLocalityIds(actor)) ?? [];
  const hasScope = localityIds.length > 0 && Boolean(actor.parentAdminId);
  if (!hasScope) {
    return {
      role: UserRole.WORKER,
      dateRange: { startDate: startIso, endDate: endIso },
      summary: {
        assignedLocalitiesCount: 0,
        assignedCustomerCount: 0,
        paidCustomers: 0,
        partiallyPaidCustomers: 0,
        unpaidCustomers: 0,
        pendingCustomers: 0,
        expectedCollection: 0,
        teamCollected: 0,
        todayCollection: 0,
        todayPaymentsCount: 0,
        monthlyCollection: 0,
        monthlyPaymentsCount: 0,
        rangeCollection: 0,
        rangePaymentsCount: 0,
      },
      recentTransactions: [],
    };
  }

  const { start: todayStart, end: todayEnd } = getDayBoundsInTimezone();
  const { start: monthStart, end: monthEnd } = getMonthBoundsInTimezone();
  const scopeSql = buildAdminCustomerScopeSql(actor.parentAdminId!, localityIds);
  const activeMonthLimitSql = activeBillingMonth
    ? Prisma.sql`AND b.billing_month <= ${activeBillingMonth}`
    : Prisma.sql`AND FALSE`;

  const minBound = new Date(
    Math.min(startDate.getTime(), todayStart.getTime(), monthStart.getTime()),
  );
  const maxBound = new Date(
    Math.max(endDate.getTime(), todayEnd.getTime(), monthEnd.getTime()),
  );

  const [customerCountsRows, personalAggRows, recentTransactions, workerHandoverStats] =
    await Promise.all([
    scopeSql
      ? prisma.$queryRaw<
          Array<{
            assignedCustomerCount: number;
            paidCustomers: number;
            partiallyPaidCustomers: number;
            unpaidCustomers: number;
            pendingCustomers: number;
            expectedCollection: number;
            teamCollected: number;
          }>
        >`
          WITH paid_by_cust AS (
            SELECT
              p.customer_id,
              COALESCE(SUM(p.amount), 0)::float8 AS paid_amt
            FROM payments p
            INNER JOIN customers c ON c.id = p.customer_id
            WHERE p.is_reversed = false
              AND p.payment_date >= ${startDate}
              AND p.payment_date <= ${endDate}
              AND c.is_archived = false
              AND (${scopeSql})
            GROUP BY p.customer_id
          ),
          bill_by_cust AS (
            SELECT
              b.customer_id,
              COALESCE(SUM(GREATEST(0, b.billed_amount - b.paid_amount)) FILTER (WHERE b.status IN ('UNPAID', 'PARTIAL')), 0)::float8 AS total_due,
              BOOL_OR(b.status = 'PARTIAL') AS has_partial
            FROM customer_monthly_bills b
            INNER JOIN customers c ON c.id = b.customer_id
            WHERE c.is_archived = false
              AND b.status IN ('UNPAID', 'PARTIAL')
              AND (${scopeSql})
              ${activeMonthLimitSql}
            GROUP BY b.customer_id
          )
          SELECT
            COUNT(*)::int AS "assignedCustomerCount",
            COUNT(*) FILTER (WHERE c.status = 'ACTIVE' AND COALESCE(bc.total_due, 0) = 0)::int AS "paidCustomers",
            COUNT(*) FILTER (WHERE c.status = 'ACTIVE' AND COALESCE(bc.total_due, 0) > 0 AND COALESCE(bc.has_partial, false))::int AS "partiallyPaidCustomers",
            COUNT(*) FILTER (WHERE c.status = 'ACTIVE' AND COALESCE(bc.total_due, 0) > 0 AND NOT COALESCE(bc.has_partial, false))::int AS "unpaidCustomers",
            COUNT(*) FILTER (WHERE c.status = 'ACTIVE' AND COALESCE(bc.total_due, 0) > 0)::int AS "pendingCustomers",
            COALESCE(SUM(CASE WHEN c.status = 'ACTIVE' THEN c.price ELSE 0 END), 0)::float8 AS "expectedCollection",
            COALESCE(SUM(COALESCE(pc.paid_amt, 0)), 0)::float8 AS "teamCollected"
          FROM customers c
          LEFT JOIN paid_by_cust pc ON pc.customer_id = c.id
          LEFT JOIN bill_by_cust bc ON bc.customer_id = c.id
          WHERE c.is_archived = false
            AND (${scopeSql})
        `
      : Promise.resolve([
          {
            assignedCustomerCount: 0,
            paidCustomers: 0,
            partiallyPaidCustomers: 0,
            unpaidCustomers: 0,
            pendingCustomers: 0,
            expectedCollection: 0,
            teamCollected: 0,
          },
        ]),
    prisma.$queryRaw<
      Array<{
        todayCollection: number;
        todayPaymentsCount: number;
        monthlyCollection: number;
        monthlyPaymentsCount: number;
        rangeCollection: number;
        rangePaymentsCount: number;
      }>
    >`
      SELECT
        COALESCE(SUM(p.amount) FILTER (WHERE p.payment_date >= ${todayStart} AND p.payment_date <= ${todayEnd}), 0)::float8 AS "todayCollection",
        COUNT(*) FILTER (WHERE p.payment_date >= ${todayStart} AND p.payment_date <= ${todayEnd})::int AS "todayPaymentsCount",
        COALESCE(SUM(p.amount) FILTER (WHERE p.payment_date >= ${monthStart} AND p.payment_date <= ${monthEnd}), 0)::float8 AS "monthlyCollection",
        COUNT(*) FILTER (WHERE p.payment_date >= ${monthStart} AND p.payment_date <= ${monthEnd})::int AS "monthlyPaymentsCount",
        COALESCE(SUM(p.amount) FILTER (WHERE p.payment_date >= ${startDate} AND p.payment_date <= ${endDate}), 0)::float8 AS "rangeCollection",
        COUNT(*) FILTER (WHERE p.payment_date >= ${startDate} AND p.payment_date <= ${endDate})::int AS "rangePaymentsCount"
      FROM payments p
      WHERE p.collector_id = ${actor.id}::uuid
        AND p.is_reversed = false
        AND p.payment_date >= ${minBound}
        AND p.payment_date <= ${maxBound}
    `,
    prisma.payment.findMany({
      where: { collectorId: actor.id, paymentDate: { gte: startDate, lte: endDate } },
      orderBy: { paymentDate: 'desc' },
      take: 15,
      include: {
        customer: {
          select: { id: true, userName: true, phNumber: true, locality: { select: { name: true } } },
        },
      },
    }),
    computeWorkerHandoverStats(prisma, actor.id),
  ]);

  const counts = customerCountsRows[0] ?? {
    assignedCustomerCount: 0,
    paidCustomers: 0,
    partiallyPaidCustomers: 0,
    unpaidCustomers: 0,
    pendingCustomers: 0,
    expectedCollection: 0,
    teamCollected: 0,
  };
  const personal = personalAggRows[0] ?? {
    todayCollection: 0,
    todayPaymentsCount: 0,
    monthlyCollection: 0,
    monthlyPaymentsCount: 0,
    rangeCollection: 0,
    rangePaymentsCount: 0,
  };

  return {
    role: UserRole.WORKER,
    dateRange: { startDate: startIso, endDate: endIso },
    summary: {
      assignedLocalitiesCount: localityIds.length,
      assignedCustomerCount: Number(counts.assignedCustomerCount),
      paidCustomers: Number(counts.paidCustomers),
      partiallyPaidCustomers: Number(counts.partiallyPaidCustomers),
      unpaidCustomers: Number(counts.unpaidCustomers),
      pendingCustomers: Number(counts.pendingCustomers),
      expectedCollection: round2(Number(counts.expectedCollection)),
      teamCollected: round2(Number(counts.teamCollected)),
      todayCollection: round2(Number(personal.todayCollection)),
      todayPaymentsCount: Number(personal.todayPaymentsCount),
      monthlyCollection: round2(Number(personal.monthlyCollection)),
      monthlyPaymentsCount: Number(personal.monthlyPaymentsCount),
      rangeCollection: round2(Number(personal.rangeCollection)),
      rangePaymentsCount: Number(personal.rangePaymentsCount),
    },
    recentTransactions: recentTransactions.map((t) => ({
      ...t,
      amount: Number(t.amount),
    })),
    handoverSummary: workerHandoverStats,
  };
}
