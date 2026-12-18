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
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { FormInput } from '../../components/AppInput';
import { EmptyView, ErrorView, LoadingView } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { workersApi } from '../../services/endpoints';
import { useAppDispatch } from '../../store/store';
import { showToast } from '../../store/uiSlice';
import { WorkerItem } from '../../types/models';

const workerSchema = z.object({
  name: z.string().trim().min(2, 'Name is required'),
  email: z.string().trim().email('Enter a valid email').or(z.literal('')).optional(),
  phone: z.string().trim().regex(/^\d{10}$/, 'Phone number must be exactly 10 digits'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

type WorkerForm = z.infer<typeof workerSchema>;

export function WorkersScreen() {
  const dispatch = useAppDispatch();
  const insets = useSafeAreaInsets();
  const [workers, setWorkers] = useState<WorkerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [createVisible, setCreateVisible] = useState(false);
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
      const res = await workersApi.list({ limit: 50 });
      setWorkers(res.data.data);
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

  const onCreate = async (values: WorkerForm) => {
    try {
      setSaving(true);
      await workersApi.create({
        name: values.name,
        email: values.email?.trim() ? values.email.trim() : null,
        phone: values.phone,
        password: values.password,
      });
      setCreateVisible(false);
      reset();
      dispatch(showToast({ message: 'Worker created successfully', type: 'success' }));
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
      <AppButton title="+ Create Worker" onPress={() => setCreateVisible(true)} style={{ marginBottom: spacing.md }} />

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
            <View style={[styles.actions, { marginTop: 10 }]}>
              <AppButton
                title="Reset Password"
                variant="outline"
                style={styles.smallBtn}
                onPress={() => { setResetTarget(item); setNewPassword(''); }}
              />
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
              <View style={[styles.actions, { marginTop: spacing.md }]}>
                <AppButton title="Cancel" variant="outline" style={{ flex: 1 }} onPress={() => setCreateVisible(false)} />
                <AppButton title="Create Worker" loading={saving} style={{ flex: 1 }} onPress={handleSubmit(onCreate)} />
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </View>
      </Modal>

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
});
