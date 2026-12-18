import { PaymentMode } from '@prisma/client';
import { z } from 'zod';

export const createPaymentSchema = z.object({
  customerId: z.string().uuid('Valid customerId is required'),
  amount: z.coerce.number().positive('Payment amount must be greater than zero'),
  paymentDate: z.string().datetime().optional(),
  paymentMode: z.nativeEnum(PaymentMode),
  referenceId: z.string().trim().max(150).optional().nullable(),
  remarks: z.string().trim().max(500).optional().nullable(),
  idempotencyKey: z.string().trim().min(6).max(150).optional(),
});

export const reversePaymentSchema = z.object({
  reason: z.string().trim().min(5, 'A reversal reason (at least 5 characters) is required').max(500),
});
