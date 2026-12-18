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
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { FormInput } from '../../components/AppInput';
import { EmptyView, ErrorView, LoadingView } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { colors, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { adminsApi } from '../../services/endpoints';
import { useAppDispatch } from '../../store/store';
import { showToast } from '../../store/uiSlice';
import { AdminItem } from '../../types/models';

const createSchema = z.object({
  name: z.string().trim().min(2, 'Name is required'),
  email: z.string().trim().email('Enter a valid email').or(z.literal('')).optional(),
  phone: z.string().trim().regex(/^\d{10}$/, 'Phone number must be exactly 10 digits'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

type CreateForm = z.infer<typeof createSchema>;

export function AdminsScreen() {
  const dispatch = useAppDispatch();
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const [admins, setAdmins] = useState<AdminItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [createModal, setCreateModal] = useState(false);
  const [saving, setSaving] = useState(false);

  const {
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CreateForm>({
    resolver: zodResolver(createSchema),
    defaultValues: { name: '', email: '', phone: '', password: '' },
  });

  const load = useCallback(async () => {
    try {
      setError(null);
      const res = await adminsApi.list({ limit: 50 });
      setAdmins(res.data.data);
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

  const onCreate = async (values: CreateForm) => {
    try {
      setSaving(true);
      await adminsApi.create({
        name: values.name,
        email: values.email?.trim() ? values.email.trim() : null,
        phone: values.phone,
        password: values.password,
        localityIds: [],
      });
      setCreateModal(false);
      reset();
      dispatch(
        showToast({
          message: 'Admin created. Upload an Excel sheet to populate their customer data.',
          type: 'success',
        }),
      );
      load();
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setSaving(false);
    }
  };

  const onToggleActive = async (admin: AdminItem) => {
    try {
      await adminsApi.toggleStatus(admin.id, !admin.isActive);
      dispatch(
        showToast({
          message: `Admin ${!admin.isActive ? 'activated' : 'deactivated'}`,
          type: 'success',
        }),
      );
      load();
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    }
  };

  if (loading && admins.length === 0) return <LoadingView message="Loading admins..." />;
  if (error && admins.length === 0) return <ErrorView message={error} onRetry={load} />;

  return (
    <View style={styles.container}>
      <AppButton
        title="+ Create New Admin"
        onPress={() => setCreateModal(true)}
        style={{ marginBottom: spacing.md }}
      />

      <FlatList
        data={admins}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ paddingBottom: 24 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
          />
        }
        ListEmptyComponent={<EmptyView title="No admins created" />}
        renderItem={({ item }) => (
          <AppCard>
            <View style={styles.rowBetween}>
              <Text style={styles.name}>{item.name}</Text>
              <StatusBadge label={item.isActive ? 'ACTIVE' : 'INACTIVE'} />
            </View>
            <Text style={styles.meta}>
              Phone: {item.phone || '-'}{item.email ? ` • ${item.email}` : ''}
            </Text>
            <Text style={styles.meta}>Workers: {item.workerCount}</Text>
            <Text style={styles.meta}>
              Localities (from Excel):{' '}
              {item.localities.length > 0
                ? item.localities.map((l) => l.name).join(', ')
                : 'No Excel uploaded yet'}
            </Text>
            <View style={[styles.actions, { marginTop: 10 }]}>
              <AppButton
                title="Upload Excel"
                variant="outline"
                style={styles.smallBtn}
                onPress={() => navigation.navigate('ExcelUpload', { targetAdminId: item.id })}
              />
              <AppButton
                title={item.isActive ? 'Deactivate' : 'Activate'}
                variant={item.isActive ? 'danger' : 'secondary'}
                style={styles.smallBtn}
                onPress={() => onToggleActive(item)}
              />
            </View>
          </AppCard>
        )}
      />

      <Modal visible={createModal} animationType="slide" onRequestClose={() => setCreateModal(false)}>
        <View style={styles.modalRoot}>
          <View style={[styles.modalHeader, { paddingTop: Math.max(insets.top, 16) + 12 }]}>
            <Text style={styles.modalHeaderTitle}>Create Area Admin</Text>
          </View>
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
            <ScrollView
              style={styles.modalBody}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 16 }}>
              <Text style={styles.helper}>
                Create the Admin account, then upload an Excel customer sheet for this Admin in Excel Upload.
              </Text>
              <FormInput control={control} name="name" label="Full Name" error={errors.name?.message} />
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
                label="Phone Number (10-digit Login ID)"
                placeholder="Enter 10-digit phone number"
                keyboardType="number-pad"
                digitsOnly
                maxLength={10}
                error={errors.phone?.message}
              />
              <FormInput
                control={control}
                name="password"
                label="Password"
                showPasswordToggle
                error={errors.password?.message}
              />

              <View style={[styles.actions, { marginTop: spacing.md }]}>
                <AppButton
                  title="Cancel"
                  variant="outline"
                  style={{ flex: 1 }}
                  onPress={() => setCreateModal(false)}
                />
                <AppButton
                  title="Create Admin"
                  loading={saving}
                  style={{ flex: 1 }}
                  onPress={handleSubmit(onCreate)}
                />
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  name: { fontSize: 16, fontWeight: '800', color: colors.text, flex: 1 },
  meta: { fontSize: 12, color: colors.textSecondary, marginTop: 4 },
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
  helper: { fontSize: 13, color: colors.textSecondary, marginBottom: spacing.md },
});
