import React, { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import dayjs from 'dayjs';
import { colors, radius, spacing } from '../config/theme';
import { setCustomDateRange, setDatePreset } from '../store/uiSlice';
import { useAppDispatch, useAppSelector } from '../store/store';
import { AppButton } from './AppButton';

const PRESETS = [
  { key: 'THIS_MONTH' as const, label: 'This Month' },
  { key: 'TODAY' as const, label: 'Today' },
  { key: 'LAST_7_DAYS' as const, label: 'Last 7 Days' },
  { key: 'PREV_MONTH' as const, label: 'Last Month' },
];

function isValidStrictDate(value: string): boolean {
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const parsed = dayjs(trimmed);
  return parsed.isValid() && parsed.format('YYYY-MM-DD') === trimmed;
}

function shiftDate(value: string, deltaDays: number, fallback: string): string {
  const base = isValidStrictDate(value) ? value.trim() : fallback;
  return dayjs(base).add(deltaDays, 'day').format('YYYY-MM-DD');
}

export function CustomDateRangeModal({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const dispatch = useAppDispatch();
  const dateRange = useAppSelector((s) => s.ui.dateRange);
  const [startInput, setStartInput] = useState(dateRange.startDate);
  const [endInput, setEndInput] = useState(dateRange.endDate);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setStartInput(dateRange.startDate);
      setEndInput(dateRange.endDate);
      setError(null);
    }
  }, [visible, dateRange.startDate, dateRange.endDate]);

  const applyQuick = (start: string, end: string) => {
    setStartInput(start);
    setEndInput(end);
    setError(null);
  };

  const handleApply = () => {
    const start = startInput.trim();
    const end = endInput.trim();
    if (!isValidStrictDate(start) || !isValidStrictDate(end)) {
      setError('Enter valid calendar dates in YYYY-MM-DD format.');
      return;
    }
    if (dayjs(start).isAfter(dayjs(end))) {
      setError('Start date cannot be after End date.');
      return;
    }
    dispatch(setCustomDateRange({ startDate: start, endDate: end }));
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.modalBackdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>Select Date Range</Text>
          <Text style={styles.modalSub}>Enter YYYY-MM-DD dates or adjust with quick buttons</Text>

          <View style={styles.quickRow}>
            <TouchableOpacity
              style={styles.quickPill}
              onPress={() => {
                const today = dayjs().format('YYYY-MM-DD');
                applyQuick(today, today);
              }}>
              <Text style={styles.quickPillText}>Today</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.quickPill}
              onPress={() =>
                applyQuick(
                  dayjs().subtract(6, 'day').format('YYYY-MM-DD'),
                  dayjs().format('YYYY-MM-DD'),
                )
              }>
              <Text style={styles.quickPillText}>Last 7 Days</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.quickPill}
              onPress={() =>
                applyQuick(
                  dayjs().subtract(29, 'day').format('YYYY-MM-DD'),
                  dayjs().format('YYYY-MM-DD'),
                )
              }>
              <Text style={styles.quickPillText}>Last 30 Days</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.quickPill}
              onPress={() =>
                applyQuick(
                  dayjs().startOf('month').format('YYYY-MM-DD'),
                  dayjs().endOf('month').format('YYYY-MM-DD'),
                )
              }>
              <Text style={styles.quickPillText}>This Month</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.inputLabel}>Start Date</Text>
          <View style={styles.dateRow}>
            <TouchableOpacity
              style={styles.stepBtn}
              onPress={() => setStartInput((v) => shiftDate(v, -1, dateRange.startDate))}>
              <Text style={styles.stepBtnText}>-1d</Text>
            </TouchableOpacity>
            <TextInput
              value={startInput}
              onChangeText={(t) => {
                setStartInput(t);
                setError(null);
              }}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={colors.textMuted}
              keyboardType="numbers-and-punctuation"
              maxLength={10}
              style={styles.dateInput}
            />
            <TouchableOpacity
              style={styles.stepBtn}
              onPress={() => setStartInput((v) => shiftDate(v, 1, dateRange.startDate))}>
              <Text style={styles.stepBtnText}>+1d</Text>
            </TouchableOpacity>
          </View>

          <Text style={[styles.inputLabel, { marginTop: spacing.sm }]}>End Date</Text>
          <View style={styles.dateRow}>
            <TouchableOpacity
              style={styles.stepBtn}
              onPress={() => setEndInput((v) => shiftDate(v, -1, dateRange.endDate))}>
              <Text style={styles.stepBtnText}>-1d</Text>
            </TouchableOpacity>
            <TextInput
              value={endInput}
              onChangeText={(t) => {
                setEndInput(t);
                setError(null);
              }}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={colors.textMuted}
              keyboardType="numbers-and-punctuation"
              maxLength={10}
              style={styles.dateInput}
            />
            <TouchableOpacity
              style={styles.stepBtn}
              onPress={() => setEndInput((v) => shiftDate(v, 1, dateRange.endDate))}>
              <Text style={styles.stepBtnText}>+1d</Text>
            </TouchableOpacity>
          </View>

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <View style={styles.modalActions}>
            <AppButton title="Cancel" variant="outline" style={{ flex: 1 }} onPress={onClose} />
            <AppButton title="Apply Range" style={{ flex: 1 }} onPress={handleApply} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function DateRangeBar() {
  const dispatch = useAppDispatch();
  const dateRange = useAppSelector((s) => s.ui.dateRange);
  const [modalVisible, setModalVisible] = useState(false);

  return (
    <View style={styles.wrapper}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {PRESETS.map((p) => {
          const active = dateRange.preset === p.key;
          return (
            <TouchableOpacity
              key={p.key}
              onPress={() => dispatch(setDatePreset(p.key))}
              style={[styles.chip, active && styles.activeChip]}>
              <Text style={[styles.chipText, active && styles.activeText]}>{p.label}</Text>
            </TouchableOpacity>
          );
        })}
        <TouchableOpacity
          onPress={() => setModalVisible(true)}
          style={[styles.chip, dateRange.preset === 'CUSTOM' && styles.activeChip]}>
          <Text style={[styles.chipText, dateRange.preset === 'CUSTOM' && styles.activeText]}>
            {dateRange.preset === 'CUSTOM' ? 'Custom ✓' : 'Custom Dates'}
          </Text>
        </TouchableOpacity>
      </ScrollView>
      <TouchableOpacity activeOpacity={0.75} onPress={() => setModalVisible(true)}>
        <Text style={styles.rangeLabel}>
          {dateRange.startDate} to {dateRange.endDate} • Tap to set custom dates
        </Text>
      </TouchableOpacity>
      <CustomDateRangeModal visible={modalVisible} onClose={() => setModalVisible(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { marginBottom: spacing.md },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 8,
  },
  activeChip: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
  activeText: { color: '#FFFFFF' },
  rangeLabel: { fontSize: 11, color: colors.primary, fontWeight: '600', marginTop: 6 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  modalTitle: { fontSize: 17, fontWeight: '800', color: colors.text },
  modalSub: { fontSize: 12, color: colors.textSecondary, marginTop: 2, marginBottom: spacing.md },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md },
  quickPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.full,
    backgroundColor: colors.primaryLight,
  },
  quickPillText: { fontSize: 11, fontWeight: '700', color: colors.primary },
  inputLabel: { fontSize: 12, fontWeight: '700', color: colors.textSecondary, marginBottom: 4 },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepBtn: {
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  stepBtnText: { fontSize: 12, fontWeight: '700', color: colors.text },
  dateInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
    backgroundColor: colors.surface,
  },
  errorText: { fontSize: 12, color: colors.danger, fontWeight: '600', marginTop: 8 },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: spacing.lg },
});
