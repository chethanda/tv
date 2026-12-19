export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'WORKER';
export type CustomerStatus = 'ACTIVE' | 'INACTIVE' | 'DISCONNECTED';
export type PaymentStatusLabel = 'PAID' | 'PARTIAL' | 'UNPAID';
export type MonthlyBillStatus = 'UNPAID' | 'PARTIAL' | 'PAID' | 'FROZEN' | 'WAIVED';
export type PaymentMode = 'CASH' | 'UPI' | 'BANK_TRANSFER' | 'OTHER';
export type ImportMode = 'APPEND' | 'REPLACE';
export type HandoverStatus = 'PENDING' | 'CONFIRMED' | 'REJECTED';

export interface WorkerHandoverStats {
  totalCollected: number;
  totalConfirmedReceived: number;
  totalPendingApproval: number;
  pendingBalance: number;
  availableToSubmit: number;
  pendingCount: number;
}

export interface WorkerHandoverBalance {
  workerId: string;
  workerName: string;
  phone: string | null;
  isActive: boolean;
  parentAdmin?: { id: string; name: string } | null;
  totalCollected: number;
  totalConfirmedReceived: number;
  totalPendingApproval: number;
  pendingBalance: number;
  availableToSubmit: number;
  pendingRequestsCount: number;
}

export interface WorkerHandoverItem {
  id: string;
  workerId: string;
  adminId: string;
  submittedAmount: number;
  receivedAmount: number | null;
  paymentMode: PaymentMode;
  referenceId: string | null;
  workerRemarks: string | null;
  adminRemarks: string | null;
  status: HandoverStatus;
  submittedAt: string;
  reviewedAt: string | null;
  reviewedById: string | null;
  worker?: { id: string; name: string; phone: string | null };
  admin?: { id: string; name: string };
  reviewedBy?: { id: string; name: string } | null;
}

export interface DueMonthItem {
  billId: string;
  billingMonth: string;
  monthLabel: string;
  windowLabel: string;
  cycleStartDate: string;
  dueEndDate: string;
  billedAmount: number;
  paidAmount: number;
  dueAmount: number;
  status: MonthlyBillStatus;
  isOverdue: boolean;
}

export interface CustomerMonthlyBillItem {
  id: string;
  billingMonth: string;
  monthLabel: string;
  windowLabel: string;
  cycleStartDate: string;
  dueEndDate: string;
  billedAmount: number;
  paidAmount: number;
  dueAmount: number;
  status: MonthlyBillStatus;
  isOverdue: boolean;
}

export interface SettledMonthItem {
  billingMonth: string;
  monthLabel: string;
  allocatedAmount: number;
}

export interface LocalitySummary {
  id: string;
  name: string;
  isActive?: boolean;
  allowMultiAdmin?: boolean;
  customerCount?: number;
  assignedAdmins?: { id: string; name: string; email: string | null; isActive: boolean }[];
}

export interface UserProfile {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: UserRole;
  isActive: boolean;
  parentAdminId: string | null;
  upiId?: string | null;
  hasUpiQr?: boolean;
  upiQrUpdatedAt?: string | null;
  parentAdmin?: {
    id: string;
    name: string;
    email: string | null;
    upiId?: string | null;
    hasUpiQr?: boolean;
    upiQrUpdatedAt?: string | null;
  } | null;
  localities: LocalitySummary[];
  createdAt: string;
}

export interface PaymentUpiInfo {
  adminId: string | null;
  adminName: string | null;
  upiId: string | null;
  hasUpiQr: boolean;
  updatedAt: string | null;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  totalCollectedAmount?: number;
}

export interface CustomerLocalityGroup {
  localityId: string;
  localityName: string;
  totalCustomers: number;
  activeCustomers: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
  expectedAmount: number;
  collectedAmount: number;
  outstandingAmount: number;
}

export interface CustomerItem {
  id: string;
  slNo: string | null;
  userName: string;
  phNumber: string;
  vcNumber1: string | null;
  vcNumber2: string | null;
  networkId: string | null;
  packName: string | null;
  localityId: string;
  locality: { id: string; name: string };
  price: number;
  status: CustomerStatus;
  billingStartMonth?: string;
  frozenAt?: string | null;
  freezeReason?: string | null;
  disconnectedAt?: string | null;
  disconnectReason?: string | null;
  isArchived: boolean;
  archivedAt?: string | null;
  expectedAmount: number;
  collectedAmount: number;
  outstandingAmount: number;
  totalDue?: number;
  paymentStatus: PaymentStatusLabel;
  canCollect?: boolean;
  isUpToDate?: boolean;
  unpaidMonthsCount?: number;
  nextBillDate?: string;
  isCollectionWindow?: boolean;
  dueMonths?: DueMonthItem[];
  createdAt: string;
  updatedAt: string;
}

export interface PaymentItem {
  id: string;
  customerId: string;
  amount: number;
  paymentDate: string;
  paymentMode: PaymentMode;
  referenceId: string | null;
  collectorId: string;
  adminId: string | null;
  remarks: string | null;
  receiptPhotoPath?: string | null;
  isReversed: boolean;
  settledMonths?: SettledMonthItem[];
  customer?: {
    id: string;
    userName: string;
    phNumber: string;
    vcNumber1?: string | null;
    locality?: { id: string; name: string };
  };
  collector?: { id: string; name: string; role: UserRole };
  reversal?: {
    reason: string;
    reversedAt: string;
    reversedBy?: { id: string; name: string };
  } | null;
}

export interface CustomerDetail extends CustomerItem {
  assignedAdmins: { id: string; name: string; email: string | null }[];
  monthlyBills?: CustomerMonthlyBillItem[];
  paymentsTotal?: number;
  paymentsPage?: number;
  paymentsHasMore?: boolean;
  recentPayments: PaymentItem[];
}

export interface AdminItem {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  isActive: boolean;
  workerCount: number;
  localities: LocalitySummary[];
  createdAt: string;
}

export interface WorkerItem {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  isActive: boolean;
  parentAdminId: string | null;
  parentAdmin?: { id: string; name: string; email: string | null } | null;
  localities?: { id: string; name: string }[];
  monthlyCollected: number;
  monthlyPaymentsCount: number;
  createdAt: string;
}

export interface ImportRowError {
  excelRowNumber: number;
  column: string;
  invalidValue: string;
  title: string;
  message: string;
  suggestedCorrection: string;
  existingCustomer?: string;
}

export interface ImportPreviewResult {
  batchId: string;
  mode: ImportMode;
  fileName: string;
  targetAdmin?: { id: string; name: string; phone: string | null } | null;
  canConfirm: boolean;
  existingLocalities: string[];
  newLocalities: string[];
  counts: {
    totalRows: number;
    validRows: number;
    invalidRows: number;
    duplicateRows: number;
    toInsert: number;
    toUpdate: number;
    toArchive: number;
  };
  errors: ImportRowError[];
}

export interface AuditLogItem {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  entityType: string;
  entityId: string;
  action: string;
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  createdAt: string;
  actor?: { id: string; name: string; email: string | null; role: UserRole } | null;
}
