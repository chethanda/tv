import dotenv from 'dotenv';

export type DbProvider = 'local' | 'postgres' | 'neon';

function parsePgUrl(rawUrl: string, label: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`${label} is not a valid PostgreSQL connection URL.`);
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(`${label} must use the postgres:// or postgresql:// scheme.`);
  }
  if (!parsed.hostname) {
    throw new Error(`${label} is missing a database hostname.`);
  }
  return parsed;
}

export function isNeonHostname(hostname: string): boolean {
  return hostname.toLowerCase().endsWith('.neon.tech');
}

export function isPoolerHostname(hostname: string): boolean {
  return hostname.toLowerCase().includes('-pooler');
}

/**
 * Validate runtime DATABASE_URL without logging credentials or full URLs.
 * Enforces a pooled `-pooler` hostname for Neon runtime (or whenever DB_PROVIDER=neon).
 * Local PostgreSQL / Docker Compose instances remain supported via DB_PROVIDER=local|postgres.
 */
export function validateRuntimeDatabaseUrl(
  rawUrl: string,
  options: { nodeEnv: string; dbProvider: DbProvider },
): void {
  const parsed = parsePgUrl(rawUrl, 'DATABASE_URL');
  const neonTarget = options.dbProvider === 'neon' || isNeonHostname(parsed.hostname);
  const pooledHost = isPoolerHostname(parsed.hostname);

  if (options.dbProvider === 'neon' && !pooledHost) {
    throw new Error(
      'DATABASE_URL must use a pooled "-pooler" hostname when DB_PROVIDER=neon.',
    );
  }

  if (options.nodeEnv === 'production' && neonTarget && !pooledHost) {
    throw new Error(
      'Production Neon runtime DATABASE_URL must use the pooled "-pooler" endpoint.',
    );
  }
}

/**
 * Validate DIRECT_URL for migrations and backup jobs.
 * Never falls back silently to DATABASE_URL in production or Neon configurations,
 * and rejects any `-pooler` endpoint.
 */
export function validateDirectDatabaseUrl(
  rawDirectUrl: string | undefined,
  options: { nodeEnv: string; dbProvider: DbProvider; fallbackDatabaseUrl?: string },
): string {
  const trimmed = rawDirectUrl?.trim();
  const isStrict = options.nodeEnv === 'production' || options.dbProvider === 'neon';

  let candidate = trimmed;
  if (!candidate || candidate === '${DATABASE_URL}') {
    if (isStrict) {
      throw new Error(
        'DIRECT_URL must be explicitly set to a direct non-pooled PostgreSQL endpoint for production/Neon migrations and backups.',
      );
    }
    candidate = options.fallbackDatabaseUrl?.trim();
  }

  if (!candidate) {
    throw new Error('DIRECT_URL is required and cannot be empty.');
  }

  const parsed = parsePgUrl(candidate, 'DIRECT_URL');
  if (isPoolerHostname(parsed.hostname)) {
    throw new Error(
      'DIRECT_URL must point to a direct non-pooled PostgreSQL endpoint (hostname must not contain "-pooler").',
    );
  }

  return candidate;
}

if (require.main === module) {
  dotenv.config();
  const mode = process.argv.includes('--check-runtime') ? 'runtime' : 'direct';
  const nodeEnv = process.env.NODE_ENV || 'development';
  const dbProvider = (process.env.DB_PROVIDER || 'local') as DbProvider;

  try {
    if (mode === 'runtime') {
      if (!process.env.DATABASE_URL) {
        throw new Error('DATABASE_URL is required.');
      }
      validateRuntimeDatabaseUrl(process.env.DATABASE_URL, { nodeEnv, dbProvider });
      console.log('Runtime DATABASE_URL validation passed.');
    } else {
      validateDirectDatabaseUrl(process.env.DIRECT_URL, {
        nodeEnv,
        dbProvider,
        fallbackDatabaseUrl: process.env.DATABASE_URL,
      });
      console.log('Migration/Backup DIRECT_URL validation passed.');
    }
  } catch (err) {
    console.error('Database URL validation failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
