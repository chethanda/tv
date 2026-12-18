import { z } from 'zod';

const phone10Schema = z.string().trim().regex(/^\d{10}$/, 'Phone number must be exactly 10 digits');
const optionalEmailSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  z.string().trim().email('Valid email is required').toLowerCase().nullable().optional(),
);

export const createAdminSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(150),
  email: optionalEmailSchema,
  phone: phone10Schema,
  password: z.string().min(8, 'Password must be at least 8 characters'),
  localityIds: z.array(z.string().uuid()).default([]),
  allowSharedLocalities: z.boolean().default(false),
});

export const updateAdminSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  email: optionalEmailSchema,
  phone: phone10Schema.optional(),
});

export const toggleAdminStatusSchema = z.object({
  isActive: z.boolean(),
});

export const assignLocalitiesSchema = z.object({
  localityIds: z.array(z.string().uuid()),
  allowSharedLocalities: z.boolean().default(false),
});
