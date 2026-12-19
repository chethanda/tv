import { PaymentMode } from '@prisma/client';
import { z } from 'zod';

export const submitHandoverSchema = z.object({
  submittedAmount: z.coerce.number().positive('Handover amount must be greater than zero'),
  paymentMode: z.nativeEnum(PaymentMode).default(PaymentMode.CASH),
  referenceId: z.string().trim().max(150).optional().nullable(),
  remarks: z.string().trim().max(500).optional().nullable(),
});

export const reviewHandoverSchema = z
  .object({
    action: z.enum(['CONFIRM', 'REJECT']),
    receivedAmount: z.coerce
      .number()
      .positive('Received amount must be greater than zero')
      .optional(),
    remarks: z.string().trim().max(500).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.action === 'REJECT' && (!data.remarks || data.remarks.trim().length < 3)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['remarks'],
        message: 'A brief reason (at least 3 characters) is required when rejecting',
      });
    }
  });
