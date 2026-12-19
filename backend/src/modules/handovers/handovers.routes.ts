import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorizeRoles } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import * as handoversController from './handovers.controller';
import { reviewHandoverSchema, submitHandoverSchema } from './handovers.schema';

const router = Router();

router.use(authenticate);

router.get('/summary', handoversController.summary);
router.get('/', handoversController.list);
router.post(
  '/',
  authorizeRoles(UserRole.WORKER),
  validateBody(submitHandoverSchema),
  handoversController.submit,
);
router.patch(
  '/:id/review',
  authorizeRoles(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateBody(reviewHandoverSchema),
  handoversController.review,
);

export default router;
