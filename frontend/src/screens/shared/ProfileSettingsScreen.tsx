import React, { useEffect, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigation } from '@react-navigation/native';
import { z } from 'zod';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { FormInput } from '../../components/AppInput';
import { ImageLightboxModal, LightboxImageSource } from '../../components/ImageLightboxModal';
import { StatusBadge } from '../../components/StatusBadge';
import { API_BASE_URL } from '../../config/apiConfig';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { authApi } from '../../services/endpoints';
import { loadTokens } from '../../services/tokenStorage';
import { logout, setUserProfile } from '../../store/authSlice';
import { useAppDispatch, useAppSelector } from '../../store/store';
import { showToast } from '../../store/uiSlice';
import { pickImageAsset, PickedImageAsset } from '../../utils/imagePicker';

const pwSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
});

type PwForm = z.infer<typeof pwSchema>;

export function ProfileSettingsScreen() {
  const dispatch = useAppDispatch();
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const user = useAppSelector((s) => s.auth.user);
  const [savingPw, setSavingPw] = useState(false);

  const canManageUpi = user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN';
  const [upiIdInput, setUpiIdInput] = useState(user?.upiId ?? '');
  const [upiIdError, setUpiIdError] = useState<string | null>(null);
  const [pickedQr, setPickedQr] = useState<PickedImageAsset | null>(null);
  const [removeQr, setRemoveQr] = useState(false);
  const [savingUpi, setSavingUpi] = useState(false);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [qrVersion, setQrVersion] = useState(Date.now());
  const [expandedImage, setExpandedImage] = useState<LightboxImageSource | null>(null);

  useEffect(() => {
    setUpiIdInput(user?.upiId ?? '');
  }, [user?.upiId]);

  useEffect(() => {
    if (canManageUpi) {
      loadTokens().then((t) => setAuthToken(t?.accessToken ?? null));
    }
  }, [canManageUpi]);

  const handlePickQr = async (source: 'camera' | 'gallery') => {
    try {
      const asset = await pickImageAsset(source, 'upi_qr');
      if (asset) {
        setPickedQr(asset);
        setRemoveQr(false);
      }
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    }
  };

  const handleSaveUpi = async () => {
    const trimmed = upiIdInput.trim();
    if (trimmed && !/^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z0-9.\-_]{2,}$/.test(trimmed)) {
      setUpiIdError('Enter a valid UPI ID (e.g. name@bank)');
      return;
    }
    setUpiIdError(null);
    try {
      setSavingUpi(true);
      const res = await authApi.updateUpiSettings({
        upiId: trimmed || null,
        removeQr,
        qrImage: pickedQr,
      });
      const freshTokens = await loadTokens();
      if (freshTokens?.accessToken) {
        setAuthToken(freshTokens.accessToken);
      }
      dispatch(setUserProfile(res.data.data));
      setPickedQr(null);
      setRemoveQr(false);
      setQrVersion(Date.now());
      dispatch(showToast({ message: 'UPI payment details updated', type: 'success' }));
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setSavingUpi(false);
    }
  };

  const {
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<PwForm>({
    resolver: zodResolver(pwSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });

  const onChangePassword = async (values: PwForm) => {
    try {
      setSavingPw(true);
      await authApi.changePassword(values.currentPassword, values.newPassword);
      reset();
      dispatch(showToast({ message: 'Password updated successfully', type: 'success' }));
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setSavingPw(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        style={styles.container}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 24, 48) }}>
      <AppCard>
        <View style={styles.rowBetween}>
          <Text style={styles.name}>{user?.name}</Text>
          <StatusBadge label={user?.role ?? ''} />
        </View>
        <Text style={styles.meta}>Phone: {user?.phone || '-'}</Text>
        {user?.email ? <Text style={styles.meta}>Email: {user.email}</Text> : null}
        {user?.parentAdmin ? (
          <Text style={styles.meta}>Parent Admin: {user.parentAdmin.name}</Text>
        ) : null}
        {user?.localities && user.localities.length > 0 ? (
          <Text style={styles.meta}>
            Assigned Localities: {user.localities.map((l) => l.name).join(', ')}
          </Text>
        ) : null}
      </AppCard>

      {canManageUpi ? (
        <AppCard>
          <Text style={styles.sectionTitle}>UPI Payment Settings</Text>
          <Text style={styles.helperText}>
            Upload your UPI QR scanner and UPI ID. It appears automatically during payment collection when UPI is selected.
          </Text>

          <Text style={styles.fieldLabel}>UPI ID</Text>
          <TextInput
            value={upiIdInput}
            onChangeText={(text) => {
              setUpiIdInput(text);
              if (upiIdError) setUpiIdError(null);
            }}
            placeholder="e.g. cabletv@okaxis"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={[styles.textInput, upiIdError ? styles.textInputError : null]}
          />
          {upiIdError ? <Text style={styles.errorText}>{upiIdError}</Text> : null}

          <Text style={[styles.fieldLabel, { marginTop: spacing.md }]}>UPI Scanner QR Image</Text>
          {pickedQr ? (
            <TouchableOpacity
              activeOpacity={0.85}
              style={styles.qrPreviewBox}
              onPress={() =>
                setExpandedImage({
                  uri: pickedQr.uri,
                  title: 'UPI Scanner QR',
                  subtitle: upiIdInput.trim() ? `UPI ID: ${upiIdInput.trim()}` : undefined,
                  whiteBackground: true,
                })
              }>
              <Image source={{ uri: pickedQr.uri }} style={styles.qrPreviewImg} resizeMode="contain" />
              <Text style={styles.tapEnlargeHint}>Tap QR to enlarge</Text>
            </TouchableOpacity>
          ) : user?.hasUpiQr && !removeQr && authToken ? (
            <TouchableOpacity
              activeOpacity={0.85}
              style={styles.qrPreviewBox}
              onPress={() =>
                setExpandedImage({
                  uri: `${API_BASE_URL}/auth/upi-qr/${user.id}?v=${qrVersion}`,
                  headers: { Authorization: `Bearer ${authToken}` },
                  title: 'UPI Scanner QR',
                  subtitle: (upiIdInput.trim() || user.upiId) ? `UPI ID: ${upiIdInput.trim() || user.upiId}` : undefined,
                  whiteBackground: true,
                })
              }>
              <Image
                source={{
                  uri: `${API_BASE_URL}/auth/upi-qr/${user.id}?v=${qrVersion}`,
                  headers: { Authorization: `Bearer ${authToken}` },
                }}
                style={styles.qrPreviewImg}
                resizeMode="contain"
              />
              <Text style={styles.tapEnlargeHint}>Tap QR to enlarge</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.qrEmptyBox}>
              <Text style={styles.qrEmptyText}>No UPI scanner QR uploaded yet</Text>
            </View>
          )}

          <View style={styles.qrBtnRow}>
            <AppButton
              title="Gallery QR"
              variant="outline"
              style={{ flex: 1 }}
              onPress={() => handlePickQr('gallery')}
            />
            <AppButton
              title="Camera QR"
              variant="outline"
              style={{ flex: 1 }}
              onPress={() => handlePickQr('camera')}
            />
          </View>

          {pickedQr || (user?.hasUpiQr && !removeQr) ? (
            <AppButton
              title="Remove Scanner QR"
              variant="danger"
              style={{ marginBottom: spacing.sm, minHeight: 38, paddingVertical: 6 }}
              onPress={() => {
                setPickedQr(null);
                setRemoveQr(true);
              }}
            />
          ) : null}

          <AppButton
            title="Save UPI Details"
            loading={savingUpi}
            onPress={handleSaveUpi}
          />
        </AppCard>
      ) : null}

      {user?.role === 'SUPER_ADMIN' ? (
        <AppCard>
          <Text style={styles.sectionTitle}>System Governance</Text>
          <AppButton
            title="View System Audit Logs"
            variant="outline"
            onPress={() => navigation.navigate('AuditLogs')}
          />
        </AppCard>
      ) : null}

      <AppCard>
        <Text style={styles.sectionTitle}>Change Password</Text>
        <FormInput
          control={control}
          name="currentPassword"
          label="Current Password"
          showPasswordToggle
          error={errors.currentPassword?.message}
        />
        <FormInput
          control={control}
          name="newPassword"
          label="New Password"
          showPasswordToggle
          error={errors.newPassword?.message}
        />
        <AppButton
          title="Update Password"
          loading={savingPw}
          onPress={handleSubmit(onChangePassword)}
        />
      </AppCard>

      <AppButton title="Sign Out" variant="danger" onPress={() => dispatch(logout())} />
      <ImageLightboxModal image={expandedImage} onClose={() => setExpandedImage(null)} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  name: { fontSize: 18, fontWeight: '800', color: colors.text, flex: 1 },
  meta: { fontSize: 13, color: colors.textSecondary, marginTop: 6 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 12 },
  helperText: { fontSize: 12, color: colors.textSecondary, marginBottom: 12, lineHeight: 17 },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 },
  textInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  textInputError: { borderColor: colors.danger },
  errorText: { fontSize: 12, color: colors.danger, marginTop: 4 },
  qrPreviewBox: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: spacing.sm,
  },
  qrPreviewImg: { width: 190, height: 190 },
  tapEnlargeHint: { fontSize: 11, fontWeight: '600', color: colors.primary, marginTop: 6 },
  qrEmptyBox: {
    paddingVertical: 18,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  qrEmptyText: { fontSize: 12, color: colors.textMuted },
  qrBtnRow: { flexDirection: 'row', gap: 10, marginBottom: spacing.sm },
});
