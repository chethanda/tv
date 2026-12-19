import { HandoverStatus, PaymentMode, Prisma, UserRole } from '@prisma/client';
import { prisma, TX_OPTIONS } from '../../config/prisma';
import { AuthUser, getAccessibleLocalityIds } from '../../middleware/auth';
import { resolveDateRange } from '../../utils/dateRange';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { cleanOptionalString } from '../../utils/normalization';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { recordAuditLog } from '../audit-logs/audit.helper';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export interface WorkerHandoverStats {
  totalCollected: number;
  totalConfirmedReceived: number;
  totalPendingApproval: number;
  pendingBalance: number;
  availableToSubmit: number;
  pendingCount: number;
}

type DbClient = Prisma.TransactionClient | typeof prisma;

export async function computeWorkerHandoverStats(
  db: DbClient,
  workerId: string,
): Promise<WorkerHandoverStats> {
  const [collectedAgg, confirmedAgg, pendingAgg] = await Promise.all([
    db.payment.aggregate({
      where: { collectorId: workerId, isReversed: false },
      _sum: { amount: true },
    }),
    db.workerHandover.aggregate({
      where: { workerId, status: HandoverStatus.CONFIRMED },
      _sum: { receivedAmount: true },
    }),
    db.workerHandover.aggregate({
      where: { workerId, status: HandoverStatus.PENDING },
      _sum: { submittedAmount: true },
      _count: { id: true },
    }),
  ]);

  const totalCollected = round2(Number(collectedAgg._sum.amount ?? 0));
  const totalConfirmedReceived = round2(Number(confirmedAgg._sum.receivedAmount ?? 0));
  const totalPendingApproval = round2(Number(pendingAgg._sum.submittedAmount ?? 0));
  const pendingBalance = Math.max(0, round2(totalCollected - totalConfirmedReceived));
  const availableToSubmit = Math.max(
    0,
    round2(totalCollected - totalConfirmedReceived - totalPendingApproval),
  );

  return {
    totalCollected,
    totalConfirmedReceived,
    totalPendingApproval,
    pendingBalance,
    availableToSubmit,
    pendingCount: pendingAgg._count.id,
  };
}

function serializeHandover(h: any) {
  return {
    id: h.id,
    workerId: h.workerId,
    adminId: h.adminId,
    submittedAmount: round2(Number(h.submittedAmount)),
    receivedAmount: h.receivedAmount !== null && h.receivedAmount !== undefined
      ? round2(Number(h.receivedAmount))
      : null,
    paymentMode: h.paymentMode,
    referenceId: h.referenceId,
    workerRemarks: h.workerRemarks,
    adminRemarks: h.adminRemarks,
    status: h.status,
    submittedAt: h.submittedAt,
    reviewedAt: h.reviewedAt,
    reviewedById: h.reviewedById,
    worker: h.worker ?? undefined,
    admin: h.admin ?? undefined,
    reviewedBy: h.reviewedBy ?? undefined,
  };
}

export async function submitHandover(
  actor: AuthUser,
  input: {
    submittedAmount: number;
    paymentMode: PaymentMode;
    referenceId?: string | null;
    remarks?: string | null;
  },
) {
  if (actor.role !== UserRole.WORKER) {
    throw new ForbiddenError('Only Workers can submit collection handovers');
  }
  if (!actor.parentAdminId) {
    throw new BadRequestError('Worker account is not linked to an Admin');
  }

  const localityIds = (await getAccessibleLocalityIds(actor)) ?? [];
  if (localityIds.length === 0) {
    throw new ForbiddenError('No localities assigned to your account');
  }

  const amount = round2(input.submittedAmount);
  const parentAdminId = actor.parentAdminId;

  return prisma.$transaction(async (tx) => {
    // Serialize concurrent handover submissions by the same worker.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id}::uuid FOR UPDATE`;

    const stats = await computeWorkerHandoverStats(tx, actor.id);
    if (amount > stats.availableToSubmit + 0.001) {
      throw new BadRequestError(
        `Handover amount (₹${amount}) exceeds available balance to submit (₹${stats.availableToSubmit})`,
      );
    }

    const created = await tx.workerHandover.create({
      data: {
        workerId: actor.id,
        adminId: parentAdminId,
        submittedAmount: amount,
        paymentMode: input.paymentMode,
        referenceId: cleanOptionalString(input.referenceId),
        workerRemarks: cleanOptionalString(input.remarks),
        status: HandoverStatus.PENDING,
      },
      include: {
        worker: { select: { id: true, name: true, phone: true } },
        admin: { select: { id: true, name: true } },
      },
    });

    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'WORKER_HANDOVER',
        entityId: created.id,
        action: 'SUBMIT_HANDOVER',
        newValues: {
          submittedAmount: amount,
          paymentMode: created.paymentMode,
          adminId: parentAdminId,
        },
      },
      tx,
    );

    const updatedStats = await computeWorkerHandoverStats(tx, actor.id);
    return { handover: serializeHandover(created), stats: updatedStats };
  }, TX_OPTIONS.payment);
}

export async function reviewHandover(
  actor: AuthUser,
  handoverId: string,
  input: {
    action: 'CONFIRM' | 'REJECT';
    receivedAmount?: number;
    remarks?: string | null;
  },
) {
  if (actor.role !== UserRole.ADMIN && actor.role !== UserRole.SUPER_ADMIN) {
    throw new ForbiddenError('Only Admin or Super Admin can review worker handovers');
  }

  const existing = await prisma.workerHandover.findUnique({
    where: { id: handoverId },
  });
  if (!existing) {
    throw new NotFoundError('Handover record not found');
  }
  if (actor.role === UserRole.ADMIN && existing.adminId !== actor.id) {
    throw new ForbiddenError('You can only review handovers belonging to your workers');
  }
  if (existing.status !== HandoverStatus.PENDING) {
    throw new BadRequestError(`This handover has already been ${existing.status.toLowerCase()}`);
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${existing.workerId}::uuid FOR UPDATE`;

    const current = await tx.workerHandover.findUnique({ where: { id: handoverId } });
    if (!current || current.status !== HandoverStatus.PENDING) {
      throw new BadRequestError('This handover has already been reviewed');
    }

    const adminRemarks = cleanOptionalString(input.remarks);
    let actualReceived: number | null = null;

    if (input.action === 'CONFIRM') {
      actualReceived = round2(input.receivedAmount ?? Number(current.submittedAmount));
      if (actualReceived <= 0) {
        throw new BadRequestError('Received amount must be greater than zero');
      }

      const stats = await computeWorkerHandoverStats(tx, current.workerId);
      if (actualReceived > stats.pendingBalance + 0.001) {
        throw new BadRequestError(
          `Confirmed amount (₹${actualReceived}) exceeds worker pending balance (₹${stats.pendingBalance})`,
        );
      }
    }

    const nextStatus =
      input.action === 'CONFIRM' ? HandoverStatus.CONFIRMED : HandoverStatus.REJECTED;

    const claimed = await tx.workerHandover.updateMany({
      where: { id: handoverId, status: HandoverStatus.PENDING },
      data: {
        status: nextStatus,
        receivedAmount: actualReceived,
        adminRemarks,
        reviewedAt: new Date(),
        reviewedById: actor.id,
      },
    });
    if (claimed.count === 0) {
      throw new BadRequestError('This handover has already been reviewed');
    }

    const updated = await tx.workerHandover.findUniqueOrThrow({
      where: { id: handoverId },
      include: {
        worker: { select: { id: true, name: true, phone: true } },
        admin: { select: { id: true, name: true } },
        reviewedBy: { select: { id: true, name: true } },
      },
    });

    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'WORKER_HANDOVER',
        entityId: handoverId,
        action: input.action === 'CONFIRM' ? 'CONFIRM_HANDOVER' : 'REJECT_HANDOVER',
        oldValues: {
          status: HandoverStatus.PENDING,
          submittedAmount: Number(current.submittedAmount),
        },
        newValues: {
          status: nextStatus,
          receivedAmount: actualReceived,
          adminRemarks,
        },
      },
      tx,
    );

    const updatedStats = await computeWorkerHandoverStats(tx, current.workerId);
    return { handover: serializeHandover(updated), stats: updatedStats };
  }, TX_OPTIONS.payment);
}

export async function getHandoverSummary(actor: AuthUser, query: { adminId?: string }) {
  if (actor.role === UserRole.WORKER) {
    const localityIds = (await getAccessibleLocalityIds(actor)) ?? [];
    if (localityIds.length === 0) {
      return {
        role: UserRole.WORKER,
        hasAssignedLocalities: false,
        worker: {
          totalCollected: 0,
          totalConfirmedReceived: 0,
          totalPendingApproval: 0,
          pendingBalance: 0,
          availableToSubmit: 0,
          pendingCount: 0,
        },
      };
    }
    const workerStats = await computeWorkerHandoverStats(prisma, actor.id);
    return {
      role: UserRole.WORKER,
      hasAssignedLocalities: true,
      worker: workerStats,
    };
  }

  const workerWhere: Prisma.UserWhereInput = {
    role: UserRole.WORKER,
    deletedAt: null,
    ...(actor.role === UserRole.ADMIN
      ? { parentAdminId: actor.id }
      : query.adminId
        ? { parentAdminId: query.adminId }
        : {}),
  };

  const workers = await prisma.user.findMany({
    where: workerWhere,
    select: {
      id: true,
      name: true,
      phone: true,
      isActive: true,
      parentAdmin: { select: { id: true, name: true } },
    },
    orderBy: { name: 'asc' },
  });

  const workerIds = workers.map((w) => w.id);
  const [paymentTotals, confirmedTotals, pendingTotals] =
    workerIds.length > 0
      ? await Promise.all([
          prisma.payment.groupBy({
            by: ['collectorId'],
            where: { collectorId: { in: workerIds }, isReversed: false },
            _sum: { amount: true },
          }),
          prisma.workerHandover.groupBy({
            by: ['workerId'],
            where: { workerId: { in: workerIds }, status: HandoverStatus.CONFIRMED },
            _sum: { receivedAmount: true },
          }),
          prisma.workerHandover.groupBy({
            by: ['workerId'],
            where: { workerId: { in: workerIds }, status: HandoverStatus.PENDING },
            _sum: { submittedAmount: true },
            _count: { id: true },
          }),
        ])
      : [[], [], []];

  const collectedMap = new Map(
    paymentTotals.map((p) => [p.collectorId, round2(Number(p._sum.amount ?? 0))]),
  );
  const confirmedMap = new Map(
    confirmedTotals.map((c) => [c.workerId, round2(Number(c._sum.receivedAmount ?? 0))]),
  );
  const pendingMap = new Map(
    pendingTotals.map((p) => [
      p.workerId,
      { amount: round2(Number(p._sum.submittedAmount ?? 0)), count: p._count.id },
    ]),
  );

  const workerRows = workers
    .map((w) => {
      const totalCollected = collectedMap.get(w.id) ?? 0;
      const totalConfirmedReceived = confirmedMap.get(w.id) ?? 0;
      const pendingInfo = pendingMap.get(w.id) ?? { amount: 0, count: 0 };
      const pendingBalance = Math.max(0, round2(totalCollected - totalConfirmedReceived));
      const availableToSubmit = Math.max(
        0,
        round2(totalCollected - totalConfirmedReceived - pendingInfo.amount),
      );
      return {
        workerId: w.id,
        workerName: w.name,
        phone: w.phone,
        isActive: w.isActive,
        parentAdmin: w.parentAdmin,
        totalCollected,
        totalConfirmedReceived,
        totalPendingApproval: pendingInfo.amount,
        pendingBalance,
        availableToSubmit,
        pendingRequestsCount: pendingInfo.count,
      };
    })
    .sort((a, b) => b.pendingBalance - a.pendingBalance || a.workerName.localeCompare(b.workerName));

  return {
    role: actor.role,
    totals: {
      totalWorkerCollected: round2(workerRows.reduce((s, r) => s + r.totalCollected, 0)),
      totalConfirmedReceived: round2(
        workerRows.reduce((s, r) => s + r.totalConfirmedReceived, 0),
      ),
      totalPendingApproval: round2(workerRows.reduce((s, r) => s + r.totalPendingApproval, 0)),
      totalPendingBalance: round2(workerRows.reduce((s, r) => s + r.pendingBalance, 0)),
      pendingRequestsCount: workerRows.reduce((s, r) => s + r.pendingRequestsCount, 0),
    },
    workers: workerRows,
  };
}

export async function listHandovers(
  actor: AuthUser,
  query: {
    page?: unknown;
    limit?: unknown;
    status?: string;
    workerId?: string;
    adminId?: string;
    startDate?: string;
    endDate?: string;
  },
) {
  const { page, limit, skip } = parsePagination(query);

  if (actor.role === UserRole.WORKER) {
    const localityIds = (await getAccessibleLocalityIds(actor)) ?? [];
    if (localityIds.length === 0) {
      return { items: [], meta: buildPaginationMeta(page, limit, 0) };
    }
  }

  const hasDateFilter = Boolean(query.startDate || query.endDate);
  const range = hasDateFilter ? resolveDateRange(query.startDate, query.endDate) : null;

  const statusFilter =
    query.status === HandoverStatus.PENDING ||
    query.status === HandoverStatus.CONFIRMED ||
    query.status === HandoverStatus.REJECTED
      ? query.status
      : undefined;

  const where: Prisma.WorkerHandoverWhereInput = {
    ...(actor.role === UserRole.WORKER
      ? { workerId: actor.id }
      : actor.role === UserRole.ADMIN
        ? { adminId: actor.id, ...(query.workerId ? { workerId: query.workerId } : {}) }
        : {
            ...(query.adminId ? { adminId: query.adminId } : {}),
            ...(query.workerId ? { workerId: query.workerId } : {}),
          }),
    ...(statusFilter ? { status: statusFilter } : {}),
    ...(range ? { submittedAt: { gte: range.startDate, lte: range.endDate } } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.workerHandover.findMany({
      where,
      skip,
      take: limit,
      orderBy: { submittedAt: 'desc' },
      include: {
        worker: { select: { id: true, name: true, phone: true } },
        admin: { select: { id: true, name: true } },
        reviewedBy: { select: { id: true, name: true } },
      },
    }),
    prisma.workerHandover.count({ where }),
  ]);

  return {
    items: items.map(serializeHandover),
    meta: buildPaginationMeta(page, limit, total),
  };
}
