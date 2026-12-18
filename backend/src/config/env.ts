import dotenv from 'dotenv';
import { z } from 'zod';
import {
  DbProvider,
  validateDirectDatabaseUrl,
  validateRuntimeDatabaseUrl,
} from './dbValidation';
import { logger } from './logger';

dotenv.config();

function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DB_PROVIDER: z.enum(['local', 'postgres', 'neon']).default('local'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DIRECT_URL: z.string().optional(),
  DB_POOL_LIMIT: z.coerce.number().int().min(1).max(50).default(5),
  DB_POOL_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(60).default(15),
  DB_CONNECT_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(30).default(10),
  TX_MAX_WAIT_MS: z.coerce.number().int().min(500).max(30000).default(5000),
  TX_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
  IMPORT_PREVIEW_TX_TIMEOUT_MS: z.coerce.number().int().min(5000).max(120000).default(30000),
  IMPORT_CONFIRM_TX_TIMEOUT_MS: z.coerce.number().int().min(5000).max(180000).default(60000),
  HEALTH_CHECK_TIMEOUT_MS: z.coerce.number().int().min(500).max(5000).default(1800),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).optional(),
  STORAGE_PROVIDER: z.enum(['local', 'gcs']).default('local'),
  GCS_BUCKET_NAME: z.string().trim().optional(),
  GCS_UPLOAD_PREFIX: z.string().trim().default(''),
  GCS_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  APP_TIMEZONE: z.string().trim().default('Asia/Kolkata'),
  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 characters'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 characters'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  CORS_ORIGIN: z.string().default('*'),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().int().positive().default(10),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  logger.error('Invalid environment configuration', {
    fields: Object.keys(parsed.error.flatten().fieldErrors),
  });
  process.exit(1);
}

if (!isValidTimeZone(parsed.data.APP_TIMEZONE)) {
  logger.error('Invalid APP_TIMEZONE configuration', { appTimezone: parsed.data.APP_TIMEZONE });
  process.exit(1);
}

// Keep process TZ aligned with APP_TIMEZONE if TZ is unset (e.g. Cloud Run container UTC default).
if (!process.env.TZ) {
  process.env.TZ = parsed.data.APP_TIMEZONE;
}

try {
  validateRuntimeDatabaseUrl(parsed.data.DATABASE_URL, {
    nodeEnv: parsed.data.NODE_ENV,
    dbProvider: parsed.data.DB_PROVIDER as DbProvider,
  });

  if (parsed.data.DIRECT_URL && parsed.data.DIRECT_URL !== '${DATABASE_URL}') {
    validateDirectDatabaseUrl(parsed.data.DIRECT_URL, {
      nodeEnv: parsed.data.NODE_ENV,
      dbProvider: parsed.data.DB_PROVIDER as DbProvider,
    });
  }
} catch (err) {
  logger.error('Database URL configuration error', { error: err });
  process.exit(1);
}

if (parsed.data.STORAGE_PROVIDER === 'gcs' && !parsed.data.GCS_BUCKET_NAME) {
  logger.error('GCS_BUCKET_NAME is required when STORAGE_PROVIDER=gcs');
  process.exit(1);
}

const rawDirectUrl = parsed.data.DIRECT_URL?.trim();
const resolvedDirectUrl =
  !rawDirectUrl || rawDirectUrl === '${DATABASE_URL}'
    ? parsed.data.NODE_ENV === 'production' || parsed.data.DB_PROVIDER === 'neon'
      ? undefined
      : parsed.data.DATABASE_URL
    : rawDirectUrl;

const trustProxyHops =
  parsed.data.TRUST_PROXY_HOPS !== undefined
    ? parsed.data.TRUST_PROXY_HOPS
    : parsed.data.NODE_ENV === 'production'
      ? 1
      : 0;

export const env = {
  ...parsed.data,
  DIRECT_URL: resolvedDirectUrl,
  TRUST_PROXY_HOPS: trustProxyHops,
};
