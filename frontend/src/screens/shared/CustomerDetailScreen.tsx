import React, { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import dayjs from 'dayjs';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ReceiptPhotoModal } from '../../components/ReceiptPhotoModal';
import { ErrorView, LoadingView } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { customersApi, paymentsApi } from '../../services/endpoints';
import { useAppDispatch, useAppSelector } from '../../store/store';
import { showToast } from '../../store/uiSlice';
import { CustomerDetail, PaymentItem } from '../../types/models';
import { dialCustomerPhone, sanitizeDialNumber } from '../../utils/phoneCall';

export function CustomerDetailScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const dispatch = useAppDispatch();
  const insets = useSafeAreaInsets();
  const customerId: string = route.params.customerId;
  const userRole = useAppSelector((s) => s.auth.user?.role);
  const dateRange = useAppSelector((s) => s.ui.dateRange);

  const [customer, setCustomer] = useState<CustomerDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMorePayments, setLoadingMorePayments] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photoPaymentId, setPhotoPaymentId] = useState<string | null>(null);
  const [lifecycleAction, setLifecycleAction] = useState<
    'FREEZE' | 'UNFREEZE' | 'REMOVE' | 'RESTORE' | null
  >(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [reverseTarget, setReverseTarget] = useState<PaymentItem | null>(null);
  const [reversingPayment, setReversingPayment] = useState(false);

  const load = useCallback(async (paymentsPage = 1, appendPayments = false) => {
    try {
      setError(null);
      const res = await customersApi.getById(customerId, {
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        paymentsPage,
        paymentsLimit: 25,
      });
      const fetched = res.data.data;
      setCustomer((prev) =>
        appendPayments && prev
          ? {
              ...fetched,
              recentPayments: [...prev.recentPayments, ...fetched.recentPayments],
            }
          : fetched,
      );
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
      setLoadingMorePayments(false);
    }
  }, [customerId, dateRange.startDate, dateRange.endDate]);

  useFocusEffect(
    useCallback(() => {
      load(1, false);
    }, [load]),
  );

  const handleLifecycleConfirm = async (reason?: string) => {
    if (!lifecycleAction || !customer) return;
    try {
      setActionLoading(true);
      if (lifecycleAction === 'FREEZE') {
        await customersApi.freeze(customer.id, reason);
        dispatch(
          showToast({
            message: 'Customer frozen, billing paused, and VC number freed.',
            type: 'success',
          }),
        );
      } else if (lifecycleAction === 'UNFREEZE') {
        await customersApi.unfreeze(customer.id);
        dispatch(showToast({ message: 'Customer unfrozen and billing resumed.', type: 'success' }));
      } else if (lifecycleAction === 'REMOVE') {
        await customersApi.remove(customer.id, reason);
        dispatch(
          showToast({
            message: 'Connection removed and VC number freed for reuse.',
            type: 'success',
          }),
        );
      } else if (lifecycleAction === 'RESTORE') {
        await customersApi.restore(customer.id);
        dispatch(showToast({ message: 'Customer connection restored.', type: 'success' }));
      }
      setLifecycleAction(null);
      load(1, false);
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setActionLoading(false);
    }
  };

  const handleReverseConfirm = async (reason?: string) => {
    if (!reverseTarget || !reason) return;
    try {
      setReversingPayment(true);
      await paymentsApi.reverse(reverseTarget.id, reason);
      setReverseTarget(null);
      dispatch(showToast({ message: 'Payment reversed and marked not paid.', type: 'success' }));
      load(1, false);
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setReversingPayment(false);
    }
  };

  if (loading) return <LoadingView message="Loading customer details..." />;
  if (error || !customer) return <ErrorView message={error ?? 'Customer not found'} onRetry={() => load(1, false)} />;

  const canEdit = userRole === 'SUPER_ADMIN' || userRole === 'ADMIN';
  const canCall = Boolean(sanitizeDialNumber(customer.phNumber));
  const totalDue = customer.totalDue ?? customer.outstandingAmount;
  const canCollect =
    customer.canCollect ??
    (!customer.isArchived && customer.status !== 'DISCONNECTED' && totalDue > 0);
  const statusDisplay =
    customer.isArchived || customer.status === 'DISCONNECTED'
      ? 'REMOVED'
      : customer.status === 'INACTIVE'
        ? 'FROZEN'
        : 'ACTIVE';
  const dueBadge =
    customer.isArchived || customer.status === 'DISCONNECTED'
      ? 'REMOVED'
      : customer.isUpToDate || totalDue === 0
        ? 'UP TO DATE'
        : customer.paymentStatus;

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 24, 40) }}>
      <AppCard>
        <View style={styles.rowBetween}>
          <Text style={styles.name}>{customer.userName}</Text>
          <StatusBadge label={statusDisplay} />
        </View>
        <Text style={styles.sub}>Locality: {customer.locality.name}</Text>
        {customer.status === 'INACTIVE' && customer.freezeReason ? (
          <Text style={[styles.payMeta, { color: colors.warning, marginTop: 4 }]}>
            Freeze reason: {customer.freezeReason}
          </Text>
        ) : null}
        {(customer.isArchived || customer.status === 'DISCONNECTED') && customer.disconnectReason ? (
          <Text style={[styles.payMeta, { color: colors.danger, marginTop: 4 }]}>
            Removal reason: {customer.disconnectReason}
          </Text>
        ) : null}
        <View style={styles.divider} />
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>Phone</Text>
          <View style={styles.phoneActionWrap}>
            <Text style={styles.infoValue}>{customer.phNumber || '-'}</Text>
            {canCall ? (
              <TouchableOpacity
                activeOpacity={0.8}
                accessibilityLabel={`Call ${customer.userName}`}
                style={styles.inlineCallBtn}
                onPress={() => void dialCustomerPhone(customer.phNumber, customer.userName)}>
                <Text style={styles.inlineCallText}>Call</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
        <InfoRow label="VC Number 1" value={customer.vcNumber1 || '-'} />
        <InfoRow label="VC Number 2" value={customer.vcNumber2 || '-'} />
        <InfoRow label="Network ID" value={customer.networkId || '-'} />
        <InfoRow label="Package" value={customer.packName || '-'} />
        <InfoRow label="Monthly Price" value={`₹${customer.price}`} />
      </AppCard>

      <AppCard>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Billing & Due Summary (10th–20th)</Text>
          <StatusBadge label={dueBadge} />
        </View>
        <View style={[styles.metricWrap, { marginTop: 10 }]}>
          <Text style={styles.metric}>Total Billed: ₹{customer.expectedAmount}</Text>
          <Text style={[styles.metric, { color: colors.success }]}>
            Paid: ₹{customer.collectedAmount}
          </Text>
          <Text style={[styles.metric, { color: totalDue > 0 ? colors.danger : colors.success }]}>
            Total Due: ₹{totalDue}
          </Text>
        </View>
        {customer.dueMonths && customer.dueMonths.length > 0 ? (
          <View style={styles.dueBreakdownBox}>
            <Text style={styles.dueBreakdownTitle}>
              Pending Months ({customer.dueMonths.length})
            </Text>
            {customer.dueMonths.map((dm) => (
              <View key={dm.billId} style={styles.dueMonthRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.dueMonthName}>
                    {dm.monthLabel} ({dm.windowLabel})
                  </Text>
                  <Text style={styles.dueMonthMeta}>
                    Billed ₹{dm.billedAmount} • Paid ₹{dm.paidAmount}
                    {dm.isOverdue ? ' • Overdue' : ''}
                  </Text>
                </View>
                <Text style={styles.dueMonthAmt}>Due ₹{dm.dueAmount}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Text style={styles.upToDateHint}>
            {customer.isArchived || customer.status === 'DISCONNECTED'
              ? 'Connection removed. No future bills will be generated.'
              : customer.status === 'INACTIVE'
                ? 'Connection frozen. No new monthly bills while frozen.'
                : `Up to date! Next monthly bill opens on ${customer.nextBillDate ?? '10th'}.`}
          </Text>
        )}
      </AppCard>

      <View style={styles.actions}>
        <AppButton
          title={
            canCollect
              ? `Record Payment (₹${totalDue})`
              : customer.isArchived || customer.status === 'DISCONNECTED'
                ? 'Connection Removed'
                : `Up to Date • Next bill ${customer.nextBillDate ?? '10th'}`
          }
          variant={canCollect ? 'secondary' : 'outline'}
          disabled={!canCollect}
          onPress={() =>
            navigation.navigate('CollectPayment', {
              customerId: customer.id,
              customerName: customer.userName,
              outstandingAmount: totalDue,
              price: customer.price,
            })
          }
        />
        {canEdit ? (
          <>
            <View style={styles.twoCol}>
              <AppButton
                title="Edit Customer"
                variant="outline"
                style={{ flex: 1 }}
                onPress={() =>
                  navigation.navigate('CustomerEdit', { mode: 'edit', customer })
                }
              />
              <AppButton
                title="Audit History"
                variant="outline"
                style={{ flex: 1 }}
                onPress={() =>
                  navigation.navigate('CustomerAudit', { customerId: customer.id })
                }
              />
            </View>
            <View style={styles.twoCol}>
              {!customer.isArchived && customer.status !== 'DISCONNECTED' ? (
                <>
                  <AppButton
                    title={customer.status === 'INACTIVE' ? 'Unfreeze & Resume' : 'Freeze Connection'}
                    variant="outline"
                    style={{ flex: 1 }}
                    onPress={() =>
                      setLifecycleAction(customer.status === 'INACTIVE' ? 'UNFREEZE' : 'FREEZE')
                    }
                  />
                  <AppButton
                    title="Remove Connection"
                    variant="danger"
                    style={{ flex: 1 }}
                    onPress={() => setLifecycleAction('REMOVE')}
                  />
                </>
              ) : (
                <AppButton
                  title="Restore Connection"
                  variant="secondary"
                  style={{ flex: 1 }}
                  onPress={() => setLifecycleAction('RESTORE')}
                />
              )}
            </View>
          </>
        ) : null}
      </View>

      {customer.monthlyBills && customer.monthlyBills.length > 0 ? (
        <AppCard>
          <Text style={styles.sectionTitle}>Monthly Billing Ledger</Text>
          {customer.monthlyBills.map((b) => (
            <View key={b.id} style={styles.paymentItem}>
              <View style={styles.rowBetween}>
                <Text style={styles.payAmount}>{b.monthLabel}</Text>
                <StatusBadge label={b.isOverdue ? 'OVERDUE' : b.status} />
              </View>
              <Text style={styles.payMeta}>Window: {b.windowLabel}</Text>
              <Text style={styles.payMeta}>
                Billed: ₹{b.billedAmount} • Paid: ₹{b.paidAmount} • Balance: ₹{b.dueAmount}
              </Text>
            </View>
          ))}
        </AppCard>
      ) : null}

      <AppCard>
        <Text style={styles.sectionTitle}>
          Payment History {customer.paymentsTotal ? `(${customer.paymentsTotal})` : ''}
        </Text>
        {customer.recentPayments.length === 0 ? (
          <Text style={styles.emptyText}>No payments recorded yet.</Text>
        ) : (
          <>
            {customer.recentPayments.map((p) => (
              <View key={p.id} style={styles.paymentItem}>
                <View style={styles.rowBetween}>
                  <Text style={styles.payAmount}>₹{p.amount} ({p.paymentMode})</Text>
                  <StatusBadge label={p.isReversed ? 'REVERSED' : 'PAID'} />
                </View>
                <Text style={styles.payMeta}>
                  {dayjs(p.paymentDate).format('DD MMM YYYY, hh:mm A')} • By {p.collector?.name ?? 'User'}
                </Text>
                {p.settledMonths && p.settledMonths.length > 0 ? (
                  <Text style={[styles.payMeta, { color: colors.primary }]}>
                    Settled: {p.settledMonths.map((m) => `${m.monthLabel} (₹${m.allocatedAmount})`).join(', ')}
                  </Text>
                ) : null}
                {p.referenceId ? <Text style={styles.payMeta}>Ref: {p.referenceId}</Text> : null}
                {p.reversal ? (
                  <Text style={[styles.payMeta, { color: colors.danger }]}>
                    Reversed: {p.reversal.reason}
                  </Text>
                ) : null}
                {p.receiptPhotoPath ? (
                  <View style={{ marginTop: 6 }}>
                    <AppButton
                      title="View Bill Photo"
                      variant="outline"
                      style={{ minHeight: 34, paddingVertical: 5 }}
                      onPress={() => setPhotoPaymentId(p.id)}
                    />
                  </View>
                ) : null}
                {(userRole === 'SUPER_ADMIN' || userRole === 'ADMIN') && !p.isReversed ? (
                  <View style={{ marginTop: 8 }}>
                    <AppButton
                      title="Reverse Payment"
                      variant="danger"
                      style={{ minHeight: 34, paddingVertical: 5 }}
                      onPress={() => setReverseTarget(p)}
                    />
                  </View>
                ) : null}
              </View>
            ))}
            {customer.paymentsHasMore ? (
              <View style={{ marginTop: 10 }}>
                <AppButton
                  title="Load Older Payments"
                  variant="outline"
                  loading={loadingMorePayments}
                  onPress={() => {
                    setLoadingMorePayments(true);
                    load((customer.paymentsPage ?? 1) + 1, true);
                  }}
                />
              </View>
            ) : null}
          </>
        )}
      </AppCard>

      <ConfirmDialog
        visible={lifecycleAction !== null}
        title={
          lifecycleAction === 'FREEZE'
            ? 'Freeze Customer Connection'
            : lifecycleAction === 'UNFREEZE'
              ? 'Unfreeze & Resume Billing'
              : lifecycleAction === 'REMOVE'
                ? 'Remove Customer Connection'
                : 'Restore Customer Connection'
        }
        message={
          lifecycleAction === 'FREEZE'
            ? `Freezing ${customer.userName} pauses future monthly bills and frees their VC number(s) for reuse while keeping any existing dues and payment history.`
            : lifecycleAction === 'UNFREEZE'
              ? `Resume active 10th-of-month billing for ${customer.userName}? Skipped frozen months will not be charged, and their VC number(s) will be re-claimed if not taken.`
              : lifecycleAction === 'REMOVE'
                ? `Removing ${customer.userName}'s connection will disconnect the customer, free their VC number(s) for reuse, and preserve all payment history.`
                : `Restore ${customer.userName}'s connection? Their VC number(s) will be re-claimed if not already assigned to another active customer.`
        }
        confirmLabel={
          lifecycleAction === 'FREEZE'
            ? 'Freeze'
            : lifecycleAction === 'UNFREEZE'
              ? 'Unfreeze'
              : lifecycleAction === 'REMOVE'
                ? 'Remove & Free VC'
                : 'Restore'
        }
        requireReason={lifecycleAction === 'FREEZE' || lifecycleAction === 'REMOVE'}
        allowEmptyReason
        reasonPlaceholder="Optional reason (e.g. Customer shifted / temporary pause)..."
        danger={lifecycleAction === 'REMOVE'}
        loading={actionLoading}
        onCancel={() => setLifecycleAction(null)}
        onConfirm={handleLifecycleConfirm}
      />

      <ConfirmDialog
        visible={Boolean(reverseTarget)}
        title="Reverse Payment"
        message={`Reverse ₹${reverseTarget?.amount ?? 0} for ${customer.userName}? This marks the payment as not paid, reopens the due balance, and records an audit entry.`}
        confirmLabel="Confirm Reversal"
        requireReason
        reasonPlaceholder="Mandatory reason for reversal (min 5 chars)..."
        danger
        loading={reversingPayment}
        onCancel={() => setReverseTarget(null)}
        onConfirm={handleReverseConfirm}
      />

      <ReceiptPhotoModal
        paymentId={photoPaymentId}
        onClose={() => setPhotoPaymentId(null)}
      />
    </ScrollView>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  name: { fontSize: 20, fontWeight: '800', color: colors.text, flex: 1, marginRight: 8 },
  sub: { fontSize: 13, color: colors.primary, fontWeight: '700', marginTop: 4 },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: 12 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 5, gap: 12 },
  infoLabel: { fontSize: 13, color: colors.textSecondary },
  infoValue: { fontSize: 13, fontWeight: '700', color: colors.text, flexShrink: 1, textAlign: 'right' },
  phoneActionWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
  inlineCallBtn: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
  },
  inlineCallText: { fontSize: 12, fontWeight: '700', color: colors.primary },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 6 },
  metricWrap: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  metric: { fontSize: 13, fontWeight: '700', color: colors.text },
  actions: { gap: 10, marginBottom: spacing.md },
  twoCol: { flexDirection: 'row', gap: 10 },
  emptyText: { fontSize: 13, color: colors.textMuted, marginTop: 6 },
  paymentItem: { borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: 10, marginTop: 6 },
  payAmount: { fontSize: 15, fontWeight: '700', color: colors.text },
  payMeta: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  dueBreakdownBox: {
    marginTop: 12,
    backgroundColor: colors.background,
    borderRadius: radius.md,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dueBreakdownTitle: { fontSize: 12, fontWeight: '700', color: colors.text, marginBottom: 6 },
  dueMonthRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  dueMonthName: { fontSize: 12, fontWeight: '700', color: colors.text },
  dueMonthMeta: { fontSize: 11, color: colors.textSecondary, marginTop: 1 },
  dueMonthAmt: { fontSize: 13, fontWeight: '800', color: colors.danger, marginLeft: 8 },
  upToDateHint: { fontSize: 12, color: colors.success, fontWeight: '600', marginTop: 10 },
});
