import React, { useEffect, useState } from 'react';
import { API_BASE_URL } from '../config/apiConfig';
import { loadTokens } from '../services/tokenStorage';
import { ImageLightboxModal } from './ImageLightboxModal';

interface Props {
  paymentId: string | null;
  onClose: () => void;
}

export function ReceiptPhotoModal({ paymentId, onClose }: Props) {
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    if (!paymentId) {
      setToken(null);
      return;
    }
    loadTokens().then((t) => setToken(t?.accessToken ?? null));
  }, [paymentId]);

  if (!paymentId || !token) return null;

  return (
    <ImageLightboxModal
      image={{
        uri: `${API_BASE_URL}/payments/${paymentId}/photo`,
        headers: { Authorization: `Bearer ${token}` },
        title: 'Bill / Receipt Photo',
      }}
      onClose={onClose}
    />
  );
}
