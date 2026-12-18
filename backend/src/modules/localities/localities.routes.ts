import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorizeRoles } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import * as localitiesController from './localities.controller';
import {
  createAreaSchema,
  createLocalitySchema,
  toggleLocalityStatusSchema,
  updateLocalitySchema,
} from './localities.schema';

const router = Router();

router.use(authenticate);

router.get('/areas', localitiesController.listAreas);
router.post('/areas', authorizeRoles(UserRole.SUPER_ADMIN), validateBody(createAreaSchema), localitiesController.createArea);

router.get('/', localitiesController.list);
router.post('/', authorizeRoles(UserRole.SUPER_ADMIN), validateBody(createLocalitySchema), localitiesController.create);
router.put('/:id', authorizeRoles(UserRole.SUPER_ADMIN), validateBody(updateLocalitySchema), localitiesController.update);
router.patch('/:id/status', authorizeRoles(UserRole.SUPER_ADMIN), validateBody(toggleLocalityStatusSchema), localitiesController.toggleStatus);

export default router;
