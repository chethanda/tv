import { Alert, Linking } from 'react-native';

/** Strips spaces/punctuation and returns a dialable phone string, or null if invalid. */
export function sanitizeDialNumber(phone?: string | null): string | null {
  if (!phone) return null;
  const cleaned = phone.trim().replace(/[^\d+]/g, '');
  const digitsOnly = cleaned.replace(/\D/g, '');
  if (digitsOnly.length < 7) return null;
  return cleaned;
}

/** Opens the device's native phone dialer with the customer's number pre-filled. */
export async function dialCustomerPhone(
  phone?: string | null,
  customerName?: string,
): Promise<void> {
  const dialNumber = sanitizeDialNumber(phone);
  if (!dialNumber) {
    Alert.alert(
      'Invalid Phone Number',
      customerName
        ? `${customerName} does not have a valid phone number saved.`
        : 'This customer does not have a valid phone number saved.',
    );
    return;
  }

  try {
    await Linking.openURL(`tel:${dialNumber}`);
  } catch {
    Alert.alert(
      'Dialer Unavailable',
      `Could not open the phone app for ${dialNumber}. Please dial it manually.`,
    );
  }
}
