import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorizeRoles } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import * as customersController from './customers.controller';
import { createCustomerSchema, customerActionReasonSchema, updateCustomerSchema } from './customers.schema';

const router = Router();

router.use(authenticate);

router.get('/grouped-by-locality', customersController.groupedByLocality);
router.get('/', customersController.list);
router.get('/:id', customersController.getById);
router.get(
  '/:id/audit-history',
  authorizeRoles(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  customersController.auditHistory,
);
router.post(
  '/',
  authorizeRoles(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateBody(createCustomerSchema),
  customersController.create,
);
router.put(
  '/:id',
  authorizeRoles(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateBody(updateCustomerSchema),
  customersController.update,
);
router.post(
  '/:id/freeze',
  authorizeRoles(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateBody(customerActionReasonSchema),
  customersController.freeze,
);
router.post(
  '/:id/unfreeze',
  authorizeRoles(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  customersController.unfreeze,
);
router.post(
  '/:id/remove',
  authorizeRoles(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateBody(customerActionReasonSchema),
  customersController.removeConnection,
);
router.post(
  '/:id/restore',
  authorizeRoles(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  customersController.restoreConnection,
);

export default router;
