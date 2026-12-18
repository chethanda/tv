import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createGcsStorageAdapter,
  createLocalStorageAdapter,
  GcsFileLike,
  GcsStorageLike,
  normalizeCategoryFilename,
} from '../src/config/storage';

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function createMockGcsClient() {
  const objects = new Map<string, { data: Buffer; contentType: string; saveOptions: unknown }>();
  const signedUrlCalls: unknown[] = [];

  const mockClient: GcsStorageLike = {
    bucket: (_name: string) => ({
      file: (objectName: string): GcsFileLike => ({
        async save(data, options) {
          objects.set(objectName, {
            data,
            contentType: options?.contentType ?? 'application/octet-stream',
            saveOptions: options,
          });
        },
        async exists() {
          return [objects.has(objectName)];
        },
        async getMetadata() {
          const entry = objects.get(objectName);
          return [{ contentType: entry?.contentType }];
        },
        createReadStream() {
          const entry = objects.get(objectName);
          return Readable.from(entry ? [entry.data] : []);
        },
        async delete() {
          objects.delete(objectName);
        },
        async getSignedUrl(opts) {
          signedUrlCalls.push({ objectName, ...opts });
          return [`https://storage.googleapis.com/mock-signed/${encodeURIComponent(objectName)}?X-Goog-Signature=mock`];
        },
      }),
    }),
  };

  return { mockClient, objects, signedUrlCalls };
}

describe('Storage abstraction (GCS mocked + local adapter)', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cabletv-storage-test-'));

  afterAll(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('stores private objects in mocked GCS, streams bytes, generates optional signed URLs, and handles missing objects', async () => {
    const { mockClient, objects, signedUrlCalls } = createMockGcsClient();
    const gcs = createGcsStorageAdapter({
      bucketName: 'private-cabletv-uploads',
      prefix: 'prod',
      defaultSignedUrlTtlSeconds: 180,
      client: mockClient,
    });

    expect(gcs.provider).toBe('gcs');
    expect(gcs.supportsSignedUrls()).toBe(true);

    const payload = Buffer.from('fake-png-bytes');
    const saved = await gcs.putObject('payments', 'receipt.png', 'image/png', payload);
    expect(saved.key).toMatch(/^payments\/[a-f0-9-]+\.png$/);

    const storedRecord = objects.get(`prod/${saved.key}`);
    expect(storedRecord).toBeDefined();
    expect((storedRecord?.saveOptions as any).metadata.cacheControl).toContain('private');

    const readRes = await gcs.getObjectStream('payments', saved.key);
    expect(readRes.contentType).toBe('image/png');
    expect((await streamToBuffer(readRes.stream)).equals(payload)).toBe(true);

    const signedUrl = await gcs.getSignedReadUrl('payments', saved.key);
    expect(signedUrl).toContain('X-Goog-Signature=mock');
    expect(signedUrlCalls).toHaveLength(1);

    await gcs.deleteObject('payments', saved.key);
    await expect(gcs.getObjectStream('payments', saved.key)).rejects.toThrow(/missing from storage/);
  });

  it('supports legacy bare filenames & blocks path traversal', () => {
    expect(normalizeCategoryFilename('payments', '03b7f9ea-f81e-4479-ad4c-4d4381273f70.png')).toBe(
      '03b7f9ea-f81e-4479-ad4c-4d4381273f70.png',
    );
    expect(normalizeCategoryFilename('upi-qr', 'upi-qr/7232af7b-c61f-4676-ae25-4d954622e991.jpg')).toBe(
      '7232af7b-c61f-4676-ae25-4d954622e991.jpg',
    );
    expect(() => normalizeCategoryFilename('payments', '../.env')).toThrow(/Invalid stored object reference/);
    expect(() => normalizeCategoryFilename('payments', '..')).toThrow(/Invalid stored object reference/);
  });

  it('round-trips objects cleanly via LocalStorageAdapter', async () => {
    const local = createLocalStorageAdapter({
      payments: path.join(tempRoot, 'payments'),
      'upi-qr': path.join(tempRoot, 'upi-qr'),
    });

    expect(local.provider).toBe('local');
    expect(local.supportsSignedUrls()).toBe(false);

    const qrBytes = Buffer.from('fake-qr-jpg');
    const saved = await local.putObject('upi-qr', 'qr.jpg', 'image/jpeg', qrBytes);
    const streamRes = await local.getObjectStream('upi-qr', saved.key);
    expect(streamRes.contentType).toBe('image/jpeg');
    expect((await streamToBuffer(streamRes.stream)).equals(qrBytes)).toBe(true);

    await local.deleteObject('upi-qr', saved.key);
    await expect(local.getObjectStream('upi-qr', saved.key)).rejects.toThrow(/missing on server/);
  });
});
