import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Readable } from 'stream';
import { Storage } from '@google-cloud/storage';
import { env } from './env';
import { logger } from './logger';
import { NotFoundError } from '../utils/errors';

export type StorageCategory = 'payments' | 'upi-qr';

export const LOCAL_STORAGE_DIRS: Record<StorageCategory, string> = {
  payments: path.resolve(__dirname, '../../uploads/payments'),
  'upi-qr': path.resolve(__dirname, '../../uploads/upi-qr'),
};

const SAFE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

export function inferImageContentType(fileNameOrKey: string, fallback = 'image/jpeg'): string {
  const ext = path.extname(fileNameOrKey).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  return fallback;
}

export function buildSecureObjectKey(category: StorageCategory, originalName: string): string {
  const ext = path.extname(originalName || '.jpg').toLowerCase();
  const safeExt = SAFE_EXTENSIONS.has(ext) ? ext : '.jpg';
  return `${category}/${crypto.randomUUID()}${safeExt}`;
}

export function normalizeCategoryFilename(category: StorageCategory, storedPath: string): string {
  const trimmed = storedPath.trim().replace(/\\/g, '/');
  const withoutPrefix = trimmed.startsWith(`${category}/`)
    ? trimmed.slice(category.length + 1)
    : trimmed;
  const base = path.posix.basename(withoutPrefix);
  if (!base || base === '.' || base === '..' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(base)) {
    throw new NotFoundError('Invalid stored object reference');
  }
  return base;
}

export interface StoredObjectResult {
  key: string;
  contentType: string;
  sizeBytes: number;
}

export interface StorageStreamResult {
  stream: Readable;
  contentType: string;
}

export interface StorageAdapter {
  readonly provider: 'local' | 'gcs';
  supportsSignedUrls(): boolean;
  putObject(
    category: StorageCategory,
    originalName: string,
    mimeType: string,
    buffer: Buffer,
  ): Promise<StoredObjectResult>;
  getObjectStream(category: StorageCategory, storedPath: string): Promise<StorageStreamResult>;
  deleteObject(category: StorageCategory, storedPath: string): Promise<void>;
  getSignedReadUrl(
    category: StorageCategory,
    storedPath: string,
    expiresInSeconds?: number,
  ): Promise<string>;
}

export function createLocalStorageAdapter(
  baseDirs: Record<StorageCategory, string> = LOCAL_STORAGE_DIRS,
): StorageAdapter {
  return {
    provider: 'local',
    supportsSignedUrls: () => false,

    async putObject(category, originalName, mimeType, buffer) {
      const dir = baseDirs[category];
      await fs.promises.mkdir(dir, { recursive: true });
      const key = buildSecureObjectKey(category, originalName);
      const fileName = normalizeCategoryFilename(category, key);
      const fullPath = path.resolve(dir, fileName);
      await fs.promises.writeFile(fullPath, buffer);
      return {
        key,
        contentType: inferImageContentType(fileName, mimeType),
        sizeBytes: buffer.length,
      };
    },

    async getObjectStream(category, storedPath) {
      const dir = baseDirs[category];
      const fileName = normalizeCategoryFilename(category, storedPath);
      const fullPath = path.resolve(dir, fileName);
      if (!fs.existsSync(fullPath)) {
        throw new NotFoundError(
          category === 'payments'
            ? 'Receipt photo file is missing from storage'
            : 'UPI QR image file is missing on server',
        );
      }
      return {
        stream: fs.createReadStream(fullPath),
        contentType: inferImageContentType(fileName),
      };
    },

    async deleteObject(category, storedPath) {
      try {
        const dir = baseDirs[category];
        const fileName = normalizeCategoryFilename(category, storedPath);
        const fullPath = path.resolve(dir, fileName);
        if (fs.existsSync(fullPath)) {
          await fs.promises.unlink(fullPath);
        }
      } catch (err) {
        logger.warn('Failed to delete local upload object cleanly', {
          category,
          error: err,
        });
      }
    },

    async getSignedReadUrl() {
      throw new Error('Signed URLs are only available when STORAGE_PROVIDER=gcs');
    },
  };
}

export interface GcsFileLike {
  save(
    data: Buffer,
    options?: { resumable?: boolean; contentType?: string; metadata?: Record<string, unknown> },
  ): Promise<unknown>;
  exists(): Promise<[boolean]>;
  getMetadata(): Promise<[{ contentType?: string }]>;
  createReadStream(): Readable;
  delete(options?: { ignoreNotFound?: boolean }): Promise<unknown>;
  getSignedUrl(options: { version: 'v4'; action: 'read'; expires: number }): Promise<[string]>;
}

export interface GcsBucketLike {
  file(name: string): GcsFileLike;
}

export interface GcsStorageLike {
  bucket(name: string): GcsBucketLike;
}

export function createGcsStorageAdapter(options: {
  bucketName: string;
  prefix?: string;
  defaultSignedUrlTtlSeconds?: number;
  client?: GcsStorageLike;
}): StorageAdapter {
  const storageClient: GcsStorageLike =
    options.client ?? (new Storage() as unknown as GcsStorageLike);
  const bucket = storageClient.bucket(options.bucketName);
  const cleanPrefix = (options.prefix ?? '').replace(/^\/+|\/+$/g, '');
  const defaultTtl = options.defaultSignedUrlTtlSeconds ?? 300;

  const toGcsObjectName = (category: StorageCategory, storedPath: string): string => {
    const fileName = normalizeCategoryFilename(category, storedPath);
    return cleanPrefix ? `${cleanPrefix}/${category}/${fileName}` : `${category}/${fileName}`;
  };

  return {
    provider: 'gcs',
    supportsSignedUrls: () => true,

    async putObject(category, originalName, mimeType, buffer) {
      const key = buildSecureObjectKey(category, originalName);
      const objectName = toGcsObjectName(category, key);
      const contentType = inferImageContentType(key, mimeType);
      const file = bucket.file(objectName);
      await file.save(buffer, {
        resumable: false,
        contentType,
        metadata: {
          cacheControl: 'private, max-age=0, no-store',
        },
      });
      return {
        key,
        contentType,
        sizeBytes: buffer.length,
      };
    },

    async getObjectStream(category, storedPath) {
      const objectName = toGcsObjectName(category, storedPath);
      const file = bucket.file(objectName);
      const [exists] = await file.exists();
      if (!exists) {
        throw new NotFoundError(
          category === 'payments'
            ? 'Receipt photo file is missing from storage'
            : 'UPI QR image file is missing on server',
        );
      }
      let contentType = inferImageContentType(objectName);
      try {
        const [meta] = await file.getMetadata();
        if (meta?.contentType) contentType = meta.contentType;
      } catch {
        // fallback to inferred image MIME type
      }
      return {
        stream: file.createReadStream(),
        contentType,
      };
    },

    async deleteObject(category, storedPath) {
      try {
        const objectName = toGcsObjectName(category, storedPath);
        await bucket.file(objectName).delete({ ignoreNotFound: true });
      } catch (err) {
        logger.warn('Failed to delete GCS upload object cleanly', {
          category,
          error: err,
        });
      }
    },

    async getSignedReadUrl(category, storedPath, expiresInSeconds = defaultTtl) {
      const objectName = toGcsObjectName(category, storedPath);
      const file = bucket.file(objectName);
      const [exists] = await file.exists();
      if (!exists) {
        throw new NotFoundError(
          category === 'payments'
            ? 'Receipt photo file is missing from storage'
            : 'UPI QR image file is missing on server',
        );
      }
      const [url] = await file.getSignedUrl({
        version: 'v4',
        action: 'read',
        expires: Date.now() + expiresInSeconds * 1000,
      });
      return url;
    },
  };
}

export const storage: StorageAdapter =
  env.STORAGE_PROVIDER === 'gcs'
    ? createGcsStorageAdapter({
        bucketName: env.GCS_BUCKET_NAME!,
        prefix: env.GCS_UPLOAD_PREFIX,
        defaultSignedUrlTtlSeconds: env.GCS_SIGNED_URL_TTL_SECONDS,
      })
    : createLocalStorageAdapter();
