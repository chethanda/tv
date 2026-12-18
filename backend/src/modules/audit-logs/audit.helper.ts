import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma';

export interface AuditEntryInput {
  actorId?: string | null;
  actorRole?: string | null;
  entityType: string;
  entityId: string;
  action: string;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}

export async function recordAuditLog(
  entry: AuditEntryInput,
  tx?: Prisma.TransactionClient,
) {
  const client = tx ?? prisma;
  return client.auditLog.create({
    data: {
      actorId: entry.actorId ?? null,
      actorRole: entry.actorRole ?? null,
      entityType: entry.entityType,
      entityId: entry.entityId,
      action: entry.action,
      oldValues: (entry.oldValues ?? undefined) as Prisma.InputJsonValue | undefined,
      newValues: (entry.newValues ?? undefined) as Prisma.InputJsonValue | undefined,
      metadata: (entry.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
    },
  });
}
