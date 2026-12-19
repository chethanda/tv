import { z } from 'zod';

const phone10Schema = z.string().trim().regex(/^\d{10}$/, 'Phone number must be exactly 10 digits');
const optionalEmailSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  z.string().trim().email('Valid email is required').toLowerCase().nullable().optional(),
);

export const createWorkerSchema = z.object({
  name: z.string().trim().min(2).max(150),
  email: optionalEmailSchema,
  phone: phone10Schema,
  password: z.string().min(8, 'Password must be at least 8 characters'),
  adminId: z.string().uuid().optional(),
  localityIds: z.array(z.string().uuid()).optional(),
});

export const assignWorkerLocalitiesSchema = z.object({
  localityIds: z.array(z.string().uuid()),
});

export const updateWorkerSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  email: optionalEmailSchema,
  phone: phone10Schema.optional(),
});

export const toggleWorkerStatusSchema = z.object({
  isActive: z.boolean(),
});

export const resetWorkerPasswordSchema = z.object({
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
});
