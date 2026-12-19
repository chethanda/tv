import crypto from 'crypto';
import argon2 from 'argon2';
import jwt, { SignOptions } from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { storage } from '../../config/storage';
import { AuthUser } from '../../middleware/auth';
import { BadRequestError, ForbiddenError, NotFoundError, UnauthorizedError } from '../../utils/errors';
import { cleanOptionalString } from '../../utils/normalization';
import { recordAuditLog } from '../audit-logs/audit.helper';

const MAX_REFRESH_SESSIONS = 5;

function parseRefreshHashes(raw: string | null): string[] {
  if (!raw) return [];
  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }
  return [raw];
}

function serializeRefreshHashes(hashes: string[]): string | null {
  const trimmed = hashes.slice(-MAX_REFRESH_SESSIONS);
  return trimmed.length > 0 ? JSON.stringify(trimmed) : null;
}

function signAccessToken(userId: string, role: UserRole): string {
  return jwt.sign({ sub: userId, role, type: 'access', jti: crypto.randomUUID() }, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions['expiresIn'],
  });
}

function signRefreshToken(userId: string, role: UserRole): string {
  return jwt.sign({ sub: userId, role, type: 'refresh', jti: crypto.randomUUID() }, env.JWT_REFRESH_SECRET, {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN as SignOptions['expiresIn'],
  });
}

export async function loginUser(phone: string, password: string) {
  const cleanPhone = phone.trim();
  const user = await prisma.user.findUnique({
    where: { phone: cleanPhone },
    include: {
      parentAdmin: { select: { id: true, name: true, isActive: true, deletedAt: true } },
    },
  });

  if (!user || user.deletedAt) {
    throw new UnauthorizedError('Phone number is not registered');
  }
  if (!user.isActive) {
    throw new UnauthorizedError('Your account has been deactivated. Contact your administrator.');
  }
  if (user.role === UserRole.WORKER && (!user.parentAdmin || !user.parentAdmin.isActive || user.parentAdmin.deletedAt)) {
    throw new UnauthorizedError('Your parent administrator account is currently inactive');
  }

  const valid = await argon2.verify(user.passwordHash, password);
  if (!valid) {
    throw new UnauthorizedError('Incorrect password');
  }

  const accessToken = signAccessToken(user.id, user.role);
  const refreshToken = signRefreshToken(user.id, user.role);
  const refreshTokenHash = await argon2.hash(refreshToken);
  const nextHashes = [...parseRefreshHashes(user.refreshTokenHash), refreshTokenHash];

  await prisma.user.update({
    where: { id: user.id },
    data: { refreshTokenHash: serializeRefreshHashes(nextHashes) },
  });

  await recordAuditLog({
    actorId: user.id,
    actorRole: user.role,
    entityType: 'USER',
    entityId: user.id,
    action: 'LOGIN',
  });

  const profile = await getUserProfile(user.id);
  return { accessToken, refreshToken, user: profile };
}

export async function refreshAuthTokens(refreshToken: string) {
  let decoded: { sub: string; role: UserRole; type: string };
  try {
    decoded = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET) as {
      sub: string;
      role: UserRole;
      type: string;
    };
  } catch {
    throw new UnauthorizedError('Invalid or expired refresh token');
  }

  if (decoded.type !== 'refresh') {
    throw new UnauthorizedError('Invalid token type');
  }

  const user = await prisma.user.findUnique({
    where: { id: decoded.sub },
    include: { parentAdmin: { select: { isActive: true, deletedAt: true } } },
  });

  if (!user || !user.isActive || user.deletedAt || !user.refreshTokenHash) {
    throw new UnauthorizedError('Session is no longer valid');
  }
  if (user.role === UserRole.WORKER && (!user.parentAdmin || !user.parentAdmin.isActive || user.parentAdmin.deletedAt)) {
    throw new UnauthorizedError('Parent administrator is inactive');
  }

  const storedHashes = parseRefreshHashes(user.refreshTokenHash);
  let matchedIndex = -1;
  for (let i = storedHashes.length - 1; i >= 0; i -= 1) {
    if (await argon2.verify(storedHashes[i], refreshToken)) {
      matchedIndex = i;
      break;
    }
  }
  if (matchedIndex === -1) {
    throw new UnauthorizedError('Refresh token mismatch');
  }

  const newAccessToken = signAccessToken(user.id, user.role);
  const newRefreshToken = signRefreshToken(user.id, user.role);
  const newHash = await argon2.hash(newRefreshToken);
  const nextHashes = storedHashes.filter((_, idx) => idx !== matchedIndex);
  nextHashes.push(newHash);

  await prisma.user.update({
    where: { id: user.id },
    data: { refreshTokenHash: serializeRefreshHashes(nextHashes) },
  });

  return { accessToken: newAccessToken, refreshToken: newRefreshToken };
}

export async function logoutUser(userId: string) {
  await prisma.user.update({
    where: { id: userId },
    data: { refreshTokenHash: null },
  });
}

export async function getUserProfile(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      isActive: true,
      parentAdminId: true,
      upiId: true,
      upiQrPath: true,
      createdAt: true,
      updatedAt: true,
      parentAdmin: {
        select: { id: true, name: true, email: true, upiId: true, upiQrPath: true, updatedAt: true },
      },
      adminLocalities: {
        where: { locality: { isActive: true } },
        select: {
          locality: {
            select: { id: true, name: true, isActive: true },
          },
        },
      },
    },
  });

  if (!user) {
    throw new UnauthorizedError('User not found');
  }

  let localities = user.adminLocalities.map((al) => al.locality);
  if (user.role === UserRole.WORKER) {
    if (user.parentAdminId) {
      const workerAssignments = await prisma.workerLocality.findMany({
        where: {
          workerId: user.id,
          locality: {
            isActive: true,
            adminLocalities: { some: { adminId: user.parentAdminId } },
          },
        },
        select: { locality: { select: { id: true, name: true, isActive: true } } },
        orderBy: { locality: { name: 'asc' } },
      });
      localities = workerAssignments.map((wl) => wl.locality);
    } else {
      localities = [];
    }
  }

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    isActive: user.isActive,
    parentAdminId: user.parentAdminId,
    upiId: user.upiId,
    hasUpiQr: Boolean(user.upiQrPath),
    upiQrUpdatedAt: user.updatedAt,
    parentAdmin: user.parentAdmin
      ? {
          id: user.parentAdmin.id,
          name: user.parentAdmin.name,
          email: user.parentAdmin.email,
          upiId: user.parentAdmin.upiId,
          hasUpiQr: Boolean(user.parentAdmin.upiQrPath),
          upiQrUpdatedAt: user.parentAdmin.updatedAt,
        }
      : null,
    localities,
    createdAt: user.createdAt,
  };
}

/** Updates UPI ID and/or scanner QR image for an Admin or Super Admin. */
export async function updateUpiSettings(
  actor: AuthUser,
  input: { upiId?: string | null; removeQr?: boolean },
  qrFile?: Express.Multer.File,
) {
  if (actor.role !== UserRole.ADMIN && actor.role !== UserRole.SUPER_ADMIN) {
    throw new ForbiddenError('Only administrators can configure UPI payment details');
  }

  const existing = await prisma.user.findUnique({
    where: { id: actor.id },
    select: { id: true, upiId: true, upiQrPath: true },
  });
  if (!existing) {
    throw new UnauthorizedError('User not found');
  }

  let uploadedQrKey: string | null = null;
  let nextQrPath = existing.upiQrPath;
  if (qrFile) {
    const stored = await storage.putObject(
      'upi-qr',
      qrFile.originalname,
      qrFile.mimetype,
      qrFile.buffer,
    );
    uploadedQrKey = stored.key;
    nextQrPath = stored.key;
  } else if (input.removeQr) {
    nextQrPath = null;
  }

  const nextUpiId = input.upiId !== undefined ? cleanOptionalString(input.upiId) : existing.upiId;

  try {
    await prisma.user.update({
      where: { id: actor.id },
      data: {
        upiId: nextUpiId,
        upiQrPath: nextQrPath,
      },
    });
  } catch (err) {
    if (uploadedQrKey) {
      await storage.deleteObject('upi-qr', uploadedQrKey);
    }
    throw err;
  }

  // Remove replaced or cleared QR object gracefully after DB update succeeds.
  if (existing.upiQrPath && existing.upiQrPath !== nextQrPath) {
    await storage.deleteObject('upi-qr', existing.upiQrPath);
  }

  await recordAuditLog({
    actorId: actor.id,
    actorRole: actor.role,
    entityType: 'USER',
    entityId: actor.id,
    action: 'UPDATE_UPI_SETTINGS',
    oldValues: { upiId: existing.upiId, hasUpiQr: Boolean(existing.upiQrPath) },
    newValues: { upiId: nextUpiId, hasUpiQr: Boolean(nextQrPath) },
  });

  return getUserProfile(actor.id);
}

/** Resolves and returns the UPI scanner QR image stream (or signed URL) for an authorized viewer. */
export async function getUpiQrFile(
  actor: AuthUser,
  targetUserId: string,
  options?: { signedUrl?: boolean },
) {
  if (
    actor.role !== UserRole.SUPER_ADMIN &&
    actor.id !== targetUserId &&
    !(actor.role === UserRole.WORKER && actor.parentAdminId === targetUserId)
  ) {
    throw new ForbiddenError('You do not have permission to view this UPI QR scanner');
  }

  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, upiQrPath: true, deletedAt: true },
  });
  if (!target || target.deletedAt || !target.upiQrPath) {
    throw new NotFoundError('UPI QR scanner not found');
  }

  if (options?.signedUrl && storage.supportsSignedUrls()) {
    const signedUrl = await storage.getSignedReadUrl('upi-qr', target.upiQrPath);
    return { kind: 'signed-url' as const, signedUrl };
  }

  const streamResult = await storage.getObjectStream('upi-qr', target.upiQrPath);
  return { kind: 'stream' as const, ...streamResult };
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new UnauthorizedError('User not found');

  const valid = await argon2.verify(user.passwordHash, currentPassword);
  if (!valid) {
    throw new BadRequestError('Current password is incorrect');
  }

  const passwordHash = await argon2.hash(newPassword);
  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash, refreshTokenHash: null },
  });

  await recordAuditLog({
    actorId: userId,
    actorRole: user.role,
    entityType: 'USER',
    entityId: userId,
    action: 'CHANGE_PASSWORD',
  });
}
