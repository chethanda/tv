import argon2 from 'argon2';
import { Prisma, UserRole } from '@prisma/client';
import { prisma, TX_OPTIONS } from '../../config/prisma';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { recordAuditLog } from '../audit-logs/audit.helper';

async function validateLocalityAssignment(
  tx: Prisma.TransactionClient,
  adminId: string | null,
  localityIds: string[],
  allowSharedLocalities: boolean,
) {
  if (localityIds.length === 0) return;

  const uniqueIds = Array.from(new Set(localityIds));
  const localities = await tx.locality.findMany({
    where: { id: { in: uniqueIds } },
    include: {
      adminLocalities: {
        include: { admin: { select: { id: true, name: true, email: true } } },
      },
    },
  });

  if (localities.length !== uniqueIds.length) {
    throw new BadRequestError('One or more selected localities do not exist');
  }

  for (const loc of localities) {
    const otherAssignments = loc.adminLocalities.filter((al) => al.adminId !== adminId);
    if (otherAssignments.length > 0 && !loc.allowMultiAdmin && !allowSharedLocalities) {
      const assignedNames = otherAssignments.map((a) => a.admin.name).join(', ');
      throw new ConflictError(
        `Locality "${loc.name}" is already assigned to admin (${assignedNames}). Enable multi-admin sharing to assign multiple admins.`,
        { localityId: loc.id, localityName: loc.name, assignedAdmins: otherAssignments.map((a) => a.admin) },
      );
    }
  }
}

export async function listAdmins(query: { page?: unknown; limit?: unknown; q?: string; isActive?: string }) {
  const { page, limit, skip } = parsePagination(query);
  const where: Prisma.UserWhereInput = {
    role: UserRole.ADMIN,
    deletedAt: null,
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

  const [items, total] = await Promise.all([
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
        role: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        adminLocalities: {
          where: { locality: { isActive: true } },
          select: {
            locality: { select: { id: true, name: true, isActive: true } },
          },
        },
        _count: {
          select: { workers: { where: { deletedAt: null } } },
        },
      },
    }),
    prisma.user.count({ where }),
  ]);

  const formatted = items.map((admin) => ({
    id: admin.id,
    name: admin.name,
    email: admin.email,
    phone: admin.phone,
    role: admin.role,
    isActive: admin.isActive,
    createdAt: admin.createdAt,
    updatedAt: admin.updatedAt,
    workerCount: admin._count.workers,
    localities: admin.adminLocalities.map((al) => al.locality),
  }));

  return { items: formatted, meta: buildPaginationMeta(page, limit, total) };
}

export async function getAdminById(adminId: string) {
  const admin = await prisma.user.findFirst({
    where: { id: adminId, role: UserRole.ADMIN, deletedAt: null },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      isActive: true,
      createdAt: true,
      updatedAt: true,
      adminLocalities: {
        select: {
          locality: { select: { id: true, name: true, isActive: true } },
        },
      },
      workers: {
        where: { deletedAt: null },
        select: { id: true, name: true, email: true, phone: true, isActive: true },
      },
    },
  });

  if (!admin) throw new NotFoundError('Admin not found');

  const localityIds = admin.adminLocalities.map((al) => al.locality.id);
  const [customerCount, totalCollectedAgg] = await Promise.all([
    localityIds.length > 0
      ? prisma.customer.count({ where: { localityId: { in: localityIds }, isArchived: false } })
      : Promise.resolve(0),
    prisma.payment.aggregate({
      where: { adminId: admin.id, isReversed: false },
      _sum: { amount: true },
    }),
  ]);

  return {
    ...admin,
    localities: admin.adminLocalities.map((al) => al.locality),
    customerCount,
    totalCollected: Number(totalCollectedAgg._sum.amount ?? 0),
  };
}

export async function createAdmin(
  input: {
    name: string;
    email?: string | null;
    phone: string;
    password: string;
    localityIds: string[];
    allowSharedLocalities: boolean;
  },
  actorId: string,
) {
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

  const passwordHash = await argon2.hash(input.password);
  const uniqueLocalities = Array.from(new Set(input.localityIds));

  const created = await prisma.$transaction(async (tx) => {
    await validateLocalityAssignment(tx, null, uniqueLocalities, input.allowSharedLocalities);

    if (input.allowSharedLocalities && uniqueLocalities.length > 0) {
      await tx.locality.updateMany({
        where: { id: { in: uniqueLocalities } },
        data: { allowMultiAdmin: true },
      });
    }

    const admin = await tx.user.create({
      data: {
        name: input.name,
        email: cleanEmail,
        phone: input.phone,
        passwordHash,
        role: UserRole.ADMIN,
        isActive: true,
        adminLocalities: {
          create: uniqueLocalities.map((localityId) => ({ localityId })),
        },
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        isActive: true,
        createdAt: true,
        adminLocalities: { select: { locality: { select: { id: true, name: true } } } },
      },
    });

    await recordAuditLog(
      {
        actorId,
        actorRole: UserRole.SUPER_ADMIN,
        entityType: 'ADMIN',
        entityId: admin.id,
        action: 'CREATE_ADMIN',
        newValues: {
          name: admin.name,
          email: admin.email,
          localityIds: uniqueLocalities,
        },
      },
      tx,
    );

    return admin;
  }, TX_OPTIONS.default);

  return {
    ...created,
    localities: created.adminLocalities.map((al) => al.locality),
  };
}

export async function updateAdmin(
  adminId: string,
  input: { name?: string; email?: string | null; phone?: string },
  actorId: string,
) {
  const existing = await prisma.user.findFirst({
    where: { id: adminId, role: UserRole.ADMIN, deletedAt: null },
  });
  if (!existing) throw new NotFoundError('Admin not found');

  if (input.email && input.email !== existing.email) {
    const emailTaken = await prisma.user.findUnique({ where: { email: input.email } });
    if (emailTaken) throw new ConflictError('Email is already in use by another account');
  }
  if (input.phone && input.phone !== existing.phone) {
    const phoneTaken = await prisma.user.findUnique({ where: { phone: input.phone } });
    if (phoneTaken) throw new ConflictError('Phone number is already in use by another account');
  }

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.user.update({
      where: { id: adminId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
      },
      select: { id: true, name: true, email: true, phone: true, role: true, isActive: true, updatedAt: true },
    });

    await recordAuditLog(
      {
        actorId,
        actorRole: UserRole.SUPER_ADMIN,
        entityType: 'ADMIN',
        entityId: adminId,
        action: 'UPDATE_ADMIN',
        oldValues: { name: existing.name, email: existing.email, phone: existing.phone },
        newValues: { name: result.name, email: result.email, phone: result.phone },
      },
      tx,
    );

    return result;
  }, TX_OPTIONS.default);

  return updated;
}

export async function toggleAdminStatus(adminId: string, isActive: boolean, actorId: string) {
  const existing = await prisma.user.findFirst({
    where: { id: adminId, role: UserRole.ADMIN, deletedAt: null },
  });
  if (!existing) throw new NotFoundError('Admin not found');

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.user.update({
      where: { id: adminId },
      data: { isActive, ...(isActive ? {} : { refreshTokenHash: null }) },
      select: { id: true, name: true, email: true, isActive: true },
    });

    await recordAuditLog(
      {
        actorId,
        actorRole: UserRole.SUPER_ADMIN,
        entityType: 'ADMIN',
        entityId: adminId,
        action: isActive ? 'ACTIVATE_ADMIN' : 'DEACTIVATE_ADMIN',
        oldValues: { isActive: existing.isActive },
        newValues: { isActive },
      },
      tx,
    );
    return result;
  }, TX_OPTIONS.default);

  return updated;
}

export async function assignAdminLocalities(
  adminId: string,
  localityIds: string[],
  allowSharedLocalities: boolean,
  actorId: string,
) {
  const existing = await prisma.user.findFirst({
    where: { id: adminId, role: UserRole.ADMIN, deletedAt: null },
    include: { adminLocalities: true },
  });
  if (!existing) throw new NotFoundError('Admin not found');

  const uniqueIds = Array.from(new Set(localityIds));
  const oldLocalityIds = existing.adminLocalities.map((al) => al.localityId);

  const localities = await prisma.$transaction(async (tx) => {
    await validateLocalityAssignment(tx, adminId, uniqueIds, allowSharedLocalities);

    if (allowSharedLocalities && uniqueIds.length > 0) {
      await tx.locality.updateMany({
        where: { id: { in: uniqueIds } },
        data: { allowMultiAdmin: true },
      });
    }

    await tx.adminLocality.deleteMany({ where: { adminId } });
    if (uniqueIds.length > 0) {
      await tx.adminLocality.createMany({
        data: uniqueIds.map((localityId) => ({ adminId, localityId })),
      });
    }

    await recordAuditLog(
      {
        actorId,
        actorRole: UserRole.SUPER_ADMIN,
        entityType: 'ADMIN',
        entityId: adminId,
        action: 'ASSIGN_LOCALITIES',
        oldValues: { localityIds: oldLocalityIds },
        newValues: { localityIds: uniqueIds, allowSharedLocalities },
      },
      tx,
    );

    return tx.adminLocality.findMany({
      where: { adminId },
      select: { locality: { select: { id: true, name: true, isActive: true } } },
    });
  }, TX_OPTIONS.default);

  return { adminId, localities: localities.map((al) => al.locality) };
}
