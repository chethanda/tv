import React, { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radius, spacing } from '../config/theme';
import { AppButton } from './AppButton';

interface ConfirmDialogProps {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  requireReason?: boolean;
  allowEmptyReason?: boolean;
  reasonPlaceholder?: string;
  danger?: boolean;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: (reason?: string) => void;
}

export function ConfirmDialog({
  visible,
  title,
  message,
  confirmLabel = 'Confirm',
  requireReason = false,
  allowEmptyReason = false,
  reasonPlaceholder = 'Enter reason...',
  danger = false,
  loading = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const [reason, setReason] = useState('');

  const handleConfirm = () => {
    onConfirm(requireReason ? reason.trim() : undefined);
    setReason('');
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={styles.dialog}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.message}>{message}</Text>
          {requireReason ? (
            <TextInput
              style={styles.input}
              placeholder={reasonPlaceholder}
              placeholderTextColor={colors.textMuted}
              value={reason}
              onChangeText={setReason}
              multiline
            />
          ) : null}
          <View style={styles.actions}>
            <View style={styles.actionBtn}>
              <AppButton title="Cancel" variant="outline" onPress={onCancel} disabled={loading} />
            </View>
            <View style={styles.actionBtn}>
              <AppButton
                title={confirmLabel}
                variant={danger ? 'danger' : 'primary'}
                loading={loading}
                disabled={requireReason && !allowEmptyReason && reason.trim().length < 5}
                onPress={handleConfirm}
              />
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  dialog: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: spacing.sm },
  message: { fontSize: 14, color: colors.textSecondary, marginBottom: spacing.md, lineHeight: 20 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    minHeight: 72,
    textAlignVertical: 'top',
    color: colors.text,
    marginBottom: spacing.md,
  },
  actions: { flexDirection: 'row', gap: 10 },
  actionBtn: { flex: 1 },
});
