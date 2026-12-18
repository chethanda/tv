import path from 'path';
import multer from 'multer';
import { env } from '../config/env';
import { LOCAL_STORAGE_DIRS } from '../config/storage';
import { BadRequestError } from '../utils/errors';

const ALLOWED_EXTENSIONS = new Set(['.xlsx']);
const ALLOWED_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream', // Some mobile clients upload .xlsx with octet-stream
]);

export const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_UPLOAD_SIZE_MB * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIMES.has(file.mimetype)) {
      return cb(new BadRequestError('Only valid .xlsx Excel files are supported'));
    }
    cb(null, true);
  },
});

export const PAYMENT_PHOTOS_DIR = LOCAL_STORAGE_DIRS.payments;
export const UPI_QR_DIR = LOCAL_STORAGE_DIRS['upi-qr'];

const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/octet-stream',
]);

/** Creates a size-limited single-image Multer memory-upload middleware. */
function createImageUpload(invalidMessage: string) {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: 5 * 1024 * 1024, // 5MB max per image
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '.jpg').toLowerCase();
      if (!ALLOWED_IMAGE_EXTENSIONS.has(ext) || !ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
        return cb(new BadRequestError(invalidMessage));
      }
      cb(null, true);
    },
  });
}

export const paymentPhotoUpload = createImageUpload(
  'Only JPG, PNG, or WEBP receipt photos are supported',
);

export const upiQrUpload = createImageUpload(
  'Only JPG, PNG, or WEBP UPI scanner QR images are supported',
);
