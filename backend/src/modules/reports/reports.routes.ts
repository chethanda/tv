import { NextFunction, Request, Response, Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorizeRoles } from '../../middleware/auth';
import { sendSuccess } from '../../utils/apiResponse';
import { BadRequestError } from '../../utils/errors';
import { exportReportFile, generateReport, ReportType } from './reports.service';

const VALID_TYPES = new Set<ReportType>([
  'daily',
  'weekly',
  'monthly',
  'admin',
  'worker',
  'locality',
  'outstanding',
  'payment_mode',
  'customer_history',
]);

const router = Router();
router.use(authenticate);

router.get('/summary', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const reportType = (String(req.query.reportType || 'daily')) as ReportType;
    if (!VALID_TYPES.has(reportType)) {
      throw new BadRequestError('Invalid reportType');
    }

    const report = await generateReport(req.user!, {
      reportType,
      startDate: req.query.startDate as string | undefined,
      endDate: req.query.endDate as string | undefined,
      localityId: req.query.localityId as string | undefined,
      adminId: req.query.adminId as string | undefined,
      workerId: req.query.workerId as string | undefined,
      customerId: req.query.customerId as string | undefined,
    });

    return sendSuccess(res, report);
  } catch (err) {
    next(err);
  }
});

router.get(
  '/export',
  authorizeRoles(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const reportType = (String(req.query.reportType || 'daily')) as ReportType;
      const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
      if (!VALID_TYPES.has(reportType)) {
        throw new BadRequestError('Invalid reportType');
      }

      const file = await exportReportFile(
        req.user!,
        {
          reportType,
          startDate: req.query.startDate as string | undefined,
          endDate: req.query.endDate as string | undefined,
          localityId: req.query.localityId as string | undefined,
          adminId: req.query.adminId as string | undefined,
          workerId: req.query.workerId as string | undefined,
          customerId: req.query.customerId as string | undefined,
        },
        format,
      );

      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
      return res.send(file.buffer);
    } catch (err) {
      next(err);
    }
  },
);

export default router;
