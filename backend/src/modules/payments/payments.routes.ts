import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorizeRoles } from '../../middleware/auth';
import { paymentPhotoUpload } from '../../middleware/upload';
import { validateBody } from '../../middleware/validate';
import * as paymentsController from './payments.controller';
import { createPaymentSchema, reversePaymentSchema } from './payments.schema';

const router = Router();

router.use(authenticate);

router.get('/', paymentsController.list);
router.get('/upi-info', paymentsController.getUpiInfo);
router.get('/:id/photo', paymentsController.getPhoto);
router.post(
  '/',
  paymentPhotoUpload.single('photo'),
  validateBody(createPaymentSchema),
  paymentsController.create,
);
router.post(
  '/:id/reverse',
  authorizeRoles(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateBody(reversePaymentSchema),
  paymentsController.reverse,
);

export default router;
