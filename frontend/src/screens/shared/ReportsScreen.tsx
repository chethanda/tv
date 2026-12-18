import React, { useCallback, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import RNFS from 'react-native-fs';
import dayjs from 'dayjs';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { DateRangeBar } from '../../components/DateRangeBar';
import { EmptyView, ErrorView, LoadingView } from '../../components/StateViews';
import { API_BASE_URL } from '../../config/apiConfig';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { reportsApi } from '../../services/endpoints';
import { loadTokens } from '../../services/tokenStorage';
import { useAppDispatch, useAppSelector } from '../../store/store';
import { showToast } from '../../store/uiSlice';
import { formatCurrency } from '../../utils/formatters';

const HIDDEN_KEYS = new Set([
  'id',
  'adminId',
  'workerId',
  'localityId',
  'customerId',
  'paymentId',
]);

const LABEL_MAP: Record<string, string> = {
  period: 'Period',
  adminName: 'Admin',
  workerName: 'Worker',
  parentAdminName: 'Parent Admin',
  localityName: 'Locality',
  customerName: 'Customer',
  userName: 'Customer',
  email: 'Email',
  phNumber: 'Phone',
  vcNumber1: 'VC Number',
  status: 'Status',
  paymentStatus: 'Payment Status',
  customerCount: 'Customers',
  unpaidMonthsCount: 'Unpaid Months',
  transactionCount: 'Transactions',
  expectedAmount: 'Expected',
  collectedAmount: 'Collected',
  totalCollected: 'Total Collected',
  totalAmount: 'Total Collected',
  outstandingAmount: 'Outstanding',
  amount: 'Amount',
  paymentDate: 'Date',
  paymentMode: 'Payment Mode',
  percentageShare: 'Share',
  referenceId: 'Reference ID',
  collectorName: 'Collector',
  isReversed: 'Reversed',
  reversalReason: 'Reversal Reason',
};

const MONEY_KEYS = new Set([
  'expectedAmount',
  'collectedAmount',
  'totalCollected',
  'totalAmount',
  'outstandingAmount',
  'amount',
]);

function formatFieldValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '-';
  if (MONEY_KEYS.has(key)) return formatCurrency(value as number);
  if (key === 'percentageShare') return `${value}%`;
  if (key === 'paymentDate') return dayjs(String(value)).format('DD MMM YYYY, hh:mm A');
  if (key === 'isReversed') return value ? 'Yes' : 'No';
  return String(value);
}

export function ReportsScreen() {
  const dispatch = useAppDispatch();
  const insets = useSafeAreaInsets();
  const userRole = useAppSelector((s) => s.auth.user?.role);
  const dateRange = useAppSelector((s) => s.ui.dateRange);

  const availableTypes =
    userRole === 'SUPER_ADMIN'
      ? ['daily', 'weekly', 'monthly', 'admin', 'worker', 'locality', 'outstanding', 'payment_mode', 'customer_history']
      : ['daily', 'weekly', 'monthly', 'worker', 'locality', 'outstanding', 'payment_mode', 'customer_history'];

  const [reportType, setReportType] = useState('locality');
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await reportsApi.summary({
        reportType,
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
      });
      setRows(res.data.data.rows);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [reportType, dateRange.startDate, dateRange.endDate]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const handleExport = async (format: 'xlsx' | 'csv') => {
    try {
      setExporting(true);
      const tokens = await loadTokens();
      const dir = Platform.OS === 'android' ? RNFS.DownloadDirectoryPath : RNFS.DocumentDirectoryPath;
      const filePath = `${dir}/report_${reportType}_${Date.now()}.${format}`;
      const url = `${API_BASE_URL}/reports/export?reportType=${reportType}&format=${format}&startDate=${dateRange.startDate}&endDate=${dateRange.endDate}`;

      const result = await RNFS.downloadFile({
        fromUrl: url,
        toFile: filePath,
        headers: tokens?.accessToken ? { Authorization: `Bearer ${tokens.accessToken}` } : {},
      }).promise;

      if (result.statusCode >= 200 && result.statusCode < 300) {
        dispatch(showToast({ message: `Saved report to ${filePath}`, type: 'success' }));
      } else {
        throw new Error(`Export failed with HTTP ${result.statusCode}`);
      }
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setExporting(false);
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 24, 40) }}>
      <DateRangeBar />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: spacing.md }}>
        {availableTypes.map((type) => {
          const active = reportType === type;
          return (
            <TouchableOpacity
              key={type}
              onPress={() => setReportType(type)}
              style={[styles.chip, active && styles.chipActive]}>
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {type.replace('_', ' ').toUpperCase()}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {userRole !== 'WORKER' ? (
        <View style={styles.exportRow}>
          <AppButton
            title="Export Excel (.xlsx)"
            variant="secondary"
            loading={exporting}
            style={{ flex: 1 }}
            onPress={() => handleExport('xlsx')}
          />
          <AppButton
            title="Export CSV"
            variant="outline"
            loading={exporting}
            style={{ flex: 1 }}
            onPress={() => handleExport('csv')}
          />
        </View>
      ) : null}

      {loading ? (
        <LoadingView message="Generating report..." />
      ) : error ? (
        <ErrorView message={error} onRetry={load} />
      ) : rows.length === 0 ? (
        <EmptyView title="No report records for selected criteria" />
      ) : (
        rows.map((r, idx) => {
          const entries = Object.entries(r).filter(([k, v]) => {
            if (HIDDEN_KEYS.has(k)) return false;
            if ((k === 'email' || k === 'referenceId' || k === 'reversalReason') && !v) return false;
            return true;
          });
          return (
            <AppCard key={idx}>
              {entries.map(([k, v]) => (
                <View key={k} style={styles.rowItem}>
                  <Text style={styles.rowKey}>{LABEL_MAP[k] ?? k}</Text>
                  <Text style={styles.rowVal}>{formatFieldValue(k, v)}</Text>
                </View>
              ))}
            </AppCard>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 8,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 11, fontWeight: '700', color: colors.textSecondary },
  chipTextActive: { color: '#FFFFFF' },
  exportRow: { flexDirection: 'row', gap: 10, marginBottom: spacing.md },
  rowItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingVertical: 4,
    gap: 12,
  },
  rowKey: { fontSize: 12, color: colors.textSecondary, fontWeight: '600' },
  rowVal: { fontSize: 13, color: colors.text, fontWeight: '700', flexShrink: 1, textAlign: 'right' },
});
