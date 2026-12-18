import React, { useEffect } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, spacing } from '../config/theme';
import { hideToast } from '../store/uiSlice';
import { useAppDispatch, useAppSelector } from '../store/store';

export function ToastBanner() {
  const toast = useAppSelector((s) => s.ui.toast);
  const dispatch = useAppDispatch();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => dispatch(hideToast()), 3500);
    return () => clearTimeout(timer);
  }, [toast, dispatch]);

  if (!toast) return null;

  const bg =
    toast.type === 'success'
      ? colors.success
      : toast.type === 'error'
        ? colors.danger
        : colors.primary;

  return (
    <View style={[styles.container, { bottom: insets.bottom + 78 }]} pointerEvents="box-none">
      <TouchableOpacity
        activeOpacity={0.9}
        onPress={() => dispatch(hideToast())}
        style={[styles.banner, { backgroundColor: bg }]}>
        <Text style={styles.text}>{toast.message}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    zIndex: 999,
  },
  banner: {
    paddingVertical: 12,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    elevation: 6,
  },
  text: { color: '#FFFFFF', fontSize: 14, fontWeight: '600', textAlign: 'center' },
});
