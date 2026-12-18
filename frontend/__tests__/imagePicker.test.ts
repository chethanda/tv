import { NativeModules } from 'react-native';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import {
  DEFAULT_BILL_MAX_BYTES,
  ONE_MEGABYTE_BYTES,
  pickImageAsset,
} from '../src/utils/imagePicker';

jest.mock('react-native-image-picker', () => ({
  launchCamera: jest.fn(),
  launchImageLibrary: jest.fn(),
}));

jest.mock('react-native-fs', () => ({
  stat: jest.fn().mockResolvedValue({ size: 250000 }),
}));

describe('Bill photo picker & <1 MB compression', () => {
  afterEach(() => {
    jest.clearAllMocks();
    delete (NativeModules as any).ImageCompressor;
  });

  it('compresses oversized bill photos below 1 MB using native ImageCompressor', async () => {
    (launchCamera as jest.Mock).mockResolvedValueOnce({
      assets: [
        {
          uri: 'file:///cache/raw_bill.jpg',
          fileName: 'raw_bill.jpg',
          type: 'image/jpeg',
          fileSize: 2_400_000,
        },
      ],
    });

    const compressMock = jest.fn().mockResolvedValueOnce({
      uri: 'file:///cache/compressed_123.jpg',
      sizeBytes: 420_000,
      width: 1280,
      height: 960,
      type: 'image/jpeg',
      name: 'compressed_123.jpg',
    });
    (NativeModules as any).ImageCompressor = { compressToLimit: compressMock };

    const picked = await pickImageAsset('camera', 'bill');
    expect(launchCamera).toHaveBeenCalledWith({
      mediaType: 'photo',
      quality: 0.6,
      maxWidth: 1280,
      maxHeight: 1280,
    });
    expect(compressMock).toHaveBeenCalledWith(
      'file:///cache/raw_bill.jpg',
      DEFAULT_BILL_MAX_BYTES,
      1280,
    );
    expect(picked).not.toBeNull();
    expect(picked!.uri).toBe('file:///cache/compressed_123.jpg');
    expect(picked!.sizeBytes).toBeLessThan(ONE_MEGABYTE_BYTES);
  });

  it('passes through small JPEG camera photos under 950 KB without extra re-compression', async () => {
    (launchImageLibrary as jest.Mock).mockResolvedValueOnce({
      assets: [
        {
          uri: 'file:///cache/small_bill.jpg',
          fileName: 'small_bill.jpg',
          type: 'image/jpeg',
          fileSize: 310_000,
        },
      ],
    });

    const compressMock = jest.fn();
    (NativeModules as any).ImageCompressor = { compressToLimit: compressMock };

    const picked = await pickImageAsset('gallery', 'bill');
    expect(compressMock).not.toHaveBeenCalled();
    expect(picked?.sizeBytes).toBe(310_000);
  });

  it('rejects >1 MB photos cleanly if native compressor is unavailable', async () => {
    (launchImageLibrary as jest.Mock).mockResolvedValueOnce({
      assets: [
        {
          uri: 'file:///cache/huge.png',
          fileName: 'huge.png',
          type: 'image/png',
          fileSize: 1_800_000,
        },
      ],
    });

    await expect(pickImageAsset('gallery', 'bill')).rejects.toThrow(/exceeds 1 MB/i);
  });
});
