import React, { useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRoute } from '@react-navigation/native';
import dayjs from 'dayjs';
import { AppCard } from '../../components/AppCard';
import { EmptyView, ErrorView, LoadingView } from '../../components/StateViews';
import { colors, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { customersApi } from '../../services/endpoints';
import { AuditLogItem } from '../../types/models';

export function CustomerAuditScreen() {
  const route = useRoute<any>();
  const insets = useSafeAreaInsets();
  const customerId: string = route.params.customerId;

  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      setError(null);
      const res = await customersApi.auditHistory(customerId);
      setLogs(res.data.data);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [customerId]);

  if (loading) return <LoadingView message="Loading audit history..." />;
  if (error) return <ErrorView message={error} onRetry={load} />;

  return (
    <View style={styles.container}>
      <FlatList
        data={logs}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 16, 24) }}
        ListEmptyComponent={<EmptyView title="No modifications recorded" />}
        renderItem={({ item }) => (
          <AppCard>
            <Text style={styles.action}>{item.action}</Text>
            <Text style={styles.meta}>
              {dayjs(item.createdAt).format('DD MMM YYYY, hh:mm A')} • Editor:{' '}
              {item.actor?.name ?? 'System'} ({item.actorRole})
            </Text>
            {item.oldValues ? (
              <Text style={styles.diffOld}>Old: {JSON.stringify(item.oldValues)}</Text>
            ) : null}
            {item.newValues ? (
              <Text style={styles.diffNew}>New: {JSON.stringify(item.newValues)}</Text>
            ) : null}
          </AppCard>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  action: { fontSize: 15, fontWeight: '700', color: colors.text },
  meta: { fontSize: 12, color: colors.textSecondary, marginTop: 4 },
  diffOld: { fontSize: 12, color: colors.danger, marginTop: 8 },
  diffNew: { fontSize: 12, color: colors.success, marginTop: 4 },
});
