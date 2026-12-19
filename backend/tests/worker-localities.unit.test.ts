import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@prisma/client';

const mockState = vi.hoisted(() => ({
  workerLocalityFindMany: vi.fn(),
  adminLocalityFindMany: vi.fn(),
  userFindFirst: vi.fn(),
  txAdminLocalityFindMany: vi.fn(),
  txWorkerLocalityDeleteMany: vi.fn(),
  txWorkerLocalityCreateMany: vi.fn(),
  txWorkerLocalityFindMany: vi.fn(),
  recordAuditLog: vi.fn(),
}));

vi.mock('../src/config/prisma', () => ({
  TX_OPTIONS: { default: { maxWait: 5000, timeout: 10000 } },
  prisma: {
    workerLocality: {
      findMany: mockState.workerLocalityFindMany,
    },
    adminLocality: {
      findMany: mockState.adminLocalityFindMany,
    },
    user: {
      findFirst: mockState.userFindFirst,
    },
    $transaction: async (fn: (tx: any) => Promise<any>) =>
      fn({
        adminLocality: {
          findMany: mockState.txAdminLocalityFindMany,
        },
        workerLocality: {
          deleteMany: mockState.txWorkerLocalityDeleteMany,
          createMany: mockState.txWorkerLocalityCreateMany,
          findMany: mockState.txWorkerLocalityFindMany,
        },
      }),
  },
}));

vi.mock('../src/modules/audit-logs/audit.helper', () => ({
  recordAuditLog: mockState.recordAuditLog,
}));

import { getAccessibleLocalityIds } from '../src/middleware/auth';
import {
  assignWorkerLocalities,
  removeWorkerLocality,
} from '../src/modules/workers/workers.service';
import { AppError } from '../src/utils/errors';

describe('Worker Locality Assignment & Removal', () => {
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

  const workerUser = {
    id: 'worker-1',
    name: 'Worker 1',
    email: null,
    role: UserRole.WORKER,
    parentAdminId: 'admin-1',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockState.userFindFirst.mockResolvedValue({
      id: 'worker-1',
      name: 'Worker 1',
      role: UserRole.WORKER,
      parentAdminId: 'admin-1',
      deletedAt: null,
      workerLocalities: [{ localityId: 'loc-1' }],
    });
    mockState.txAdminLocalityFindMany.mockResolvedValue([
      { locality: { id: 'loc-1', name: 'ARCH_ROAD' } },
      { locality: { id: 'loc-2', name: 'RAJAJINAGAR' } },
    ]);
    mockState.txWorkerLocalityDeleteMany.mockResolvedValue({ count: 1 });
    mockState.txWorkerLocalityCreateMany.mockResolvedValue({ count: 2 });
    mockState.txWorkerLocalityFindMany.mockResolvedValue([]);
    mockState.recordAuditLog.mockResolvedValue(undefined);
  });

  it('resolves accessible localities for WORKER strictly from worker_localities', async () => {
    mockState.workerLocalityFindMany.mockResolvedValueOnce([{ localityId: 'loc-1' }]);
    const ids = await getAccessibleLocalityIds(workerUser);
    expect(ids).toEqual(['loc-1']);
    expect(mockState.workerLocalityFindMany).toHaveBeenCalledWith({
      where: {
        workerId: 'worker-1',
        locality: {
          isActive: true,
          adminLocalities: { some: { adminId: 'admin-1' } },
        },
      },
      select: { localityId: true },
    });

    mockState.workerLocalityFindMany.mockResolvedValueOnce([]);
    const emptyIds = await getAccessibleLocalityIds(workerUser);
    expect(emptyIds).toEqual([]);
  });

  it('allows Admin to assign and clear localities for their own worker', async () => {
    const res = await assignWorkerLocalities(adminActor, 'worker-1', ['loc-1', 'loc-2', 'loc-1']);
    expect(res.localities).toEqual([
      { id: 'loc-1', name: 'ARCH_ROAD' },
      { id: 'loc-2', name: 'RAJAJINAGAR' },
    ]);
    expect(mockState.txWorkerLocalityCreateMany).toHaveBeenCalledWith({
      data: [
        { workerId: 'worker-1', localityId: 'loc-1' },
        { workerId: 'worker-1', localityId: 'loc-2' },
      ],
    });
    expect(mockState.recordAuditLog).toHaveBeenCalled();

    vi.clearAllMocks();
    mockState.userFindFirst.mockResolvedValue({
      id: 'worker-1',
      name: 'Worker 1',
      role: UserRole.WORKER,
      parentAdminId: 'admin-1',
      deletedAt: null,
      workerLocalities: [{ localityId: 'loc-1' }],
    });
    mockState.txWorkerLocalityDeleteMany.mockResolvedValue({ count: 1 });
    const cleared = await assignWorkerLocalities(adminActor, 'worker-1', []);
    expect(cleared.localities).toEqual([]);
    expect(mockState.txWorkerLocalityCreateMany).not.toHaveBeenCalled();
  });

  it('blocks Admin from assigning localities they do not own or managing another admin worker', async () => {
    mockState.txAdminLocalityFindMany.mockResolvedValueOnce([
      { locality: { id: 'loc-1', name: 'ARCH_ROAD' } },
    ]);

    const locErr = await assignWorkerLocalities(adminActor, 'worker-1', ['loc-1', 'loc-foreign']).catch(
      (e) => e,
    );
    expect(locErr).toBeInstanceOf(AppError);
    expect(locErr).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

    const workerErr = await assignWorkerLocalities(otherAdminActor, 'worker-1', ['loc-1']).catch(
      (e) => e,
    );
    expect(workerErr).toBeInstanceOf(AppError);
    expect(workerErr).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
  });

  it('removes a single assigned locality on Admin choice and throws 404 when not assigned', async () => {
    mockState.txWorkerLocalityFindMany.mockResolvedValueOnce([
      { locality: { id: 'loc-2', name: 'RAJAJINAGAR' } },
    ]);
    const res = await removeWorkerLocality(adminActor, 'worker-1', 'loc-1');
    expect(res.localities).toEqual([{ id: 'loc-2', name: 'RAJAJINAGAR' }]);
    expect(mockState.recordAuditLog).toHaveBeenCalled();

    mockState.txWorkerLocalityDeleteMany.mockResolvedValueOnce({ count: 0 });
    const notFoundErr = await removeWorkerLocality(adminActor, 'worker-1', 'loc-missing').catch(
      (e) => e,
    );
    expect(notFoundErr).toBeInstanceOf(AppError);
    expect(notFoundErr).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
  });
});
