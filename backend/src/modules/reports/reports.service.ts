import ExcelJS from 'exceljs';
import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { AuthUser, getAccessibleLocalityIds, getEffectiveAdminId } from '../../middleware/auth';
import { formatInAppTimezone, getAppTimeZone, resolveDateRange } from '../../utils/dateRange';
import { BadRequestError, ForbiddenError } from '../../utils/errors';
import { ensureActiveMonthlyBills } from '../billing/billing.service';

export type ReportType =
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'admin'
  | 'worker'
  | 'locality'
  | 'outstanding'
  | 'payment_mode'
  | 'customer_history';

export interface ReportFilters {
  reportType: ReportType;
  startDate?: string;
  endDate?: string;
  localityId?: string;
  adminId?: string;
  workerId?: string;
  customerId?: string;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function buildPaymentSqlFilter(
  actor: AuthUser,
  filters: ReportFilters,
  accessibleIds: string[] | null,
  startDate: Date,
  endDate: Date,
) {
  const needsCustomerJoin = Boolean(filters.localityId || accessibleIds !== null);
  const customerJoinSql = needsCustomerJoin
    ? Prisma.sql`INNER JOIN customers c ON c.id = p.customer_id`
    : Prisma.empty;

  const conditions: Prisma.Sql[] = [
    Prisma.sql`p.is_reversed = false`,
    Prisma.sql`p.payment_date >= ${startDate}`,
    Prisma.sql`p.payment_date <= ${endDate}`,
  ];

  if (filters.localityId) {
    conditions.push(Prisma.sql`c.locality_id = ${filters.localityId}::uuid`);
  } else if (accessibleIds !== null) {
    conditions.push(Prisma.sql`c.locality_id = ANY(${accessibleIds}::uuid[])`);
  }

  if (actor.role === UserRole.WORKER) {
    conditions.push(Prisma.sql`p.collector_id = ${actor.id}::uuid`);
  } else if (filters.workerId) {
    conditions.push(Prisma.sql`p.collector_id = ${filters.workerId}::uuid`);
  }

  if (actor.role === UserRole.SUPER_ADMIN && filters.adminId) {
    conditions.push(Prisma.sql`p.admin_id = ${filters.adminId}::uuid`);
  }

  if (filters.customerId) {
    conditions.push(Prisma.sql`p.customer_id = ${filters.customerId}::uuid`);
  }

  return {
    customerJoinSql,
    whereSql: Prisma.join(conditions, ' AND '),
  };
}

export async function generateReport(actor: AuthUser, filters: ReportFilters) {
  const cycleCtx = await ensureActiveMonthlyBills();
  const { startDate, endDate, startIso, endIso } = resolveDateRange(filters.startDate, filters.endDate);
  const accessibleIds = await getAccessibleLocalityIds(actor);

  if (filters.localityId && accessibleIds !== null && !accessibleIds.includes(filters.localityId)) {
    throw new ForbiddenError('You do not have access to this locality');
  }

  if (filters.reportType === 'admin' && actor.role !== UserRole.SUPER_ADMIN) {
    throw new ForbiddenError('Admin-wise reports are restricted to Super Admin');
  }

  if (filters.reportType === 'daily' || filters.reportType === 'weekly' || filters.reportType === 'monthly') {
    if (accessibleIds && accessibleIds.length === 0) {
      return {
        reportType: filters.reportType,
        dateRange: { startDate: startIso, endDate: endIso },
        columns: ['Period', 'Transactions', 'Total Collected'],
        rows: [],
      };
    }

    const tz = getAppTimeZone();
    const pgFmt =
      filters.reportType === 'daily'
        ? 'YYYY-MM-DD'
        : filters.reportType === 'weekly'
          ? 'IYYY-"W"IW'
          : 'YYYY-MM';
    const { customerJoinSql, whereSql } = buildPaymentSqlFilter(
      actor,
      filters,
      accessibleIds,
      startDate,
      endDate,
    );

    const rows = await prisma.$queryRaw<
      Array<{ period: string; totalAmount: number; transactionCount: number }>
    >`
      SELECT
        to_char((p.payment_date AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, ${pgFmt}) AS period,
        COALESCE(SUM(p.amount), 0)::float8 AS "totalAmount",
        COUNT(*)::int AS "transactionCount"
      FROM payments p
      ${customerJoinSql}
      WHERE ${whereSql}
      GROUP BY 1
      ORDER BY 1 ASC
    `;

    return {
      reportType: filters.reportType,
      dateRange: { startDate: startIso, endDate: endIso },
      columns: ['Period', 'Transactions', 'Total Collected'],
      rows: rows.map((r) => ({
        period: r.period,
        totalAmount: round2(Number(r.totalAmount)),
        transactionCount: Number(r.transactionCount),
      })),
    };
  }

  if (filters.reportType === 'payment_mode') {
    if (accessibleIds && accessibleIds.length === 0) {
      return {
        reportType: 'payment_mode',
        dateRange: { startDate: startIso, endDate: endIso },
        columns: ['Payment Mode', 'Transactions', 'Total Collected', 'Share (%)'],
        rows: [],
      };
    }

    const { customerJoinSql, whereSql } = buildPaymentSqlFilter(
      actor,
      filters,
      accessibleIds,
      startDate,
      endDate,
    );

    const rows = await prisma.$queryRaw<
      Array<{ paymentMode: string; transactionCount: number; totalCollected: number }>
    >`
      SELECT
        p.payment_mode::text AS "paymentMode",
        COUNT(*)::int AS "transactionCount",
        COALESCE(SUM(p.amount), 0)::float8 AS "totalCollected"
      FROM payments p
      ${customerJoinSql}
      WHERE ${whereSql}
      GROUP BY p.payment_mode
      ORDER BY "totalCollected" DESC, p.payment_mode ASC
    `;

    const grandTotal = rows.reduce((sum, r) => sum + Number(r.totalCollected), 0);

    return {
      reportType: 'payment_mode',
      dateRange: { startDate: startIso, endDate: endIso },
      columns: ['Payment Mode', 'Transactions', 'Total Collected', 'Share (%)'],
      rows: rows.map((r) => {
        const collected = round2(Number(r.totalCollected));
        const percentageShare = grandTotal > 0 ? round2((collected / grandTotal) * 100) : 0;
        return {
          paymentMode: r.paymentMode,
          transactionCount: Number(r.transactionCount),
          totalCollected: collected,
          percentageShare,
        };
      }),
    };
  }

  if (filters.reportType === 'admin') {
    const [admins, grouped] = await Promise.all([
      prisma.user.findMany({
        where: { role: UserRole.ADMIN, deletedAt: null },
        select: { id: true, name: true, email: true, isActive: true },
        orderBy: { name: 'asc' },
      }),
      prisma.payment.groupBy({
        by: ['adminId'],
        where: { isReversed: false, paymentDate: { gte: startDate, lte: endDate } },
        _sum: { amount: true },
        _count: { id: true },
      }),
    ]);
    const gMap = new Map(
      grouped.map((g) => [g.adminId, { amount: Number(g._sum.amount ?? 0), count: g._count.id }]),
    );

    return {
      reportType: 'admin',
      dateRange: { startDate: startIso, endDate: endIso },
      columns: ['Admin Name', 'Email', 'Status', 'Transactions', 'Total Collected'],
      rows: admins.map((a) => {
        const g = gMap.get(a.id) ?? { amount: 0, count: 0 };
        return {
          adminId: a.id,
          adminName: a.name,
          email: a.email,
          status: a.isActive ? 'ACTIVE' : 'INACTIVE',
          transactionCount: g.count,
          totalCollected: round2(g.amount),
        };
      }),
    };
  }

  if (filters.reportType === 'worker') {
    if (actor.role === UserRole.WORKER && accessibleIds && accessibleIds.length === 0) {
      return {
        reportType: 'worker',
        dateRange: { startDate: startIso, endDate: endIso },
        columns: ['Worker Name', 'Email', 'Parent Admin', 'Status', 'Transactions', 'Total Collected'],
        rows: [],
      };
    }

    const workerWhere: Prisma.UserWhereInput = {
      role: UserRole.WORKER,
      deletedAt: null,
      ...(actor.role === UserRole.ADMIN
        ? { parentAdminId: actor.id }
        : actor.role === UserRole.WORKER
          ? { id: actor.id }
          : filters.adminId
            ? { parentAdminId: filters.adminId }
            : {}),
    };
    const workers = await prisma.user.findMany({
      where: workerWhere,
      select: {
        id: true,
        name: true,
        email: true,
        isActive: true,
        parentAdmin: { select: { name: true } },
      },
      orderBy: { name: 'asc' },
    });

    const grouped =
      workers.length > 0
        ? await prisma.payment.groupBy({
            by: ['collectorId'],
            where: {
              collectorId: { in: workers.map((w) => w.id) },
              isReversed: false,
              paymentDate: { gte: startDate, lte: endDate },
            },
            _sum: { amount: true },
            _count: { id: true },
          })
        : [];
    const gMap = new Map(
      grouped.map((g) => [g.collectorId, { amount: Number(g._sum.amount ?? 0), count: g._count.id }]),
    );

    return {
      reportType: 'worker',
      dateRange: { startDate: startIso, endDate: endIso },
      columns: ['Worker Name', 'Email', 'Parent Admin', 'Status', 'Transactions', 'Total Collected'],
      rows: workers.map((w) => {
        const g = gMap.get(w.id) ?? { amount: 0, count: 0 };
        return {
          workerId: w.id,
          workerName: w.name,
          email: w.email,
          parentAdminName: w.parentAdmin?.name ?? '-',
          status: w.isActive ? 'ACTIVE' : 'INACTIVE',
          transactionCount: g.count,
          totalCollected: round2(g.amount),
        };
      }),
    };
  }

  if (filters.reportType === 'locality') {
    if (accessibleIds && accessibleIds.length === 0) {
      return {
        reportType: 'locality',
        dateRange: { startDate: startIso, endDate: endIso },
        columns: ['Locality', 'Customers', 'Expected', 'Collected', 'Outstanding'],
        rows: [],
      };
    }

    const localityFilterSql = filters.localityId
      ? Prisma.sql`l.id = ${filters.localityId}::uuid`
      : accessibleIds !== null
        ? Prisma.sql`l.id = ANY(${accessibleIds}::uuid[])`
        : Prisma.sql`TRUE`;

    const effectiveAdminId = getEffectiveAdminId(actor);
    const custLocalityFilterSql = filters.localityId
      ? Prisma.sql`c.locality_id = ${filters.localityId}::uuid`
      : accessibleIds !== null
        ? Prisma.sql`c.locality_id = ANY(${accessibleIds}::uuid[])`
        : Prisma.sql`TRUE`;
    const custScopeSql = effectiveAdminId
      ? Prisma.sql`${custLocalityFilterSql} AND (c.admin_id = ${effectiveAdminId}::uuid OR c.admin_id IS NULL)`
      : custLocalityFilterSql;
    const activeMonthLimitSql = cycleCtx.activeBillingMonth
      ? Prisma.sql`AND b.billing_month <= ${cycleCtx.activeBillingMonth}`
      : Prisma.sql`AND FALSE`;

    const rows = await prisma.$queryRaw<
      Array<{
        localityId: string;
        localityName: string;
        customerCount: number;
        expectedAmount: number;
        collectedAmount: number;
        outstandingAmount: number;
      }>
    >`
      WITH cust_agg AS (
        SELECT
          c.locality_id,
          COUNT(*)::int AS customer_count,
          COALESCE(SUM(CASE WHEN c.status = 'ACTIVE' THEN c.price ELSE 0 END), 0)::float8 AS expected_amount
        FROM customers c
        WHERE c.is_archived = false
          AND ${custScopeSql}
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
          AND ${custScopeSql}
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
          AND ${custScopeSql}
        GROUP BY c.locality_id
      )
      SELECT
        l.id AS "localityId",
        l.name AS "localityName",
        COALESCE(ca.customer_count, 0)::int AS "customerCount",
        COALESCE(ca.expected_amount, 0)::float8 AS "expectedAmount",
        COALESCE(pa.collected_amount, 0)::float8 AS "collectedAmount",
        COALESCE(ba.outstanding_amount, 0)::float8 AS "outstandingAmount"
      FROM localities l
      LEFT JOIN cust_agg ca ON ca.locality_id = l.id
      LEFT JOIN pay_agg pa ON pa.locality_id = l.id
      LEFT JOIN bill_agg ba ON ba.locality_id = l.id
      WHERE ${localityFilterSql}
      ORDER BY l.name ASC
    `;

    return {
      reportType: 'locality',
      dateRange: { startDate: startIso, endDate: endIso },
      columns: ['Locality', 'Customers', 'Expected', 'Collected', 'Outstanding'],
      rows: rows.map((r) => {
        const expectedAmount = round2(Number(r.expectedAmount));
        const collectedAmount = round2(Number(r.collectedAmount));
        const outstandingAmount = round2(Number(r.outstandingAmount));
        return {
          localityId: r.localityId,
          localityName: r.localityName,
          customerCount: Number(r.customerCount),
          expectedAmount,
          collectedAmount,
          outstandingAmount,
        };
      }),
    };
  }

  if (filters.reportType === 'outstanding') {
    if (accessibleIds && accessibleIds.length === 0) {
      return {
        reportType: 'outstanding',
        dateRange: { startDate: startIso, endDate: endIso },
        columns: ['Customer', 'Phone', 'VC Number', 'Locality', 'Unpaid Months', 'Expected', 'Collected', 'Outstanding', 'Status'],
        rows: [],
      };
    }

    const effectiveAdminId = getEffectiveAdminId(actor);
    const custLocalityFilterSql = filters.localityId
      ? Prisma.sql`c.locality_id = ${filters.localityId}::uuid`
      : accessibleIds !== null
        ? Prisma.sql`c.locality_id = ANY(${accessibleIds}::uuid[])`
        : Prisma.sql`TRUE`;
    const custScopeSql = effectiveAdminId
      ? Prisma.sql`${custLocalityFilterSql} AND (c.admin_id = ${effectiveAdminId}::uuid OR c.admin_id IS NULL)`
      : custLocalityFilterSql;
    const activeMonthLimitSql = cycleCtx.activeBillingMonth
      ? Prisma.sql`AND b.billing_month <= ${cycleCtx.activeBillingMonth}`
      : Prisma.sql`AND FALSE`;

    const rows = await prisma.$queryRaw<
      Array<{
        customerId: string;
        userName: string;
        phNumber: string;
        vcNumber1: string;
        localityName: string;
        unpaidMonthsCount: number;
        expectedAmount: number;
        collectedAmount: number;
        outstandingAmount: number;
        paymentStatus: 'PARTIAL' | 'UNPAID';
      }>
    >`
      WITH bill_agg AS (
        SELECT
          b.customer_id,
          COUNT(*)::int AS unpaid_months,
          COALESCE(SUM(b.billed_amount), 0)::float8 AS expected_amt,
          COALESCE(SUM(b.paid_amount), 0)::float8 AS collected_amt,
          COALESCE(SUM(GREATEST(0, b.billed_amount - b.paid_amount)), 0)::float8 AS outstanding_amt,
          BOOL_OR(b.status = 'PARTIAL') AS has_partial
        FROM customer_monthly_bills b
        JOIN customers c ON c.id = b.customer_id
        WHERE c.is_archived = false
          AND b.status IN ('UNPAID', 'PARTIAL')
          AND ${custScopeSql}
          ${activeMonthLimitSql}
        GROUP BY b.customer_id
      )
      SELECT
        c.id AS "customerId",
        c.user_name AS "userName",
        c.ph_number AS "phNumber",
        COALESCE(c.vc_number_1, '') AS "vcNumber1",
        l.name AS "localityName",
        ba.unpaid_months AS "unpaidMonthsCount",
        ba.expected_amt AS "expectedAmount",
        ba.collected_amt AS "collectedAmount",
        ba.outstanding_amt AS "outstandingAmount",
        CASE WHEN ba.has_partial THEN 'PARTIAL' ELSE 'UNPAID' END AS "paymentStatus"
      FROM customers c
      JOIN localities l ON l.id = c.locality_id
      JOIN bill_agg ba ON ba.customer_id = c.id
      WHERE c.is_archived = false
        AND ba.outstanding_amt > 0
        AND ${custScopeSql}
      ORDER BY l.name ASC, c.user_name ASC
    `;

    return {
      reportType: 'outstanding',
      dateRange: { startDate: startIso, endDate: endIso },
      columns: ['Customer', 'Phone', 'VC Number', 'Locality', 'Unpaid Months', 'Expected', 'Collected', 'Outstanding', 'Status'],
      rows: rows.map((r) => ({
        customerId: r.customerId,
        userName: r.userName,
        phNumber: r.phNumber,
        vcNumber1: r.vcNumber1,
        localityName: r.localityName,
        unpaidMonthsCount: Number(r.unpaidMonthsCount),
        expectedAmount: round2(Number(r.expectedAmount)),
        collectedAmount: round2(Number(r.collectedAmount)),
        outstandingAmount: round2(Number(r.outstandingAmount)),
        paymentStatus: r.paymentStatus,
      })),
    };
  }

  if (filters.reportType === 'customer_history') {
    const scopedLocalityWhere: Prisma.CustomerWhereInput = filters.localityId
      ? { localityId: filters.localityId }
      : accessibleIds
        ? { localityId: { in: accessibleIds } }
        : {};

    const payments = await prisma.payment.findMany({
      where: {
        paymentDate: { gte: startDate, lte: endDate },
        customer: scopedLocalityWhere,
        ...(actor.role === UserRole.WORKER
          ? { collectorId: actor.id }
          : filters.workerId
            ? { collectorId: filters.workerId }
            : {}),
        ...(actor.role === UserRole.SUPER_ADMIN && filters.adminId ? { adminId: filters.adminId } : {}),
        ...(filters.customerId ? { customerId: filters.customerId } : {}),
      },
      orderBy: { paymentDate: 'desc' },
      take: 1000,
      include: {
        customer: {
          select: { userName: true, phNumber: true, vcNumber1: true, locality: { select: { name: true } } },
        },
        collector: { select: { name: true, role: true } },
        reversal: { select: { reason: true, reversedAt: true } },
      },
    });

    return {
      reportType: 'customer_history',
      dateRange: { startDate: startIso, endDate: endIso },
      columns: ['Date', 'Customer', 'Phone', 'Locality', 'Amount', 'Mode', 'Collector', 'Reversed', 'Reason'],
      rows: payments.map((p) => ({
        paymentId: p.id,
        paymentDate: p.paymentDate.toISOString(),
        customerName: p.customer.userName,
        phNumber: p.customer.phNumber,
        localityName: p.customer.locality.name,
        amount: Number(p.amount),
        paymentMode: p.paymentMode,
        referenceId: p.referenceId ?? '',
        collectorName: p.collector.name,
        isReversed: p.isReversed,
        reversalReason: p.reversal?.reason ?? '',
      })),
    };
  }

  throw new BadRequestError(`Unsupported reportType: ${filters.reportType}`);
}

export async function exportReportFile(
  actor: AuthUser,
  filters: ReportFilters,
  format: 'xlsx' | 'csv',
): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
  if (actor.role === UserRole.WORKER) {
    throw new ForbiddenError('Workers are not permitted to export reports');
  }

  const report = await generateReport(actor, filters);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(`${report.reportType.toUpperCase()} Report`);

  const internalIdKeys = new Set(['id', 'adminId', 'workerId', 'localityId', 'customerId', 'paymentId']);
  const rows = report.rows as Record<string, unknown>[];
  const keys =
    rows.length > 0
      ? Object.keys(rows[0]).filter((k) => !internalIdKeys.has(k))
      : report.columns;

  ws.columns = keys.map((k) => ({
    header: k,
    key: k,
    width: 20,
  }));
  ws.getRow(1).font = { bold: true };

  for (const row of rows) {
    ws.addRow(row);
  }

  const stamp = formatInAppTimezone(new Date(), 'YYYYMMDD-HHmm');
  if (format === 'csv') {
    const buffer = await wb.csv.writeBuffer();
    return {
      buffer: Buffer.from(buffer),
      contentType: 'text/csv; charset=utf-8',
      fileName: `report-${report.reportType}-${stamp}.csv`,
    };
  }

  const buffer = await wb.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(buffer),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    fileName: `report-${report.reportType}-${stamp}.xlsx`,
  };
}
