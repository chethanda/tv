import React, { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { AppCard } from '../../components/AppCard';
import { CollectionProgressCard } from '../../components/CollectionProgressCard';
import { DateRangeBar } from '../../components/DateRangeBar';
import { StatCard } from '../../components/StatCard';
import { ErrorView, LoadingView } from '../../components/StateViews';
import { colors, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { dashboardApi } from '../../services/endpoints';
import { useAppSelector } from '../../store/store';
import { formatCurrency, pluralize } from '../../utils/formatters';

export function SuperAdminDashboardScreen() {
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

  if (loading && !data) return <LoadingView message="Loading Super Admin Dashboard..." />;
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

      <CollectionProgressCard
        collected={s.totalCollected}
        expected={s.expectedCollection}
        percentage={s.collectionPercentage}
      />

      <View style={styles.grid}>
        <StatCard label="Expected" value={formatCurrency(s.expectedCollection)} accentColor={colors.primary} />
        <StatCard
          label="Collected"
          value={formatCurrency(s.totalCollected)}
          accentColor={colors.success}
          subtitle={pluralize(s.totalPaymentsCount ?? 0, 'txn')}
        />
        <StatCard label="Outstanding" value={formatCurrency(s.outstandingAmount)} accentColor={colors.danger} />
        <StatCard
          label="Subscribers"
          value={s.totalCustomers}
          accentColor={colors.secondary}
          subtitle={`${s.activeCustomers} active`}
        />
        <StatCard
          label="Team"
          value={`${s.totalAdmins} / ${s.totalWorkers}`}
          accentColor={colors.info}
          subtitle="Admins / Workers"
        />
        <StatCard
          label="Localities"
          value={s.totalLocalities}
          accentColor="#7C3AED"
          subtitle="Active areas"
        />
      </View>

      <AppCard>
        <Text style={styles.sectionTitle}>Admin-wise Collections</Text>
        {data.adminWiseCollections.length === 0 ? (
          <Text style={styles.empty}>No admins created yet.</Text>
        ) : (
          data.adminWiseCollections.map((a: any) => (
            <View key={a.adminId} style={styles.listRow}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{String(a.adminName).slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{a.adminName}</Text>
                <Text style={styles.rowSub}>
                  {pluralize(a.localityCount, 'locality', 'localities')} • {pluralize(a.workerCount, 'worker')} • {pluralize(a.paymentCount, 'txn')}
                </Text>
              </View>
              <Text style={styles.rowValue}>{formatCurrency(a.collectedAmount)}</Text>
            </View>
          ))
        )}
      </AppCard>

      <AppCard>
        <Text style={styles.sectionTitle}>Locality-wise Collections</Text>
        {data.localityWiseCollections.length === 0 ? (
          <Text style={styles.empty}>No active localities yet.</Text>
        ) : (
          data.localityWiseCollections.map((l: any) => (
            <View key={l.localityId} style={styles.listRow}>
              <View style={[styles.avatar, { backgroundColor: colors.secondaryLight }]}>
                <Text style={[styles.avatarText, { color: colors.secondary }]}>
                  {String(l.localityName).slice(0, 2).toUpperCase()}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{l.localityName}</Text>
                <Text style={styles.rowSub}>
                  {pluralize(l.customerCount, 'customer')} • Due: {formatCurrency(l.outstandingAmount)}
                </Text>
              </View>
              <Text style={styles.rowValue}>{formatCurrency(l.collectedAmount)}</Text>
            </View>
          ))
        )}
      </AppCard>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: spacing.md },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: colors.text, marginBottom: 8 },
  empty: { fontSize: 13, color: colors.textMuted },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 12, fontWeight: '800', color: colors.primary },
  rowTitle: { fontSize: 14, fontWeight: '700', color: colors.text },
  rowSub: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  rowValue: { fontSize: 15, fontWeight: '800', color: colors.success },
});
