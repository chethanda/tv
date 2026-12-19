import React, { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import dayjs from 'dayjs';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { DateRangeBar } from '../../components/DateRangeBar';
import { StatCard } from '../../components/StatCard';
import { EmptyView, ErrorView, LoadingView } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { dashboardApi } from '../../services/endpoints';
import { useAppSelector } from '../../store/store';
import { formatCurrency, pluralize } from '../../utils/formatters';

export function WorkerDashboardScreen() {
  const navigation = useNavigation<any>();
  const user = useAppSelector((s) => s.auth.user);
  const dateRange = useAppSelector((s) => s.ui.dateRange);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const res = await dashboardApi.get(dateRange.startDate, dateRange.endDate);
      setData(res.data.data);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [dateRange.startDate, dateRange.endDate]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  if (loading && !data) return <LoadingView message="Loading Worker Dashboard..." />;
  if (error && !data) return <ErrorView message={error} onRetry={load} />;

  const s = data.summary;
  const hasAssignedLocalities =
    s.assignedLocalitiesCount !== undefined
      ? s.assignedLocalitiesCount > 0
      : s.assignedCustomerCount > 0;

  if (!hasAssignedLocalities) {
    const adminLabel = user?.parentAdmin?.name
      ? `your Admin ("${user.parentAdmin.name}")`
      : 'your Admin';
    return (
      <ScrollView
        style={styles.container}
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingBottom: 28 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
          />
        }>
        <EmptyView
          title="No localities assigned"
          subtitle={`You do not have any localities assigned yet. Ask ${adminLabel} to assign localities to view customers and collect payments.`}
        />
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: 28 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            load();
          }}
        />
      }>
      <DateRangeBar />

      <View style={styles.heroCard}>
        <Text style={styles.heroGreeting}>Welcome, {user?.name ?? 'Worker'}</Text>
        <Text style={styles.heroLabel}>Your Collection (Selected Period)</Text>
        <Text style={styles.heroAmount}>{formatCurrency(s.rangeCollection ?? 0)}</Text>
        <Text style={styles.heroSub}>
          {pluralize(s.rangePaymentsCount ?? 0, 'payment')} collected personally
        </Text>

        <View style={styles.heroDivider} />

        <View style={styles.heroStatsRow}>
          <View style={styles.heroMini}>
            <Text style={styles.heroMiniLabel}>Today</Text>
            <Text style={styles.heroMiniVal}>{formatCurrency(s.todayCollection ?? 0)}</Text>
            <Text style={styles.heroMiniSub}>{pluralize(s.todayPaymentsCount ?? 0, 'txn')}</Text>
          </View>
          <View style={styles.heroMini}>
            <Text style={styles.heroMiniLabel}>This Month</Text>
            <Text style={styles.heroMiniVal}>{formatCurrency(s.monthlyCollection ?? 0)}</Text>
            <Text style={styles.heroMiniSub}>{pluralize(s.monthlyPaymentsCount ?? 0, 'txn')}</Text>
          </View>
        </View>
      </View>

      <View style={styles.grid}>
        <StatCard
          label="Assigned Customers"
          value={s.assignedCustomerCount}
          subtitle={`${s.paidCustomers} paid • ${s.partiallyPaidCustomers ?? 0} partial • ${s.unpaidCustomers ?? s.pendingCustomers} unpaid`}
        />
        <StatCard
          label="Paid / Pending"
          value={`${s.paidCustomers} / ${s.pendingCustomers}`}
          accentColor={colors.warning}
          subtitle="Selected period"
        />
        <StatCard
          label="Locality Collected"
          value={formatCurrency(s.teamCollected ?? 0)}
          accentColor={colors.success}
          subtitle="All collectors • period"
        />
        <StatCard
          label="Locality Expected"
          value={formatCurrency(s.expectedCollection ?? 0)}
          accentColor={colors.primary}
          subtitle="Active customer target"
        />
      </View>

      <AppCard>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <Text style={styles.sectionTitle}>Handover to Admin</Text>
          {(data.handoverSummary?.pendingCount ?? 0) > 0 ? (
            <StatusBadge label={`${data.handoverSummary.pendingCount} PENDING`} />
          ) : null}
        </View>
        <Text style={styles.rowSub}>
          Confirmed Received: {formatCurrency(data.handoverSummary?.totalConfirmedReceived ?? 0)} • Pending with You:{' '}
          {formatCurrency(data.handoverSummary?.pendingBalance ?? 0)}
        </Text>
        <AppButton
          title="Submit / View Handovers"
          variant="outline"
          style={{ marginTop: 10 }}
          onPress={() => navigation.navigate('Handovers')}
        />
      </AppCard>

      <AppCard>
        <Text style={styles.sectionTitle}>Recent Personal Collections</Text>
        {data.recentTransactions.length === 0 ? (
          <Text style={styles.empty}>No recent payments collected in this period.</Text>
        ) : (
          data.recentTransactions.map((t: any) => (
            <View key={t.id} style={styles.listRow}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.rowTitle}>{t.customer?.userName ?? 'Customer'}</Text>
                <Text style={styles.rowSub}>
                  {dayjs(t.paymentDate).format('DD MMM, hh:mm A')} • {t.paymentMode}
                  {t.customer?.locality?.name ? ` • ${t.customer.locality.name}` : ''}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Text style={styles.rowValue}>{formatCurrency(t.amount)}</Text>
                {t.isReversed ? <StatusBadge label="REVERSED" /> : null}
              </View>
            </View>
          ))
        )}
      </AppCard>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  heroCard: {
    backgroundColor: colors.primaryDark,
    borderRadius: radius.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
    elevation: 4,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 6,
  },
  heroGreeting: { fontSize: 13, fontWeight: '600', color: '#BFDBFE' },
  heroLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#E0E7FF',
    marginTop: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  heroAmount: { fontSize: 32, fontWeight: '800', color: '#FFFFFF', marginTop: 4 },
  heroSub: { fontSize: 12, color: '#C7D2FE', marginTop: 2 },
  heroDivider: { height: 1, backgroundColor: 'rgba(255,255,255,0.18)', marginVertical: 12 },
  heroStatsRow: { flexDirection: 'row', gap: 12 },
  heroMini: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: radius.md,
    padding: spacing.md,
  },
  heroMiniLabel: { fontSize: 11, color: '#DBEAFE', fontWeight: '600' },
  heroMiniVal: { fontSize: 17, color: '#FFFFFF', fontWeight: '800', marginTop: 3 },
  heroMiniSub: { fontSize: 11, color: '#BFDBFE', marginTop: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: spacing.md },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: colors.text, marginBottom: 8 },
  empty: { fontSize: 13, color: colors.textMuted },
  listRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  rowTitle: { fontSize: 14, fontWeight: '700', color: colors.text },
  rowSub: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  rowValue: { fontSize: 15, fontWeight: '800', color: colors.success },
});
