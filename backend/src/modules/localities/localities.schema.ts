import { z } from 'zod';

export const createAreaSchema = z.object({
  name: z.string().trim().min(2).max(150),
});

export const createLocalitySchema = z.object({
  name: z.string().trim().min(2, 'Locality name is required').max(150),
  areaId: z.string().uuid().optional().nullable(),
  allowMultiAdmin: z.boolean().default(false),
});

export const updateLocalitySchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  areaId: z.string().uuid().optional().nullable(),
  allowMultiAdmin: z.boolean().optional(),
});

export const toggleLocalityStatusSchema = z.object({
  isActive: z.boolean(),
});
