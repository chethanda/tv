import React, { useCallback, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import dayjs from 'dayjs';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DateRangeBar } from '../../components/DateRangeBar';
import { ReceiptPhotoModal } from '../../components/ReceiptPhotoModal';
import { EmptyView, ErrorView, LoadingView } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { adminsApi, paymentsApi, workersApi } from '../../services/endpoints';
import { useAppDispatch, useAppSelector } from '../../store/store';
import { showToast } from '../../store/uiSlice';
import { PaymentItem, PaymentMode } from '../../types/models';

interface CollectorOption {
  id?: string;
  label: string;
}

const MODES: Array<{ label: string; value?: PaymentMode }> = [
  { label: 'All', value: undefined },
  { label: 'CASH', value: 'CASH' },
  { label: 'UPI', value: 'UPI' },
  { label: 'BANK', value: 'BANK_TRANSFER' },
  { label: 'OTHER', value: 'OTHER' },
];

export function CollectionsScreen() {
  const dispatch = useAppDispatch();
  const insets = useSafeAreaInsets();
  const user = useAppSelector((s) => s.auth.user);
  const userRole = user?.role;
  const dateRange = useAppSelector((s) => s.ui.dateRange);

  const [items, setItems] = useState<PaymentItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [totalCollectedAmount, setTotalCollectedAmount] = useState(0);
  const [modeFilter, setModeFilter] = useState<PaymentMode | undefined>(undefined);
  const [collectorFilter, setCollectorFilter] = useState<string | undefined>(undefined);
  const [collectorOptions, setCollectorOptions] = useState<CollectorOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reverseTarget, setReverseTarget] = useState<PaymentItem | null>(null);
  const [reversing, setReversing] = useState(false);
  const [photoPaymentId, setPhotoPaymentId] = useState<string | null>(null);

  const loadCollectors = useCallback(async () => {
    if (!user || user.role === 'WORKER') {
      setCollectorOptions([]);
      return;
    }

    try {
      const options: CollectorOption[] = [{ id: undefined, label: 'All Collectors' }];

      if (user.role === 'ADMIN') {
        options.push({ id: user.id, label: `${user.name} (Admin)` });
        const wRes = await workersApi.list({ limit: 100 });
        for (const w of wRes.data.data) {
          options.push({ id: w.id, label: w.name });
        }
      } else if (user.role === 'SUPER_ADMIN') {
        options.push({ id: user.id, label: `${user.name} (Super Admin)` });
        const [aRes, wRes] = await Promise.all([
          adminsApi.list({ limit: 100 }),
          workersApi.list({ limit: 100 }),
        ]);
        for (const a of aRes.data.data) {
          options.push({ id: a.id, label: `${a.name} (Admin)` });
        }
        for (const w of wRes.data.data) {
          options.push({ id: w.id, label: `${w.name} (Worker)` });
        }
      }

      setCollectorOptions(options);
    } catch {
      // Fall back to at least showing the current Admin option if worker list fails.
      if (user.role === 'ADMIN') {
        setCollectorOptions([
          { id: undefined, label: 'All Collectors' },
          { id: user.id, label: `${user.name} (Admin)` },
        ]);
      }
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      loadCollectors();
    }, [loadCollectors]),
  );

  const load = useCallback(
    async (targetPage = 1, append = false) => {
      try {
        setError(null);
        const res = await paymentsApi.list({
          page: targetPage,
          limit: 50,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
          paymentMode: modeFilter,
          collectorId: collectorFilter,
          includeReversed: 'true',
        });
        setItems((prev) => (append ? [...prev, ...res.data.data] : res.data.data));
        setPage(res.data.meta.page);
        setTotalPages(res.data.meta.totalPages);
        setTotalCount(res.data.meta.total);
        setTotalCollectedAmount(res.data.meta.totalCollectedAmount ?? 0);
      } catch (err) {
        setError(extractErrorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [dateRange.startDate, dateRange.endDate, modeFilter, collectorFilter],
  );

  useFocusEffect(
    useCallback(() => {
      load(1, false);
    }, [load]),
  );

  const handleReverse = async (reason?: string) => {
    if (!reverseTarget || !reason) return;
    try {
      setReversing(true);
      await paymentsApi.reverse(reverseTarget.id, reason);
      setReverseTarget(null);
      dispatch(showToast({ message: 'Payment reversed successfully', type: 'success' }));
      load(1, false);
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setReversing(false);
    }
  };

  return (
    <View style={styles.container}>
      <DateRangeBar />

      <View style={{ marginBottom: spacing.sm }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {MODES.map((m) => {
            const active = modeFilter === m.value;
            return (
              <TouchableOpacity
                key={m.label}
                onPress={() => setModeFilter(m.value)}
                style={[styles.chip, active && styles.chipActive]}>
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{m.label}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {collectorOptions.length > 0 ? (
        <View style={{ marginBottom: spacing.sm }}>
          <Text style={styles.filterLabel}>Collector (Admin & Workers)</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {collectorOptions.map((opt) => {
              const active = collectorFilter === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id ?? 'ALL'}
                  onPress={() => setCollectorFilter(opt.id)}
                  style={[styles.chip, active && styles.chipActive]}>
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{opt.label}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      <View style={styles.summaryBar}>
        <Text style={styles.summaryText}>
          {totalCount} {totalCount === 1 ? 'entry' : 'entries'}
        </Text>
        <Text style={styles.summaryAmount}>Collected: ₹{totalCollectedAmount}</Text>
      </View>

      {loading && items.length === 0 ? (
        <LoadingView message="Loading collections..." />
      ) : error && items.length === 0 ? (
        <ErrorView message={error} onRetry={() => load(1, false)} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 16, 24) }}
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
          ListEmptyComponent={<EmptyView title="No payments match the selected filters" />}
          renderItem={({ item }) => (
          <AppCard>
            <View style={styles.rowBetween}>
              <Text style={styles.customerName}>{item.customer?.userName ?? 'Customer'}</Text>
              <StatusBadge label={item.isReversed ? 'REVERSED' : item.paymentMode} />
            </View>
            <Text style={styles.amount}>₹{item.amount}</Text>
            <Text style={styles.meta}>
              {dayjs(item.paymentDate).format('DD MMM YYYY, hh:mm A')} • Collector:{' '}
              {item.collector?.name ?? '-'}
            </Text>
            <Text style={styles.meta}>
              Locality: {item.customer?.locality?.name ?? '-'}
              {item.referenceId ? ` • Ref: ${item.referenceId}` : ''}
            </Text>
            {item.settledMonths && item.settledMonths.length > 0 ? (
              <Text style={[styles.meta, { color: colors.primary }]}>
                Settled: {item.settledMonths.map((m) => `${m.monthLabel} (₹${m.allocatedAmount})`).join(', ')}
              </Text>
            ) : null}
            {item.reversal ? (
              <Text style={[styles.meta, { color: colors.danger }]}>
                Reversal Reason: {item.reversal.reason}
              </Text>
            ) : null}

            {item.receiptPhotoPath ? (
              <View style={{ marginTop: 8 }}>
                <AppButton
                  title="View Bill Photo"
                  variant="outline"
                  style={{ minHeight: 36, paddingVertical: 6 }}
                  onPress={() => setPhotoPaymentId(item.id)}
                />
              </View>
            ) : null}

            {(userRole === 'SUPER_ADMIN' || userRole === 'ADMIN') && !item.isReversed ? (
              <View style={{ marginTop: 10 }}>
                <AppButton
                  title="Reverse Payment"
                  variant="danger"
                  style={{ minHeight: 38, paddingVertical: 6 }}
                  onPress={() => setReverseTarget(item)}
                />
              </View>
            ) : null}
          </AppCard>
        )}
        />
      )}

      <ConfirmDialog
        visible={Boolean(reverseTarget)}
        title="Reverse Payment"
        message={`Reverse ₹${reverseTarget?.amount ?? 0} for ${reverseTarget?.customer?.userName ?? ''}? This marks the payment as not paid, reopens the customer's due balance, and records an audit entry.`}
        confirmLabel="Confirm Reversal"
        requireReason
        reasonPlaceholder="Mandatory reason for reversal (min 5 chars)..."
        danger
        loading={reversing}
        onCancel={() => setReverseTarget(null)}
        onConfirm={handleReverse}
      />

      <ReceiptPhotoModal
        paymentId={photoPaymentId}
        onClose={() => setPhotoPaymentId(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  filterLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  summaryBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.sm,
  },
  summaryText: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
  summaryAmount: { fontSize: 13, fontWeight: '800', color: colors.success },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 8,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
  chipTextActive: { color: '#FFFFFF' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  customerName: { fontSize: 15, fontWeight: '700', color: colors.text, flex: 1, marginRight: 8 },
  amount: { fontSize: 18, fontWeight: '800', color: colors.success, marginTop: 4 },
  meta: { fontSize: 12, color: colors.textSecondary, marginTop: 3 },
});
