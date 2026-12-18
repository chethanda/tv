import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

interface IconProps {
  color: string;
  focused?: boolean;
}

export function DashboardIcon({ color }: IconProps) {
  return (
    <View style={styles.gridBox}>
      <View style={[styles.gridCell, { backgroundColor: color }]} />
      <View style={[styles.gridCell, { backgroundColor: color, opacity: 0.7 }]} />
      <View style={[styles.gridCell, { backgroundColor: color, opacity: 0.7 }]} />
      <View style={[styles.gridCell, { backgroundColor: color }]} />
    </View>
  );
}

export function UsersIcon({ color }: IconProps) {
  return (
    <View style={styles.center}>
      <View style={[styles.head, { borderColor: color }]} />
      <View style={[styles.shoulders, { borderColor: color }]} />
    </View>
  );
}

export function CustomersIcon({ color }: IconProps) {
  return (
    <View style={styles.cardOutline}>
      <View style={[styles.cardRect, { borderColor: color }]}>
        <View style={[styles.cardLineLong, { backgroundColor: color }]} />
        <View style={[styles.cardLineShort, { backgroundColor: color }]} />
      </View>
    </View>
  );
}

export function UploadIcon({ color }: IconProps) {
  return (
    <View style={styles.center}>
      <View style={[styles.arrowHead, { borderBottomColor: color }]} />
      <View style={[styles.arrowStem, { backgroundColor: color }]} />
      <View style={[styles.tray, { borderColor: color }]} />
    </View>
  );
}

export function CollectionsIcon({ color }: IconProps) {
  return (
    <View style={styles.center}>
      <Text style={[styles.rupee, { color }]}>₹</Text>
    </View>
  );
}

export function ReportsIcon({ color }: IconProps) {
  return (
    <View style={styles.barWrap}>
      <View style={[styles.bar1, { backgroundColor: color }]} />
      <View style={[styles.bar2, { backgroundColor: color }]} />
      <View style={[styles.bar3, { backgroundColor: color }]} />
    </View>
  );
}

export function MoreIcon({ color }: IconProps) {
  return (
    <View style={styles.dotsRow}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <View style={[styles.dot, { backgroundColor: color }]} />
      <View style={[styles.dot, { backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  gridBox: {
    width: 20,
    height: 20,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridCell: { width: 8, height: 8, borderRadius: 2 },
  head: { width: 8, height: 8, borderRadius: 4, borderWidth: 2, marginBottom: 1 },
  shoulders: {
    width: 15,
    height: 7,
    borderTopLeftRadius: 7,
    borderTopRightRadius: 7,
    borderWidth: 2,
    borderBottomWidth: 0,
  },
  cardOutline: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  cardRect: {
    width: 19,
    height: 15,
    borderWidth: 2,
    borderRadius: 3,
    padding: 2.5,
    justifyContent: 'space-around',
  },
  cardLineLong: { height: 2, width: '100%', borderRadius: 1 },
  cardLineShort: { height: 2, width: '65%', borderRadius: 1 },
  arrowHead: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderBottomWidth: 6,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  arrowStem: { width: 2.5, height: 6, marginBottom: 2 },
  tray: { width: 16, height: 5, borderWidth: 2, borderTopWidth: 0, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 },
  rupee: { fontSize: 18, fontWeight: '800', lineHeight: 20 },
  barWrap: { width: 20, height: 18, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingHorizontal: 1 },
  bar1: { width: 4, height: 7, borderRadius: 1.5 },
  bar2: { width: 4, height: 14, borderRadius: 1.5 },
  bar3: { width: 4, height: 10, borderRadius: 1.5 },
  dotsRow: { width: 22, height: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3 },
  dot: { width: 4.5, height: 4.5, borderRadius: 2.5 },
});
