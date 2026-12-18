import { z } from 'zod';

export const loginSchema = z.object({
  phone: z.string().trim().regex(/^\d{10}$/, 'Phone number must be exactly 10 digits'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required'),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
});

export const updateUpiSettingsSchema = z.object({
  upiId: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z
      .string()
      .trim()
      .max(150, 'UPI ID cannot exceed 150 characters')
      .regex(/^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z0-9.\-_]{2,}$/, 'Enter a valid UPI ID (e.g. name@bank)')
      .nullable()
      .optional(),
  ),
  removeQr: z.preprocess((v) => v === 'true' || v === true, z.boolean().optional()),
});
