import React, { useCallback, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import dayjs from 'dayjs';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DateRangeBar } from '../../components/DateRangeBar';
import { EmptyView, ErrorView, LoadingView } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { handoversApi } from '../../services/endpoints';
import { useAppDispatch, useAppSelector } from '../../store/store';
import { showToast } from '../../store/uiSlice';
import {
  HandoverStatus,
  PaymentMode,
  WorkerHandoverBalance,
  WorkerHandoverItem,
  WorkerHandoverStats,
} from '../../types/models';
import { formatCurrency } from '../../utils/formatters';

const STATUS_FILTERS: Array<{ label: string; value?: HandoverStatus }> = [
  { label: 'All', value: undefined },
  { label: 'Pending', value: 'PENDING' },
  { label: 'Confirmed', value: 'CONFIRMED' },
  { label: 'Rejected', value: 'REJECTED' },
];

const MODES: PaymentMode[] = ['CASH', 'UPI', 'BANK_TRANSFER', 'OTHER'];

export function WorkerHandoversScreen() {
  const dispatch = useAppDispatch();
  const route = useRoute<any>();
  const insets = useSafeAreaInsets();
  const user = useAppSelector((s) => s.auth.user);
  const dateRange = useAppSelector((s) => s.ui.dateRange);
  const isWorker = user?.role === 'WORKER';

  const [workerStats, setWorkerStats] = useState<WorkerHandoverStats | null>(null);
  const [hasAssignedLocalities, setHasAssignedLocalities] = useState(true);
  const [adminTotals, setAdminTotals] = useState<{
    totalWorkerCollected: number;
    totalConfirmedReceived: number;
    totalPendingApproval: number;
    totalPendingBalance: number;
    pendingRequestsCount: number;
  } | null>(null);
  const [workerBalances, setWorkerBalances] = useState<WorkerHandoverBalance[]>([]);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | undefined>(
    route.params?.workerId,
  );
  const [statusFilter, setStatusFilter] = useState<HandoverStatus | undefined>(undefined);
  const [items, setItems] = useState<WorkerHandoverItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Worker submit handover modal state (amount always starts blank)
  const [submitVisible, setSubmitVisible] = useState(false);
  const [submitAmount, setSubmitAmount] = useState('');
  const [submitMode, setSubmitMode] = useState<PaymentMode>('CASH');
  const [submitRef, setSubmitRef] = useState('');
  const [submitRemarks, setSubmitRemarks] = useState('');
  const [saving, setSaving] = useState(false);

  // Admin confirm receipt modal state
  const [confirmTarget, setConfirmTarget] = useState<WorkerHandoverItem | null>(null);
  const [confirmAmount, setConfirmAmount] = useState('');
  const [confirmRemarks, setConfirmRemarks] = useState('');

  // Admin reject dialog state
  const [rejectTarget, setRejectTarget] = useState<WorkerHandoverItem | null>(null);

  const load = useCallback(
    async (targetPage = 1, append = false) => {
      try {
        setError(null);
        const [summaryRes, listRes] = await Promise.all([
          targetPage === 1 ? handoversApi.summary() : Promise.resolve(null),
          handoversApi.list({
            page: targetPage,
            limit: 30,
            status: statusFilter,
            workerId: !isWorker ? selectedWorkerId : undefined,
            startDate: dateRange.startDate,
            endDate: dateRange.endDate,
          }),
        ]);

        if (summaryRes?.data?.data) {
          const d = summaryRes.data.data;
          if (d.role === 'WORKER') {
            setHasAssignedLocalities(d.hasAssignedLocalities ?? true);
            setWorkerStats(d.worker ?? null);
          } else {
            setAdminTotals(d.totals ?? null);
            setWorkerBalances(d.workers ?? []);
          }
        }

        setItems((prev) => (append ? [...prev, ...listRes.data.data] : listRes.data.data));
        setPage(listRes.data.meta.page);
        setTotalPages(listRes.data.meta.totalPages);
      } catch (err) {
        setError(extractErrorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [statusFilter, selectedWorkerId, isWorker, dateRange.startDate, dateRange.endDate],
  );

  useFocusEffect(
    useCallback(() => {
      load(1, false);
    }, [load]),
  );

  const handleSubmitHandover = async () => {
    const parsed = Number(submitAmount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      dispatch(showToast({ message: 'Enter a valid handover amount', type: 'error' }));
      return;
    }
    try {
      setSaving(true);
      await handoversApi.submit({
        submittedAmount: parsed,
        paymentMode: submitMode,
        referenceId: submitRef.trim() || null,
        remarks: submitRemarks.trim() || null,
      });
      setSubmitVisible(false);
      setSubmitAmount('');
      setSubmitRef('');
      setSubmitRemarks('');
      setSubmitMode('CASH');
      dispatch(showToast({ message: 'Handover submitted for Admin confirmation', type: 'success' }));
      load(1, false);
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setSaving(false);
    }
  };

  const openConfirmModal = (item: WorkerHandoverItem) => {
    setConfirmTarget(item);
    setConfirmAmount(String(item.submittedAmount));
    setConfirmRemarks('');
  };

  const handleConfirmReceipt = async () => {
    if (!confirmTarget) return;
    const parsed = Number(confirmAmount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      dispatch(showToast({ message: 'Enter a valid received amount', type: 'error' }));
      return;
    }
    try {
      setSaving(true);
      await handoversApi.review(confirmTarget.id, {
        action: 'CONFIRM',
        receivedAmount: parsed,
        remarks: confirmRemarks.trim() || null,
      });
      setConfirmTarget(null);
      dispatch(showToast({ message: 'Payment receipt confirmed', type: 'success' }));
      load(1, false);
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setSaving(false);
    }
  };

  const handleReject = async (reason?: string) => {
    if (!rejectTarget || !reason) return;
    try {
      setSaving(true);
      await handoversApi.review(rejectTarget.id, {
        action: 'REJECT',
        remarks: reason,
      });
      setRejectTarget(null);
      dispatch(showToast({ message: 'Handover request rejected', type: 'info' }));
      load(1, false);
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setSaving(false);
    }
  };

  if (loading && items.length === 0) {
    return <LoadingView message="Loading worker handovers..." />;
  }
  if (error && items.length === 0) {
    return <ErrorView message={error} onRetry={() => load(1, false)} />;
  }

  if (isWorker && !hasAssignedLocalities) {
    const adminLabel = user?.parentAdmin?.name
      ? `your Admin ("${user.parentAdmin.name}")`
      : 'your Admin';
    return (
      <View style={[styles.container, { justifyContent: 'center' }]}>
        <EmptyView
          title="No localities assigned"
          subtitle={`You do not have any localities assigned yet. Ask ${adminLabel} to assign localities to view handovers.`}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 16, 28) }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load(1, false);
            }}
          />
        }
        onEndReached={() => {
          if (page < totalPages && !loading) {
            load(page + 1, true);
          }
        }}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <View>
            <DateRangeBar />

            {isWorker && workerStats ? (
              <AppCard style={styles.summaryCard}>
                <Text style={styles.summaryHeading}>Your Handover Balance</Text>
                <View style={styles.statRow}>
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>Total Collected</Text>
                    <Text style={styles.statVal}>{formatCurrency(workerStats.totalCollected)}</Text>
                  </View>
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>Admin Confirmed</Text>
                    <Text style={[styles.statVal, { color: colors.success }]}>
                      {formatCurrency(workerStats.totalConfirmedReceived)}
                    </Text>
                  </View>
                </View>
                <View style={[styles.statRow, { marginTop: 10 }]}>
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>Pending with You</Text>
                    <Text style={[styles.statVal, { color: colors.danger }]}>
                      {formatCurrency(workerStats.pendingBalance)}
                    </Text>
                  </View>
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>Awaiting Approval</Text>
                    <Text style={[styles.statVal, { color: colors.warning }]}>
                      {formatCurrency(workerStats.totalPendingApproval)}
                    </Text>
                  </View>
                </View>
                <AppButton
                  title="+ Submit Handover to Admin"
                  disabled={workerStats.availableToSubmit <= 0}
                  style={{ marginTop: 12 }}
                  onPress={() => {
                    setSubmitAmount('');
                    setSubmitRef('');
                    setSubmitRemarks('');
                    setSubmitMode('CASH');
                    setSubmitVisible(true);
                  }}
                />
                {workerStats.availableToSubmit <= 0 ? (
                  <Text style={styles.hintText}>
                    {workerStats.totalPendingApproval > 0
                      ? 'All remaining balance is already submitted and awaiting Admin confirmation.'
                      : 'No pending collection balance left to hand over.'}
                  </Text>
                ) : (
                  <Text style={styles.hintText}>
                    Available to submit now: {formatCurrency(workerStats.availableToSubmit)}
                  </Text>
                )}
              </AppCard>
            ) : null}

            {!isWorker && adminTotals ? (
              <AppCard style={styles.summaryCard}>
                <Text style={styles.summaryHeading}>Worker Cash &amp; Collection Settlement</Text>
                <View style={styles.statRow}>
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>Workers Collected</Text>
                    <Text style={styles.statVal}>{formatCurrency(adminTotals.totalWorkerCollected)}</Text>
                  </View>
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>Confirmed Received</Text>
                    <Text style={[styles.statVal, { color: colors.success }]}>
                      {formatCurrency(adminTotals.totalConfirmedReceived)}
                    </Text>
                  </View>
                </View>
                <View style={[styles.statRow, { marginTop: 10 }]}>
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>Pending with Workers</Text>
                    <Text style={[styles.statVal, { color: colors.danger }]}>
                      {formatCurrency(adminTotals.totalPendingBalance)}
                    </Text>
                  </View>
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>Pending Approvals</Text>
                    <Text style={[styles.statVal, { color: colors.warning }]}>
                      {adminTotals.pendingRequestsCount} ({formatCurrency(adminTotals.totalPendingApproval)})
                    </Text>
                  </View>
                </View>
              </AppCard>
            ) : null}

            {!isWorker && workerBalances.length > 0 ? (
              <View style={{ marginBottom: spacing.sm }}>
                <Text style={styles.filterLabel}>Filter by Worker</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <TouchableOpacity
                    onPress={() => setSelectedWorkerId(undefined)}
                    style={[styles.workerChip, !selectedWorkerId && styles.workerChipActive]}>
                    <Text
                      style={[
                        styles.workerChipTitle,
                        !selectedWorkerId && styles.workerChipTextActive,
                      ]}>
                      All Workers
                    </Text>
                  </TouchableOpacity>
                  {workerBalances.map((wb) => {
                    const active = selectedWorkerId === wb.workerId;
                    return (
                      <TouchableOpacity
                        key={wb.workerId}
                        onPress={() =>
                          setSelectedWorkerId(active ? undefined : wb.workerId)
                        }
                        style={[styles.workerChip, active && styles.workerChipActive]}>
                        <Text
                          style={[
                            styles.workerChipTitle,
                            active && styles.workerChipTextActive,
                          ]}>
                          {wb.workerName}
                          {wb.pendingRequestsCount > 0 ? ` (${wb.pendingRequestsCount})` : ''}
                        </Text>
                        <Text
                          style={[
                            styles.workerChipSub,
                            active && styles.workerChipTextActive,
                          ]}>
                          Pending: {formatCurrency(wb.pendingBalance)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}

            <View style={{ marginBottom: spacing.sm }}>
              <Text style={styles.filterLabel}>Status</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {STATUS_FILTERS.map((sf) => {
                  const active = statusFilter === sf.value;
                  return (
                    <TouchableOpacity
                      key={sf.label}
                      onPress={() => setStatusFilter(sf.value)}
                      style={[styles.chip, active && styles.chipActive]}>
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {sf.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          </View>
        }
        ListEmptyComponent={
          <EmptyView
            title="No handover records found"
            subtitle={
              isWorker
                ? 'Tap "+ Submit Handover to Admin" when handing over collected payments.'
                : 'Worker handover requests and confirmed receipts will appear here.'
            }
          />
        }
        renderItem={({ item }) => (
          <AppCard>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>
                {item.worker?.name ?? 'Worker'} • {formatCurrency(item.submittedAmount)}
              </Text>
              <StatusBadge label={item.status} />
            </View>

            <Text style={styles.meta}>
              Submitted: {dayjs(item.submittedAt).format('DD MMM YYYY, hh:mm A')} • {item.paymentMode}
              {item.referenceId ? ` • Ref: ${item.referenceId}` : ''}
            </Text>

            {item.workerRemarks ? (
              <Text style={styles.meta}>Worker note: {item.workerRemarks}</Text>
            ) : null}

            {item.status === 'CONFIRMED' ? (
              <Text style={[styles.meta, { color: colors.success, fontWeight: '700', marginTop: 4 }]}>
                Confirmed Received: {formatCurrency(item.receivedAmount ?? item.submittedAmount)}
                {item.receivedAmount !== null && item.receivedAmount !== item.submittedAmount
                  ? ` (Submitted ${formatCurrency(item.submittedAmount)})`
                  : ''}
                {item.reviewedBy ? ` • By ${item.reviewedBy.name}` : ''}
              </Text>
            ) : null}

            {item.reviewedAt ? (
              <Text style={styles.meta}>
                Reviewed: {dayjs(item.reviewedAt).format('DD MMM YYYY, hh:mm A')}
              </Text>
            ) : null}

            {item.adminRemarks ? (
              <Text
                style={[
                  styles.meta,
                  { color: item.status === 'REJECTED' ? colors.danger : colors.textSecondary },
                ]}>
                Admin note: {item.adminRemarks}
              </Text>
            ) : null}

            {!isWorker && item.status === 'PENDING' ? (
              <View style={[styles.actionRow, { marginTop: 10 }]}>
                <AppButton
                  title="Confirm Receipt"
                  variant="secondary"
                  style={styles.smallBtn}
                  onPress={() => openConfirmModal(item)}
                />
                <AppButton
                  title="Reject"
                  variant="danger"
                  style={styles.smallBtn}
                  onPress={() => setRejectTarget(item)}
                />
              </View>
            ) : null}
          </AppCard>
        )}
      />

      {/* Worker Submit Handover Modal */}
      <Modal
        visible={submitVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSubmitVisible(false)}>
        <KeyboardAvoidingView
          style={styles.backdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={styles.dialog}>
            <Text style={styles.modalTitle}>Submit Handover to Admin</Text>
            <Text style={styles.modalSubtitle}>
              Available to submit: {formatCurrency(workerStats?.availableToSubmit ?? 0)}
            </Text>

            <Text style={styles.inputLabel}>Handover Amount (₹)</Text>
            <TextInput
              style={styles.input}
              placeholder={
                workerStats && workerStats.availableToSubmit > 0
                  ? `Enter amount (Max ₹${workerStats.availableToSubmit})`
                  : 'Enter amount'
              }
              placeholderTextColor={colors.textMuted}
              keyboardType="numeric"
              value={submitAmount}
              onChangeText={setSubmitAmount}
            />

            <Text style={styles.inputLabel}>Handover Mode</Text>
            <View style={styles.modeWrap}>
              {MODES.map((m) => {
                const active = submitMode === m;
                return (
                  <TouchableOpacity
                    key={m}
                    onPress={() => setSubmitMode(m)}
                    style={[styles.chip, active && styles.chipActive]}>
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>{m}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.inputLabel}>Reference ID (Optional)</Text>
            <TextInput
              style={styles.input}
              placeholder="UPI / Bank reference (optional)"
              placeholderTextColor={colors.textMuted}
              value={submitRef}
              onChangeText={setSubmitRef}
            />

            <Text style={styles.inputLabel}>Remarks (Optional)</Text>
            <TextInput
              style={styles.input}
              placeholder="Notes for Admin (optional)"
              placeholderTextColor={colors.textMuted}
              value={submitRemarks}
              onChangeText={setSubmitRemarks}
            />

            <View style={styles.actionRow}>
              <AppButton
                title="Cancel"
                variant="outline"
                style={{ flex: 1 }}
                disabled={saving}
                onPress={() => setSubmitVisible(false)}
              />
              <AppButton
                title="Submit"
                loading={saving}
                style={{ flex: 1 }}
                onPress={handleSubmitHandover}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Admin Confirm Receipt Modal */}
      <Modal
        visible={Boolean(confirmTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmTarget(null)}>
        <KeyboardAvoidingView
          style={styles.backdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={styles.dialog}>
            <Text style={styles.modalTitle}>Confirm Worker Handover</Text>
            <Text style={styles.modalSubtitle}>
              {confirmTarget?.worker?.name ?? 'Worker'} submitted{' '}
              {formatCurrency(confirmTarget?.submittedAmount ?? 0)} ({confirmTarget?.paymentMode})
            </Text>

            <Text style={styles.inputLabel}>Actual Amount Received (₹)</Text>
            <TextInput
              style={styles.input}
              placeholder="Enter actual amount received"
              placeholderTextColor={colors.textMuted}
              keyboardType="numeric"
              value={confirmAmount}
              onChangeText={setConfirmAmount}
            />

            <Text style={styles.inputLabel}>Remarks (Optional)</Text>
            <TextInput
              style={styles.input}
              placeholder="Optional confirmation note"
              placeholderTextColor={colors.textMuted}
              value={confirmRemarks}
              onChangeText={setConfirmRemarks}
            />

            <View style={styles.actionRow}>
              <AppButton
                title="Cancel"
                variant="outline"
                style={{ flex: 1 }}
                disabled={saving}
                onPress={() => setConfirmTarget(null)}
              />
              <AppButton
                title="Confirm Received"
                variant="secondary"
                loading={saving}
                style={{ flex: 1 }}
                onPress={handleConfirmReceipt}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <ConfirmDialog
        visible={Boolean(rejectTarget)}
        title="Reject Handover"
        message={`Reject ₹${rejectTarget?.submittedAmount ?? 0} handover submitted by ${rejectTarget?.worker?.name ?? 'Worker'}?`}
        confirmLabel="Reject"
        requireReason
        reasonPlaceholder="Reason for rejection (min 5 chars)..."
        danger
        loading={saving}
        onCancel={() => setRejectTarget(null)}
        onConfirm={handleReject}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  summaryCard: { marginBottom: spacing.md },
  summaryHeading: { fontSize: 15, fontWeight: '800', color: colors.text, marginBottom: 10 },
  statRow: { flexDirection: 'row', gap: 10 },
  statCell: {
    flex: 1,
    backgroundColor: colors.background,
    borderRadius: radius.md,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  statLabel: { fontSize: 11, fontWeight: '600', color: colors.textSecondary },
  statVal: { fontSize: 16, fontWeight: '800', color: colors.text, marginTop: 2 },
  hintText: { fontSize: 12, color: colors.textSecondary, marginTop: 8 },
  filterLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  workerChip: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginRight: 8,
  },
  workerChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  workerChipTitle: { fontSize: 12, fontWeight: '800', color: colors.text },
  workerChipSub: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
  workerChipTextActive: { color: '#FFFFFF' },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    marginRight: 8,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
  chipTextActive: { color: '#FFFFFF' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '800', color: colors.text, flex: 1 },
  meta: { fontSize: 12, color: colors.textSecondary, marginTop: 3 },
  actionRow: { flexDirection: 'row', gap: 10 },
  smallBtn: { flex: 1, minHeight: 38, paddingVertical: 6 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  dialog: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: colors.text },
  modalSubtitle: { fontSize: 13, color: colors.textSecondary, marginTop: 4, marginBottom: spacing.md },
  inputLabel: { fontSize: 12, fontWeight: '700', color: colors.textSecondary, marginBottom: 4 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  modeWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.sm },
});
