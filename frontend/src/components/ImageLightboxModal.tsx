import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, spacing } from '../config/theme';

export interface LightboxImageSource {
  uri: string;
  headers?: Record<string, string>;
  title?: string;
  subtitle?: string;
  whiteBackground?: boolean;
}

interface Props {
  image: LightboxImageSource | null;
  onClose: () => void;
}

/** Full-screen modal viewer for enlarging bill photos and UPI scanner QR codes on press. */
export function ImageLightboxModal({ image, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (image?.uri) {
      setLoading(true);
    }
  }, [image?.uri]);

  if (!image) return null;

  const { width, height } = Dimensions.get('window');
  const maxImgWidth = Math.max(width - spacing.lg * 2, 240);
  const maxImgHeight = Math.max(height - insets.top - insets.bottom - 140, 280);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        style={[
          styles.backdrop,
          {
            paddingTop: Math.max(insets.top + 12, 24),
            paddingBottom: Math.max(insets.bottom + 16, 24),
          },
        ]}
        onPress={onClose}>
        <View style={styles.header}>
          <Text style={styles.title} numberOfLines={1}>
            {image.title ?? 'Photo Preview'}
          </Text>
          <TouchableOpacity
            onPress={onClose}
            style={styles.closeChip}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={styles.closeText}>✕ Close</Text>
          </TouchableOpacity>
        </View>

        <Pressable style={styles.centerStage} onPress={(e) => e.stopPropagation()}>
          <View
            style={[
              styles.imageFrame,
              image.whiteBackground && styles.whiteFrame,
              { width: maxImgWidth, height: image.whiteBackground ? Math.min(maxImgWidth, maxImgHeight) : maxImgHeight },
            ]}>
            {loading ? (
              <ActivityIndicator
                size="large"
                color={image.whiteBackground ? colors.primary : '#FFFFFF'}
                style={styles.loader}
              />
            ) : null}
            <Image
              source={image.headers ? { uri: image.uri, headers: image.headers } : { uri: image.uri }}
              style={styles.image}
              resizeMode="contain"
              onLoadStart={() => setLoading(true)}
              onLoadEnd={() => setLoading(false)}
            />
          </View>

          {image.subtitle ? (
            <View style={styles.subtitlePill}>
              <Text selectable style={styles.subtitleText}>
                {image.subtitle}
              </Text>
            </View>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.94)',
    paddingHorizontal: spacing.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: spacing.sm,
  },
  title: {
    flex: 1,
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  closeChip: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  closeText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  centerStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageFrame: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  whiteFrame: {
    backgroundColor: '#FFFFFF',
    padding: spacing.md,
  },
  loader: {
    position: 'absolute',
    zIndex: 1,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  subtitlePill: {
    marginTop: spacing.md,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  subtitleText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
