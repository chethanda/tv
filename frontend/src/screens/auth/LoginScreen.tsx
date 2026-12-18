import React from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AppButton } from '../../components/AppButton';
import { FormInput } from '../../components/AppInput';
import { AppCard } from '../../components/AppCard';
import { colors, spacing } from '../../config/theme';
import { clearAuthError, login } from '../../store/authSlice';
import { useAppDispatch, useAppSelector } from '../../store/store';

const schema = z.object({
  phone: z.string().trim().regex(/^\d{10}$/, 'Phone number must be exactly 10 digits'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

type FormValues = z.infer<typeof schema>;

export function LoginScreen() {
  const dispatch = useAppDispatch();
  const { loading, error } = useAppSelector((s) => s.auth);

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { phone: '', password: '' },
  });

  const onSubmit = (values: FormValues) => {
    dispatch(clearAuthError());
    dispatch(login(values));
  };

  const phoneApiError = error && error.toLowerCase().includes('phone') ? error : undefined;
  const passwordApiError = error && error.toLowerCase().includes('password') ? error : undefined;
  const generalError = error && !phoneApiError && !passwordApiError ? error : undefined;

  return (
    <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text style={styles.brand}>CABLE TV OPS</Text>
          <Text style={styles.title}>Customer & Collection Portal</Text>
          <Text style={styles.subtitle}>Sign in with your registered phone number</Text>
        </View>

        <AppCard>
          {generalError ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{generalError}</Text>
            </View>
          ) : null}

          <FormInput
            control={control}
            name="phone"
            label="Phone Number"
            placeholder="Enter 10-digit phone number"
            keyboardType="number-pad"
            digitsOnly
            maxLength={10}
            autoCapitalize="none"
            error={errors.phone?.message ?? phoneApiError}
          />

          <FormInput
            control={control}
            name="password"
            label="Password"
            placeholder="Enter your password"
            showPasswordToggle
            error={errors.password?.message ?? passwordApiError}
          />

          <AppButton title="Sign In" loading={loading} onPress={handleSubmit(onSubmit)} />
        </AppCard>
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  container: { flexGrow: 1, justifyContent: 'center', padding: spacing.lg },
  header: { alignItems: 'center', marginBottom: spacing.xl },
  brand: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 1.5,
    marginBottom: 6,
  },
  title: { fontSize: 22, fontWeight: '800', color: colors.text },
  subtitle: { fontSize: 14, color: colors.textSecondary, marginTop: 4 },
  errorBox: {
    backgroundColor: colors.dangerBg,
    padding: spacing.md,
    borderRadius: 8,
    marginBottom: spacing.md,
  },
  errorText: { color: colors.danger, fontSize: 13, fontWeight: '600' },
});
