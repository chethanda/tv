import { Prisma, UserRole } from '@prisma/client';
import { prisma, TX_OPTIONS } from '../../config/prisma';
import { AuthUser, getAccessibleLocalityIds } from '../../middleware/auth';
import { ConflictError, NotFoundError } from '../../utils/errors';
import { normalizeName } from '../../utils/normalization';
import { recordAuditLog } from '../audit-logs/audit.helper';

export async function listAreas() {
  return prisma.area.findMany({
    orderBy: { name: 'asc' },
    include: { _count: { select: { localities: true } } },
  });
}

export async function createArea(name: string, actor: AuthUser) {
  const display = name.trim().replace(/\s+/g, ' ');
  const normalizedName = normalizeName(display);

  const existing = await prisma.area.findUnique({ where: { normalizedName } });
  if (existing) {
    throw new ConflictError(`Area "${existing.name}" already exists`);
  }

  return prisma.$transaction(async (tx) => {
    const area = await tx.area.create({
      data: { name: display, normalizedName },
    });
    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'AREA',
        entityId: area.id,
        action: 'CREATE_AREA',
        newValues: { name: area.name },
      },
      tx,
    );
    return area;
  }, TX_OPTIONS.default);
}

export async function listLocalities(
  actor: AuthUser,
  query: { q?: string; isActive?: string; areaId?: string },
) {
  const accessibleIds = await getAccessibleLocalityIds(actor);
  if (accessibleIds && accessibleIds.length === 0) {
    return [];
  }

  const where: Prisma.LocalityWhereInput = {
    ...(accessibleIds ? { id: { in: accessibleIds } } : {}),
    ...(query.isActive === 'true' ? { isActive: true } : query.isActive === 'false' ? { isActive: false } : {}),
    ...(query.areaId ? { areaId: query.areaId } : {}),
    ...(query.q
      ? {
          name: { contains: query.q.trim(), mode: 'insensitive' },
        }
      : {}),
  };

  const localities = await prisma.locality.findMany({
    where,
    orderBy: { name: 'asc' },
    include: {
      area: { select: { id: true, name: true } },
      adminLocalities: {
        include: {
          admin: { select: { id: true, name: true, email: true, isActive: true } },
        },
      },
      _count: {
        select: {
          customers: { where: { isArchived: false } },
        },
      },
    },
  });

  return localities.map((loc) => ({
    id: loc.id,
    name: loc.name,
    normalizedName: loc.normalizedName,
    isActive: loc.isActive,
    allowMultiAdmin: loc.allowMultiAdmin,
    area: loc.area,
    customerCount: loc._count.customers,
    assignedAdmins: loc.adminLocalities.map((al) => al.admin),
    createdAt: loc.createdAt,
    updatedAt: loc.updatedAt,
  }));
}

export async function createLocality(
  input: { name: string; areaId?: string | null; allowMultiAdmin?: boolean },
  actor: AuthUser,
) {
  const display = input.name.trim().replace(/\s+/g, ' ');
  const normalizedName = normalizeName(display);

  const existing = await prisma.locality.findUnique({ where: { normalizedName } });
  if (existing) {
    throw new ConflictError(`Locality "${existing.name}" already exists`);
  }

  if (input.areaId) {
    const area = await prisma.area.findUnique({ where: { id: input.areaId } });
    if (!area) throw new NotFoundError('Area not found');
  }

  return prisma.$transaction(async (tx) => {
    const locality = await tx.locality.create({
      data: {
        name: display,
        normalizedName,
        areaId: input.areaId ?? null,
        allowMultiAdmin: input.allowMultiAdmin ?? false,
      },
    });
    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'LOCALITY',
        entityId: locality.id,
        action: 'CREATE_LOCALITY',
        newValues: { name: locality.name, areaId: locality.areaId, allowMultiAdmin: locality.allowMultiAdmin },
      },
      tx,
    );
    return locality;
  }, TX_OPTIONS.default);
}

export async function updateLocality(
  localityId: string,
  input: { name?: string; areaId?: string | null; allowMultiAdmin?: boolean },
  actor: AuthUser,
) {
  const existing = await prisma.locality.findUnique({ where: { id: localityId } });
  if (!existing) throw new NotFoundError('Locality not found');

  let display = existing.name;
  let normalizedName = existing.normalizedName;
  if (input.name !== undefined) {
    display = input.name.trim().replace(/\s+/g, ' ');
    normalizedName = normalizeName(display);
    if (normalizedName !== existing.normalizedName) {
      const conflict = await prisma.locality.findUnique({ where: { normalizedName } });
      if (conflict) {
        throw new ConflictError(`Another locality ("${conflict.name}") already uses this normalized name`);
      }
    }
  }

  if (input.areaId) {
    const area = await prisma.area.findUnique({ where: { id: input.areaId } });
    if (!area) throw new NotFoundError('Area not found');
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.locality.update({
      where: { id: localityId },
      data: {
        name: display,
        normalizedName,
        ...(input.areaId !== undefined ? { areaId: input.areaId } : {}),
        ...(input.allowMultiAdmin !== undefined ? { allowMultiAdmin: input.allowMultiAdmin } : {}),
      },
    });

    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'LOCALITY',
        entityId: localityId,
        action: 'UPDATE_LOCALITY',
        oldValues: { name: existing.name, areaId: existing.areaId, allowMultiAdmin: existing.allowMultiAdmin },
        newValues: { name: updated.name, areaId: updated.areaId, allowMultiAdmin: updated.allowMultiAdmin },
      },
      tx,
    );
    return updated;
  }, TX_OPTIONS.default);
}

export async function toggleLocalityStatus(localityId: string, isActive: boolean, actor: AuthUser) {
  const existing = await prisma.locality.findUnique({ where: { id: localityId } });
  if (!existing) throw new NotFoundError('Locality not found');

  return prisma.$transaction(async (tx) => {
    const updated = await tx.locality.update({
      where: { id: localityId },
      data: { isActive },
    });
    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'LOCALITY',
        entityId: localityId,
        action: isActive ? 'ACTIVATE_LOCALITY' : 'DEACTIVATE_LOCALITY',
        oldValues: { isActive: existing.isActive },
        newValues: { isActive },
      },
      tx,
    );
    return updated;
  }, TX_OPTIONS.default);
}

/**
 * Helper used during Excel import to resolve or auto-create a locality atomically.
 */
export async function findOrCreateLocalityByName(
  tx: Prisma.TransactionClient,
  rawName: string,
): Promise<{ id: string; name: string; isNew: boolean }> {
  const display = rawName.trim().replace(/\s+/g, ' ');
  const normalizedName = normalizeName(display);

  const existing = await tx.locality.findUnique({
    where: { normalizedName },
    select: { id: true, name: true },
  });
  if (existing) {
    return { ...existing, isNew: false };
  }

  const created = await tx.locality.create({
    data: {
      name: display,
      normalizedName,
      isActive: true,
    },
    select: { id: true, name: true },
  });
  return { ...created, isNew: true };
}
