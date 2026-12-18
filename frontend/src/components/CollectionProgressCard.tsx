import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing } from '../config/theme';
import { formatCurrency } from '../utils/formatters';

interface Props {
  collected: number;
  expected: number;
  percentage: number;
}

export function CollectionProgressCard({ collected, expected, percentage }: Props) {
  const clamped = Math.max(0, Math.min(100, percentage));

  return (
    <View style={styles.card}>
      <View style={styles.rowBetween}>
        <Text style={styles.title}>Collection Progress</Text>
        <Text style={styles.pct}>{percentage}%</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${clamped}%` }]} />
      </View>
      <View style={styles.rowBetween}>
        <Text style={styles.meta}>Collected: {formatCurrency(collected)}</Text>
        <Text style={styles.meta}>Target: {formatCurrency(expected)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
    elevation: 2,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 14, fontWeight: '700', color: colors.text },
  pct: { fontSize: 15, fontWeight: '800', color: colors.secondary },
  track: {
    height: 10,
    backgroundColor: colors.background,
    borderRadius: radius.full,
    overflow: 'hidden',
    marginVertical: 10,
  },
  fill: {
    height: '100%',
    backgroundColor: colors.secondary,
    borderRadius: radius.full,
  },
  meta: { fontSize: 12, color: colors.textSecondary, fontWeight: '600' },
});
