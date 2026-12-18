import { ImportMode } from '@prisma/client';
import { z } from 'zod';

export const previewImportSchema = z.object({
  mode: z.nativeEnum(ImportMode),
  targetAdminId: z.string().uuid('Valid targetAdminId is required').optional(),
  scopeType: z.enum(['ALL', 'ADMIN', 'LOCALITY']).default('ALL'),
  scopeLocalityId: z.string().uuid().optional().nullable(),
});
