import { CustomerStatus, MonthlyBillStatus, PaymentMode, Prisma, UserRole } from '@prisma/client';
import { prisma, TX_OPTIONS } from '../../config/prisma';
import { storage } from '../../config/storage';
import { AuthUser, getAccessibleLocalityIds } from '../../middleware/auth';
import { resolveDateRange } from '../../utils/dateRange';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { cleanOptionalString } from '../../utils/normalization';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { recordAuditLog } from '../audit-logs/audit.helper';
import {
  ensureCustomerBillsInTx,
  getBillWindowDates,
  getCustomersBillingSummaryMap,
  invalidateBillingCycleCache,
} from '../billing/billing.service';
import { assertCustomerAccessible } from '../customers/customers.service';

export async function recordPayment(
  actor: AuthUser,
  input: {
    customerId: string;
    amount: number;
    paymentDate?: string;
    paymentMode: PaymentMode;
    referenceId?: string | null;
    remarks?: string | null;
    idempotencyKey?: string;
  },
  photoFile?: Express.Multer.File,
) {
  const customer = await prisma.customer.findUnique({
    where: { id: input.customerId },
    include: {
      locality: {
        include: {
          adminLocalities: { select: { adminId: true }, take: 1 },
        },
      },
    },
  });

  if (!customer || customer.isArchived || customer.status === CustomerStatus.DISCONNECTED) {
    throw new NotFoundError('Customer not found or connection has been removed');
  }

  await assertCustomerAccessible(actor, customer.localityId, customer.adminId);

  const idempotencyKey =
    input.idempotencyKey ??
    `auto:${customer.id}:${actor.id}:${input.amount.toFixed(2)}:${input.paymentMode}:${Math.floor(Date.now() / 10000)}`;

  const existingDuplicate = await prisma.payment.findUnique({
    where: { idempotencyKey },
  });
  if (existingDuplicate) {
    throw new ConflictError('Duplicate payment submission detected', {
      existingPaymentId: existingDuplicate.id,
    });
  }

  let effectiveAdminId: string | null = null;
  if (actor.role === UserRole.ADMIN) {
    effectiveAdminId = actor.id;
  } else if (actor.role === UserRole.WORKER) {
    effectiveAdminId = actor.parentAdminId;
  } else {
    effectiveAdminId = customer.adminId ?? customer.locality.adminLocalities[0]?.adminId ?? null;
  }

  const paymentDate = input.paymentDate ? new Date(input.paymentDate) : new Date();

  let uploadedPhotoKey: string | null = null;
  if (photoFile) {
    const stored = await storage.putObject(
      'payments',
      photoFile.originalname,
      photoFile.mimetype,
      photoFile.buffer,
    );
    uploadedPhotoKey = stored.key;
  }

  let txResult: { payment: any; settledMonths: Array<{ billingMonth: string; monthLabel: string; allocatedAmount: number }> };
  try {
    txResult = await prisma.$transaction(async (tx) => {
      const cycleCtx = await ensureCustomerBillsInTx(tx, customer);

      const openBills = await tx.customerMonthlyBill.findMany({
        where: {
          customerId: customer.id,
          status: { in: [MonthlyBillStatus.UNPAID, MonthlyBillStatus.PARTIAL] },
          ...(cycleCtx.activeBillingMonth ? { billingMonth: { lte: cycleCtx.activeBillingMonth } } : {}),
        },
        orderBy: { billingMonth: 'asc' },
      });

      const totalDue = Number(
        openBills
          .reduce(
            (sum, b) => sum + Math.max(0, Number(b.billedAmount) - Number(b.paidAmount)),
            0,
          )
          .toFixed(2),
      );

      if (totalDue <= 0) {
        throw new BadRequestError(
          `Customer is already up to date. Next billing cycle opens on ${cycleCtx.nextBillDate}.`,
        );
      }

      if (input.amount > totalDue + 0.001) {
        throw new BadRequestError(
          `Collected amount (₹${input.amount}) cannot exceed total due (₹${totalDue}).`,
        );
      }

      const created = await tx.payment.create({
        data: {
          customerId: customer.id,
          amount: input.amount,
          paymentDate,
          paymentMode: input.paymentMode,
          referenceId: cleanOptionalString(input.referenceId),
          collectorId: actor.id,
          adminId: effectiveAdminId,
          remarks: cleanOptionalString(input.remarks),
          receiptPhotoPath: uploadedPhotoKey,
          idempotencyKey,
        },
        include: {
          customer: { select: { id: true, userName: true, phNumber: true, price: true, status: true, isArchived: true } },
          collector: { select: { id: true, name: true, role: true } },
          admin: { select: { id: true, name: true } },
        },
      });

      // FIFO allocation across oldest unpaid/partial billing months first
      let remaining = Number(input.amount.toFixed(2));
      const settledMonths: Array<{ billingMonth: string; monthLabel: string; allocatedAmount: number }> = [];

      for (const bill of openBills) {
        if (remaining <= 0) break;
        const billed = Number(bill.billedAmount);
        const alreadyPaid = Number(bill.paidAmount);
        const billRemaining = Math.max(0, Number((billed - alreadyPaid).toFixed(2)));
        if (billRemaining <= 0) continue;

        const allocate = Math.min(remaining, billRemaining);
        const nextPaid = Number((alreadyPaid + allocate).toFixed(2));
        const nextStatus =
          nextPaid >= billed - 0.001
            ? MonthlyBillStatus.PAID
            : nextPaid > 0
              ? MonthlyBillStatus.PARTIAL
              : MonthlyBillStatus.UNPAID;

        await tx.customerMonthlyBill.update({
          where: { id: bill.id },
          data: {
            paidAmount: nextPaid,
            status: nextStatus,
          },
        });

        await tx.paymentAllocation.create({
          data: {
            paymentId: created.id,
            billId: bill.id,
            allocatedAmount: allocate,
          },
        });

        settledMonths.push({
          billingMonth: bill.billingMonth,
          monthLabel: getBillWindowDates(bill.billingMonth).monthLabel,
          allocatedAmount: allocate,
        });

        remaining = Number((remaining - allocate).toFixed(2));
      }

      await recordAuditLog(
        {
          actorId: actor.id,
          actorRole: actor.role,
          entityType: 'PAYMENT',
          entityId: created.id,
          action: 'RECORD_PAYMENT',
          newValues: {
            customerId: customer.id,
            amount: Number(created.amount),
            paymentMode: created.paymentMode,
            referenceId: created.referenceId,
            hasReceiptPhoto: Boolean(created.receiptPhotoPath),
            paymentDate: created.paymentDate.toISOString(),
            settledMonths: settledMonths.map((m) => `${m.billingMonth}:₹${m.allocatedAmount}`),
          },
        },
        tx,
      );

      return { payment: created, settledMonths };
    }, TX_OPTIONS.payment);
  } catch (err) {
    if (uploadedPhotoKey) {
      await storage.deleteObject('payments', uploadedPhotoKey);
    }
    throw err;
  }

  invalidateBillingCycleCache();
  const { payment, settledMonths } = txResult;
  const snapMap = await getCustomersBillingSummaryMap([payment.customer]);
  const snapshot = snapMap.get(payment.customer.id);

  return {
    ...payment,
    amount: Number(payment.amount),
    customer: { ...payment.customer, price: Number(payment.customer.price) },
    settledMonths,
    snapshot,
  };
}

export async function reversePayment(actor: AuthUser, paymentId: string, reason: string) {
  if (actor.role !== UserRole.SUPER_ADMIN && actor.role !== UserRole.ADMIN) {
    throw new ForbiddenError('Only Super Admin or Admin can reverse a payment');
  }

  const existing = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: {
      customer: {
        select: { id: true, userName: true, localityId: true, adminId: true },
      },
    },
  });
  if (!existing) throw new NotFoundError('Payment not found');

  if (actor.role === UserRole.ADMIN) {
    await assertCustomerAccessible(actor, existing.customer.localityId, existing.customer.adminId);
    if (existing.adminId && existing.adminId !== actor.id) {
      throw new ForbiddenError('You can only reverse payments belonging to your customers or workers');
    }
  }

  if (existing.isReversed) {
    throw new BadRequestError('This payment has already been reversed');
  }

  return prisma.$transaction(async (tx) => {
    const claimed = await tx.payment.updateMany({
      where: { id: paymentId, isReversed: false },
      data: { isReversed: true },
    });
    if (claimed.count === 0) {
      throw new BadRequestError('This payment has already been reversed');
    }

    const updated = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
    });

    const reversal = await tx.paymentReversal.create({
      data: {
        paymentId,
        reversedById: actor.id,
        reason: reason.trim(),
      },
      include: {
        reversedBy: { select: { id: true, name: true, email: true } },
      },
    });

    // Roll back monthly bill allocations so reopened unpaid/partial months become collectible again.
    const allocations = await tx.paymentAllocation.findMany({
      where: { paymentId },
      include: { bill: true },
    });

    for (const alloc of allocations) {
      const billed = Number(alloc.bill.billedAmount);
      const nextPaid = Math.max(0, Number((Number(alloc.bill.paidAmount) - Number(alloc.allocatedAmount)).toFixed(2)));
      const nextStatus =
        billed === 0 || nextPaid >= billed - 0.001
          ? MonthlyBillStatus.PAID
          : nextPaid > 0
            ? MonthlyBillStatus.PARTIAL
            : MonthlyBillStatus.UNPAID;

      await tx.customerMonthlyBill.update({
        where: { id: alloc.billId },
        data: {
          paidAmount: nextPaid,
          status: nextStatus,
        },
      });
    }

    if (allocations.length > 0) {
      await tx.paymentAllocation.deleteMany({ where: { paymentId } });
    }

    await recordAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'PAYMENT',
        entityId: paymentId,
        action: 'REVERSE_PAYMENT',
        oldValues: { isReversed: false, amount: Number(existing.amount) },
        newValues: { isReversed: true, reason: reason.trim() },
      },
      tx,
    );

    return {
      ...updated,
      amount: Number(updated.amount),
      reversal,
    };
  }, TX_OPTIONS.payment);
}

export async function listPayments(
  actor: AuthUser,
  query: {
    page?: unknown;
    limit?: unknown;
    startDate?: string;
    endDate?: string;
    localityId?: string;
    adminId?: string;
    collectorId?: string;
    customerId?: string;
    paymentMode?: PaymentMode;
    includeReversed?: string;
  },
) {
  const { page, limit, skip } = parsePagination(query);
  const accessibleIds = await getAccessibleLocalityIds(actor);

  if (accessibleIds && accessibleIds.length === 0) {
    return {
      items: [],
      meta: { ...buildPaginationMeta(page, limit, 0), totalCollectedAmount: 0 },
    };
  }
  if (query.localityId && accessibleIds !== null && !accessibleIds.includes(query.localityId)) {
    throw new ForbiddenError('You do not have access to this locality');
  }

  const hasDateFilter = Boolean(query.startDate || query.endDate);
  const range = hasDateFilter ? resolveDateRange(query.startDate, query.endDate) : null;

  const customerScope: Prisma.CustomerWhereInput = query.localityId
    ? { localityId: query.localityId }
    : accessibleIds
      ? { localityId: { in: accessibleIds } }
      : {};

  if (actor.role === UserRole.ADMIN && query.collectorId && query.collectorId !== actor.id) {
    const worker = await prisma.user.findUnique({
      where: { id: query.collectorId },
      select: { id: true, role: true, parentAdminId: true, deletedAt: true },
    });
    if (!worker || worker.deletedAt || worker.role !== UserRole.WORKER || worker.parentAdminId !== actor.id) {
      throw new ForbiddenError('You can only filter by yourself or your assigned workers');
    }
  }

  // Workers viewing global payment history only see their own collections unless inspecting a specific accessible customer.
  const collectorFilter =
    actor.role === UserRole.WORKER && !query.customerId
      ? actor.id
      : query.collectorId
        ? query.collectorId
        : undefined;

  const where: Prisma.PaymentWhereInput = {
    ...(query.includeReversed === 'true' ? {} : { isReversed: false }),
    ...(range ? { paymentDate: { gte: range.startDate, lte: range.endDate } } : {}),
    ...(query.customerId ? { customerId: query.customerId } : {}),
    ...(collectorFilter ? { collectorId: collectorFilter } : {}),
    ...(query.adminId && actor.role === UserRole.SUPER_ADMIN ? { adminId: query.adminId } : {}),
    ...(query.paymentMode ? { paymentMode: query.paymentMode } : {}),
    customer: customerScope,
  };

  const [items, total, collectedAgg] = await Promise.all([
    prisma.payment.findMany({
      where,
      skip,
      take: limit,
      orderBy: { paymentDate: 'desc' },
      include: {
        customer: {
          select: {
            id: true,
            userName: true,
            phNumber: true,
            vcNumber1: true,
            locality: { select: { id: true, name: true } },
          },
        },
        collector: { select: { id: true, name: true, role: true } },
        admin: { select: { id: true, name: true } },
        reversal: {
          include: { reversedBy: { select: { id: true, name: true } } },
        },
        allocations: {
          include: {
            bill: { select: { billingMonth: true } },
          },
          orderBy: { bill: { billingMonth: 'asc' } },
        },
      },
    }),
    prisma.payment.count({ where }),
    prisma.payment.aggregate({
      where: { ...where, isReversed: false },
      _sum: { amount: true },
    }),
  ]);

  return {
    items: items.map((p) => ({
      ...p,
      amount: Number(p.amount),
      settledMonths: p.allocations.map((a) => ({
        billingMonth: a.bill.billingMonth,
        monthLabel: getBillWindowDates(a.bill.billingMonth).monthLabel,
        allocatedAmount: Number(a.allocatedAmount),
      })),
    })),
    meta: {
      ...buildPaginationMeta(page, limit, total),
      totalCollectedAmount: Number(collectedAgg._sum.amount ?? 0),
    },
  };
}

export async function getPaymentReceiptPhoto(
  actor: AuthUser,
  paymentId: string,
  options?: { signedUrl?: boolean },
) {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: {
      customer: { select: { localityId: true, adminId: true } },
    },
  });

  if (!payment || !payment.receiptPhotoPath) {
    throw new NotFoundError('Receipt photo not found');
  }

  await assertCustomerAccessible(actor, payment.customer.localityId, payment.customer.adminId);

  if (options?.signedUrl && storage.supportsSignedUrls()) {
    const signedUrl = await storage.getSignedReadUrl('payments', payment.receiptPhotoPath);
    return { kind: 'signed-url' as const, signedUrl };
  }

  const streamResult = await storage.getObjectStream('payments', payment.receiptPhotoPath);
  return { kind: 'stream' as const, ...streamResult };
}

/** Resolves the Admin UPI ID and scanner QR metadata for payment collection. */
export async function getPaymentUpiInfo(actor: AuthUser, customerId?: string) {
  let candidateAdminId: string | null = null;

  if (actor.role === UserRole.ADMIN) {
    candidateAdminId = actor.id;
  } else if (actor.role === UserRole.WORKER) {
    candidateAdminId = actor.parentAdminId;
  }

  if (customerId) {
    const customer = await prisma.customer.findUnique({
      where: { id: customerId },
      include: {
        locality: {
          include: {
            adminLocalities: { select: { adminId: true }, take: 1 },
          },
        },
      },
    });
    if (!customer) {
      throw new NotFoundError('Customer not found');
    }
    await assertCustomerAccessible(actor, customer.localityId, customer.adminId);

    if (actor.role === UserRole.SUPER_ADMIN) {
      candidateAdminId = customer.adminId ?? customer.locality.adminLocalities[0]?.adminId ?? actor.id;
    }
  } else if (!candidateAdminId && actor.role === UserRole.SUPER_ADMIN) {
    candidateAdminId = actor.id;
  }

  const selectUpiFields = {
    id: true,
    name: true,
    upiId: true,
    upiQrPath: true,
    updatedAt: true,
    deletedAt: true,
  } as const;

  let target = candidateAdminId
    ? await prisma.user.findUnique({ where: { id: candidateAdminId }, select: selectUpiFields })
    : null;

  if (target?.deletedAt) target = null;

  // If Super Admin views a customer whose assigned admin has no UPI configured, fall back to Super Admin's own UPI if any.
  if (
    actor.role === UserRole.SUPER_ADMIN &&
    candidateAdminId !== actor.id &&
    (!target || (!target.upiId && !target.upiQrPath))
  ) {
    const selfUser = await prisma.user.findUnique({ where: { id: actor.id }, select: selectUpiFields });
    if (selfUser && !selfUser.deletedAt && (selfUser.upiId || selfUser.upiQrPath)) {
      target = selfUser;
    }
  }

  return {
    adminId: target?.id ?? null,
    adminName: target?.name ?? null,
    upiId: target?.upiId ?? null,
    hasUpiQr: Boolean(target?.upiQrPath),
    updatedAt: target?.updatedAt ?? null,
  };
}
