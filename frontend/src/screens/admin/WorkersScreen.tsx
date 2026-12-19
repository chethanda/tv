import React, { useCallback, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FormInput } from '../../components/AppInput';
import { EmptyView, ErrorView, LoadingView } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { localitiesApi, workersApi } from '../../services/endpoints';
import { useAppDispatch } from '../../store/store';
import { showToast } from '../../store/uiSlice';
import { LocalitySummary, WorkerItem } from '../../types/models';

const workerSchema = z.object({
  name: z.string().trim().min(2, 'Name is required'),
  email: z.string().trim().email('Enter a valid email').or(z.literal('')).optional(),
  phone: z.string().trim().regex(/^\d{10}$/, 'Phone number must be exactly 10 digits'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

type WorkerForm = z.infer<typeof workerSchema>;

export function WorkersScreen() {
  const navigation = useNavigation<any>();
  const dispatch = useAppDispatch();
  const insets = useSafeAreaInsets();
  const [workers, setWorkers] = useState<WorkerItem[]>([]);
  const [adminLocalities, setAdminLocalities] = useState<LocalitySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [createVisible, setCreateVisible] = useState(false);
  const [createLocalityIds, setCreateLocalityIds] = useState<string[]>([]);
  const [assignTarget, setAssignTarget] = useState<WorkerItem | null>(null);
  const [assignSelectedIds, setAssignSelectedIds] = useState<string[]>([]);
  const [removeTarget, setRemoveTarget] = useState<{
    worker: WorkerItem;
    locality: { id: string; name: string };
  } | null>(null);
  const [resetTarget, setResetTarget] = useState<WorkerItem | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const {
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<WorkerForm>({
    resolver: zodResolver(workerSchema),
    defaultValues: { name: '', email: '', phone: '', password: '' },
  });

  const load = useCallback(async () => {
    try {
      setError(null);
      const [workersRes, localitiesRes] = await Promise.all([
        workersApi.list({ limit: 50 }),
        localitiesApi.list({ isActive: 'true' }).catch(() => null),
      ]);
      setWorkers(workersRes.data.data);
      if (localitiesRes?.data?.data) {
        setAdminLocalities(localitiesRes.data.data);
      }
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

  const toggleId = (list: string[], id: string) =>
    list.includes(id) ? list.filter((item) => item !== id) : [...list, id];

  const onCreate = async (values: WorkerForm) => {
    try {
      setSaving(true);
      await workersApi.create({
        name: values.name,
        email: values.email?.trim() ? values.email.trim() : null,
        phone: values.phone,
        password: values.password,
        localityIds: createLocalityIds,
      });
      setCreateVisible(false);
      setCreateLocalityIds([]);
      reset();
      dispatch(showToast({ message: 'Worker created successfully', type: 'success' }));
      load();
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setSaving(false);
    }
  };

  const openAssignModal = (worker: WorkerItem) => {
    setAssignTarget(worker);
    setAssignSelectedIds((worker.localities ?? []).map((l) => l.id));
  };

  const onSaveLocalities = async () => {
    if (!assignTarget) return;
    try {
      setSaving(true);
      await workersApi.assignLocalities(assignTarget.id, assignSelectedIds);
      setAssignTarget(null);
      dispatch(showToast({ message: 'Worker localities updated', type: 'success' }));
      load();
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setSaving(false);
    }
  };

  const onConfirmRemoveLocality = async () => {
    if (!removeTarget) return;
    try {
      setSaving(true);
      await workersApi.removeLocality(removeTarget.worker.id, removeTarget.locality.id);
      setRemoveTarget(null);
      dispatch(showToast({ message: 'Assigned locality removed', type: 'success' }));
      load();
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setSaving(false);
    }
  };

  const onToggleStatus = async (w: WorkerItem) => {
    try {
      await workersApi.toggleStatus(w.id, !w.isActive);
      dispatch(showToast({ message: `Worker ${!w.isActive ? 'activated' : 'deactivated'}`, type: 'success' }));
      load();
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    }
  };

  const onResetPassword = async () => {
    if (!resetTarget || newPassword.length < 8) return;
    try {
      setSaving(true);
      await workersApi.resetPassword(resetTarget.id, newPassword);
      setResetTarget(null);
      setNewPassword('');
      dispatch(showToast({ message: 'Worker password reset successfully', type: 'success' }));
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setSaving(false);
    }
  };

  if (loading && workers.length === 0) return <LoadingView message="Loading workers..." />;
  if (error && workers.length === 0) return <ErrorView message={error} onRetry={load} />;

  return (
    <View style={styles.container}>
      <View style={[styles.actions, { marginBottom: spacing.md }]}>
        <AppButton title="+ Create Worker" onPress={() => setCreateVisible(true)} style={{ flex: 1 }} />
        <AppButton
          title="Handovers"
          variant="outline"
          onPress={() => navigation.navigate('Handovers')}
          style={{ flex: 1 }}
        />
      </View>

      <FlatList
        data={workers}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ paddingBottom: 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListEmptyComponent={<EmptyView title="No workers added yet" />}
        renderItem={({ item }) => (
          <AppCard>
            <View style={styles.rowBetween}>
              <Text style={styles.name}>{item.name}</Text>
              <StatusBadge label={item.isActive ? 'ACTIVE' : 'INACTIVE'} />
            </View>
            <Text style={styles.meta}>Phone: {item.phone || '-'}{item.email ? ` • ${item.email}` : ''}</Text>
            <Text style={styles.stats}>
              This Month: ₹{item.monthlyCollected} ({item.monthlyPaymentsCount} payments)
            </Text>

            <View style={styles.localitiesSection}>
              <Text style={styles.localitiesLabel}>Assigned Localities:</Text>
              {(item.localities ?? []).length === 0 ? (
                <Text style={styles.noLocalitiesText}>
                  No localities assigned yet. Tap "Assign Localities" below.
                </Text>
              ) : (
                <View style={styles.chipWrap}>
                  {(item.localities ?? []).map((loc) => (
                    <View key={loc.id} style={styles.assignedChip}>
                      <Text style={styles.assignedChipText}>{loc.name}</Text>
                      <TouchableOpacity
                        accessibilityLabel={`Remove ${loc.name} from ${item.name}`}
                        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                        onPress={() => setRemoveTarget({ worker: item, locality: loc })}
                        style={styles.chipRemoveBtn}>
                        <Text style={styles.chipRemoveText}>×</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}
            </View>

            <View style={[styles.actions, { marginTop: 10 }]}>
              <AppButton
                title="Assign Localities"
                variant="outline"
                style={styles.smallBtn}
                onPress={() => openAssignModal(item)}
              />
              <AppButton
                title="Reset Password"
                variant="outline"
                style={styles.smallBtn}
                onPress={() => { setResetTarget(item); setNewPassword(''); }}
              />
            </View>
            <View style={[styles.actions, { marginTop: 8 }]}>
              <AppButton
                title={item.isActive ? 'Deactivate' : 'Activate'}
                variant={item.isActive ? 'danger' : 'secondary'}
                style={styles.smallBtn}
                onPress={() => onToggleStatus(item)}
              />
            </View>
          </AppCard>
        )}
      />

      <Modal visible={createVisible} animationType="slide" onRequestClose={() => setCreateVisible(false)}>
        <View style={styles.modalRoot}>
          <View style={[styles.modalHeader, { paddingTop: Math.max(insets.top, 16) + 12 }]}>
            <Text style={styles.modalHeaderTitle}>Create Field Worker</Text>
          </View>
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
            <ScrollView
              style={styles.modalBody}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 16 }}>
              <FormInput control={control} name="name" label="Worker Name" error={errors.name?.message} />
              <FormInput
                control={control}
                name="email"
                label="Email (Optional)"
                placeholder="Optional email address"
                keyboardType="email-address"
                autoCapitalize="none"
                error={errors.email?.message}
              />
              <FormInput
                control={control}
                name="phone"
                label="Phone Number (10 digits)"
                placeholder="Enter 10-digit phone number"
                keyboardType="number-pad"
                digitsOnly
                maxLength={10}
                error={errors.phone?.message}
              />
              <FormInput
                control={control}
                name="password"
                label="Initial Password"
                showPasswordToggle
                error={errors.password?.message}
              />

              <Text style={styles.localitiesLabel}>Assign Localities (Optional)</Text>
              {adminLocalities.length === 0 ? (
                <Text style={styles.noLocalitiesText}>No localities available yet.</Text>
              ) : (
                <View style={[styles.chipWrap, { marginBottom: spacing.sm }]}>
                  {adminLocalities.map((loc) => {
                    const selected = createLocalityIds.includes(loc.id);
                    return (
                      <TouchableOpacity
                        key={loc.id}
                        activeOpacity={0.8}
                        onPress={() => setCreateLocalityIds((prev) => toggleId(prev, loc.id))}
                        style={[styles.selectChip, selected && styles.selectChipActive]}>
                        <Text style={[styles.selectChipText, selected && styles.selectChipTextActive]}>
                          {loc.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              <View style={[styles.actions, { marginTop: spacing.md }]}>
                <AppButton
                  title="Cancel"
                  variant="outline"
                  style={{ flex: 1 }}
                  onPress={() => {
                    setCreateVisible(false);
                    setCreateLocalityIds([]);
                  }}
                />
                <AppButton title="Create Worker" loading={saving} style={{ flex: 1 }} onPress={handleSubmit(onCreate)} />
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      <Modal visible={Boolean(assignTarget)} transparent animationType="fade" onRequestClose={() => setAssignTarget(null)}>
        <View style={styles.backdrop}>
          <View style={styles.dialog}>
            <Text style={styles.modalTitle}>Assign Localities: {assignTarget?.name}</Text>
            <Text style={styles.modalSubtitle}>
              Tap to assign or unassign localities ({assignSelectedIds.length} selected)
            </Text>

            {adminLocalities.length === 0 ? (
              <Text style={styles.noLocalitiesText}>
                You do not have any active localities assigned yet.
              </Text>
            ) : (
              <>
                <View style={styles.quickActionRow}>
                  <TouchableOpacity
                    onPress={() => setAssignSelectedIds(adminLocalities.map((l) => l.id))}
                    style={styles.quickLinkBtn}>
                    <Text style={styles.quickLinkText}>Select All</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setAssignSelectedIds([])}
                    style={styles.quickLinkBtn}>
                    <Text style={[styles.quickLinkText, { color: colors.danger }]}>Remove All</Text>
                  </TouchableOpacity>
                </View>
                <ScrollView style={{ maxHeight: 240 }} contentContainerStyle={styles.chipWrap}>
                  {adminLocalities.map((loc) => {
                    const selected = assignSelectedIds.includes(loc.id);
                    return (
                      <TouchableOpacity
                        key={loc.id}
                        activeOpacity={0.8}
                        onPress={() => setAssignSelectedIds((prev) => toggleId(prev, loc.id))}
                        style={[styles.selectChip, selected && styles.selectChipActive]}>
                        <Text style={[styles.selectChipText, selected && styles.selectChipTextActive]}>
                          {loc.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </>
            )}

            <View style={[styles.actions, { marginTop: spacing.md }]}>
              <AppButton title="Cancel" variant="outline" style={{ flex: 1 }} onPress={() => setAssignTarget(null)} disabled={saving} />
              <AppButton title="Save" loading={saving} style={{ flex: 1 }} onPress={onSaveLocalities} />
            </View>
          </View>
        </View>
      </Modal>

      <ConfirmDialog
        visible={Boolean(removeTarget)}
        title="Remove Assigned Locality"
        message={`Remove locality "${removeTarget?.locality.name ?? ''}" from ${removeTarget?.worker.name ?? ''}? They will no longer see customers or collect payments in this locality until reassigned.`}
        confirmLabel="Remove"
        danger
        loading={saving}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={onConfirmRemoveLocality}
      />

      <Modal visible={Boolean(resetTarget)} transparent animationType="fade" onRequestClose={() => setResetTarget(null)}>
        <KeyboardAvoidingView
          style={styles.backdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={styles.dialog}>
            <Text style={styles.modalTitle}>Reset Password: {resetTarget?.name}</Text>
            <TextInput
              style={styles.input}
              placeholder="New password (min 8 characters)"
              placeholderTextColor={colors.textMuted}
              secureTextEntry
              value={newPassword}
              onChangeText={setNewPassword}
            />
            <View style={styles.actions}>
              <AppButton title="Cancel" variant="outline" style={{ flex: 1 }} onPress={() => setResetTarget(null)} />
              <AppButton title="Reset" loading={saving} disabled={newPassword.length < 8} style={{ flex: 1 }} onPress={onResetPassword} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  name: { fontSize: 16, fontWeight: '800', color: colors.text, flex: 1 },
  meta: { fontSize: 12, color: colors.textSecondary, marginTop: 4 },
  stats: { fontSize: 13, fontWeight: '700', color: colors.success, marginTop: 6 },
  actions: { flexDirection: 'row', gap: 10 },
  smallBtn: { flex: 1, minHeight: 38, paddingVertical: 6 },
  modalRoot: { flex: 1, backgroundColor: colors.background },
  modalHeader: {
    backgroundColor: colors.primaryDark,
    paddingHorizontal: spacing.lg,
    paddingBottom: 14,
  },
  modalHeaderTitle: { fontSize: 18, fontWeight: '800', color: '#FFFFFF' },
  modalBody: { flex: 1, padding: spacing.lg },
  modalTitle: { fontSize: 18, fontWeight: '800', color: colors.text, marginBottom: spacing.md },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.5)', justifyContent: 'center', padding: spacing.lg },
  dialog: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, color: colors.text, marginBottom: spacing.md },
  localitiesSection: { marginTop: 8 },
  localitiesLabel: { fontSize: 12, fontWeight: '700', color: colors.textSecondary, marginBottom: 6 },
  noLocalitiesText: { fontSize: 12, color: colors.textMuted, fontStyle: 'italic', marginBottom: 4 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  assignedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primaryLight,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: colors.primary,
    paddingLeft: 10,
    paddingRight: 6,
    paddingVertical: 4,
    gap: 6,
  },
  assignedChipText: { fontSize: 12, fontWeight: '700', color: colors.primary },
  chipRemoveBtn: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipRemoveText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800', lineHeight: 14 },
  selectChip: {
    borderRadius: 99,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  selectChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  selectChipText: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
  selectChipTextActive: { color: '#FFFFFF' },
  modalSubtitle: { fontSize: 13, color: colors.textSecondary, marginBottom: spacing.sm },
  quickActionRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: spacing.sm },
  quickLinkBtn: { paddingVertical: 4 },
  quickLinkText: { fontSize: 12, fontWeight: '700', color: colors.primary },
});
