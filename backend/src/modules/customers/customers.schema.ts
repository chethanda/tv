import { CustomerStatus } from '@prisma/client';
import { z } from 'zod';

const phone10Schema = z.string().trim().regex(/^\d{10}$/, 'Phone number must be exactly 10 digits');

export const createCustomerSchema = z.object({
  slNo: z.string().trim().max(50).optional().nullable(),
  userName: z.string().trim().min(1, 'Customer name is required').max(200),
  phNumber: phone10Schema,
  vcNumber1: z.string().trim().max(100).optional().nullable(),
  vcNumber2: z.string().trim().max(100).optional().nullable(),
  networkId: z.string().trim().max(100).optional().nullable(),
  packName: z.string().trim().max(150).optional().nullable(),
  localityId: z.string().uuid('Valid localityId is required'),
  price: z.coerce.number().min(0, 'Price must be non-negative'),
  status: z.nativeEnum(CustomerStatus).default(CustomerStatus.ACTIVE),
});

export const updateCustomerSchema = z.object({
  userName: z.string().trim().min(1).max(200).optional(),
  phNumber: phone10Schema.optional(),
  vcNumber1: z.string().trim().max(100).optional().nullable(),
  vcNumber2: z.string().trim().max(100).optional().nullable(),
  networkId: z.string().trim().max(100).optional().nullable(),
  packName: z.string().trim().max(150).optional().nullable(),
  localityId: z.string().uuid().optional(),
  price: z.coerce.number().min(0).optional(),
  status: z.nativeEnum(CustomerStatus).optional(),
});

export const customerActionReasonSchema = z.object({
  reason: z.string().trim().max(500).optional().nullable(),
});
