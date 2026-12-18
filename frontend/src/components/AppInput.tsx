import React, { useState } from 'react';
import { Control, Controller, FieldValues, Path } from 'react-hook-form';
import { StyleSheet, Text, TextInput, TextInputProps, TouchableOpacity, View } from 'react-native';
import { colors, radius, spacing } from '../config/theme';

interface FormInputProps<T extends FieldValues> extends TextInputProps {
  control: Control<T>;
  name: Path<T>;
  label: string;
  error?: string;
  showPasswordToggle?: boolean;
  digitsOnly?: boolean;
}

function EyeIcon({ visible }: { visible: boolean }) {
  const stroke = colors.textSecondary;
  return (
    <View style={eyeStyles.box}>
      <View style={[eyeStyles.outer, { borderColor: stroke }]}>
        <View style={[eyeStyles.pupil, { backgroundColor: stroke }]} />
      </View>
      {!visible ? <View style={[eyeStyles.slash, { backgroundColor: stroke }]} /> : null}
    </View>
  );
}

export function FormInput<T extends FieldValues>({
  control,
  name,
  label,
  error,
  showPasswordToggle = false,
  digitsOnly = false,
  secureTextEntry,
  ...inputProps
}: FormInputProps<T>) {
  const [passwordHidden, setPasswordHidden] = useState(true);
  const isSecure = showPasswordToggle ? passwordHidden : secureTextEntry;

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.inputWrap, error ? styles.inputError : null]}>
        <Controller
          control={control}
          name={name}
          render={({ field: { onChange, onBlur, value } }) => (
            <TextInput
              style={styles.input}
              placeholderTextColor={colors.textMuted}
              onBlur={onBlur}
              onChangeText={(text) => onChange(digitsOnly ? text.replace(/\D/g, '') : text)}
              value={value !== undefined && value !== null ? String(value) : ''}
              secureTextEntry={isSecure}
              {...inputProps}
            />
          )}
        />
        {showPasswordToggle ? (
          <TouchableOpacity
            onPress={() => setPasswordHidden((v) => !v)}
            style={styles.eyeBtn}
            accessibilityLabel={passwordHidden ? 'Show password' : 'Hide password'}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <EyeIcon visible={!passwordHidden} />
          </TouchableOpacity>
        ) : null}
      </View>
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </View>
  );
}

const eyeStyles = StyleSheet.create({
  box: {
    width: 24,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outer: {
    width: 20,
    height: 12,
    borderRadius: 10,
    borderWidth: 1.8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pupil: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  slash: {
    position: 'absolute',
    width: 22,
    height: 2,
    borderRadius: 1,
    transform: [{ rotate: '-32deg' }],
  },
});

const styles = StyleSheet.create({
  container: { marginBottom: spacing.md },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
    marginBottom: 6,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  input: {
    flex: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 15,
    color: colors.text,
  },
  eyeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  inputError: { borderColor: colors.danger },
  errorText: { color: colors.danger, fontSize: 12, marginTop: 4 },
});
