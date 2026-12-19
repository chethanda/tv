import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorizeRoles } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import * as workersController from './workers.controller';
import {
  assignWorkerLocalitiesSchema,
  createWorkerSchema,
  resetWorkerPasswordSchema,
  toggleWorkerStatusSchema,
  updateWorkerSchema,
} from './workers.schema';

const router = Router();

router.use(authenticate, authorizeRoles(UserRole.SUPER_ADMIN, UserRole.ADMIN));

router.get('/', workersController.list);
router.get('/:id', workersController.getById);
router.post('/', validateBody(createWorkerSchema), workersController.create);
router.put('/:id', validateBody(updateWorkerSchema), workersController.update);
router.put('/:id/localities', validateBody(assignWorkerLocalitiesSchema), workersController.assignLocalities);
router.delete('/:id/localities/:localityId', workersController.removeLocality);
router.patch('/:id/status', validateBody(toggleWorkerStatusSchema), workersController.toggleStatus);
router.patch('/:id/reset-password', validateBody(resetWorkerPasswordSchema), workersController.resetPassword);

export default router;
