import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigation, useRoute } from '@react-navigation/native';
import { z } from 'zod';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FormInput } from '../../components/AppInput';
import { ImageLightboxModal, LightboxImageSource } from '../../components/ImageLightboxModal';
import { API_BASE_URL } from '../../config/apiConfig';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { customersApi, paymentsApi } from '../../services/endpoints';
import { loadTokens } from '../../services/tokenStorage';
import { useAppDispatch } from '../../store/store';
import { showToast } from '../../store/uiSlice';
import { CustomerDetail, PaymentMode, PaymentUpiInfo } from '../../types/models';
import { DEFAULT_BILL_MAX_BYTES, pickImageAsset, PickedImageAsset } from '../../utils/imagePicker';

const schema = z.object({
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  referenceId: z.string().trim().optional(),
  remarks: z.string().trim().optional(),
});

type FormValues = z.infer<typeof schema>;
const MODES: PaymentMode[] = ['CASH', 'UPI', 'BANK_TRANSFER', 'OTHER'];

export function CollectPaymentScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const dispatch = useAppDispatch();
  const insets = useSafeAreaInsets();

  const { customerId, customerName, outstandingAmount, price } = route.params as {
    customerId: string;
    customerName: string;
    outstandingAmount: number;
    price: number;
  };

  const [paymentMode, setPaymentMode] = useState<PaymentMode>('CASH');
  const [photo, setPhoto] = useState<PickedImageAsset | null>(null);
  const [customerDetail, setCustomerDetail] = useState<CustomerDetail | null>(null);
  const [loadingDue, setLoadingDue] = useState(true);
  const [upiInfo, setUpiInfo] = useState<PaymentUpiInfo | null>(null);
  const [loadingUpi, setLoadingUpi] = useState(true);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [expandedImage, setExpandedImage] = useState<LightboxImageSource | null>(null);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [pendingValues, setPendingValues] = useState<FormValues | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const idempotencyKey = useMemo(
    () => `pay_${customerId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    [customerId],
  );

  const {
    control,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema) as any,
    defaultValues: {
      amount: outstandingAmount > 0 ? outstandingAmount : price,
      referenceId: '',
      remarks: '',
    },
  });

  useEffect(() => {
    let mounted = true;
    customersApi
      .getById(customerId)
      .then((res) => {
        if (!mounted) return;
        const detail = res.data.data;
        setCustomerDetail(detail);
        const liveDue = detail.totalDue ?? detail.outstandingAmount;
        setValue('amount', liveDue > 0 ? liveDue : 0);
      })
      .catch(() => undefined)
      .finally(() => {
        if (mounted) setLoadingDue(false);
      });

    paymentsApi
      .getUpiInfo(customerId)
      .then((res) => {
        if (mounted) setUpiInfo(res.data.data);
      })
      .catch(() => undefined)
      .then(() => loadTokens())
      .then((t) => {
        if (mounted) setAuthToken(t?.accessToken ?? null);
      })
      .finally(() => {
        if (mounted) setLoadingUpi(false);
      });
    return () => {
      mounted = false;
    };
  }, [customerId, setValue]);

  const handlePickPhoto = async (source: 'camera' | 'gallery') => {
    try {
      const asset = await pickImageAsset(source, 'bill', {
        maxBytes: DEFAULT_BILL_MAX_BYTES,
        maxDimension: 1280,
        quality: 0.6,
      });
      if (asset) {
        setPhoto(asset);
      }
    } catch (err) {
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    }
  };

  const liveTotalDue = customerDetail
    ? (customerDetail.totalDue ?? customerDetail.outstandingAmount)
    : outstandingAmount;
  const canCollect = customerDetail
    ? (customerDetail.canCollect ?? liveTotalDue > 0)
    : liveTotalDue > 0;

  const onSubmit = (values: FormValues) => {
    if (!canCollect || liveTotalDue <= 0) {
      dispatch(
        showToast({
          message: `Customer is up to date. Next bill opens on ${customerDetail?.nextBillDate ?? '10th'}.`,
          type: 'info',
        }),
      );
      return;
    }
    if (Number(values.amount) > liveTotalDue + 0.001) {
      dispatch(
        showToast({
          message: `Amount (₹${values.amount}) cannot exceed total due (₹${liveTotalDue}).`,
          type: 'error',
        }),
      );
      return;
    }
    setPendingValues(values);
    setConfirmVisible(true);
  };

  const handleConfirm = async () => {
    if (!pendingValues) return;
    try {
      setSubmitting(true);
      await paymentsApi.record({
        customerId,
        amount: Number(pendingValues.amount),
        paymentMode,
        referenceId: pendingValues.referenceId || null,
        remarks: pendingValues.remarks || null,
        idempotencyKey,
        photo,
      });
      setConfirmVisible(false);
      dispatch(showToast({ message: 'Payment recorded successfully', type: 'success' }));
      navigation.goBack();
    } catch (err) {
      setConfirmVisible(false);
      dispatch(showToast({ message: extractErrorMessage(err), type: 'error' }));
    } finally {
      setSubmitting(false);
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
          <Text style={styles.title}>{customerName}</Text>
          <Text style={styles.subtitle}>
            Monthly Pack: ₹{customerDetail?.price ?? price} • Total Due: ₹{liveTotalDue}
          </Text>
          {loadingDue ? (
            <ActivityIndicator size="small" color={colors.primary} style={{ marginTop: 10 }} />
          ) : customerDetail?.dueMonths && customerDetail.dueMonths.length > 0 ? (
            <View style={styles.dueListBox}>
              <Text style={styles.dueListTitle}>
                Bill Breakdown ({customerDetail.dueMonths.length}{' '}
                {customerDetail.dueMonths.length === 1 ? 'month' : 'months'} due)
              </Text>
              {customerDetail.dueMonths.map((dm) => (
                <View key={dm.billId} style={styles.dueRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.dueMonthLabel}>
                      {dm.monthLabel} ({dm.windowLabel})
                    </Text>
                    <Text style={styles.dueMonthSub}>
                      Billed ₹{dm.billedAmount} • Paid ₹{dm.paidAmount}
                      {dm.isOverdue ? ' • OVERDUE' : ''}
                    </Text>
                  </View>
                  <Text style={styles.dueMonthValue}>₹{dm.dueAmount}</Text>
                </View>
              ))}
              <View style={styles.dueTotalRow}>
                <Text style={styles.dueTotalLabel}>Combined Total Due</Text>
                <Text style={styles.dueTotalValue}>₹{liveTotalDue}</Text>
              </View>
            </View>
          ) : !canCollect ? (
            <Text style={styles.upToDateText}>
              Customer is up to date! Next bill opens on {customerDetail?.nextBillDate ?? '10th'}.
            </Text>
          ) : null}
        </AppCard>

        <AppCard>
          <FormInput
            control={control}
            name="amount"
            label="Amount Collected (₹) — Partial payments allowed"
            keyboardType="numeric"
            error={errors.amount?.message}
          />

          <Text style={styles.label}>Payment Mode</Text>
          <View style={styles.modeGrid}>
            {MODES.map((m) => {
              const active = paymentMode === m;
              return (
                <TouchableOpacity
                  key={m}
                  onPress={() => setPaymentMode(m)}
                  style={[styles.modeChip, active && styles.modeActive]}>
                  <Text style={[styles.modeText, active && styles.modeTextActive]}>{m}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {paymentMode === 'UPI' ? (
            <View style={styles.upiBox}>
              <View style={styles.upiHeaderRow}>
                <Text style={styles.upiTitle}>Scan & Pay via UPI</Text>
                {upiInfo?.adminName ? (
                  <Text style={styles.upiPayee}>Payee: {upiInfo.adminName}</Text>
                ) : null}
              </View>

              {loadingUpi ? (
                <ActivityIndicator size="small" color={colors.primary} style={{ marginVertical: 12 }} />
              ) : upiInfo && (upiInfo.hasUpiQr || upiInfo.upiId) ? (
                <>
                  {upiInfo.hasUpiQr && upiInfo.adminId && authToken ? (
                    <TouchableOpacity
                      activeOpacity={0.85}
                      style={styles.upiQrTouchable}
                      onPress={() =>
                        setExpandedImage({
                          uri: `${API_BASE_URL}/auth/upi-qr/${upiInfo.adminId}?v=${upiInfo.updatedAt ? new Date(upiInfo.updatedAt).getTime() : 0}`,
                          headers: { Authorization: `Bearer ${authToken}` },
                          title: upiInfo.adminName ? `UPI QR — ${upiInfo.adminName}` : 'UPI Scanner QR',
                          subtitle: upiInfo.upiId ? `UPI ID: ${upiInfo.upiId}` : undefined,
                          whiteBackground: true,
                        })
                      }>
                      <View style={styles.upiQrFrame}>
                        {qrLoading ? (
                          <ActivityIndicator size="small" color={colors.primary} style={styles.qrLoader} />
                        ) : null}
                        <Image
                          source={{
                            uri: `${API_BASE_URL}/auth/upi-qr/${upiInfo.adminId}?v=${upiInfo.updatedAt ? new Date(upiInfo.updatedAt).getTime() : 0}`,
                            headers: { Authorization: `Bearer ${authToken}` },
                          }}
                          style={styles.upiQrImage}
                          resizeMode="contain"
                          onLoadStart={() => setQrLoading(true)}
                          onLoadEnd={() => setQrLoading(false)}
                        />
                      </View>
                      <Text style={styles.tapEnlargeHint}>Tap QR to enlarge</Text>
                    </TouchableOpacity>
                  ) : null}

                  {upiInfo.upiId ? (
                    <View style={styles.upiIdCard}>
                      <Text style={styles.upiIdLabel}>UPI ID (long-press to copy)</Text>
                      <Text selectable style={styles.upiIdValue}>
                        {upiInfo.upiId}
                      </Text>
                    </View>
                  ) : null}
                </>
              ) : (
                <Text style={styles.upiEmptyText}>
                  No UPI scanner or UPI ID uploaded by Admin yet. Admin can add it in More → Profile & Settings.
                </Text>
              )}
            </View>
          ) : null}

          <FormInput
            control={control}
            name="referenceId"
            label="Transaction / Reference ID (Optional)"
            placeholder="UPI Ref / Bank Ref"
          />
          <FormInput
            control={control}
            name="remarks"
            label="Remarks (Optional)"
            placeholder="Any notes..."
          />

          <Text style={styles.label}>Bill / Receipt Photo (Optional)</Text>
          <View style={styles.photoBtnRow}>
            <AppButton
              title="Take Photo"
              variant="outline"
              style={{ flex: 1 }}
              onPress={() => handlePickPhoto('camera')}
            />
            <AppButton
              title="Gallery"
              variant="outline"
              style={{ flex: 1 }}
              onPress={() => handlePickPhoto('gallery')}
            />
          </View>

          {photo ? (
            <View style={styles.previewWrap}>
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() =>
                  setExpandedImage({
                    uri: photo.uri,
                    title: 'Bill / Receipt Photo',
                  })
                }>
                <Image source={{ uri: photo.uri }} style={styles.previewImg} resizeMode="cover" />
                <Text style={styles.tapEnlargeHint}>
                  Tap photo to enlarge
                  {photo.sizeBytes
                    ? ` • ${Math.max(1, Math.round(photo.sizeBytes / 1024))} KB`
                    : ''}
                </Text>
              </TouchableOpacity>
              <AppButton
                title="Remove Photo"
                variant="danger"
                style={{ marginTop: 8, minHeight: 38, paddingVertical: 6 }}
                onPress={() => setPhoto(null)}
              />
            </View>
          ) : null}

          <View style={{ marginTop: spacing.md }}>
            <AppButton
              title={canCollect ? 'Review & Collect Payment' : 'Up to Date — Collection Disabled'}
              disabled={!canCollect}
              onPress={handleSubmit(onSubmit)}
            />
          </View>
        </AppCard>

        <ConfirmDialog
          visible={confirmVisible}
          title="Confirm Payment Collection"
          message={`Record ₹${pendingValues?.amount ?? 0} via ${paymentMode} for ${customerName}${photo ? ' (with bill photo)' : ''}?`}
          confirmLabel="Record Payment"
          loading={submitting}
          onCancel={() => setConfirmVisible(false)}
          onConfirm={handleConfirm}
        />

        <ImageLightboxModal
          image={expandedImage}
          onClose={() => setExpandedImage(null)}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  title: { fontSize: 18, fontWeight: '800', color: colors.text },
  subtitle: { fontSize: 13, color: colors.textSecondary, marginTop: 4 },
  dueListBox: {
    marginTop: 12,
    backgroundColor: colors.background,
    borderRadius: radius.md,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dueListTitle: { fontSize: 12, fontWeight: '700', color: colors.text, marginBottom: 6 },
  dueRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  dueMonthLabel: { fontSize: 12, fontWeight: '700', color: colors.text },
  dueMonthSub: { fontSize: 11, color: colors.textSecondary, marginTop: 1 },
  dueMonthValue: { fontSize: 13, fontWeight: '800', color: colors.danger, marginLeft: 8 },
  dueTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 8,
    marginTop: 4,
    borderTopWidth: 1.5,
    borderTopColor: colors.border,
  },
  dueTotalLabel: { fontSize: 13, fontWeight: '800', color: colors.text },
  dueTotalValue: { fontSize: 15, fontWeight: '800', color: colors.danger },
  upToDateText: { fontSize: 13, fontWeight: '700', color: colors.success, marginTop: 10 },
  label: { fontSize: 13, fontWeight: '600', color: colors.textSecondary, marginBottom: 8 },
  modeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md },
  modeChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  modeActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  modeText: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
  modeTextActive: { color: '#FFFFFF' },
  photoBtnRow: { flexDirection: 'row', gap: 10, marginBottom: spacing.sm },
  previewWrap: { marginTop: 8, marginBottom: 8 },
  previewImg: { width: '100%', height: 180, borderRadius: radius.md, backgroundColor: colors.border },
  upiBox: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  upiHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: spacing.sm,
  },
  upiTitle: { fontSize: 14, fontWeight: '800', color: colors.primaryDark },
  upiPayee: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
  upiQrFrame: {
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 10,
    marginVertical: 6,
    width: 220,
    height: 220,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrLoader: { position: 'absolute', zIndex: 1 },
  upiQrImage: { width: 196, height: 196 },
  upiIdCard: {
    marginTop: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  upiIdLabel: { fontSize: 11, fontWeight: '600', color: colors.textSecondary, marginBottom: 2 },
  upiIdValue: { fontSize: 15, fontWeight: '800', color: colors.text },
  upiQrTouchable: {
    alignItems: 'center',
    marginVertical: 4,
  },
  tapEnlargeHint: {
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '600',
    color: colors.primary,
    marginTop: 4,
  },
  upiEmptyText: { fontSize: 12, color: colors.textSecondary, lineHeight: 18 },
});
