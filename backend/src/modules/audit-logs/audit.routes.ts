import { NextFunction, Request, Response, Router } from 'express';
import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { authenticate, authorizeRoles } from '../../middleware/auth';
import { sendSuccess } from '../../utils/apiResponse';
import { resolveDateRange } from '../../utils/dateRange';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';

const router = Router();

router.use(authenticate, authorizeRoles(UserRole.SUPER_ADMIN));

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const { entityType, action, actorId, startDate, endDate } = req.query as Record<string, string>;

    const range = startDate || endDate ? resolveDateRange(startDate, endDate) : null;

    const where: Prisma.AuditLogWhereInput = {
      ...(entityType ? { entityType } : {}),
      ...(action ? { action: { contains: action, mode: 'insensitive' } } : {}),
      ...(actorId ? { actorId } : {}),
      ...(range ? { createdAt: { gte: range.startDate, lte: range.endDate } } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          actor: { select: { id: true, name: true, email: true, role: true } },
        },
      }),
      prisma.auditLog.count({ where }),
    ]);

    return sendSuccess(res, items, undefined, 200, buildPaginationMeta(page, limit, total));
  } catch (err) {
    next(err);
  }
});

export default router;
