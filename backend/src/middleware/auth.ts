import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { ForbiddenError, UnauthorizedError } from '../utils/errors';

export interface AuthUser {
  id: string;
  email: string | null;
  name: string;
  role: UserRole;
  parentAdminId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

interface JwtPayload {
  sub: string;
  role: UserRole;
  type: 'access' | 'refresh';
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw new UnauthorizedError('Missing or invalid Authorization header');
    }

    const token = authHeader.slice(7).trim();
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as JwtPayload;
    if (decoded.type !== 'access') {
      throw new UnauthorizedError('Invalid token type');
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.sub },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        deletedAt: true,
        parentAdminId: true,
        parentAdmin: {
          select: { isActive: true, deletedAt: true },
        },
      },
    });

    if (!user || !user.isActive || user.deletedAt) {
      throw new UnauthorizedError('Account is inactive or no longer exists');
    }

    if (user.role === UserRole.WORKER && (!user.parentAdmin || !user.parentAdmin.isActive || user.parentAdmin.deletedAt)) {
      throw new UnauthorizedError('Parent admin account is inactive');
    }

    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      parentAdminId: user.parentAdminId,
    };
    next();
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      next(err);
    } else {
      next(new UnauthorizedError('Invalid or expired access token'));
    }
  }
}

export function authorizeRoles(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new UnauthorizedError());
    }
    if (!roles.includes(req.user.role)) {
      return next(new ForbiddenError('Insufficient role permissions'));
    }
    next();
  };
}

/**
 * Resolve locality IDs accessible by the authenticated user.
 * Returns null for SUPER_ADMIN (unrestricted access).
 */
export async function getAccessibleLocalityIds(user: AuthUser): Promise<string[] | null> {
  if (user.role === UserRole.SUPER_ADMIN) {
    return null;
  }

  if (user.role === UserRole.WORKER) {
    if (!user.parentAdminId) {
      return [];
    }

    const workerAssignments = await prisma.workerLocality.findMany({
      where: {
        workerId: user.id,
        locality: {
          isActive: true,
          adminLocalities: { some: { adminId: user.parentAdminId } },
        },
      },
      select: { localityId: true },
    });

    return workerAssignments.map((a) => a.localityId);
  }

  const assignments = await prisma.adminLocality.findMany({
    where: {
      adminId: user.id,
      locality: { isActive: true },
    },
    select: { localityId: true },
  });

  return assignments.map((a) => a.localityId);
}

/**
 * Resolve the effective admin ID owning the localities of an ADMIN or WORKER.
 */
export function getEffectiveAdminId(user: AuthUser): string | null {
  if (user.role === UserRole.ADMIN) return user.id;
  if (user.role === UserRole.WORKER) return user.parentAdminId;
  return null;
}
