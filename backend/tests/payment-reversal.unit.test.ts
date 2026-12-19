import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MonthlyBillStatus, UserRole } from '@prisma/client';

const mockState = vi.hoisted(() => ({
  paymentFindUnique: vi.fn(),
  txPaymentUpdateMany: vi.fn(),
  txPaymentFindUniqueOrThrow: vi.fn(),
  txPaymentReversalCreate: vi.fn(),
  txPaymentAllocationFindMany: vi.fn(),
  txCustomerMonthlyBillUpdate: vi.fn(),
  txPaymentAllocationDeleteMany: vi.fn(),
  assertCustomerAccessible: vi.fn(),
  recordAuditLog: vi.fn(),
}));

vi.mock('../src/config/prisma', () => ({
  TX_OPTIONS: { payment: { maxWait: 5000, timeout: 10000 } },
  prisma: {
    payment: {
      findUnique: mockState.paymentFindUnique,
    },
    $transaction: async (fn: (tx: any) => Promise<any>) =>
      fn({
        payment: {
          updateMany: mockState.txPaymentUpdateMany,
          findUniqueOrThrow: mockState.txPaymentFindUniqueOrThrow,
        },
        paymentReversal: {
          create: mockState.txPaymentReversalCreate,
        },
        paymentAllocation: {
          findMany: mockState.txPaymentAllocationFindMany,
          deleteMany: mockState.txPaymentAllocationDeleteMany,
        },
        customerMonthlyBill: {
          update: mockState.txCustomerMonthlyBillUpdate,
        },
      }),
  },
}));

vi.mock('../src/modules/customers/customers.service', () => ({
  assertCustomerAccessible: mockState.assertCustomerAccessible,
}));

vi.mock('../src/modules/audit-logs/audit.helper', () => ({
  recordAuditLog: mockState.recordAuditLog,
}));

import { reversePayment } from '../src/modules/payments/payments.service';
import { AppError } from '../src/utils/errors';

describe('Admin & Super Admin payment reversal authorization and bill rollback', () => {
  const adminActor = {
    id: 'admin-1',
    name: 'Admin 1',
    email: null,
    phone: '9999999999',
    role: UserRole.ADMIN,
    parentAdminId: null,
  };

  const otherAdminActor = {
    id: 'admin-2',
    name: 'Admin 2',
    email: null,
    phone: '8888888888',
    role: UserRole.ADMIN,
    parentAdminId: null,
  };

  const workerActor = {
    id: 'worker-1',
    name: 'Worker 1',
    email: null,
    phone: '7777777777',
    role: UserRole.WORKER,
    parentAdminId: 'admin-1',
  };

  const basePayment = {
    id: 'pay-1',
    customerId: 'cust-1',
    amount: 300,
    adminId: 'admin-1',
    isReversed: false,
    customer: {
      id: 'cust-1',
      userName: 'Shivu',
      localityId: 'loc-1',
      adminId: 'admin-1',
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockState.paymentFindUnique.mockResolvedValue(basePayment);
    mockState.assertCustomerAccessible.mockResolvedValue(undefined);
    mockState.txPaymentUpdateMany.mockResolvedValue({ count: 1 });
    mockState.txPaymentFindUniqueOrThrow.mockResolvedValue({ ...basePayment, isReversed: true });
    mockState.txPaymentReversalCreate.mockResolvedValue({
      id: 'rev-1',
      paymentId: 'pay-1',
      reversedById: 'admin-1',
      reason: 'Customer has not paid',
      reversedBy: { id: 'admin-1', name: 'Admin 1', email: null },
    });
    mockState.txPaymentAllocationFindMany.mockResolvedValue([
      {
        paymentId: 'pay-1',
        billId: 'bill-1',
        allocatedAmount: 300,
        bill: { id: 'bill-1', billedAmount: 300, paidAmount: 300 },
      },
    ]);
    mockState.txCustomerMonthlyBillUpdate.mockResolvedValue({});
    mockState.txPaymentAllocationDeleteMany.mockResolvedValue({ count: 1 });
    mockState.recordAuditLog.mockResolvedValue(undefined);
  });

  it('rejects workers with 403 FORBIDDEN', async () => {
    const err = await reversePayment(workerActor, 'pay-1', 'Customer has not paid').catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
  });

  it('rejects cross-admin reversal attempts with 403 FORBIDDEN', async () => {
    const err = await reversePayment(otherAdminActor, 'pay-1', 'Customer has not paid').catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
  });

  it('allows owning Admin to reverse a payment and marks allocated monthly bills unpaid', async () => {
    const res = await reversePayment(adminActor, 'pay-1', 'Customer has not paid');

    expect(res.isReversed).toBe(true);
    expect(mockState.assertCustomerAccessible).toHaveBeenCalledWith(adminActor, 'loc-1', 'admin-1');
    expect(mockState.txCustomerMonthlyBillUpdate).toHaveBeenCalledWith({
      where: { id: 'bill-1' },
      data: {
        paidAmount: 0,
        status: MonthlyBillStatus.UNPAID,
      },
    });
    expect(mockState.txPaymentAllocationDeleteMany).toHaveBeenCalledWith({
      where: { paymentId: 'pay-1' },
    });
    expect(mockState.recordAuditLog).toHaveBeenCalled();
  });

  it('prevents double reversal inside transaction when concurrent update claims 0 rows', async () => {
    mockState.txPaymentUpdateMany.mockResolvedValueOnce({ count: 0 });

    const err = await reversePayment(adminActor, 'pay-1', 'Customer has not paid').catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
    expect(mockState.txPaymentReversalCreate).not.toHaveBeenCalled();
  });
});
