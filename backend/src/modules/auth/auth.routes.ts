import { Router } from 'express';
import { UserRole } from '@prisma/client';
import rateLimit from 'express-rate-limit';
import { env } from '../../config/env';
import { authenticate, authorizeRoles } from '../../middleware/auth';
import { upiQrUpload } from '../../middleware/upload';
import { validateBody } from '../../middleware/validate';
import * as authController from './auth.controller';
import { changePasswordSchema, loginSchema, refreshSchema, updateUpiSettingsSchema } from './auth.schema';

const authLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts, please try again later.' },
  },
});

const router = Router();

router.post('/login', authLimiter, validateBody(loginSchema), authController.login);
router.post('/refresh', authLimiter, validateBody(refreshSchema), authController.refresh);
router.post('/logout', authenticate, authController.logout);
router.get('/me', authenticate, authController.me);
router.put('/change-password', authenticate, validateBody(changePasswordSchema), authController.changePassword);
router.put(
  '/upi-settings',
  authenticate,
  authorizeRoles(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  upiQrUpload.single('qrImage'),
  validateBody(updateUpiSettingsSchema),
  authController.updateUpiSettings,
);
router.get('/upi-qr/:userId', authenticate, authController.getUpiQr);

export default router;
