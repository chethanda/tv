import React, { useCallback, useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { errorCodes, isErrorWithCode, pick, types } from '@react-native-documents/picker';
import RNFS from 'react-native-fs';
import dayjs from 'dayjs';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { StatusBadge } from '../../components/StatusBadge';
import { API_BASE_URL } from '../../config/apiConfig';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { adminsApi, importsApi, localitiesApi } from '../../services/endpoints';
import { loadTokens } from '../../services/tokenStorage';
import { useAppDispatch, useAppSelector } from '../../store/store';
import { showToast } from '../../store/uiSlice';
import { AdminItem, ImportMode, ImportPreviewResult, LocalitySummary } from '../../types/models';

export function ExcelUploadScreen() {
  const dispatch = useAppDispatch();
  const route = useRoute<any>();
  const insets = useSafeAreaInsets();
  const user = useAppSelector((s) => s.auth.user);
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  const [admins, setAdmins] = useState<AdminItem[]>([]);
  const [targetAdminId, setTargetAdminId] = useState<string>('');
  const [mode, setMode] = useState<ImportMode>('APPEND');
  const [scopeType, setScopeType] = useState<'ADMIN' | 'LOCALITY' | 'ALL'>('ADMIN');
  const [localities, setLocalities] = useState<LocalitySummary[]>([]);
  const [scopeLocalityId, setScopeLocalityId] = useState<string>('');
  const [pickedFile, setPickedFile] = useState<{ uri: string; name: string; type: string } | null>(null);
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [recentBatches, setRecentBatches] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(false);

  const loadContext = useCallback(async () => {
    try {
      const [aRes, lRes, bRes] = await Promise.all([
        isSuperAdmin ? adminsApi.list({ limit: 100 }) : Promise.resolve(null),
        localitiesApi.list({ isActive: 'true' }),
        importsApi.listBatches({ limit: 10 }),
      ]);

      if (isSuperAdmin && aRes) {
        const adminList = aRes.data.data;
        setAdmins(adminList);
        const paramAdminId = route.params?.targetAdminId;
        if (paramAdminId && adminList.some((a) => a.id === paramAdminId)) {
          setTargetAdminId(paramAdminId);
        } else if (!targetAdminId && adminList.length > 0) {
          setTargetAdminId(adminList[0].id);
        }
      } else if (user?.id) {
        setTargetAdminId(user.id);
      }

      setLocalities(lRes.data.data);
      setRecentBatches(bRes.data.data);

      if (!scopeLocalityId && lRes.data.data.length > 0) {
        setScopeLocalityId(lRes.data.data[0].id);
      }
    } catch {
      // handled gracefully on action
    }
  }, [isSuperAdmin, user?.id, route.params?.targetAdminId, targetAdminId, scopeLocalityId]);

  useFocusEffect(
    useCallback(() => {
      loadContext();
    }, [loadContext]),
  );

  useEffect(() => {
    if (route.params?.targetAdminId) {
      setTargetAdminId(route.params.targetAdminId);
      setPreview(null);
    }
  }, [route.params?.targetAdminId]);

  const selectedAdmin = isSuperAdmin
    ? admins.find((a) => a.id === targetAdminId)
    : user
      ? { id: user.id, name: user.name, phone: user.phone, email: user.email }
      : undefined;

  const pickExcelFile = async () => {
    try {
      const [res] = await pick({
        type: [types.xlsx],
      });
      setPickedFile({
        uri: res.uri,
        name: res.name ?? 'customers.xlsx',
        type: res.type ?? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      setPreview(null);
    } catch (err) {
      if (isErrorWithCode(err) && err.code === errorCodes.OPERATION_CANCELED) {
        return;
      }
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    }
  };

  const handlePreview = async () => {
    if (!targetAdminId) {
      dispatch(showToast({ message: 'Select which Admin you are uploading for', type: 'error' }));
      return;
    }
    if (!pickedFile) {
      dispatch(showToast({ message: 'Select an .xlsx file first', type: 'error' }));
      return;
    }
    try {
      setUploading(true);
      const res = await importsApi.preview(
        pickedFile,
        mode,
        mode === 'REPLACE' ? scopeType : 'ALL',
        targetAdminId,
        mode === 'REPLACE' && scopeType === 'LOCALITY' ? scopeLocalityId : undefined,
      );
      setPreview(res.data.data);
      dispatch(showToast({ message: 'Excel validated — review preview below', type: 'info' }));
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setUploading(false);
    }
  };

  const handleConfirm = async () => {
    if (!preview) return;
    try {
      setConfirming(true);
      await importsApi.confirm(preview.batchId);
      setConfirmDialog(false);
      dispatch(
        showToast({
          message: `Imported successfully for ${selectedAdmin?.name ?? 'Admin'}!`,
          type: 'success',
        }),
      );
      setPreview(null);
      setPickedFile(null);
      loadContext();
    } catch (err) {
      setConfirmDialog(false);
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setConfirming(false);
    }
  };

  const downloadFile = async (endpointPath: string, fileName: string) => {
    try {
      const tokens = await loadTokens();
      const dir = Platform.OS === 'android' ? RNFS.DownloadDirectoryPath : RNFS.DocumentDirectoryPath;
      const toFile = `${dir}/${fileName}`;
      const result = await RNFS.downloadFile({
        fromUrl: `${API_BASE_URL}${endpointPath}`,
        toFile,
        headers: tokens?.accessToken ? { Authorization: `Bearer ${tokens.accessToken}` } : {},
      }).promise;

      if (result.statusCode >= 200 && result.statusCode < 300) {
        dispatch(showToast({ message: `Downloaded to ${toFile}`, type: 'success' }));
      } else {
        throw new Error(`HTTP ${result.statusCode}`);
      }
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 24, 40) }}>
      <AppCard>
        <Text style={styles.sectionTitle}>
          {isSuperAdmin ? '1. Select Admin (Uploading Data For)' : '1. Uploading Data For Your Account'}
        </Text>
        {isSuperAdmin ? (
          admins.length === 0 ? (
            <Text style={styles.meta}>No admins found. Create an Admin first.</Text>
          ) : (
            <View style={styles.adminGrid}>
              {admins.map((a) => {
                const active = targetAdminId === a.id;
                return (
                  <TouchableOpacity
                    key={a.id}
                    onPress={() => {
                      setTargetAdminId(a.id);
                      setPreview(null);
                    }}
                    style={[styles.adminChip, active && styles.modeActive]}>
                    <Text style={[styles.modeText, active && styles.modeTextActive]}>
                      {active ? '✓ ' : ''}{a.name}
                    </Text>
                    <Text style={[styles.adminSub, active && { color: '#E0E7FF' }]}>
                      {a.phone || a.email || '-'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )
        ) : null}

        {selectedAdmin ? (
          <View style={styles.targetBanner}>
            <Text style={styles.targetBannerText}>
              Uploading for: {selectedAdmin.name} ({selectedAdmin.phone || selectedAdmin.email || '-'})
            </Text>
          </View>
        ) : null}
      </AppCard>

      <AppCard>
        <Text style={styles.sectionTitle}>2. Choose Upload Mode</Text>
        <View style={styles.rowGap}>
          <TouchableOpacity
            onPress={() => {
              setMode('APPEND');
              setPreview(null);
            }}
            style={[styles.modeBtn, mode === 'APPEND' && styles.modeActive]}>
            <Text style={[styles.modeText, mode === 'APPEND' && styles.modeTextActive]}>
              Add with Existing Data
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              setMode('REPLACE');
              setPreview(null);
            }}
            style={[styles.modeBtn, mode === 'REPLACE' && styles.modeActive]}>
            <Text style={[styles.modeText, mode === 'REPLACE' && styles.modeTextActive]}>
              Replace Existing Data
            </Text>
          </TouchableOpacity>
        </View>

        {mode === 'REPLACE' ? (
          <View style={{ marginTop: spacing.md }}>
            <Text style={styles.label}>Replacement Scope</Text>
            <View style={styles.rowGap}>
              <TouchableOpacity
                onPress={() => setScopeType('ADMIN')}
                style={[styles.chip, scopeType === 'ADMIN' && styles.chipActive]}>
                <Text style={[styles.chipText, scopeType === 'ADMIN' && styles.chipTextActive]}>
                  {isSuperAdmin ? "Selected Admin's Data" : 'All My Data'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setScopeType('LOCALITY')}
                style={[styles.chip, scopeType === 'LOCALITY' && styles.chipActive]}>
                <Text style={[styles.chipText, scopeType === 'LOCALITY' && styles.chipTextActive]}>
                  Specific Locality
                </Text>
              </TouchableOpacity>
            </View>
            {scopeType === 'LOCALITY' ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }}>
                {localities.map((l) => {
                  const active = scopeLocalityId === l.id;
                  return (
                    <TouchableOpacity
                      key={l.id}
                      onPress={() => setScopeLocalityId(l.id)}
                      style={[styles.chip, active && styles.chipActive]}>
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{l.name}</Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            ) : null}
          </View>
        ) : null}
      </AppCard>

      <AppCard>
        <Text style={styles.sectionTitle}>3. Excel File (.xlsx)</Text>
        <Text style={styles.meta}>
          Format: Sl_No, USER_NAME, PH_NUMBER, VC_NUMBER_1, VC_NUMBER_2, NETWORK_ID, PACK_NAME, LOCALITY, PRICE
        </Text>
        <Text style={[styles.meta, { fontWeight: '700', marginTop: 6 }]}>
          Selected File: {pickedFile ? pickedFile.name : 'No file selected'}
        </Text>
        <View style={[styles.rowGap, { marginTop: 12 }]}>
          <AppButton title="Choose .xlsx File" variant="outline" style={{ flex: 1 }} onPress={pickExcelFile} />
          <AppButton
            title="Download Template"
            variant="outline"
            style={{ flex: 1 }}
            onPress={() => downloadFile('/customer-imports/template', 'customer_import_template.xlsx')}
          />
        </View>
        <View style={{ marginTop: 12 }}>
          <AppButton title="Validate & Preview" loading={uploading} onPress={handlePreview} />
        </View>
      </AppCard>

      {preview ? (
        <AppCard>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionTitle}>Validation Summary</Text>
            <StatusBadge label={preview.canConfirm ? 'READY' : 'BLOCKED'} />
          </View>
          {preview.targetAdmin ? (
            <Text style={[styles.meta, { fontWeight: '700', color: colors.primary }]}>
              Uploading For: {preview.targetAdmin.name} ({preview.targetAdmin.phone || '-'})
            </Text>
          ) : null}
          <Text style={styles.meta}>Total Rows: {preview.counts.totalRows}</Text>
          <Text style={styles.meta}>Valid Rows: {preview.counts.validRows}</Text>
          <Text style={[styles.meta, { color: preview.counts.invalidRows > 0 ? colors.danger : colors.textSecondary }]}>
            Invalid Rows: {preview.counts.invalidRows} • Duplicate Conflicts: {preview.counts.duplicateRows}
          </Text>
          <Text style={styles.meta}>
            Insert: {preview.counts.toInsert} • Update: {preview.counts.toUpdate} • Archive: {preview.counts.toArchive}
          </Text>
          <Text style={styles.meta}>
            Localities in File: {[...preview.existingLocalities, ...preview.newLocalities].join(', ') || '-'}
          </Text>

          {preview.errors.length > 0 ? (
            <View style={{ marginTop: spacing.md }}>
              <AppButton
                title="Download Excel Error Report (.xlsx)"
                variant="danger"
                onPress={() =>
                  downloadFile(
                    `/customer-imports/${preview.batchId}/error-report`,
                    `error_report_${preview.batchId}.xlsx`,
                  )
                }
              />
              <Text style={[styles.sectionTitle, { marginTop: 12, color: colors.danger }]}>
                Validation Errors ({preview.errors.length})
              </Text>
              {preview.errors.slice(0, 30).map((e, i) => (
                <View key={i} style={styles.errorBox}>
                  <Text style={styles.errTitle}>
                    Row {e.excelRowNumber} [{e.column}] — {e.title}
                  </Text>
                  <Text style={styles.errMsg}>{e.message}</Text>
                  {e.invalidValue ? <Text style={styles.errMeta}>Value: {e.invalidValue}</Text> : null}
                  {e.existingCustomer ? (
                    <Text style={styles.errMeta}>Existing Customer: {e.existingCustomer}</Text>
                  ) : null}
                  <Text style={styles.errFix}>Fix: {e.suggestedCorrection}</Text>
                </View>
              ))}
            </View>
          ) : (
            <View style={{ marginTop: spacing.md }}>
              <AppButton
                title={mode === 'REPLACE' ? 'Confirm Safe Replacement' : 'Confirm & Add Customers'}
                variant="secondary"
                onPress={() => setConfirmDialog(true)}
              />
            </View>
          )}
        </AppCard>
      ) : null}

      {recentBatches.length > 0 ? (
        <AppCard>
          <Text style={styles.sectionTitle}>Recent Excel Uploads</Text>
          {recentBatches.map((b) => (
            <View key={b.id} style={styles.batchRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.batchTitle}>
                  {b.fileName} ({b.mode})
                </Text>
                <Text style={styles.meta}>
                  Admin: {b.targetAdmin?.name ?? 'Global'} • {dayjs(b.createdAt).format('DD MMM, hh:mm A')}
                </Text>
                <Text style={styles.meta}>
                  +{b.insertedCount} added • ~{b.updatedCount} updated • -{b.archivedCount} archived
                </Text>
              </View>
              <StatusBadge label={b.status} />
            </View>
          ))}
        </AppCard>
      ) : null}

      <ConfirmDialog
        visible={confirmDialog}
        title="Confirm Customer Import"
        message={`Upload for ${selectedAdmin?.name ?? 'Admin'} using ${mode} mode? (${preview?.counts.toInsert ?? 0} insert, ${preview?.counts.toUpdate ?? 0} update, ${preview?.counts.toArchive ?? 0} archive)`}
        confirmLabel="Execute Import"
        loading={confirming}
        onCancel={() => setConfirmDialog(false)}
        onConfirm={handleConfirm}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: colors.text, marginBottom: 8 },
  label: { fontSize: 13, fontWeight: '600', color: colors.textSecondary, marginBottom: 8 },
  rowGap: { flexDirection: 'row', gap: 10 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  adminGrid: { gap: 8 },
  adminChip: {
    padding: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  adminSub: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
  targetBanner: {
    marginTop: 10,
    padding: 10,
    borderRadius: radius.md,
    backgroundColor: colors.primaryLight,
  },
  targetBannerText: { fontSize: 13, fontWeight: '700', color: colors.primaryDark },
  modeBtn: {
    flex: 1,
    padding: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    backgroundColor: colors.surface,
  },
  modeActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  modeText: { fontSize: 13, fontWeight: '700', color: colors.textSecondary, textAlign: 'center' },
  modeTextActive: { color: '#FFFFFF' },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 8,
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
  chipTextActive: { color: '#FFFFFF' },
  meta: { fontSize: 12, color: colors.textSecondary, marginTop: 4 },
  errorBox: { backgroundColor: colors.dangerBg, padding: 10, borderRadius: 8, marginTop: 8 },
  errTitle: { fontSize: 13, fontWeight: '800', color: colors.danger },
  errMsg: { fontSize: 12, color: colors.text, marginTop: 2 },
  errMeta: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  errFix: { fontSize: 12, fontWeight: '600', color: colors.primaryDark, marginTop: 4 },
  batchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  batchTitle: { fontSize: 13, fontWeight: '700', color: colors.text },
});
