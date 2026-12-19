import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radius } from '../config/theme';

const BADGE_COLORS: Record<string, { bg: string; text: string }> = {
  PAID: { bg: colors.successBg, text: colors.success },
  'UP TO DATE': { bg: colors.successBg, text: colors.success },
  ACTIVE: { bg: colors.successBg, text: colors.success },
  COMPLETED: { bg: colors.successBg, text: colors.success },
  CONFIRMED: { bg: colors.successBg, text: colors.success },
  PARTIAL: { bg: colors.warningBg, text: colors.warning },
  INACTIVE: { bg: colors.warningBg, text: colors.warning },
  PENDING: { bg: colors.warningBg, text: colors.warning },
  FROZEN: { bg: colors.infoBg, text: colors.info },
  WAIVED: { bg: colors.infoBg, text: colors.info },
  PREVIEW: { bg: colors.infoBg, text: colors.info },
  UNPAID: { bg: colors.dangerBg, text: colors.danger },
  OVERDUE: { bg: colors.dangerBg, text: colors.danger },
  DISCONNECTED: { bg: colors.dangerBg, text: colors.danger },
  REMOVED: { bg: colors.dangerBg, text: colors.danger },
  REVERSED: { bg: colors.dangerBg, text: colors.danger },
  REJECTED: { bg: colors.dangerBg, text: colors.danger },
  FAILED: { bg: colors.dangerBg, text: colors.danger },
};

export function StatusBadge({ label }: { label: string }) {
  const palette = BADGE_COLORS[label.toUpperCase()] ?? {
    bg: colors.primaryLight,
    text: colors.primary,
  };
  return (
    <View style={[styles.badge, { backgroundColor: palette.bg }]}>
      <Text style={[styles.text, { color: palette.text }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    alignSelf: 'flex-start',
  },
  text: { fontSize: 11, fontWeight: '700' },
});
