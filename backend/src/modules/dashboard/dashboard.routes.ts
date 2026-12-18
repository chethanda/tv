import { NextFunction, Request, Response, Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { sendSuccess } from '../../utils/apiResponse';
import { getDashboardData } from './dashboard.service';

const router = Router();
router.use(authenticate);

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await getDashboardData(req.user!, req.query as Record<string, string>);
    return sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
});

export default router;
