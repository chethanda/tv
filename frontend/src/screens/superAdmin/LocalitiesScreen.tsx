import React, { useCallback, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Modal, Platform, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { EmptyView, ErrorView, LoadingView } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { localitiesApi } from '../../services/endpoints';
import { useAppDispatch } from '../../store/store';
import { showToast } from '../../store/uiSlice';
import { LocalitySummary } from '../../types/models';

export function LocalitiesScreen() {
  const dispatch = useAppDispatch();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<LocalitySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [modalVisible, setModalVisible] = useState(false);
  const [editTarget, setEditTarget] = useState<LocalitySummary | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const res = await localitiesApi.list();
      setItems(res.data.data);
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

  const handleSave = async () => {
    if (nameInput.trim().length < 2) return;
    try {
      setSaving(true);
      if (editTarget) {
        await localitiesApi.update(editTarget.id, { name: nameInput.trim() });
        dispatch(showToast({ message: 'Locality renamed successfully', type: 'success' }));
      } else {
        await localitiesApi.create({ name: nameInput.trim() });
        dispatch(showToast({ message: 'Locality created successfully', type: 'success' }));
      }
      setModalVisible(false);
      setEditTarget(null);
      setNameInput('');
      load();
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (loc: LocalitySummary) => {
    try {
      await localitiesApi.toggleStatus(loc.id, !loc.isActive);
      dispatch(showToast({ message: `Locality ${!loc.isActive ? 'activated' : 'deactivated'}`, type: 'success' }));
      load();
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    }
  };

  if (loading && items.length === 0) return <LoadingView message="Loading localities..." />;
  if (error && items.length === 0) return <ErrorView message={error} onRetry={load} />;

  return (
    <View style={styles.container}>
      <AppButton
        title="+ Add Locality"
        onPress={() => {
          setEditTarget(null);
          setNameInput('');
          setModalVisible(true);
        }}
        style={{ marginBottom: spacing.md }}
      />

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListEmptyComponent={<EmptyView title="No localities configured" />}
        renderItem={({ item }) => (
          <AppCard>
            <View style={styles.rowBetween}>
              <Text style={styles.name}>{item.name}</Text>
              <StatusBadge label={item.isActive ? 'ACTIVE' : 'INACTIVE'} />
            </View>
            <Text style={styles.meta}>Customers: {item.customerCount ?? 0}</Text>
            <Text style={styles.meta}>
              Assigned Admins: {item.assignedAdmins && item.assignedAdmins.length > 0 ? item.assignedAdmins.map((a) => a.name).join(', ') : 'Unassigned'}
            </Text>
            <View style={[styles.actions, { marginTop: 10 }]}>
              <AppButton
                title="Rename"
                variant="outline"
                style={styles.smallBtn}
                onPress={() => {
                  setEditTarget(item);
                  setNameInput(item.name);
                  setModalVisible(true);
                }}
              />
              <AppButton
                title={item.isActive ? 'Deactivate' : 'Activate'}
                variant={item.isActive ? 'danger' : 'secondary'}
                style={styles.smallBtn}
                onPress={() => handleToggle(item)}
              />
            </View>
          </AppCard>
        )}
      />

      <Modal visible={modalVisible} transparent animationType="fade" onRequestClose={() => setModalVisible(false)}>
        <KeyboardAvoidingView
          style={styles.backdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={styles.dialog}>
            <Text style={styles.modalTitle}>{editTarget ? 'Rename Locality' : 'Add Locality'}</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g., ARCH_ROAD"
              placeholderTextColor={colors.textMuted}
              value={nameInput}
              onChangeText={setNameInput}
              autoCapitalize="characters"
            />
            <View style={styles.actions}>
              <AppButton title="Cancel" variant="outline" style={{ flex: 1 }} onPress={() => setModalVisible(false)} />
              <AppButton title="Save" loading={saving} style={{ flex: 1 }} onPress={handleSave} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  name: { fontSize: 16, fontWeight: '800', color: colors.text, flex: 1 },
  meta: { fontSize: 12, color: colors.textSecondary, marginTop: 4 },
  actions: { flexDirection: 'row', gap: 10 },
  smallBtn: { flex: 1, minHeight: 38, paddingVertical: 6 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.5)', justifyContent: 'center', padding: spacing.lg },
  dialog: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg },
  modalTitle: { fontSize: 18, fontWeight: '800', color: colors.text, marginBottom: spacing.md },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, color: colors.text, marginBottom: spacing.md },
});
