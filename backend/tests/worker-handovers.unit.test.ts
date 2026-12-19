import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HandoverStatus, PaymentMode, UserRole } from '@prisma/client';

const mockState = vi.hoisted(() => ({
  paymentAggregate: vi.fn(),
  handoverAggregate: vi.fn(),
  handoverFindUnique: vi.fn(),
  handoverCreate: vi.fn(),
  handoverUpdateMany: vi.fn(),
  handoverFindUniqueOrThrow: vi.fn(),
  txQueryRaw: vi.fn(),
  getAccessibleLocalityIds: vi.fn(),
  recordAuditLog: vi.fn(),
}));

vi.mock('../src/config/prisma', () => ({
  TX_OPTIONS: { payment: { maxWait: 5000, timeout: 10000 } },
  prisma: {
    workerHandover: {
      findUnique: mockState.handoverFindUnique,
      aggregate: mockState.handoverAggregate,
    },
    payment: {
      aggregate: mockState.paymentAggregate,
    },
    $transaction: async (fn: (tx: any) => Promise<any>) =>
      fn({
        $queryRaw: mockState.txQueryRaw,
        payment: {
          aggregate: mockState.paymentAggregate,
        },
        workerHandover: {
          aggregate: mockState.handoverAggregate,
          create: mockState.handoverCreate,
          findUnique: mockState.handoverFindUnique,
          updateMany: mockState.handoverUpdateMany,
          findUniqueOrThrow: mockState.handoverFindUniqueOrThrow,
        },
      }),
  },
}));

vi.mock('../src/middleware/auth', () => ({
  getAccessibleLocalityIds: mockState.getAccessibleLocalityIds,
}));

vi.mock('../src/modules/audit-logs/audit.helper', () => ({
  recordAuditLog: mockState.recordAuditLog,
}));

import { reviewHandover, submitHandover } from '../src/modules/handovers/handovers.service';
import { AppError } from '../src/utils/errors';

describe('Worker-to-Admin Handover Submission & Confirmation', () => {
  const workerActor = {
    id: 'worker-1',
    name: 'Worker 1',
    email: null,
    role: UserRole.WORKER,
    parentAdminId: 'admin-1',
  };

  const adminActor = {
    id: 'admin-1',
    name: 'Admin 1',
    email: null,
    role: UserRole.ADMIN,
    parentAdminId: null,
  };

  const otherAdminActor = {
    id: 'admin-2',
    name: 'Admin 2',
    email: null,
    role: UserRole.ADMIN,
    parentAdminId: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockState.getAccessibleLocalityIds.mockResolvedValue(['loc-1']);
    mockState.txQueryRaw.mockResolvedValue([{ id: 'worker-1' }]);
    mockState.recordAuditLog.mockResolvedValue(undefined);
    mockState.handoverUpdateMany.mockResolvedValue({ count: 1 });
  });

  it('allows partial handover submission and blocks exceeding availableToSubmit', async () => {
    // Worker collected 5000, confirmed 0, pending 0 -> availableToSubmit = 5000
    mockState.paymentAggregate.mockResolvedValue({ _sum: { amount: 5000 } });
    mockState.handoverAggregate
      .mockResolvedValueOnce({ _sum: { receivedAmount: 0 } })
      .mockResolvedValueOnce({ _sum: { submittedAmount: 0 }, _count: { id: 0 } })
      .mockResolvedValueOnce({ _sum: { receivedAmount: 0 } })
      .mockResolvedValueOnce({ _sum: { submittedAmount: 3000 }, _count: { id: 1 } });

    mockState.handoverCreate.mockResolvedValue({
      id: 'h-1',
      workerId: 'worker-1',
      adminId: 'admin-1',
      submittedAmount: 3000,
      receivedAmount: null,
      paymentMode: PaymentMode.CASH,
      referenceId: null,
      workerRemarks: 'Afternoon batch',
      adminRemarks: null,
      status: HandoverStatus.PENDING,
      submittedAt: new Date(),
      reviewedAt: null,
      reviewedById: null,
    });

    const created = await submitHandover(workerActor, {
      submittedAmount: 3000,
      paymentMode: PaymentMode.CASH,
      remarks: 'Afternoon batch',
    });

    expect(created.handover.submittedAmount).toBe(3000);
    expect(created.handover.status).toBe(HandoverStatus.PENDING);
    expect(created.stats.availableToSubmit).toBe(2000);

    // Second submission exceeding remaining 2000 is rejected
    mockState.handoverAggregate
      .mockResolvedValueOnce({ _sum: { receivedAmount: 0 } })
      .mockResolvedValueOnce({ _sum: { submittedAmount: 3000 }, _count: { id: 1 } });

    const err = await submitHandover(workerActor, {
      submittedAmount: 2500,
      paymentMode: PaymentMode.CASH,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
  });

  it('allows Admin to confirm actual partial received amount and recalculates pending balance', async () => {
    mockState.handoverFindUnique.mockResolvedValue({
      id: 'h-1',
      workerId: 'worker-1',
      adminId: 'admin-1',
      submittedAmount: 3000,
      status: HandoverStatus.PENDING,
    });
    mockState.paymentAggregate.mockResolvedValue({ _sum: { amount: 5000 } });
    // Before updateMany: confirmed=0, pending=3000 -> pendingBalance=5000
    // After updateMany: confirmed=2800, pending=0 -> pendingBalance=2200
    mockState.handoverAggregate
      .mockResolvedValueOnce({ _sum: { receivedAmount: 0 } })
      .mockResolvedValueOnce({ _sum: { submittedAmount: 3000 }, _count: { id: 1 } })
      .mockResolvedValueOnce({ _sum: { receivedAmount: 2800 } })
      .mockResolvedValueOnce({ _sum: { submittedAmount: 0 }, _count: { id: 0 } });

    mockState.handoverFindUniqueOrThrow.mockResolvedValue({
      id: 'h-1',
      workerId: 'worker-1',
      adminId: 'admin-1',
      submittedAmount: 3000,
      receivedAmount: 2800,
      paymentMode: PaymentMode.CASH,
      status: HandoverStatus.CONFIRMED,
      submittedAt: new Date(),
      reviewedAt: new Date(),
      reviewedById: 'admin-1',
      adminRemarks: 'Received 2800 cash',
    });

    const res = await reviewHandover(adminActor, 'h-1', {
      action: 'CONFIRM',
      receivedAmount: 2800,
      remarks: 'Received 2800 cash',
    });

    expect(res.handover.status).toBe(HandoverStatus.CONFIRMED);
    expect(res.handover.receivedAmount).toBe(2800);
    expect(res.stats.pendingBalance).toBe(2200);
    expect(mockState.recordAuditLog).toHaveBeenCalled();
  });

  it('rejects cross-Admin review and over-confirmation beyond pendingBalance', async () => {
    mockState.handoverFindUnique.mockResolvedValue({
      id: 'h-1',
      workerId: 'worker-1',
      adminId: 'admin-1',
      submittedAmount: 3000,
      status: HandoverStatus.PENDING,
    });

    const crossErr = await reviewHandover(otherAdminActor, 'h-1', {
      action: 'CONFIRM',
      receivedAmount: 3000,
    }).catch((e) => e);
    expect(crossErr).toBeInstanceOf(AppError);
    expect(crossErr).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

    mockState.paymentAggregate.mockResolvedValue({ _sum: { amount: 5000 } });
    mockState.handoverAggregate
      .mockResolvedValueOnce({ _sum: { receivedAmount: 4000 } })
      .mockResolvedValueOnce({ _sum: { submittedAmount: 1000 }, _count: { id: 1 } });

    const overErr = await reviewHandover(adminActor, 'h-1', {
      action: 'CONFIRM',
      receivedAmount: 1500,
    }).catch((e) => e);
    expect(overErr).toBeInstanceOf(AppError);
    expect(overErr).toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
  });

  it('allows Admin to reject handover with reason', async () => {
    mockState.handoverFindUnique.mockResolvedValue({
      id: 'h-1',
      workerId: 'worker-1',
      adminId: 'admin-1',
      submittedAmount: 3000,
      status: HandoverStatus.PENDING,
    });
    mockState.paymentAggregate.mockResolvedValue({ _sum: { amount: 5000 } });
    mockState.handoverAggregate
      .mockResolvedValueOnce({ _sum: { receivedAmount: 0 } })
      .mockResolvedValueOnce({ _sum: { submittedAmount: 0 }, _count: { id: 0 } });
    mockState.handoverFindUniqueOrThrow.mockResolvedValue({
      id: 'h-1',
      workerId: 'worker-1',
      adminId: 'admin-1',
      submittedAmount: 3000,
      receivedAmount: null,
      paymentMode: PaymentMode.CASH,
      status: HandoverStatus.REJECTED,
      adminRemarks: 'Cash not received yet',
    });

    const res = await reviewHandover(adminActor, 'h-1', {
      action: 'REJECT',
      remarks: 'Cash not received yet',
    });

    expect(res.handover.status).toBe(HandoverStatus.REJECTED);
    expect(res.handover.receivedAmount).toBeNull();
    expect(res.stats.availableToSubmit).toBe(5000);
  });
});
