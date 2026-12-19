import React, { useCallback, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { CustomDateRangeModal } from '../../components/DateRangeBar';
import { SearchBar } from '../../components/SearchBar';
import { EmptyView, ErrorView, LoadingView } from '../../components/StateViews';
import { colors, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { customersApi } from '../../services/endpoints';
import { useAppSelector } from '../../store/store';
import { CustomerLocalityGroup } from '../../types/models';

export function CustomersLocalityScreen() {
  const navigation = useNavigation<any>();
  const dateRange = useAppSelector((s) => s.ui.dateRange);
  const authUser = useAppSelector((s) => s.auth.user);
  const userRole = authUser?.role;

  const [groups, setGroups] = useState<CustomerLocalityGroup[]>([]);
  const [search, setSearch] = useState('');
  const [dateModalVisible, setDateModalVisible] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const res = await customersApi.groupedByLocality({
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        q: search || undefined,
      });
      setGroups(res.data.data);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [dateRange.startDate, dateRange.endDate, search]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  if (loading) return <LoadingView message="Loading localities..." />;
  if (error) return <ErrorView message={error} onRetry={load} />;

  const workerHasNoLocalities = userRole === 'WORKER' && groups.length === 0 && !search;

  return (
    <View style={styles.container}>
      {!workerHasNoLocalities ? (
        <>
          <SearchBar
            value={search}
            onChangeText={setSearch}
            placeholder="Filter localities by name..."
          />

          <TouchableOpacity activeOpacity={0.75} onPress={() => setDateModalVisible(true)}>
            <Text style={styles.periodHint}>
              Period: {dateRange.startDate} to {dateRange.endDate} • Tap to change dates
            </Text>
          </TouchableOpacity>
          <CustomDateRangeModal visible={dateModalVisible} onClose={() => setDateModalVisible(false)} />

          <View style={styles.topActions}>
            <AppButton
              title="Search All"
              variant="outline"
              onPress={() => navigation.navigate('CustomerList', { localityName: 'All Localities' })}
              style={{ flex: 1 }}
            />
            {userRole === 'SUPER_ADMIN' || userRole === 'ADMIN' ? (
              <>
                <AppButton
                  title="+ New"
                  onPress={() => navigation.navigate('CustomerEdit', { mode: 'create' })}
                  style={{ flex: 1 }}
                />
                <AppButton
                  title="Excel"
                  variant="secondary"
                  onPress={() => navigation.navigate('ExcelUpload')}
                  style={{ flex: 1 }}
                />
              </>
            ) : null}
          </View>
        </>
      ) : null}

      <FlatList
        data={groups}
        keyExtractor={(item) => item.localityId}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
          />
        }
        ListEmptyComponent={
          <EmptyView
            title={userRole === 'WORKER' ? 'No localities assigned' : 'No localities found'}
            subtitle={
              userRole === 'WORKER'
                ? `Ask ${authUser?.parentAdmin?.name ? `your Admin ("${authUser.parentAdmin.name}")` : 'your Admin'} to assign localities to your account.`
                : 'Localities assigned to your account will appear here.'
            }
          />
        }
        renderItem={({ item }) => (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() =>
              navigation.navigate('CustomerList', {
                localityId: item.localityId,
                localityName: item.localityName,
              })
            }>
            <AppCard>
              <View style={styles.rowBetween}>
                <Text style={styles.locTitle}>{item.localityName}</Text>
                <Text style={styles.countPill}>{item.totalCustomers} Customers</Text>
              </View>
              <View style={styles.statsRow}>
                <Text style={[styles.statText, { color: colors.success }]}>Paid: {item.paidCount}</Text>
                <Text style={[styles.statText, { color: colors.warning }]}>Partial: {item.partialCount}</Text>
                <Text style={[styles.statText, { color: colors.danger }]}>Unpaid: {item.unpaidCount}</Text>
              </View>
              <View style={[styles.rowBetween, { marginTop: 8 }]}>
                <Text style={styles.money}>Collected: ₹{item.collectedAmount}</Text>
                <Text style={[styles.money, { color: colors.danger }]}>
                  Due: ₹{item.outstandingAmount}
                </Text>
              </View>
            </AppCard>
          </TouchableOpacity>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  periodHint: { fontSize: 11, color: colors.primary, fontWeight: '600', marginBottom: spacing.sm },
  topActions: { flexDirection: 'row', gap: 10, marginBottom: spacing.md },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  locTitle: { fontSize: 16, fontWeight: '800', color: colors.text, flex: 1 },
  countPill: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
  },
  statsRow: { flexDirection: 'row', gap: 16, marginTop: 8 },
  statText: { fontSize: 12, fontWeight: '700' },
  money: { fontSize: 13, fontWeight: '600', color: colors.textSecondary },
});
