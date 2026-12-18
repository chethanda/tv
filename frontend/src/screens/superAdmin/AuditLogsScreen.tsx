import React, { useCallback, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import dayjs from 'dayjs';
import { AppCard } from '../../components/AppCard';
import { EmptyView, ErrorView, LoadingView } from '../../components/StateViews';
import { colors, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { auditLogsApi } from '../../services/endpoints';
import { AuditLogItem } from '../../types/models';

export function AuditLogsScreen() {
  const insets = useSafeAreaInsets();
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const res = await auditLogsApi.list({ limit: 50 });
      setLogs(res.data.data);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  if (loading && logs.length === 0) return <LoadingView message="Loading audit logs..." />;
  if (error && logs.length === 0) return <ErrorView message={error} onRetry={load} />;

  return (
    <View style={styles.container}>
      <FlatList
        data={logs}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 16, 24) }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListEmptyComponent={<EmptyView title="No audit logs recorded" />}
        renderItem={({ item }) => (
          <AppCard>
            <Text style={styles.title}>{item.action} ({item.entityType})</Text>
            <Text style={styles.meta}>
              {dayjs(item.createdAt).format('DD MMM YYYY, hh:mm A')} • {item.actor?.name ?? 'System'} ({item.actorRole ?? '-'})
            </Text>
            {item.oldValues ? <Text style={styles.old}>Old: {JSON.stringify(item.oldValues)}</Text> : null}
            {item.newValues ? <Text style={styles.new}>New: {JSON.stringify(item.newValues)}</Text> : null}
          </AppCard>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  title: { fontSize: 14, fontWeight: '800', color: colors.text },
  meta: { fontSize: 12, color: colors.textSecondary, marginTop: 3 },
  old: { fontSize: 11, color: colors.danger, marginTop: 6 },
  new: { fontSize: 11, color: colors.success, marginTop: 2 },
});
