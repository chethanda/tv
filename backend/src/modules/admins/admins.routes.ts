import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorizeRoles } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import * as adminsController from './admins.controller';
import {
  assignLocalitiesSchema,
  createAdminSchema,
  toggleAdminStatusSchema,
  updateAdminSchema,
} from './admins.schema';

const router = Router();

router.use(authenticate, authorizeRoles(UserRole.SUPER_ADMIN));

router.get('/', adminsController.list);
router.get('/:id', adminsController.getById);
router.post('/', validateBody(createAdminSchema), adminsController.create);
router.put('/:id', validateBody(updateAdminSchema), adminsController.update);
router.patch('/:id/status', validateBody(toggleAdminStatusSchema), adminsController.toggleStatus);
router.put('/:id/localities', validateBody(assignLocalitiesSchema), adminsController.assignLocalities);

export default router;
