import { apiClient } from './apiClient';
import {
  AdminItem,
  AuditLogItem,
  CustomerDetail,
  CustomerItem,
  CustomerLocalityGroup,
  CustomerStatus,
  HandoverStatus,
  ImportMode,
  ImportPreviewResult,
  LocalitySummary,
  PaginationMeta,
  PaymentItem,
  PaymentMode,
  PaymentStatusLabel,
  PaymentUpiInfo,
  UserProfile,
  WorkerHandoverBalance,
  WorkerHandoverItem,
  WorkerHandoverStats,
  WorkerItem,
} from '../types/models';

export const authApi = {
  login: (phone: string, password: string) =>
    apiClient.post<{ data: { accessToken: string; refreshToken: string; user: UserProfile } }>(
      '/auth/login',
      { phone, password },
    ),
  me: () => apiClient.get<{ data: UserProfile }>('/auth/me'),
  logout: () => apiClient.post('/auth/logout'),
  changePassword: (currentPassword: string, newPassword: string) =>
    apiClient.put('/auth/change-password', { currentPassword, newPassword }),
  updateUpiSettings: (payload: {
    upiId?: string | null;
    removeQr?: boolean;
    qrImage?: { uri: string; name: string; type: string } | null;
  }) => {
    if (!payload.qrImage) {
      return apiClient.put<{ data: UserProfile }>('/auth/upi-settings', {
        upiId: payload.upiId ?? null,
        removeQr: Boolean(payload.removeQr),
      });
    }
    const formData = new FormData();
    formData.append('upiId', payload.upiId ?? '');
    if (payload.removeQr) {
      formData.append('removeQr', 'true');
    }
    formData.append('qrImage', {
      uri: payload.qrImage.uri,
      name: payload.qrImage.name,
      type: payload.qrImage.type,
    } as any);
    return apiClient.put<{ data: UserProfile }>('/auth/upi-settings', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 60000,
    });
  },
};

export const dashboardApi = {
  get: (startDate?: string, endDate?: string) =>
    apiClient.get<{ data: any }>('/dashboard', { params: { startDate, endDate } }),
};

export const adminsApi = {
  list: (params?: { page?: number; limit?: number; q?: string }) =>
    apiClient.get<{ data: AdminItem[]; meta: PaginationMeta }>('/admins', { params }),
  create: (payload: {
    name: string;
    email?: string | null;
    phone: string;
    password: string;
    localityIds: string[];
    allowSharedLocalities?: boolean;
  }) => apiClient.post<{ data: AdminItem }>('/admins', payload),
  update: (id: string, payload: { name?: string; email?: string | null; phone?: string }) =>
    apiClient.put(`/admins/${id}`, payload),
  toggleStatus: (id: string, isActive: boolean) =>
    apiClient.patch(`/admins/${id}/status`, { isActive }),
  assignLocalities: (id: string, localityIds: string[], allowSharedLocalities = false) =>
    apiClient.put(`/admins/${id}/localities`, { localityIds, allowSharedLocalities }),
};

export const workersApi = {
  list: (params?: { page?: number; limit?: number; q?: string }) =>
    apiClient.get<{ data: WorkerItem[]; meta: PaginationMeta }>('/workers', { params }),
  create: (payload: {
    name: string;
    email?: string | null;
    phone: string;
    password: string;
    adminId?: string;
    localityIds?: string[];
  }) => apiClient.post<{ data: WorkerItem }>('/workers', payload),
  update: (id: string, payload: { name?: string; email?: string | null; phone?: string }) =>
    apiClient.put(`/workers/${id}`, payload),
  assignLocalities: (id: string, localityIds: string[]) =>
    apiClient.put<{ data: { id: string; name: string; localities: { id: string; name: string }[] } }>(
      `/workers/${id}/localities`,
      { localityIds },
    ),
  removeLocality: (id: string, localityId: string) =>
    apiClient.delete<{ data: { id: string; name: string; localities: { id: string; name: string }[] } }>(
      `/workers/${id}/localities/${localityId}`,
    ),
  toggleStatus: (id: string, isActive: boolean) =>
    apiClient.patch(`/workers/${id}/status`, { isActive }),
  resetPassword: (id: string, newPassword: string) =>
    apiClient.patch(`/workers/${id}/reset-password`, { newPassword }),
};

export const localitiesApi = {
  list: (params?: { q?: string; isActive?: string }) =>
    apiClient.get<{ data: LocalitySummary[] }>('/localities', { params }),
  create: (payload: { name: string; allowMultiAdmin?: boolean }) =>
    apiClient.post<{ data: LocalitySummary }>('/localities', payload),
  update: (id: string, payload: { name?: string; allowMultiAdmin?: boolean }) =>
    apiClient.put(`/localities/${id}`, payload),
  toggleStatus: (id: string, isActive: boolean) =>
    apiClient.patch(`/localities/${id}/status`, { isActive }),
};

export const customersApi = {
  groupedByLocality: (params?: { startDate?: string; endDate?: string; q?: string }) =>
    apiClient.get<{ data: CustomerLocalityGroup[] }>('/customers/grouped-by-locality', { params }),
  list: (params: {
    page?: number;
    limit?: number;
    q?: string;
    localityId?: string;
    packName?: string;
    status?: CustomerStatus;
    paymentStatus?: PaymentStatusLabel;
    sortBy?: 'name' | 'price' | 'createdAt';
    sortOrder?: 'asc' | 'desc';
    startDate?: string;
    endDate?: string;
    includeArchived?: 'true' | 'false';
    archivedOnly?: 'true' | 'false';
  }) => apiClient.get<{ data: CustomerItem[]; meta: PaginationMeta }>('/customers', { params }),
  getById: (
    id: string,
    params?: { startDate?: string; endDate?: string; paymentsPage?: number; paymentsLimit?: number },
  ) => apiClient.get<{ data: CustomerDetail }>(`/customers/${id}`, { params }),
  auditHistory: (id: string) =>
    apiClient.get<{ data: AuditLogItem[] }>(`/customers/${id}/audit-history`),
  freeze: (id: string, reason?: string | null) =>
    apiClient.post<{ data: CustomerItem }>(`/customers/${id}/freeze`, { reason: reason || null }),
  unfreeze: (id: string) =>
    apiClient.post<{ data: CustomerItem }>(`/customers/${id}/unfreeze`),
  remove: (id: string, reason?: string | null) =>
    apiClient.post<{ data: CustomerItem }>(`/customers/${id}/remove`, { reason: reason || null }),
  restore: (id: string) =>
    apiClient.post<{ data: CustomerItem }>(`/customers/${id}/restore`),
  create: (payload: {
    userName: string;
    phNumber: string;
    vcNumber1?: string | null;
    vcNumber2?: string | null;
    networkId?: string | null;
    packName?: string | null;
    localityId: string;
    price: number;
    status: CustomerStatus;
  }) => apiClient.post<{ data: CustomerItem }>('/customers', payload),
  update: (
    id: string,
    payload: {
      userName?: string;
      phNumber?: string;
      vcNumber1?: string | null;
      vcNumber2?: string | null;
      networkId?: string | null;
      packName?: string | null;
      localityId?: string;
      price?: number;
      status?: CustomerStatus;
    },
  ) => apiClient.put<{ data: CustomerItem }>(`/customers/${id}`, payload),
};

export const importsApi = {
  preview: (
    file: { uri: string; name: string; type: string },
    mode: ImportMode,
    scopeType: 'ALL' | 'ADMIN' | 'LOCALITY',
    targetAdminId?: string,
    scopeLocalityId?: string,
  ) => {
    const formData = new FormData();
    formData.append('file', {
      uri: file.uri,
      name: file.name,
      type: file.type,
    } as any);
    formData.append('mode', mode);
    formData.append('scopeType', scopeType);
    if (targetAdminId) {
      formData.append('targetAdminId', targetAdminId);
    }
    if (scopeLocalityId) {
      formData.append('scopeLocalityId', scopeLocalityId);
    }
    return apiClient.post<{ data: ImportPreviewResult }>('/customer-imports/preview', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 60000,
    });
  },
  confirm: (batchId: string) =>
    apiClient.post<{ data: any }>(`/customer-imports/${batchId}/confirm`),
  listBatches: (params?: { page?: number; limit?: number }) =>
    apiClient.get<{ data: any[]; meta: PaginationMeta }>('/customer-imports', { params }),
};

export const paymentsApi = {
  getUpiInfo: (customerId?: string) =>
    apiClient.get<{ data: PaymentUpiInfo }>('/payments/upi-info', {
      params: customerId ? { customerId } : undefined,
    }),
  list: (params?: {
    page?: number;
    limit?: number;
    startDate?: string;
    endDate?: string;
    localityId?: string;
    collectorId?: string;
    paymentMode?: PaymentMode;
    includeReversed?: string;
  }) => apiClient.get<{ data: PaymentItem[]; meta: PaginationMeta }>('/payments', { params }),
  record: (payload: {
    customerId: string;
    amount: number;
    paymentMode: PaymentMode;
    referenceId?: string | null;
    remarks?: string | null;
    idempotencyKey: string;
    photo?: { uri: string; name: string; type: string } | null;
  }) => {
    if (payload.photo) {
      const formData = new FormData();
      formData.append('customerId', payload.customerId);
      formData.append('amount', String(payload.amount));
      formData.append('paymentMode', payload.paymentMode);
      formData.append('idempotencyKey', payload.idempotencyKey);
      if (payload.referenceId) formData.append('referenceId', payload.referenceId);
      if (payload.remarks) formData.append('remarks', payload.remarks);
      formData.append('photo', {
        uri: payload.photo.uri,
        name: payload.photo.name,
        type: payload.photo.type,
      } as any);
      return apiClient.post<{ data: PaymentItem }>('/payments', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 60000,
      });
    }
    const { photo: _omit, ...jsonBody } = payload;
    return apiClient.post<{ data: PaymentItem }>('/payments', jsonBody);
  },
  reverse: (paymentId: string, reason: string) =>
    apiClient.post(`/payments/${paymentId}/reverse`, { reason }),
};

export const handoversApi = {
  summary: (params?: { adminId?: string }) =>
    apiClient.get<{
      data: {
        role: string;
        hasAssignedLocalities?: boolean;
        worker?: WorkerHandoverStats;
        totals?: {
          totalWorkerCollected: number;
          totalConfirmedReceived: number;
          totalPendingApproval: number;
          totalPendingBalance: number;
          pendingRequestsCount: number;
        };
        workers?: WorkerHandoverBalance[];
      };
    }>('/handovers/summary', { params }),
  list: (params: {
    page?: number;
    limit?: number;
    status?: HandoverStatus;
    workerId?: string;
    adminId?: string;
    startDate?: string;
    endDate?: string;
  }) => apiClient.get<{ data: WorkerHandoverItem[]; meta: PaginationMeta }>('/handovers', { params }),
  submit: (payload: {
    submittedAmount: number;
    paymentMode: PaymentMode;
    referenceId?: string | null;
    remarks?: string | null;
  }) =>
    apiClient.post<{ data: { handover: WorkerHandoverItem; stats: WorkerHandoverStats } }>(
      '/handovers',
      payload,
    ),
  review: (
    id: string,
    payload: { action: 'CONFIRM' | 'REJECT'; receivedAmount?: number; remarks?: string | null },
  ) =>
    apiClient.patch<{ data: { handover: WorkerHandoverItem; stats: WorkerHandoverStats } }>(
      `/handovers/${id}/review`,
      payload,
    ),
};

export const reportsApi = {
  summary: (params: {
    reportType: string;
    startDate?: string;
    endDate?: string;
    localityId?: string;
  }) => apiClient.get<{ data: { reportType: string; columns: string[]; rows: any[] } }>('/reports/summary', { params }),
};

export const auditLogsApi = {
  list: (params?: { page?: number; limit?: number; entityType?: string }) =>
    apiClient.get<{ data: AuditLogItem[]; meta: PaginationMeta }>('/audit-logs', { params }),
};
