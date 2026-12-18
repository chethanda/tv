import React, { useCallback, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { CustomDateRangeModal } from '../../components/DateRangeBar';
import { SearchBar } from '../../components/SearchBar';
import { EmptyView, ErrorView, LoadingView } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { customersApi } from '../../services/endpoints';
import { useAppSelector } from '../../store/store';
import { CustomerItem, PaymentStatusLabel } from '../../types/models';
import { dialCustomerPhone, sanitizeDialNumber } from '../../utils/phoneCall';

const PAYMENT_FILTERS: Array<{ label: string; value?: PaymentStatusLabel }> = [
  { label: 'All', value: undefined },
  { label: 'Unpaid', value: 'UNPAID' },
  { label: 'Partial', value: 'PARTIAL' },
  { label: 'Paid', value: 'PAID' },
];

export function CustomerListScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const insets = useSafeAreaInsets();
  const localityId: string | undefined = route.params?.localityId;
  const dateRange = useAppSelector((s) => s.ui.dateRange);
  const userRole = useAppSelector((s) => s.auth.user?.role);
  const canManageConnections = userRole === 'SUPER_ADMIN' || userRole === 'ADMIN';

  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [search, setSearch] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<PaymentStatusLabel | undefined>(undefined);
  const [connectionFilter, setConnectionFilter] = useState<'ACTIVE' | 'FROZEN' | 'REMOVED'>('ACTIVE');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [dateModalVisible, setDateModalVisible] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (targetPage = 1, append = false) => {
      try {
        setError(null);
        const res = await customersApi.list({
          page: targetPage,
          limit: 20,
          localityId,
          q: search || undefined,
          paymentStatus: connectionFilter === 'REMOVED' ? undefined : paymentFilter,
          status:
            connectionFilter === 'FROZEN'
              ? 'INACTIVE'
              : connectionFilter === 'REMOVED'
                ? 'DISCONNECTED'
                : undefined,
          archivedOnly: connectionFilter === 'REMOVED' ? 'true' : undefined,
          sortBy: 'name',
          sortOrder,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
        });
        setCustomers((prev) => (append ? [...prev, ...res.data.data] : res.data.data));
        setPage(res.data.meta.page);
        setTotalPages(res.data.meta.totalPages);
      } catch (err) {
        setError(extractErrorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [localityId, search, paymentFilter, connectionFilter, sortOrder, dateRange.startDate, dateRange.endDate],
  );

  useFocusEffect(
    useCallback(() => {
      load(1, false);
    }, [load]),
  );

  if (loading && customers.length === 0) return <LoadingView message="Loading customers..." />;
  if (error && customers.length === 0) return <ErrorView message={error} onRetry={() => load(1, false)} />;

  return (
    <View style={styles.container}>
      <SearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Search by Name, Phone, VC No, or Network ID"
      />

      <View style={styles.filterBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {PAYMENT_FILTERS.map((f) => {
            const active = connectionFilter === 'ACTIVE' && paymentFilter === f.value;
            return (
              <TouchableOpacity
                key={f.label}
                onPress={() => {
                  setConnectionFilter('ACTIVE');
                  setPaymentFilter(f.value);
                }}
                style={[styles.chip, active && styles.chipActive]}>
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{f.label}</Text>
              </TouchableOpacity>
            );
          })}
          {canManageConnections ? (
            <>
              <TouchableOpacity
                onPress={() => {
                  setConnectionFilter((c) => (c === 'FROZEN' ? 'ACTIVE' : 'FROZEN'));
                  setPaymentFilter(undefined);
                }}
                style={[styles.chip, connectionFilter === 'FROZEN' && styles.chipActive]}>
                <Text style={[styles.chipText, connectionFilter === 'FROZEN' && styles.chipTextActive]}>
                  Frozen
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  setConnectionFilter((c) => (c === 'REMOVED' ? 'ACTIVE' : 'REMOVED'));
                  setPaymentFilter(undefined);
                }}
                style={[styles.chip, connectionFilter === 'REMOVED' && styles.chipActive]}>
                <Text style={[styles.chipText, connectionFilter === 'REMOVED' && styles.chipTextActive]}>
                  Removed
                </Text>
              </TouchableOpacity>
            </>
          ) : null}
          <TouchableOpacity
            onPress={() => setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'))}
            style={styles.chip}>
            <Text style={styles.chipText}>Name {sortOrder === 'asc' ? 'A→Z' : 'Z→A'}</Text>
          </TouchableOpacity>
        </ScrollView>
        <TouchableOpacity activeOpacity={0.75} onPress={() => setDateModalVisible(true)}>
          <Text style={styles.periodHint}>
            Period: {dateRange.startDate} to {dateRange.endDate} • Tap to change dates
          </Text>
        </TouchableOpacity>
        <CustomDateRangeModal visible={dateModalVisible} onClose={() => setDateModalVisible(false)} />
      </View>

      <FlatList
        data={customers}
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
        ListEmptyComponent={<EmptyView title="No matching customers" />}
        renderItem={({ item }) => {
          const canCall = Boolean(sanitizeDialNumber(item.phNumber));
          const totalDue = item.totalDue ?? item.outstandingAmount;
          const canCollect = item.canCollect ?? (!item.isArchived && item.status !== 'DISCONNECTED' && totalDue > 0);
          const badgeLabel =
            item.isArchived || item.status === 'DISCONNECTED'
              ? 'REMOVED'
              : item.status === 'INACTIVE'
                ? 'FROZEN'
                : item.isUpToDate || totalDue === 0
                  ? 'UP TO DATE'
                  : item.paymentStatus;
          const unpaidMonths = item.unpaidMonthsCount ?? 0;

          return (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => navigation.navigate('CustomerDetail', { customerId: item.id })}>
              <AppCard>
                <View style={styles.rowBetween}>
                  <Text style={styles.name}>{item.userName}</Text>
                  <StatusBadge label={badgeLabel} />
                </View>
                <Text style={styles.meta}>
                  Ph: {item.phNumber || '-'} • Locality: {item.locality.name}
                </Text>
                <Text style={styles.meta}>
                  VC1: {item.vcNumber1 || '-'} {item.vcNumber2 ? `• VC2: ${item.vcNumber2}` : ''}
                </Text>
                <View style={[styles.rowBetween, { marginTop: 10, gap: 10 }]}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.price}>Pack: ₹{item.price}/mo</Text>
                    <Text style={[styles.due, totalDue === 0 && { color: colors.success }]}>
                      {totalDue === 0
                        ? `Up to date${item.nextBillDate ? ` • Next: ${item.nextBillDate}` : ''}`
                        : `Due: ₹${totalDue}${unpaidMonths > 1 ? ` (${unpaidMonths} months)` : ''}`}
                    </Text>
                  </View>
                  <View style={styles.actionRow}>
                    {canCall ? (
                      <TouchableOpacity
                        activeOpacity={0.8}
                        accessibilityLabel={`Call ${item.userName}`}
                        style={styles.callBtn}
                        onPress={() => void dialCustomerPhone(item.phNumber, item.userName)}>
                        <Text style={styles.callBtnText}>Call</Text>
                      </TouchableOpacity>
                    ) : null}
                    <AppButton
                      title={
                        canCollect
                          ? 'Collect'
                          : item.isArchived || item.status === 'DISCONNECTED'
                            ? 'Removed'
                            : 'Up to Date'
                      }
                      variant={canCollect ? 'secondary' : 'outline'}
                      disabled={!canCollect}
                      style={styles.collectBtn}
                      onPress={() =>
                        navigation.navigate('CollectPayment', {
                          customerId: item.id,
                          customerName: item.userName,
                          outstandingAmount: totalDue,
                          price: item.price,
                        })
                      }
                    />
                  </View>
                </View>
              </AppCard>
            </TouchableOpacity>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  filterBar: { marginBottom: spacing.md },
  periodHint: { fontSize: 11, color: colors.primary, fontWeight: '600', marginTop: 6 },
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
  name: { fontSize: 16, fontWeight: '700', color: colors.text, flex: 1, marginRight: 8 },
  meta: { fontSize: 13, color: colors.textSecondary, marginTop: 3 },
  price: { fontSize: 14, fontWeight: '700', color: colors.text },
  due: { fontSize: 12, color: colors.danger, fontWeight: '600', marginTop: 2 },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
  callBtn: {
    minHeight: 36,
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  callBtnText: { fontSize: 14, fontWeight: '700', color: colors.primary },
  collectBtn: { minHeight: 36, paddingVertical: 6, paddingHorizontal: 14 },
});
