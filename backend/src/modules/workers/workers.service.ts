import argon2 from 'argon2';
import { Prisma, UserRole } from '@prisma/client';
import { prisma, TX_OPTIONS } from '../../config/prisma';
import { AuthUser } from '../../middleware/auth';
import { getDayBoundsInTimezone, getMonthBoundsInTimezone } from '../../utils/dateRange';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { recordAuditLog } from '../audit-logs/audit.helper';

function assertWorkerAccess(actor: AuthUser, workerParentAdminId: string | null) {
  if (actor.role === UserRole.SUPER_ADMIN) return;
  if (actor.role === UserRole.ADMIN && workerParentAdminId === actor.id) return;
  throw new ForbiddenError('You can only manage workers assigned to you');
}

async function validateWorkerLocalitiesForAdmin(
  tx: Prisma.TransactionClient,
  parentAdminId: string,
  localityIds: string[],
) {
  if (localityIds.length === 0) return [];

  const assigned = await tx.adminLocality.findMany({
    where: {
      adminId: parentAdminId,
      localityId: { in: localityIds },
      locality: { isActive: true },
    },
    select: {
      locality: { select: { id: true, name: true } },
    },
    orderBy: { locality: { name: 'asc' } },
  });

  if (assigned.length !== localityIds.length) {
    throw new ForbiddenError(
      "One or more selected localities are inactive or not assigned to this worker's admin",
    );
  }

  return assigned.map((item) => item.locality);
}

export async function listWorkers(
  actor: AuthUser,
  query: { page?: unknown; limit?: unknown; q?: string; adminId?: string; isActive?: string },
) {
  const { page, limit, skip } = parsePagination(query);

  const parentFilter: Prisma.UserWhereInput =
    actor.role === UserRole.ADMIN
      ? { parentAdminId: actor.id }
      : query.adminId
        ? { parentAdminId: query.adminId }
        : {};

  const where: Prisma.UserWhereInput = {
    role: UserRole.WORKER,
    deletedAt: null,
    ...parentFilter,
    ...(query.isActive === 'true' ? { isActive: true } : query.isActive === 'false' ? { isActive: false } : {}),
    ...(query.q
      ? {
          OR: [
            { name: { contains: query.q.trim(), mode: 'insensitive' } },
            { email: { contains: query.q.trim(), mode: 'insensitive' } },
            { phone: { contains: query.q.trim(), mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const { start: monthStart, end: monthEnd } = getMonthBoundsInTimezone();

  const [workers, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take: limit,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        isActive: true,
        parentAdminId: true,
        createdAt: true,
        parentAdmin: { select: { id: true, name: true, email: true } },
        workerLocalities: {
          where: { locality: { isActive: true } },
          select: {
            locality: {
              select: {
                id: true,
                name: true,
                adminLocalities: { select: { adminId: true } },
              },
            },
          },
          orderBy: { locality: { name: 'asc' } },
        },
      },
    }),
    prisma.user.count({ where }),
  ]);

  const workerIds = workers.map((w) => w.id);
  const monthlyStats =
    workerIds.length > 0
      ? await prisma.payment.groupBy({
          by: ['collectorId'],
          where: {
            collectorId: { in: workerIds },
            isReversed: false,
            paymentDate: { gte: monthStart, lte: monthEnd },
          },
          _sum: { amount: true },
          _count: { id: true },
        })
      : [];

  const statsMap = new Map(
    monthlyStats.map((s) => [
      s.collectorId,
      { monthlyCollected: Number(s._sum.amount ?? 0), monthlyPaymentsCount: s._count.id },
    ]),
  );

  const items = workers.map(({ workerLocalities, ...w }) => ({
    ...w,
    localities: workerLocalities
      .filter((wl) =>
        w.parentAdminId
          ? wl.locality.adminLocalities.some((al) => al.adminId === w.parentAdminId)
          : false,
      )
      .map((wl) => ({ id: wl.locality.id, name: wl.locality.name })),
    monthlyCollected: statsMap.get(w.id)?.monthlyCollected ?? 0,
    monthlyPaymentsCount: statsMap.get(w.id)?.monthlyPaymentsCount ?? 0,
  }));

  return { items, meta: buildPaginationMeta(page, limit, total) };
}

export async function getWorkerById(actor: AuthUser, workerId: string) {
  const worker = await prisma.user.findFirst({
    where: { id: workerId, role: UserRole.WORKER, deletedAt: null },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      isActive: true,
      parentAdminId: true,
      createdAt: true,
      updatedAt: true,
      parentAdmin: {
        select: {
          id: true,
          name: true,
          email: true,
          adminLocalities: {
            where: { locality: { isActive: true } },
            select: { locality: { select: { id: true, name: true } } },
            orderBy: { locality: { name: 'asc' } },
          },
        },
      },
      workerLocalities: {
        where: { locality: { isActive: true } },
        select: { locality: { select: { id: true, name: true } } },
        orderBy: { locality: { name: 'asc' } },
      },
    },
  });

  if (!worker) throw new NotFoundError('Worker not found');
  assertWorkerAccess(actor, worker.parentAdminId);

  const { start: todayStart, end: todayEnd } = getDayBoundsInTimezone();
  const { start: monthStart, end: monthEnd } = getMonthBoundsInTimezone();

  const [todayAgg, monthAgg, totalAgg] = await Promise.all([
    prisma.payment.aggregate({
      where: { collectorId: worker.id, isReversed: false, paymentDate: { gte: todayStart, lte: todayEnd } },
      _sum: { amount: true },
      _count: { id: true },
    }),
    prisma.payment.aggregate({
      where: { collectorId: worker.id, isReversed: false, paymentDate: { gte: monthStart, lte: monthEnd } },
      _sum: { amount: true },
      _count: { id: true },
    }),
    prisma.payment.aggregate({
      where: { collectorId: worker.id, isReversed: false },
      _sum: { amount: true },
      _count: { id: true },
    }),
  ]);

  const parentLocalityIds = new Set(
    worker.parentAdmin?.adminLocalities.map((al) => al.locality.id) ?? [],
  );

  return {
    id: worker.id,
    name: worker.name,
    email: worker.email,
    phone: worker.phone,
    isActive: worker.isActive,
    parentAdminId: worker.parentAdminId,
    parentAdmin: worker.parentAdmin ? { id: worker.parentAdmin.id, name: worker.parentAdmin.name, email: worker.parentAdmin.email } : null,
    localities: worker.workerLocalities
      .map((wl) => wl.locality)
      .filter((loc) => parentLocalityIds.has(loc.id)),
    inheritedLocalities: worker.parentAdmin?.adminLocalities.map((al) => al.locality) ?? [],
    stats: {
      todayCollected: Number(todayAgg._sum.amount ?? 0),
      todayCount: todayAgg._count.id,
      monthlyCollected: Number(monthAgg._sum.amount ?? 0),
      monthlyCount: monthAgg._count.id,
      totalCollected: Number(totalAgg._sum.amount ?? 0),
      totalCount: totalAgg._count.id,
    },
    createdAt: worker.createdAt,
  };
}

export async function createWorker(
  actor: AuthUser,
  input: {
    name: string;
    email?: string | null;
    phone: string;
    password: string;
    adminId?: string;
    localityIds?: string[];
  },
) {
  const parentAdminId = actor.role === UserRole.ADMIN ? actor.id : input.adminId;
  if (!parentAdminId) {
    throw new BadRequestError('adminId is required when creating a worker as Super Admin');
  }

  const parentAdmin = await prisma.user.findFirst({
    where: { id: parentAdminId, role: UserRole.ADMIN, deletedAt: null },
  });
  if (!parentAdmin) {
    throw new NotFoundError('Parent admin not found');
  }

  const cleanEmail = input.email ? input.email.trim().toLowerCase() : null;
  const existing = await prisma.user.findFirst({
    where: {
      OR: [
        { phone: input.phone },
        ...(cleanEmail ? [{ email: cleanEmail }] : []),
      ],
    },
  });
  if (existing) {
    throw new ConflictError(
      existing.phone === input.phone
        ? 'An account with this phone number already exists'
        : 'An account with this email already exists',
    );
  }

  const uniqueLocalityIds = Array.from(new Set(input.localityIds ?? []));
  const passwordHash = await argon2.hash(input.password);
  const worker = await prisma.$transaction(async (tx) => {
    const assignedLocalities = await validateWorkerLocalitiesForAdmin(
      tx,
      parentAdminId,
      uniqueLocalityIds,
    );

    const created = await tx.user.create({
      data: {
        name: input.name,
        email: cleanEmail,
        phone: input.phone,
        passwordHash,
        role: UserRole.WORKER,
        parentAdminId,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        isActive: true,
        parentAdminId: true,
        createdAt: true,
      },
    });

    if (uniqueLocalityIds.length > 0) {
      await tx.workerLocality.createMany({
        data: uniqueLocalityIds.map((localityId) => ({ workerId: created.id, localityId })),
      });
    }

    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'WORKER',
        entityId: created.id,
        action: 'CREATE_WORKER',
        newValues: {
          name: created.name,
          email: created.email,
          parentAdminId,
          localityIds: uniqueLocalityIds,
        },
      },
      tx,
    );

    return { ...created, localities: assignedLocalities };
  }, TX_OPTIONS.default);

  return worker;
}

export async function updateWorker(
  actor: AuthUser,
  workerId: string,
  input: { name?: string; email?: string | null; phone?: string },
) {
  const existing = await prisma.user.findFirst({
    where: { id: workerId, role: UserRole.WORKER, deletedAt: null },
  });
  if (!existing) throw new NotFoundError('Worker not found');
  assertWorkerAccess(actor, existing.parentAdminId);

  if (input.email && input.email !== existing.email) {
    const emailTaken = await prisma.user.findUnique({ where: { email: input.email } });
    if (emailTaken) throw new ConflictError('Email is already in use');
  }
  if (input.phone && input.phone !== existing.phone) {
    const phoneTaken = await prisma.user.findUnique({ where: { phone: input.phone } });
    if (phoneTaken) throw new ConflictError('Phone number is already in use');
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: workerId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        isActive: true,
        parentAdminId: true,
        updatedAt: true,
      },
    });

    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'WORKER',
        entityId: workerId,
        action: 'UPDATE_WORKER',
        oldValues: { name: existing.name, email: existing.email, phone: existing.phone },
        newValues: { name: updated.name, email: updated.email, phone: updated.phone },
      },
      tx,
    );
    return updated;
  }, TX_OPTIONS.default);
}

export async function toggleWorkerStatus(actor: AuthUser, workerId: string, isActive: boolean) {
  const existing = await prisma.user.findFirst({
    where: { id: workerId, role: UserRole.WORKER, deletedAt: null },
  });
  if (!existing) throw new NotFoundError('Worker not found');
  assertWorkerAccess(actor, existing.parentAdminId);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: workerId },
      data: { isActive, ...(isActive ? {} : { refreshTokenHash: null }) },
      select: { id: true, name: true, email: true, isActive: true },
    });

    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'WORKER',
        entityId: workerId,
        action: isActive ? 'ACTIVATE_WORKER' : 'DEACTIVATE_WORKER',
        oldValues: { isActive: existing.isActive },
        newValues: { isActive },
      },
      tx,
    );
    return updated;
  }, TX_OPTIONS.default);
}

export async function resetWorkerPassword(actor: AuthUser, workerId: string, newPassword: string) {
  const existing = await prisma.user.findFirst({
    where: { id: workerId, role: UserRole.WORKER, deletedAt: null },
  });
  if (!existing) throw new NotFoundError('Worker not found');
  assertWorkerAccess(actor, existing.parentAdminId);

  const passwordHash = await argon2.hash(newPassword);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: workerId },
      data: { passwordHash, refreshTokenHash: null },
    });
    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'WORKER',
        entityId: workerId,
        action: 'RESET_WORKER_PASSWORD',
      },
      tx,
    );
  }, TX_OPTIONS.default);
}

export async function assignWorkerLocalities(
  actor: AuthUser,
  workerId: string,
  localityIds: string[],
) {
  const existing = await prisma.user.findFirst({
    where: { id: workerId, role: UserRole.WORKER, deletedAt: null },
    include: { workerLocalities: true },
  });
  if (!existing) throw new NotFoundError('Worker not found');
  assertWorkerAccess(actor, existing.parentAdminId);
  if (!existing.parentAdminId) {
    throw new BadRequestError('Worker is not linked to an admin');
  }

  const parentAdminId = existing.parentAdminId;
  const uniqueIds = Array.from(new Set(localityIds));
  const oldLocalityIds = existing.workerLocalities.map((wl) => wl.localityId);

  const localities = await prisma.$transaction(async (tx) => {
    const validatedLocalities = await validateWorkerLocalitiesForAdmin(
      tx,
      parentAdminId,
      uniqueIds,
    );

    await tx.workerLocality.deleteMany({ where: { workerId } });
    if (uniqueIds.length > 0) {
      await tx.workerLocality.createMany({
        data: uniqueIds.map((localityId) => ({ workerId, localityId })),
      });
    }

    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'WORKER',
        entityId: workerId,
        action: 'ASSIGN_WORKER_LOCALITIES',
        oldValues: { localityIds: oldLocalityIds },
        newValues: { localityIds: uniqueIds },
      },
      tx,
    );

    return validatedLocalities;
  }, TX_OPTIONS.default);

  return { id: existing.id, name: existing.name, localities };
}

export async function removeWorkerLocality(
  actor: AuthUser,
  workerId: string,
  localityId: string,
) {
  const existing = await prisma.user.findFirst({
    where: { id: workerId, role: UserRole.WORKER, deletedAt: null },
  });
  if (!existing) throw new NotFoundError('Worker not found');
  assertWorkerAccess(actor, existing.parentAdminId);

  const localities = await prisma.$transaction(async (tx) => {
    const deleted = await tx.workerLocality.deleteMany({
      where: { workerId, localityId },
    });
    if (deleted.count === 0) {
      throw new NotFoundError('Locality is not assigned to this worker');
    }

    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'WORKER',
        entityId: workerId,
        action: 'REMOVE_WORKER_LOCALITY',
        oldValues: { localityId },
      },
      tx,
    );

    const remaining = await tx.workerLocality.findMany({
      where: {
        workerId,
        locality: {
          isActive: true,
          ...(existing.parentAdminId
            ? { adminLocalities: { some: { adminId: existing.parentAdminId } } }
            : {}),
        },
      },
      select: { locality: { select: { id: true, name: true } } },
      orderBy: { locality: { name: 'asc' } },
    });

    return remaining.map((wl) => wl.locality);
  }, TX_OPTIONS.default);

  return { id: existing.id, name: existing.name, localities };
}
