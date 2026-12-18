import app from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { disconnectPrisma } from './config/prisma';

const server = app.listen(env.PORT, () => {
  logger.info('Cable TV Management API listening', {
    port: env.PORT,
    nodeEnv: env.NODE_ENV,
    dbProvider: env.DB_PROVIDER,
    storageProvider: env.STORAGE_PROVIDER,
    appTimezone: env.APP_TIMEZONE,
    trustProxyHops: env.TRUST_PROXY_HOPS,
  });
});

// Keep above Cloud Run / Google Front End idle keep-alive timeout (~60s) to avoid 502 races.
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

let isShuttingDown = false;

async function shutdown(signal: string) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  logger.info('Shutdown signal received; draining HTTP connections and closing Prisma pool', {
    signal,
  });

  const forceTimer = setTimeout(async () => {
    logger.error('Shutdown timed out; forcing Prisma disconnect and exit', {
      shutdownTimeoutMs: env.SHUTDOWN_TIMEOUT_MS,
    });
    await disconnectPrisma();
    process.exit(1);
  }, env.SHUTDOWN_TIMEOUT_MS);
  forceTimer.unref();

  server.closeIdleConnections?.();
  server.close(async (err) => {
    clearTimeout(forceTimer);
    if (err) {
      logger.error('Error closing HTTP server during shutdown', { error: err });
    }
    await disconnectPrisma();
    process.exit(err ? 1 : 0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
