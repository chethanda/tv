import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { AppCard } from '../../components/AppCard';
import { colors, radius, spacing } from '../../config/theme';
import { useAppSelector } from '../../store/store';

interface HubItem {
  title: string;
  subtitle: string;
  route: string;
  accent: string;
  badge: string;
}

const ITEMS: HubItem[] = [
  {
    title: 'Worker Handovers',
    subtitle: 'Confirm payments received from workers & history',
    route: 'Handovers',
    accent: colors.success,
    badge: '₹',
  },
  {
    title: 'Excel Upload',
    subtitle: 'Add or replace your customer Excel sheet',
    route: 'ExcelUpload',
    accent: colors.secondary,
    badge: 'XLS',
  },
  {
    title: 'Reports & Exports',
    subtitle: 'Daily, monthly, worker & locality XLSX/CSV',
    route: 'Reports',
    accent: colors.primary,
    badge: 'RPT',
  },
  {
    title: 'Profile & Settings',
    subtitle: 'UPI scanner, UPI ID, password & sign out',
    route: 'Settings',
    accent: '#475569',
    badge: 'SET',
  },
];

export function AdminMoreHubScreen() {
  const navigation = useNavigation<any>();
  const user = useAppSelector((s) => s.auth.user);

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 32 }}>
      <AppCard style={styles.userCard}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{(user?.name ?? 'AD').slice(0, 2).toUpperCase()}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.userName}>{user?.name}</Text>
          <Text style={styles.userMeta}>{user?.phone || user?.email || '-'} • ADMIN</Text>
        </View>
      </AppCard>

      <Text style={styles.sectionLabel}>Tools & Account</Text>

      {ITEMS.map((item) => (
        <TouchableOpacity
          key={item.route}
          activeOpacity={0.78}
          onPress={() => navigation.navigate(item.route)}>
          <AppCard style={styles.itemCard}>
            <View style={[styles.badgeBox, { backgroundColor: `${item.accent}18` }]}>
              <Text style={[styles.badgeText, { color: item.accent }]}>{item.badge}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.itemTitle}>{item.title}</Text>
              <Text style={styles.itemSub}>{item.subtitle}</Text>
            </View>
            <Text style={styles.chevron}>›</Text>
          </AppCard>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  userCard: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 16, fontWeight: '800', color: colors.primary },
  userName: { fontSize: 16, fontWeight: '800', color: colors.text },
  userMeta: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: spacing.sm,
    marginTop: spacing.xs,
  },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
  },
  badgeBox: {
    width: 42,
    height: 42,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 12, fontWeight: '800' },
  itemTitle: { fontSize: 15, fontWeight: '700', color: colors.text },
  itemSub: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  chevron: { fontSize: 22, color: colors.textMuted, fontWeight: '600' },
});
