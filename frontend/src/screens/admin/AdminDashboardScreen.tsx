import React, { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { CollectionProgressCard } from '../../components/CollectionProgressCard';
import { DateRangeBar } from '../../components/DateRangeBar';
import { StatCard } from '../../components/StatCard';
import { ErrorView, LoadingView } from '../../components/StateViews';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { dashboardApi } from '../../services/endpoints';
import { useAppSelector } from '../../store/store';
import { formatCurrency, pluralize } from '../../utils/formatters';

export function AdminDashboardScreen() {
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

  if (loading && !data) return <LoadingView message="Loading Admin Dashboard..." />;
  if (error && !data) return <ErrorView message={error} onRetry={load} />;

  const s = data.summary;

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
        <Text style={styles.heroGreeting}>Welcome, {user?.name ?? 'Admin'}</Text>
        <Text style={styles.heroLabel}>Total Collected (Selected Period)</Text>
        <Text style={styles.heroAmount}>{formatCurrency(s.totalCollected)}</Text>
        <Text style={styles.heroSub}>
          {pluralize(s.totalPaymentsCount ?? 0, 'payment')} collected across you &amp; your workers
        </Text>

        <View style={styles.heroDivider} />

        <View style={styles.heroStatsRow}>
          <View style={styles.heroMini}>
            <Text style={styles.heroMiniLabel}>Collected By You</Text>
            <Text style={styles.heroMiniVal}>{formatCurrency(s.personalCollections)}</Text>
            <Text style={styles.heroMiniSub}>
              {pluralize(s.personalPaymentsCount ?? 0, 'txn')} • Today: {formatCurrency(s.personalTodayCollection ?? 0)} ({pluralize(s.personalTodayCount ?? 0, 'txn')})
            </Text>
          </View>
          <View style={styles.heroMini}>
            <Text style={styles.heroMiniLabel}>By Your Workers</Text>
            <Text style={styles.heroMiniVal}>{formatCurrency(s.combinedWorkerCollections)}</Text>
            <Text style={styles.heroMiniSub}>Selected period</Text>
          </View>
        </View>
      </View>

      <CollectionProgressCard
        collected={s.totalCollected}
        expected={s.expectedCollection}
        percentage={s.collectionPercentage}
      />

      <View style={styles.grid}>
        <StatCard
          label="Assigned Customers"
          value={s.totalAssignedCustomers}
          subtitle={`${s.paidCustomers} paid • ${s.partiallyPaidCustomers} partial • ${s.unpaidCustomers} unpaid`}
        />
        <StatCard label="Expected" value={formatCurrency(s.expectedCollection)} accentColor={colors.primary} />
        <StatCard label="Total Team Collected" value={formatCurrency(s.totalCollected)} accentColor={colors.success} />
        <StatCard label="Outstanding" value={formatCurrency(s.outstandingAmount)} accentColor={colors.danger} />
      </View>

      <AppCard>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <Text style={styles.sectionTitle}>Worker Handovers &amp; Receipts</Text>
          {(data.handoverSummary?.pendingRequestsCount ?? 0) > 0 ? (
            <Text style={{ fontSize: 12, fontWeight: '800', color: colors.warning }}>
              {data.handoverSummary.pendingRequestsCount} awaiting approval
            </Text>
          ) : null}
        </View>
        <Text style={styles.rowSub}>
          Confirmed Received: {formatCurrency(data.handoverSummary?.totalConfirmedReceived ?? 0)} • Pending with Workers:{' '}
          {formatCurrency(data.handoverSummary?.totalPendingBalance ?? 0)}
        </Text>
        <AppButton
          title="Review Worker Handovers"
          variant="outline"
          style={{ marginTop: 10 }}
          onPress={() => navigation.navigate('Handovers')}
        />
      </AppCard>

      <AppCard>
        <Text style={styles.sectionTitle}>Worker-wise Performance</Text>
        {data.workerWisePerformance.length === 0 ? (
          <Text style={styles.empty}>No workers created yet.</Text>
        ) : (
          data.workerWisePerformance.map((w: any) => (
            <View key={w.workerId} style={styles.listRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{w.workerName}</Text>
                <Text style={styles.rowSub}>{pluralize(w.paymentCount, 'payment')} collected</Text>
              </View>
              <Text style={styles.rowValue}>{formatCurrency(w.collectedAmount)}</Text>
            </View>
          ))
        )}
      </AppCard>

      <AppCard>
        <Text style={styles.sectionTitle}>Locality-wise Collections</Text>
        {data.localityWiseCollections.map((l: any) => (
          <View key={l.localityId} style={styles.listRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{l.localityName}</Text>
              <Text style={styles.rowSub}>
                {pluralize(l.customerCount, 'customer')} • Due: {formatCurrency(l.outstandingAmount)}
              </Text>
            </View>
            <Text style={styles.rowValue}>{formatCurrency(l.collectedAmount)}</Text>
          </View>
        ))}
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
  heroLabel: { fontSize: 12, fontWeight: '700', color: '#E0E7FF', marginTop: 8, textTransform: 'uppercase', letterSpacing: 0.6 },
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
