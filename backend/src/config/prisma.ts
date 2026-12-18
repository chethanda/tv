import { Prisma, PrismaClient } from '@prisma/client';
import { env } from './env';

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  probePrisma?: PrismaClient;
};

/**
 * Append bounded connection pool and timeout query parameters if not already
 * specified in DATABASE_URL (or override when explicitly configured in env).
 * Note: `?pgbouncer=true` is NOT injected automatically because Neon uses
 * PgBouncer 1.22.0+ with protocol-level prepared statement support; preserve it
 * in DATABASE_URL only when targeting legacy PgBouncer < 1.21.0.
 */
export function buildRuntimeDatabaseUrl(
  rawUrl: string,
  overrides?: { connectionLimit?: number; poolTimeoutSeconds?: number; connectTimeoutSeconds?: number },
): string {
  try {
    const parsed = new URL(rawUrl);

    if (overrides?.connectionLimit !== undefined) {
      parsed.searchParams.set('connection_limit', String(overrides.connectionLimit));
    } else if (process.env.DB_POOL_LIMIT !== undefined || !parsed.searchParams.has('connection_limit')) {
      parsed.searchParams.set('connection_limit', String(env.DB_POOL_LIMIT));
    }

    if (overrides?.poolTimeoutSeconds !== undefined) {
      parsed.searchParams.set('pool_timeout', String(overrides.poolTimeoutSeconds));
    } else if (process.env.DB_POOL_TIMEOUT_SECONDS !== undefined || !parsed.searchParams.has('pool_timeout')) {
      parsed.searchParams.set('pool_timeout', String(env.DB_POOL_TIMEOUT_SECONDS));
    }

    if (overrides?.connectTimeoutSeconds !== undefined) {
      parsed.searchParams.set('connect_timeout', String(overrides.connectTimeoutSeconds));
    } else if (process.env.DB_CONNECT_TIMEOUT_SECONDS !== undefined || !parsed.searchParams.has('connect_timeout')) {
      parsed.searchParams.set('connect_timeout', String(env.DB_CONNECT_TIMEOUT_SECONDS));
    }

    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

const runtimeDatabaseUrl = buildRuntimeDatabaseUrl(env.DATABASE_URL);

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasources: { db: { url: runtimeDatabaseUrl } },
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

// Persist singleton across all environments to prevent duplicate connection pools.
globalForPrisma.prisma = prisma;

function getProbePrisma(): PrismaClient {
  if (!globalForPrisma.probePrisma) {
    const probeUrl = buildRuntimeDatabaseUrl(env.DATABASE_URL, {
      connectionLimit: 1,
      poolTimeoutSeconds: 1,
      connectTimeoutSeconds: 1,
    });
    globalForPrisma.probePrisma = new PrismaClient({
      datasources: { db: { url: probeUrl } },
      log: ['error'],
    });
  }
  return globalForPrisma.probePrisma;
}

export const TX_OPTIONS = {
  default: {
    maxWait: env.TX_MAX_WAIT_MS,
    timeout: env.TX_TIMEOUT_MS,
  },
  payment: {
    maxWait: env.TX_MAX_WAIT_MS,
    timeout: env.TX_TIMEOUT_MS,
  },
  importPreview: {
    maxWait: Math.max(env.TX_MAX_WAIT_MS, 10000),
    timeout: env.IMPORT_PREVIEW_TX_TIMEOUT_MS,
  },
  importConfirm: {
    maxWait: Math.max(env.TX_MAX_WAIT_MS, 10000),
    timeout: env.IMPORT_CONFIRM_TX_TIMEOUT_MS,
  },
} as const;

const TRANSIENT_PRISMA_CODES = new Set(['P1001', 'P1002', 'P1017', 'P2024']);

export function isTransientConnectionError(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    return TRANSIENT_PRISMA_CODES.has(err.code);
  }
  if (err instanceof Prisma.PrismaClientInitializationError) {
    return true;
  }
  if (err instanceof Error) {
    const msg = err.message;
    return (
      msg.includes('ECONNRESET') ||
      msg.includes('ETIMEDOUT') ||
      msg.includes("Can't reach database server") ||
      msg.includes('Connection terminated unexpectedly')
    );
  }
  return false;
}

/**
 * Bounded exponential-jitter retry helper strictly for safe, read-only operations.
 * Never wrap non-idempotent writes (payments, reversals, import confirmations) in retries.
 */
export async function withReadRetry<T>(
  operation: () => Promise<T>,
  maxRetries = 2,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (err) {
      if (attempt >= maxRetries || !isTransientConnectionError(err)) {
        throw err;
      }
      attempt += 1;
      const delayMs = 100 * attempt + Math.floor(Math.random() * 50);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

/**
 * Readiness probe using a dedicated 1-connection pool (`connection_limit=1`, `pool_timeout=1`,
 * `connect_timeout=1`) + server-side `SET LOCAL statement_timeout`, ensuring `< 2s` return
 * both during main-pool saturation and database outages without leaking dangling queries.
 */
export async function checkDatabaseHealth(): Promise<{
  ok: boolean;
  latencyMs: number;
  error?: string;
}> {
  const start = process.hrtime.bigint();
  const budgetMs = Math.min(env.HEALTH_CHECK_TIMEOUT_MS, 1800);
  const sqlTimeoutMs = Math.max(500, budgetMs - 300);
  const probeClient = getProbePrisma();

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      probeClient.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${sqlTimeoutMs}`);
          await tx.$queryRaw`SELECT 1`;
        },
        { maxWait: 1000, timeout: budgetMs - 100 },
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Database readiness probe timed out')), budgetMs);
        timer.unref?.();
      }),
    ]);

    const latencyMs = Number(process.hrtime.bigint() - start) / 1e6;
    return { ok: true, latencyMs: Number(latencyMs.toFixed(2)) };
  } catch (err) {
    const latencyMs = Number(process.hrtime.bigint() - start) / 1e6;
    return {
      ok: false,
      latencyMs: Number(latencyMs.toFixed(2)),
      error: err instanceof Error ? err.message : 'Database readiness check failed',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function disconnectPrisma(): Promise<void> {
  await Promise.allSettled([
    prisma.$disconnect(),
    globalForPrisma.probePrisma ? globalForPrisma.probePrisma.$disconnect() : Promise.resolve(),
  ]);
}
