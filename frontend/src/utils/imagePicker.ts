import { NativeModules } from 'react-native';
import RNFS from 'react-native-fs';
import { launchCamera, launchImageLibrary, PhotoQuality } from 'react-native-image-picker';

export const ONE_MEGABYTE_BYTES = 1024 * 1024;
export const DEFAULT_BILL_MAX_BYTES = 950 * 1024;

interface NativeImageCompressor {
  compressToLimit(
    uri: string,
    maxBytes: number,
    maxDimension: number,
  ): Promise<{
    uri: string;
    sizeBytes: number;
    width: number;
    height: number;
    type: string;
    name: string;
  }>;
}

export interface PickedImageAsset {
  uri: string;
  name: string;
  type: string;
  sizeBytes?: number;
}

export interface PickImageOptions {
  maxBytes?: number;
  maxDimension?: number;
  quality?: PhotoQuality;
}

async function resolveFileSize(uri: string, reportedSize?: number): Promise<number | undefined> {
  if (typeof reportedSize === 'number' && reportedSize > 0) {
    return reportedSize;
  }
  try {
    const cleanPath = uri.startsWith('file://') ? uri.slice(7) : uri;
    if (!cleanPath.startsWith('content://')) {
      const stat = await RNFS.stat(cleanPath);
      const parsed = Number(stat.size);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  } catch {
    // Ignore stat errors on scoped content:// URIs
  }
  return undefined;
}

/** Captures or selects an image, compressing oversized images under maxBytes when configured. */
export async function pickImageAsset(
  source: 'camera' | 'gallery',
  defaultNamePrefix = 'image',
  opts: PickImageOptions = {},
): Promise<PickedImageAsset | null> {
  const maxDimension = opts.maxDimension ?? (defaultNamePrefix === 'bill' ? 1280 : 1600);
  const quality: PhotoQuality = opts.quality ?? (defaultNamePrefix === 'bill' ? 0.6 : 0.7);
  const maxBytes = opts.maxBytes ?? (defaultNamePrefix === 'bill' ? DEFAULT_BILL_MAX_BYTES : undefined);

  const pickerOptions = {
    mediaType: 'photo' as const,
    quality,
    maxWidth: maxDimension,
    maxHeight: maxDimension,
  };

  const res =
    source === 'camera'
      ? await launchCamera(pickerOptions)
      : await launchImageLibrary(pickerOptions);

  if (res.didCancel) {
    return null;
  }

  if (res.errorMessage) {
    throw new Error(res.errorMessage);
  }

  const asset = res.assets?.[0];
  if (!asset?.uri) {
    return null;
  }

  const initialSize = await resolveFileSize(asset.uri, asset.fileSize);
  const mimeType = asset.type ?? 'image/jpeg';
  const compressor = NativeModules.ImageCompressor as NativeImageCompressor | undefined;

  if (maxBytes && compressor?.compressToLimit) {
    const needsCompression =
      initialSize === undefined ||
      initialSize > maxBytes ||
      mimeType.toLowerCase() !== 'image/jpeg';

    if (needsCompression) {
      const compressed = await compressor.compressToLimit(asset.uri, maxBytes, maxDimension);
      if (compressed.sizeBytes >= ONE_MEGABYTE_BYTES) {
        throw new Error('Could not compress receipt photo below 1 MB. Please retake closer.');
      }
      return {
        uri: compressed.uri,
        name: `${defaultNamePrefix}_${Date.now()}.jpg`,
        type: compressed.type || 'image/jpeg',
        sizeBytes: compressed.sizeBytes,
      };
    }
  } else if (maxBytes && initialSize !== undefined && initialSize >= ONE_MEGABYTE_BYTES) {
    throw new Error('Photo exceeds 1 MB limit. Please capture with Camera or choose a smaller image.');
  }

  return {
    uri: asset.uri,
    name: asset.fileName ?? `${defaultNamePrefix}_${Date.now()}.jpg`,
    type: mimeType,
    sizeBytes: initialSize,
  };
}
