import { CustomerStatus, Prisma, UserRole } from '@prisma/client';
import { prisma, TX_OPTIONS } from '../../config/prisma';
import { AuthUser, getAccessibleLocalityIds, getEffectiveAdminId } from '../../middleware/auth';
import { resolveDateRange } from '../../utils/dateRange';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { cleanOptionalString, deduplicateCustomerVcs, normalizeName, normalizeVc } from '../../utils/normalization';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { recordAuditLog } from '../audit-logs/audit.helper';
import {
  ensureActiveMonthlyBills,
  ensureCustomerBillsInTx,
  getBillingCycleContext,
  getBillWindowDates,
  getCustomersBillingSummaryMap,
  getInitialBillingStartMonth,
  invalidateBillingCycleCache,
  markSkippedFrozenMonthsInTx,
} from '../billing/billing.service';

export type PaymentStatusLabel = 'PAID' | 'PARTIAL' | 'UNPAID';

export function computePaymentSnapshot(
  customerStatus: CustomerStatus,
  price: number,
  collectedAmount: number,
) {
  const expectedAmount = customerStatus === CustomerStatus.ACTIVE ? price : 0;
  const outstandingAmount = Math.max(0, Number((expectedAmount - collectedAmount).toFixed(2)));
  let paymentStatus: PaymentStatusLabel;
  if (expectedAmount === 0) {
    paymentStatus = 'PAID';
  } else if (collectedAmount >= expectedAmount) {
    paymentStatus = 'PAID';
  } else if (collectedAmount > 0) {
    paymentStatus = 'PARTIAL';
  } else {
    paymentStatus = 'UNPAID';
  }
  return { expectedAmount, collectedAmount: Number(collectedAmount.toFixed(2)), outstandingAmount, paymentStatus };
}

/**
 * Synchronize customer_vc_numbers atomically inside a transaction.
 * Rejects with 409 Conflict if any added VC belongs to another customer.
 * Skips redundant delete/insert writes when existing and target VC sets match.
 */
export async function syncCustomerVcNumbers(
  tx: Prisma.TransactionClient,
  customerId: string,
  vcNumber1?: string | null,
  vcNumber2?: string | null,
) {
  const vcs = deduplicateCustomerVcs(vcNumber1, vcNumber2);
  const existingRows = await tx.customerVcNumber.findMany({
    where: { customerId },
    select: { vcNumber: true },
  });

  const existingSet = new Set(existingRows.map((r) => r.vcNumber));
  const targetSet = new Set(vcs);

  if (existingSet.size === targetSet.size && vcs.every((vc) => existingSet.has(vc))) {
    return;
  }

  const addedVcs = vcs.filter((vc) => !existingSet.has(vc));
  const removedVcs = existingRows.map((r) => r.vcNumber).filter((vc) => !targetSet.has(vc));

  if (addedVcs.length > 0) {
    const conflicts = await tx.customerVcNumber.findMany({
      where: {
        vcNumber: { in: addedVcs },
        customerId: { not: customerId },
      },
      include: {
        customer: {
          select: {
            id: true,
            userName: true,
            isArchived: true,
            locality: { select: { name: true } },
          },
        },
      },
    });

    if (conflicts.length > 0) {
      const first = conflicts[0];
      throw new ConflictError(
        `VC Number "${first.vcNumber}" is already assigned to another customer (${first.customer.userName} - ${first.customer.locality.name}).`,
        {
          vcNumber: first.vcNumber,
          existingCustomerId: first.customer.id,
          existingCustomerName: first.customer.userName,
          existingLocality: first.customer.locality.name,
        },
      );
    }
  }

  if (removedVcs.length > 0) {
    await tx.customerVcNumber.deleteMany({
      where: { customerId, vcNumber: { in: removedVcs } },
    });
  }

  if (addedVcs.length > 0) {
    await tx.customerVcNumber.createMany({
      data: addedVcs.map((vcNumber) => ({ customerId, vcNumber })),
    });
  }
}

export async function assertCustomerAccessible(
  actor: AuthUser,
  localityId: string,
  customerAdminId?: string | null,
) {
  const accessibleIds = await getAccessibleLocalityIds(actor);
  if (accessibleIds !== null && !accessibleIds.includes(localityId)) {
    throw new ForbiddenError('You do not have access to customers in this locality');
  }
  const effectiveAdminId = getEffectiveAdminId(actor);
  if (effectiveAdminId && customerAdminId && customerAdminId !== effectiveAdminId) {
    throw new ForbiddenError('You do not have access to this customer');
  }
}

export async function getCustomersGroupedByLocality(
  actor: AuthUser,
  query: { startDate?: string; endDate?: string; q?: string },
) {
  const accessibleIds = await getAccessibleLocalityIds(actor);
  if (accessibleIds && accessibleIds.length === 0) {
    return [];
  }

  const cycleCtx = await ensureActiveMonthlyBills();
  const { startDate, endDate } = resolveDateRange(query.startDate, query.endDate);
  const effectiveAdminId = getEffectiveAdminId(actor);
  const searchName = query.q?.trim();

  const localityConditions: Prisma.Sql[] = [Prisma.sql`l.is_active = true`];
  if (accessibleIds) {
    localityConditions.push(Prisma.sql`l.id = ANY(${accessibleIds}::uuid[])`);
  }
  if (searchName) {
    localityConditions.push(Prisma.sql`l.name ILIKE ${`%${searchName}%`}`);
  }

  const custConditions: Prisma.Sql[] = [Prisma.sql`c.is_archived = false`];
  if (accessibleIds) {
    custConditions.push(Prisma.sql`c.locality_id = ANY(${accessibleIds}::uuid[])`);
  }
  if (effectiveAdminId) {
    custConditions.push(
      Prisma.sql`(c.admin_id = ${effectiveAdminId}::uuid OR c.admin_id IS NULL)`,
    );
  }

  const localityWhereSql = Prisma.join(localityConditions, ' AND ');
  const custWhereSql = Prisma.join(custConditions, ' AND ');
  const activeMonthLimitSql = cycleCtx.activeBillingMonth
    ? Prisma.sql`AND b.billing_month <= ${cycleCtx.activeBillingMonth}`
    : Prisma.sql`AND FALSE`;

  const rows = await prisma.$queryRaw<
    Array<{
      localityId: string;
      localityName: string;
      totalCustomers: number;
      activeCustomers: number;
      paidCount: number;
      partialCount: number;
      unpaidCount: number;
      expectedAmount: number;
      collectedAmount: number;
      outstandingAmount: number;
    }>
  >`
    WITH scoped_customers AS (
      SELECT c.id, c.locality_id, c.status, c.price
      FROM customers c
      WHERE ${custWhereSql}
    ),
    paid_by_cust AS (
      SELECT p.customer_id, COALESCE(SUM(p.amount), 0)::float8 AS paid_amt
      FROM payments p
      INNER JOIN scoped_customers sc ON sc.id = p.customer_id
      WHERE p.is_reversed = false
        AND p.payment_date >= ${startDate}
        AND p.payment_date <= ${endDate}
      GROUP BY p.customer_id
    ),
    bill_by_cust AS (
      SELECT
        b.customer_id,
        COALESCE(SUM(GREATEST(0, b.billed_amount - b.paid_amount)) FILTER (WHERE b.status IN ('UNPAID', 'PARTIAL')), 0)::float8 AS total_due,
        BOOL_OR(b.status = 'PARTIAL') AS has_partial
      FROM customer_monthly_bills b
      INNER JOIN scoped_customers sc ON sc.id = b.customer_id
      WHERE b.status IN ('UNPAID', 'PARTIAL')
        ${activeMonthLimitSql}
      GROUP BY b.customer_id
    ),
    loc_agg AS (
      SELECT
        sc.locality_id,
        COUNT(*)::int AS total_customers,
        COUNT(*) FILTER (WHERE sc.status = 'ACTIVE')::int AS active_customers,
        COUNT(*) FILTER (
          WHERE sc.status = 'ACTIVE'
            AND COALESCE(bc.total_due, 0) = 0
        )::int AS paid_count,
        COUNT(*) FILTER (
          WHERE sc.status = 'ACTIVE'
            AND COALESCE(bc.total_due, 0) > 0
            AND COALESCE(bc.has_partial, false)
        )::int AS partial_count,
        COUNT(*) FILTER (
          WHERE sc.status = 'ACTIVE'
            AND COALESCE(bc.total_due, 0) > 0
            AND NOT COALESCE(bc.has_partial, false)
        )::int AS unpaid_count,
        COALESCE(SUM(CASE WHEN sc.status = 'ACTIVE' THEN sc.price ELSE 0 END), 0)::float8 AS expected_amount,
        COALESCE(SUM(COALESCE(pc.paid_amt, 0)), 0)::float8 AS collected_amount,
        COALESCE(SUM(COALESCE(bc.total_due, 0)), 0)::float8 AS outstanding_amount
      FROM scoped_customers sc
      LEFT JOIN paid_by_cust pc ON pc.customer_id = sc.id
      LEFT JOIN bill_by_cust bc ON bc.customer_id = sc.id
      GROUP BY sc.locality_id
    )
    SELECT
      l.id AS "localityId",
      l.name AS "localityName",
      COALESCE(la.total_customers, 0)::int AS "totalCustomers",
      COALESCE(la.active_customers, 0)::int AS "activeCustomers",
      COALESCE(la.paid_count, 0)::int AS "paidCount",
      COALESCE(la.partial_count, 0)::int AS "partialCount",
      COALESCE(la.unpaid_count, 0)::int AS "unpaidCount",
      COALESCE(la.expected_amount, 0)::float8 AS "expectedAmount",
      COALESCE(la.collected_amount, 0)::float8 AS "collectedAmount",
      COALESCE(la.outstanding_amount, 0)::float8 AS "outstandingAmount"
    FROM localities l
    LEFT JOIN loc_agg la ON la.locality_id = l.id
    WHERE ${localityWhereSql}
    ORDER BY l.name ASC
  `;

  return rows.map((r) => {
    const expectedAmount = Number(Number(r.expectedAmount).toFixed(2));
    const collectedAmount = Number(Number(r.collectedAmount).toFixed(2));
    const outstandingAmount = Number(Number(r.outstandingAmount).toFixed(2));
    return {
      localityId: r.localityId,
      localityName: r.localityName,
      totalCustomers: Number(r.totalCustomers),
      activeCustomers: Number(r.activeCustomers),
      paidCount: Number(r.paidCount),
      partialCount: Number(r.partialCount),
      unpaidCount: Number(r.unpaidCount),
      expectedAmount,
      collectedAmount,
      outstandingAmount,
    };
  });
}

const VC_SEARCH_ID_CAP = 1000;

/**
 * Resolves customer IDs matching a VC search term via customer_vc_numbers:
 * checks exact unique index first, then partial pg_trgm lookup (capped to keep BitmapOr fast).
 * Returns null if matches exceed the cap so the caller can fall back to direct column scan.
 */
async function findVcMatchingCustomerIds(search: string): Promise<string[] | null> {
  const norm = normalizeVc(search);
  if (!norm) return [];

  const exact = await prisma.customerVcNumber.findUnique({
    where: { vcNumber: norm },
    select: { customerId: true },
  });

  // For short terms (< 3 chars), pg_trgm cannot narrow an ILIKE efficiently; only attach exact hit or fall back.
  if (norm.length < 3) {
    return exact ? [exact.customerId] : null;
  }

  const matches = await prisma.customerVcNumber.findMany({
    where: { vcNumber: { contains: norm, mode: 'insensitive' } },
    select: { customerId: true },
    take: VC_SEARCH_ID_CAP + 1,
  });

  if (matches.length > VC_SEARCH_ID_CAP) {
    return null;
  }

  const ids = new Set(matches.map((m) => m.customerId));
  if (exact) ids.add(exact.customerId);
  return Array.from(ids);
}

export async function listCustomers(
  actor: AuthUser,
  query: {
    page?: unknown;
    limit?: unknown;
    q?: string;
    localityId?: string;
    packName?: string;
    status?: CustomerStatus;
    paymentStatus?: PaymentStatusLabel;
    sortBy?: 'name' | 'price' | 'createdAt';
    sortOrder?: 'asc' | 'desc';
    startDate?: string;
    endDate?: string;
    includeArchived?: string;
    archivedOnly?: string;
  },
) {
  const accessibleIds = await getAccessibleLocalityIds(actor);
  if (accessibleIds && accessibleIds.length === 0) {
    const { page, limit } = parsePagination(query);
    return { items: [], meta: buildPaginationMeta(page, limit, 0) };
  }

  if (query.localityId && accessibleIds !== null && !accessibleIds.includes(query.localityId)) {
    throw new ForbiddenError('You do not have access to the requested locality');
  }

  const cycleCtx = await ensureActiveMonthlyBills();
  const { page, limit, skip } = parsePagination(query);
  const search = query.q?.trim();
  const effectiveAdminId = getEffectiveAdminId(actor);
  const canViewArchived = actor.role === UserRole.SUPER_ADMIN || actor.role === UserRole.ADMIN;
  const archivedOnly = query.archivedOnly === 'true' && canViewArchived;
  const includeArchived =
    archivedOnly || (query.includeArchived === 'true' && canViewArchived);

  // Resolve VC matches via customer_vc_numbers up front when searching so customers query uses BitmapOr + pkey.
  const vcCustomerIds = search ? await findVcMatchingCustomerIds(search) : [];

  const sortDirection =
    query.sortBy === 'createdAt'
      ? query.sortOrder === 'asc'
        ? 'asc'
        : 'desc'
      : query.sortOrder === 'desc'
        ? 'desc'
        : 'asc';

  if (!query.paymentStatus) {
    const searchOr: Prisma.CustomerWhereInput[] = search
      ? [
          { userName: { contains: search, mode: 'insensitive' } },
          { phNumber: { contains: search, mode: 'insensitive' } },
          { networkId: { contains: search, mode: 'insensitive' } },
          ...(vcCustomerIds === null
            ? [
                { vcNumber1: { contains: search, mode: 'insensitive' as const } },
                { vcNumber2: { contains: search, mode: 'insensitive' as const } },
              ]
            : vcCustomerIds.length > 0
              ? [{ id: { in: vcCustomerIds } }]
              : []),
        ]
      : [];

    const scopeFilter: Prisma.CustomerWhereInput = effectiveAdminId
      ? { OR: [{ adminId: effectiveAdminId }, { adminId: null }] }
      : {};

    const where: Prisma.CustomerWhereInput = {
      isArchived: archivedOnly ? true : includeArchived ? undefined : false,
      ...(query.localityId
        ? { localityId: query.localityId }
        : accessibleIds
          ? { localityId: { in: accessibleIds } }
          : {}),
      ...(query.packName ? { packName: { equals: query.packName.trim(), mode: 'insensitive' } } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...scopeFilter,
      ...(searchOr.length > 0 ? { AND: [{ OR: searchOr }] } : {}),
    };

    const orderBy: Prisma.CustomerOrderByWithRelationInput[] =
      query.sortBy === 'price'
        ? [{ price: sortDirection }, { id: sortDirection }]
        : query.sortBy === 'createdAt'
          ? [{ createdAt: sortDirection }, { id: sortDirection }]
          : [{ userName: sortDirection }, { id: sortDirection }];

    const [customers, total] = await Promise.all([
      prisma.customer.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: {
          locality: { select: { id: true, name: true } },
        },
      }),
      prisma.customer.count({ where }),
    ]);

    const summaryMap = await getCustomersBillingSummaryMap(customers);
    const items = customers.map((c) => {
      const snap = summaryMap.get(c.id)!;
      return {
        ...c,
        price: Number(c.price),
        ...snap,
      };
    });

    return { items, meta: buildPaginationMeta(page, limit, total) };
  }

  // Push paymentStatus (PAID / PARTIAL / UNPAID) filtering and pagination into PostgreSQL cleanly using CustomerMonthlyBill.
  const conditions: Prisma.Sql[] = [];
  if (archivedOnly) {
    conditions.push(Prisma.sql`c.is_archived = true`);
  } else if (!includeArchived) {
    conditions.push(Prisma.sql`c.is_archived = false`);
  }
  if (query.localityId) {
    conditions.push(Prisma.sql`c.locality_id = ${query.localityId}::uuid`);
  } else if (accessibleIds) {
    conditions.push(Prisma.sql`c.locality_id = ANY(${accessibleIds}::uuid[])`);
  }
  if (query.packName) {
    conditions.push(Prisma.sql`LOWER(c.pack_name) = LOWER(${query.packName.trim()})`);
  }
  if (query.status) {
    conditions.push(Prisma.sql`c.status = ${query.status}::"CustomerStatus"`);
  }
  if (effectiveAdminId) {
    conditions.push(
      Prisma.sql`(c.admin_id = ${effectiveAdminId}::uuid OR c.admin_id IS NULL)`,
    );
  }
  if (search) {
    const pattern = `%${search}%`;
    if (vcCustomerIds === null) {
      conditions.push(
        Prisma.sql`(c.user_name ILIKE ${pattern} OR c.ph_number ILIKE ${pattern} OR c.network_id ILIKE ${pattern} OR c.vc_number_1 ILIKE ${pattern} OR c.vc_number_2 ILIKE ${pattern})`,
      );
    } else if (vcCustomerIds.length > 0) {
      conditions.push(
        Prisma.sql`(c.user_name ILIKE ${pattern} OR c.ph_number ILIKE ${pattern} OR c.network_id ILIKE ${pattern} OR c.id = ANY(${vcCustomerIds}::uuid[]))`,
      );
    } else {
      conditions.push(
        Prisma.sql`(c.user_name ILIKE ${pattern} OR c.ph_number ILIKE ${pattern} OR c.network_id ILIKE ${pattern})`,
      );
    }
  }

  const baseWhereSql =
    conditions.length > 0 ? Prisma.join(conditions, ' AND ') : Prisma.sql`TRUE`;

  const statusFilterSql =
    query.paymentStatus === 'PAID'
      ? Prisma.sql`COALESCE(ba.total_due, 0) = 0`
      : query.paymentStatus === 'PARTIAL'
        ? Prisma.sql`(COALESCE(ba.total_due, 0) > 0 AND COALESCE(ba.has_partial, false))`
        : Prisma.sql`(COALESCE(ba.total_due, 0) > 0 AND NOT COALESCE(ba.has_partial, false))`;

  const activeMonthLimitSql = cycleCtx.activeBillingMonth
    ? Prisma.sql`AND b.billing_month <= ${cycleCtx.activeBillingMonth}`
    : Prisma.sql`AND FALSE`;

  const orderSql =
    query.sortBy === 'price'
      ? sortDirection === 'desc'
        ? Prisma.sql`c.price DESC, c.id DESC`
        : Prisma.sql`c.price ASC, c.id ASC`
      : query.sortBy === 'createdAt'
        ? sortDirection === 'desc'
          ? Prisma.sql`c.created_at DESC, c.id DESC`
          : Prisma.sql`c.created_at ASC, c.id ASC`
        : sortDirection === 'desc'
          ? Prisma.sql`c.user_name DESC, c.id DESC`
          : Prisma.sql`c.user_name ASC, c.id ASC`;

  const sqlRows = await prisma.$queryRaw<
    Array<{
      id: string;
      slNo: string | null;
      userName: string;
      normalizedName: string;
      phNumber: string;
      vcNumber1: string | null;
      vcNumber2: string | null;
      networkId: string | null;
      packName: string | null;
      localityId: string;
      adminId: string | null;
      price: number;
      status: CustomerStatus;
      billingStartMonth: string;
      frozenAt: Date | null;
      freezeReason: string | null;
      disconnectedAt: Date | null;
      disconnectReason: string | null;
      isArchived: boolean;
      archivedAt: Date | null;
      lastImportBatchId: string | null;
      createdAt: Date;
      updatedAt: Date;
      localityName: string;
      totalCount: number;
    }>
  >`
    WITH filtered_candidates AS (
      SELECT c.id
      FROM customers c
      WHERE ${baseWhereSql}
    ),
    bill_agg AS (
      SELECT
        b.customer_id,
        COALESCE(SUM(GREATEST(0, b.billed_amount - b.paid_amount)) FILTER (WHERE b.status IN ('UNPAID', 'PARTIAL')), 0)::float8 AS total_due,
        BOOL_OR(b.status = 'PARTIAL') AS has_partial
      FROM customer_monthly_bills b
      INNER JOIN filtered_candidates fc ON fc.id = b.customer_id
      WHERE b.status IN ('UNPAID', 'PARTIAL')
        ${activeMonthLimitSql}
      GROUP BY b.customer_id
    )
    SELECT
      c.id,
      c.sl_no AS "slNo",
      c.user_name AS "userName",
      c.normalized_name AS "normalizedName",
      c.ph_number AS "phNumber",
      c.vc_number_1 AS "vcNumber1",
      c.vc_number_2 AS "vcNumber2",
      c.network_id AS "networkId",
      c.pack_name AS "packName",
      c.locality_id AS "localityId",
      c.admin_id AS "adminId",
      c.price::float8 AS price,
      c.status::text AS status,
      c.billing_start_month AS "billingStartMonth",
      c.frozen_at AS "frozenAt",
      c.freeze_reason AS "freezeReason",
      c.disconnected_at AS "disconnectedAt",
      c.disconnect_reason AS "disconnectReason",
      c.is_archived AS "isArchived",
      c.archived_at AS "archivedAt",
      c.last_import_batch_id AS "lastImportBatchId",
      c.created_at AS "createdAt",
      c.updated_at AS "updatedAt",
      l.name AS "localityName",
      COUNT(*) OVER()::int AS "totalCount"
    FROM customers c
    INNER JOIN localities l ON l.id = c.locality_id
    LEFT JOIN bill_agg ba ON ba.customer_id = c.id
    WHERE ${baseWhereSql}
      AND ${statusFilterSql}
    ORDER BY ${orderSql}
    LIMIT ${limit} OFFSET ${skip}
  `;

  const total = sqlRows.length > 0 ? Number(sqlRows[0].totalCount) : 0;
  const summaryMap = await getCustomersBillingSummaryMap(
    sqlRows.map((r) => ({
      id: r.id,
      price: Number(r.price),
      status: r.status,
      isArchived: r.isArchived,
    })),
  );

  const items = sqlRows.map(({ localityName, totalCount: _tc, ...c }) => {
    const priceNum = Number(c.price);
    const snap = summaryMap.get(c.id)!;
    return {
      ...c,
      price: priceNum,
      locality: { id: c.localityId, name: localityName },
      ...snap,
    };
  });

  return { items, meta: buildPaginationMeta(page, limit, total) };
}

export async function getCustomerById(
  actor: AuthUser,
  customerId: string,
  query: { startDate?: string; endDate?: string; paymentsPage?: unknown; paymentsLimit?: unknown },
) {
  await ensureActiveMonthlyBills();

  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    include: {
      locality: {
        include: {
          adminLocalities: {
            include: { admin: { select: { id: true, name: true, email: true } } },
          },
        },
      },
      vcNumbers: { select: { id: true, vcNumber: true } },
    },
  });

  if (!customer) throw new NotFoundError('Customer not found');
  await assertCustomerAccessible(actor, customer.localityId, customer.adminId);

  const paymentsPage = Math.max(1, Number(query.paymentsPage ?? 1) || 1);
  const paymentsLimit = Math.min(100, Math.max(1, Number(query.paymentsLimit ?? 25) || 25));
  const paymentsSkip = (paymentsPage - 1) * paymentsLimit;
  const now = new Date();

  const [summaryMap, monthlyBills, recentPayments, paymentsTotal] = await Promise.all([
    getCustomersBillingSummaryMap([customer]),
    prisma.customerMonthlyBill.findMany({
      where: { customerId: customer.id },
      orderBy: { billingMonth: 'desc' },
    }),
    prisma.payment.findMany({
      where: { customerId: customer.id },
      orderBy: { paymentDate: 'desc' },
      skip: paymentsSkip,
      take: paymentsLimit,
      include: {
        collector: { select: { id: true, name: true, role: true } },
        reversal: {
          include: { reversedBy: { select: { id: true, name: true } } },
        },
        allocations: {
          include: {
            bill: { select: { billingMonth: true } },
          },
          orderBy: { bill: { billingMonth: 'asc' } },
        },
      },
    }),
    prisma.payment.count({ where: { customerId: customer.id } }),
  ]);

  const snap = summaryMap.get(customer.id)!;

  return {
    id: customer.id,
    slNo: customer.slNo,
    userName: customer.userName,
    phNumber: customer.phNumber,
    vcNumber1: customer.vcNumber1,
    vcNumber2: customer.vcNumber2,
    networkId: customer.networkId,
    packName: customer.packName,
    localityId: customer.localityId,
    locality: { id: customer.locality.id, name: customer.locality.name },
    assignedAdmins: customer.locality.adminLocalities.map((al) => al.admin),
    price: Number(customer.price),
    status: customer.status,
    billingStartMonth: customer.billingStartMonth,
    frozenAt: customer.frozenAt,
    freezeReason: customer.freezeReason,
    disconnectedAt: customer.disconnectedAt,
    disconnectReason: customer.disconnectReason,
    isArchived: customer.isArchived,
    archivedAt: customer.archivedAt,
    createdAt: customer.createdAt,
    updatedAt: customer.updatedAt,
    ...snap,
    monthlyBills: monthlyBills.map((b) => {
      const { monthLabel, windowLabel } = getBillWindowDates(b.billingMonth);
      const billed = Number(b.billedAmount);
      const paid = Number(b.paidAmount);
      const due = Math.max(0, Number((billed - paid).toFixed(2)));
      return {
        id: b.id,
        billingMonth: b.billingMonth,
        monthLabel,
        windowLabel,
        cycleStartDate: b.cycleStartDate,
        dueEndDate: b.dueEndDate,
        billedAmount: billed,
        paidAmount: paid,
        dueAmount: due,
        status: b.status,
        isOverdue: (b.status === 'UNPAID' || b.status === 'PARTIAL') && now.getTime() > b.dueEndDate.getTime(),
      };
    }),
    paymentsTotal,
    paymentsPage,
    paymentsHasMore: paymentsSkip + recentPayments.length < paymentsTotal,
    recentPayments: recentPayments.map((p) => ({
      ...p,
      amount: Number(p.amount),
      settledMonths: p.allocations.map((a) => ({
        billingMonth: a.bill.billingMonth,
        monthLabel: getBillWindowDates(a.bill.billingMonth).monthLabel,
        allocatedAmount: Number(a.allocatedAmount),
      })),
    })),
  };
}

export async function createCustomer(
  actor: AuthUser,
  input: {
    slNo?: string | null;
    userName: string;
    phNumber: string;
    vcNumber1?: string | null;
    vcNumber2?: string | null;
    networkId?: string | null;
    packName?: string | null;
    localityId: string;
    price: number;
    status: CustomerStatus;
  },
) {
  const locality = await prisma.locality.findUnique({
    where: { id: input.localityId },
    include: { adminLocalities: { select: { adminId: true }, take: 1 } },
  });
  if (!locality || !locality.isActive) {
    throw new BadRequestError('Target locality does not exist or is inactive');
  }

  await assertCustomerAccessible(actor, input.localityId);

  const effectiveAdminId =
    actor.role === UserRole.ADMIN ? actor.id : (locality.adminLocalities[0]?.adminId ?? null);

  const vc1 = normalizeVc(input.vcNumber1);
  const vc2 = normalizeVc(input.vcNumber2);
  const initialBillingStartMonth = getInitialBillingStartMonth();

  const created = await prisma.$transaction(async (tx) => {
    const customer = await tx.customer.create({
      data: {
        slNo: cleanOptionalString(input.slNo),
        userName: input.userName.trim(),
        normalizedName: normalizeName(input.userName),
        phNumber: input.phNumber.trim(),
        vcNumber1: vc1,
        vcNumber2: vc2,
        networkId: cleanOptionalString(input.networkId),
        packName: cleanOptionalString(input.packName),
        localityId: input.localityId,
        adminId: effectiveAdminId,
        price: input.price,
        status: input.status,
        billingStartMonth: initialBillingStartMonth,
        ...(input.status === CustomerStatus.INACTIVE ? { frozenAt: new Date() } : {}),
        ...(input.status === CustomerStatus.DISCONNECTED ? { disconnectedAt: new Date(), isArchived: true, archivedAt: new Date() } : {}),
      },
      include: { locality: { select: { id: true, name: true } } },
    });

    if (customer.status === CustomerStatus.ACTIVE) {
      await syncCustomerVcNumbers(tx, customer.id, vc1, vc2);
    }
    await ensureCustomerBillsInTx(tx, customer);

    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'CUSTOMER',
        entityId: customer.id,
        action: 'CREATE_CUSTOMER',
        newValues: {
          userName: customer.userName,
          phNumber: customer.phNumber,
          vcNumber1: customer.vcNumber1,
          vcNumber2: customer.vcNumber2,
          networkId: customer.networkId,
          packName: customer.packName,
          localityId: customer.localityId,
          price: Number(customer.price),
          status: customer.status,
          billingStartMonth: customer.billingStartMonth,
        },
      },
      tx,
    );

    return { ...customer, price: Number(customer.price) };
  }, TX_OPTIONS.default);

  invalidateBillingCycleCache();
  return created;
}

export async function updateCustomer(
  actor: AuthUser,
  customerId: string,
  input: {
    userName?: string;
    phNumber?: string;
    vcNumber1?: string | null;
    vcNumber2?: string | null;
    networkId?: string | null;
    packName?: string | null;
    localityId?: string;
    price?: number;
    status?: CustomerStatus;
  },
) {
  const existing = await prisma.customer.findUnique({
    where: { id: customerId },
    include: { locality: { select: { id: true, name: true } } },
  });
  if (!existing) throw new NotFoundError('Customer not found');

  await assertCustomerAccessible(actor, existing.localityId, existing.adminId);

  let targetLocalityName = existing.locality.name;
  let newAssignedAdmins: { id: string; name: string }[] = [];

  if (input.localityId && input.localityId !== existing.localityId) {
    const targetLocality = await prisma.locality.findUnique({
      where: { id: input.localityId },
      include: {
        adminLocalities: {
          include: { admin: { select: { id: true, name: true } } },
        },
      },
    });
    if (!targetLocality || !targetLocality.isActive) {
      throw new BadRequestError('Target locality does not exist or is inactive');
    }
    targetLocalityName = targetLocality.name;
    newAssignedAdmins = targetLocality.adminLocalities.map((al) => al.admin);
  }

  const nextVc1 = input.vcNumber1 !== undefined ? normalizeVc(input.vcNumber1) : existing.vcNumber1;
  const nextVc2 = input.vcNumber2 !== undefined ? normalizeVc(input.vcNumber2) : existing.vcNumber2;
  const nextStatus = input.status ?? existing.status;

  const result = await prisma.$transaction(async (tx) => {
    if (nextStatus !== CustomerStatus.ACTIVE) {
      await tx.customerVcNumber.deleteMany({ where: { customerId } });
    } else {
      await syncCustomerVcNumbers(tx, customerId, nextVc1, nextVc2);
    }

    const cycleCtx = getBillingCycleContext();
    if (existing.status !== CustomerStatus.ACTIVE && nextStatus === CustomerStatus.ACTIVE && cycleCtx.activeBillingMonth) {
      const pauseFrom = existing.frozenAt
        ? getInitialBillingStartMonth(existing.frozenAt)
        : existing.disconnectedAt
          ? getInitialBillingStartMonth(existing.disconnectedAt)
          : existing.billingStartMonth;
      const resumeMonth = getInitialBillingStartMonth();
      await markSkippedFrozenMonthsInTx(tx, customerId, pauseFrom, resumeMonth);
    }

    const nextUserName = input.userName !== undefined ? input.userName.trim() : existing.userName;
    const statusFields: Prisma.CustomerUncheckedUpdateInput =
      input.status === undefined
        ? {}
        : input.status === CustomerStatus.ACTIVE
          ? { frozenAt: null, freezeReason: null, disconnectedAt: null, disconnectReason: null, isArchived: false, archivedAt: null }
          : input.status === CustomerStatus.INACTIVE
            ? { frozenAt: existing.frozenAt ?? new Date() }
            : { disconnectedAt: existing.disconnectedAt ?? new Date(), isArchived: true, archivedAt: existing.archivedAt ?? new Date() };

    const updated = await tx.customer.update({
      where: { id: customerId },
      data: {
        userName: nextUserName,
        normalizedName: normalizeName(nextUserName),
        ...(input.phNumber !== undefined ? { phNumber: input.phNumber.trim() } : {}),
        vcNumber1: nextVc1,
        vcNumber2: nextVc2,
        ...(input.networkId !== undefined ? { networkId: cleanOptionalString(input.networkId) } : {}),
        ...(input.packName !== undefined ? { packName: cleanOptionalString(input.packName) } : {}),
        ...(input.localityId !== undefined ? { localityId: input.localityId } : {}),
        ...(input.price !== undefined ? { price: input.price } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...statusFields,
      },
      include: {
        locality: {
          include: {
            adminLocalities: {
              include: { admin: { select: { id: true, name: true } } },
            },
          },
        },
      },
    });

    await ensureCustomerBillsInTx(tx, updated, { syncCurrentCyclePrice: true });

    const oldValues: Record<string, unknown> = {};
    const newValues: Record<string, unknown> = {};

    const track = (field: string, oldVal: unknown, newVal: unknown) => {
      if (oldVal !== newVal) {
        oldValues[field] = oldVal;
        newValues[field] = newVal;
      }
    };

    track('userName', existing.userName, updated.userName);
    track('phNumber', existing.phNumber, updated.phNumber);
    track('vcNumber1', existing.vcNumber1, updated.vcNumber1);
    track('vcNumber2', existing.vcNumber2, updated.vcNumber2);
    track('networkId', existing.networkId, updated.networkId);
    track('packName', existing.packName, updated.packName);
    track('localityId', existing.localityId, updated.localityId);
    if (input.localityId && input.localityId !== existing.localityId) {
      oldValues.localityName = existing.locality.name;
      newValues.localityName = targetLocalityName;
      newValues.assignedAdmins = newAssignedAdmins;
    }
    track('price', Number(existing.price), Number(updated.price));
    track('status', existing.status, updated.status);

    if (Object.keys(newValues).length > 0) {
      await recordAuditLog(
        {
          actorId: actor.id,
          actorRole: actor.role,
          entityType: 'CUSTOMER',
          entityId: customerId,
          action: 'UPDATE_CUSTOMER',
          oldValues,
          newValues,
        },
        tx,
      );
    }

    return {
      ...updated,
      price: Number(updated.price),
      assignedAdmins: updated.locality.adminLocalities.map((al) => al.admin),
    };
  }, TX_OPTIONS.default);

  invalidateBillingCycleCache();
  return result;
}

export async function freezeCustomer(actor: AuthUser, customerId: string, reason?: string | null) {
  const existing = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true,
      localityId: true,
      adminId: true,
      status: true,
      isArchived: true,
      userName: true,
      vcNumber1: true,
      vcNumber2: true,
    },
  });
  if (!existing) throw new NotFoundError('Customer not found');
  await assertCustomerAccessible(actor, existing.localityId, existing.adminId);

  if (existing.isArchived || existing.status === CustomerStatus.DISCONNECTED) {
    throw new BadRequestError('Disconnected/removed customer cannot be frozen. Restore it first.');
  }
  if (existing.status === CustomerStatus.INACTIVE) {
    throw new BadRequestError('Customer is already frozen');
  }

  const cleanReason = cleanOptionalString(reason);
  const updated = await prisma.$transaction(async (tx) => {
    // Free VC numbers for reuse while preserving vcNumber1/vcNumber2 text on the customer record.
    await tx.customerVcNumber.deleteMany({ where: { customerId } });

    const cust = await tx.customer.update({
      where: { id: customerId },
      data: {
        status: CustomerStatus.INACTIVE,
        frozenAt: new Date(),
        freezeReason: cleanReason,
      },
    });
    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'CUSTOMER',
        entityId: customerId,
        action: 'FREEZE_CUSTOMER',
        oldValues: {
          status: existing.status,
          vcNumber1: existing.vcNumber1,
          vcNumber2: existing.vcNumber2,
        },
        newValues: {
          status: CustomerStatus.INACTIVE,
          vcFreed: true,
          reason: cleanReason,
        },
      },
      tx,
    );
    return cust;
  }, TX_OPTIONS.default);

  return { ...updated, price: Number(updated.price) };
}

export async function unfreezeCustomer(actor: AuthUser, customerId: string) {
  const existing = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true,
      localityId: true,
      adminId: true,
      status: true,
      isArchived: true,
      vcNumber1: true,
      vcNumber2: true,
      frozenAt: true,
      billingStartMonth: true,
      price: true,
    },
  });
  if (!existing) throw new NotFoundError('Customer not found');
  await assertCustomerAccessible(actor, existing.localityId, existing.adminId);

  if (existing.isArchived || existing.status === CustomerStatus.DISCONNECTED) {
    throw new BadRequestError('Use Restore Connection for removed/disconnected customers');
  }
  if (existing.status === CustomerStatus.ACTIVE) {
    throw new BadRequestError('Customer is already active');
  }

  const updated = await prisma.$transaction(async (tx) => {
    // Idempotently ensure VC mapping exists without creating duplicates.
    await syncCustomerVcNumbers(tx, customerId, existing.vcNumber1, existing.vcNumber2);

    const pauseFrom = existing.frozenAt
      ? getInitialBillingStartMonth(existing.frozenAt)
      : existing.billingStartMonth;
    const resumeMonth = getInitialBillingStartMonth();
    await markSkippedFrozenMonthsInTx(tx, customerId, pauseFrom, resumeMonth);

    const cust = await tx.customer.update({
      where: { id: customerId },
      data: {
        status: CustomerStatus.ACTIVE,
        frozenAt: null,
        freezeReason: null,
      },
    });
    await ensureCustomerBillsInTx(tx, cust);

    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'CUSTOMER',
        entityId: customerId,
        action: 'UNFREEZE_CUSTOMER',
        oldValues: { status: existing.status },
        newValues: { status: CustomerStatus.ACTIVE },
      },
      tx,
    );
    return cust;
  }, TX_OPTIONS.default);

  invalidateBillingCycleCache();
  return { ...updated, price: Number(updated.price) };
}

export async function removeCustomerConnection(
  actor: AuthUser,
  customerId: string,
  reason?: string | null,
) {
  const existing = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true,
      localityId: true,
      adminId: true,
      status: true,
      isArchived: true,
      vcNumber1: true,
      vcNumber2: true,
    },
  });
  if (!existing) throw new NotFoundError('Customer not found');
  await assertCustomerAccessible(actor, existing.localityId, existing.adminId);

  if (existing.isArchived && existing.status === CustomerStatus.DISCONNECTED) {
    throw new BadRequestError('Customer connection is already removed');
  }

  const cleanReason = cleanOptionalString(reason);
  const updated = await prisma.$transaction(async (tx) => {
    // Free VC numbers for reuse while keeping vcNumber1/vcNumber2 text and full customer/payment history intact.
    await tx.customerVcNumber.deleteMany({ where: { customerId } });

    const cust = await tx.customer.update({
      where: { id: customerId },
      data: {
        status: CustomerStatus.DISCONNECTED,
        isArchived: true,
        archivedAt: new Date(),
        disconnectedAt: new Date(),
        disconnectReason: cleanReason,
      },
    });

    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'CUSTOMER',
        entityId: customerId,
        action: 'REMOVE_CUSTOMER',
        oldValues: {
          status: existing.status,
          isArchived: existing.isArchived,
          vcNumber1: existing.vcNumber1,
          vcNumber2: existing.vcNumber2,
        },
        newValues: {
          status: CustomerStatus.DISCONNECTED,
          isArchived: true,
          vcFreed: true,
          reason: cleanReason,
        },
      },
      tx,
    );
    return cust;
  }, TX_OPTIONS.default);

  invalidateBillingCycleCache();
  return { ...updated, price: Number(updated.price) };
}

export async function restoreCustomerConnection(actor: AuthUser, customerId: string) {
  const existing = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true,
      localityId: true,
      adminId: true,
      status: true,
      isArchived: true,
      vcNumber1: true,
      vcNumber2: true,
      disconnectedAt: true,
      frozenAt: true,
      billingStartMonth: true,
      price: true,
    },
  });
  if (!existing) throw new NotFoundError('Customer not found');
  await assertCustomerAccessible(actor, existing.localityId, existing.adminId);

  if (!existing.isArchived && existing.status === CustomerStatus.ACTIVE) {
    throw new BadRequestError('Customer connection is already active');
  }

  const updated = await prisma.$transaction(async (tx) => {
    // Re-claim VC numbers safely — rejects with 409 Conflict if another active customer now owns the VC.
    await syncCustomerVcNumbers(tx, customerId, existing.vcNumber1, existing.vcNumber2);

    const pauseFrom = existing.disconnectedAt
      ? getInitialBillingStartMonth(existing.disconnectedAt)
      : existing.frozenAt
        ? getInitialBillingStartMonth(existing.frozenAt)
        : existing.billingStartMonth;
    const resumeMonth = getInitialBillingStartMonth();
    await markSkippedFrozenMonthsInTx(tx, customerId, pauseFrom, resumeMonth);

    const cust = await tx.customer.update({
      where: { id: customerId },
      data: {
        status: CustomerStatus.ACTIVE,
        isArchived: false,
        archivedAt: null,
        disconnectedAt: null,
        disconnectReason: null,
        frozenAt: null,
        freezeReason: null,
      },
    });
    await ensureCustomerBillsInTx(tx, cust);

    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'CUSTOMER',
        entityId: customerId,
        action: 'RESTORE_CUSTOMER',
        oldValues: { status: existing.status, isArchived: existing.isArchived },
        newValues: { status: CustomerStatus.ACTIVE, isArchived: false },
      },
      tx,
    );
    return cust;
  }, TX_OPTIONS.default);

  invalidateBillingCycleCache();
  return { ...updated, price: Number(updated.price) };
}

export async function getCustomerAuditHistory(actor: AuthUser, customerId: string) {
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { id: true, localityId: true, adminId: true },
  });
  if (!customer) throw new NotFoundError('Customer not found');
  await assertCustomerAccessible(actor, customer.localityId, customer.adminId);

  return prisma.auditLog.findMany({
    where: { entityType: 'CUSTOMER', entityId: customerId },
    orderBy: { createdAt: 'desc' },
    include: {
      actor: { select: { id: true, name: true, email: true, role: true } },
    },
  });
}
