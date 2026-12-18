import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigation, useRoute } from '@react-navigation/native';
import { z } from 'zod';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { FormInput } from '../../components/AppInput';
import { colors, radius, spacing } from '../../config/theme';
import { extractErrorMessage } from '../../services/apiClient';
import { customersApi, localitiesApi } from '../../services/endpoints';
import { useAppDispatch } from '../../store/store';
import { showToast } from '../../store/uiSlice';
import { CustomerDetail, CustomerStatus, LocalitySummary } from '../../types/models';

const schema = z.object({
  userName: z.string().trim().min(1, 'Customer name is required'),
  phNumber: z.string().trim().regex(/^\d{10}$/, 'Phone number must be exactly 10 digits'),
  vcNumber1: z.string().trim().optional(),
  vcNumber2: z.string().trim().optional(),
  networkId: z.string().trim().optional(),
  packName: z.string().trim().optional(),
  price: z.coerce.number().min(0, 'Price must be non-negative'),
});

type FormValues = z.infer<typeof schema>;
const STATUSES: CustomerStatus[] = ['ACTIVE', 'INACTIVE', 'DISCONNECTED'];

export function CustomerEditScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const dispatch = useAppDispatch();
  const insets = useSafeAreaInsets();

  const isCreate = route.params?.mode === 'create';
  const customer: CustomerDetail | undefined = route.params?.customer;

  const [localities, setLocalities] = useState<LocalitySummary[]>([]);
  const [selectedLocalityId, setSelectedLocalityId] = useState(customer?.localityId ?? '');
  const [status, setStatus] = useState<CustomerStatus>(customer?.status ?? 'ACTIVE');
  const [submitting, setSubmitting] = useState(false);

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema) as any,
    defaultValues: {
      userName: customer?.userName ?? '',
      phNumber: customer?.phNumber ?? '',
      vcNumber1: customer?.vcNumber1 ?? '',
      vcNumber2: customer?.vcNumber2 ?? '',
      networkId: customer?.networkId ?? '',
      packName: customer?.packName ?? '',
      price: customer?.price ?? 0,
    },
  });

  useEffect(() => {
    localitiesApi.list({ isActive: 'true' }).then((res) => {
      setLocalities(res.data.data);
      if (!selectedLocalityId && res.data.data.length > 0) {
        setSelectedLocalityId(res.data.data[0].id);
      }
    });
  }, [selectedLocalityId]);

  const onSubmit = async (values: FormValues) => {
    if (!selectedLocalityId) {
      dispatch(showToast({ message: 'Please select a locality', type: 'error' }));
      return;
    }

    try {
      setSubmitting(true);
      const payload = {
        userName: values.userName,
        phNumber: values.phNumber,
        vcNumber1: values.vcNumber1 || null,
        vcNumber2: values.vcNumber2 || null,
        networkId: values.networkId || null,
        packName: values.packName || null,
        localityId: selectedLocalityId,
        price: Number(values.price),
        status,
      };

      if (isCreate) {
        await customersApi.create(payload);
        dispatch(showToast({ message: 'Customer created successfully', type: 'success' }));
      } else if (customer) {
        await customersApi.update(customer.id, payload);
        dispatch(showToast({ message: 'Customer updated successfully', type: 'success' }));
      }
      navigation.goBack();
    } catch (err) {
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
        <FormInput
          control={control}
          name="userName"
          label="Customer Name (USER_NAME)"
          error={errors.userName?.message}
        />
        <FormInput
          control={control}
          name="phNumber"
          label="Phone Number (10 digits)"
          placeholder="Enter 10-digit phone number"
          keyboardType="number-pad"
          digitsOnly
          maxLength={10}
          error={errors.phNumber?.message}
        />
        <FormInput control={control} name="vcNumber1" label="VC_NUMBER_1" autoCapitalize="characters" />
        <FormInput control={control} name="vcNumber2" label="VC_NUMBER_2" autoCapitalize="characters" />
        <FormInput control={control} name="networkId" label="NETWORK_ID" />
        <FormInput control={control} name="packName" label="PACK_NAME" />
        <FormInput
          control={control}
          name="price"
          label="Monthly Price (₹)"
          keyboardType="numeric"
          error={errors.price?.message}
        />

        <Text style={styles.label}>Locality</Text>
        <View style={styles.chipGrid}>
          {localities.map((loc) => {
            const active = selectedLocalityId === loc.id;
            return (
              <TouchableOpacity
                key={loc.id}
                onPress={() => setSelectedLocalityId(loc.id)}
                style={[styles.chip, active && styles.chipActive]}>
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{loc.name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.label, { marginTop: spacing.md }]}>Customer Status</Text>
        <View style={styles.chipGrid}>
          {STATUSES.map((s) => {
            const active = status === s;
            return (
              <TouchableOpacity
                key={s}
                onPress={() => setStatus(s)}
                style={[styles.chip, active && styles.chipActive]}>
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{s}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={{ marginTop: spacing.lg }}>
          <AppButton
            title={isCreate ? 'Create Customer' : 'Save Changes'}
            loading={submitting}
            onPress={handleSubmit(onSubmit)}
          />
        </View>
      </AppCard>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  label: { fontSize: 13, fontWeight: '600', color: colors.textSecondary, marginBottom: 8 },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
  chipTextActive: { color: '#FFFFFF' },
});
