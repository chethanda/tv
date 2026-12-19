import compression from 'compression';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env';
import { requestLoggerMiddleware } from './config/logger';
import { checkDatabaseHealth } from './config/prisma';
import { errorHandler } from './middleware/errorHandler';
import adminsRoutes from './modules/admins/admins.routes';
import auditRoutes from './modules/audit-logs/audit.routes';
import authRoutes from './modules/auth/auth.routes';
import importsRoutes from './modules/customer-imports/imports.routes';
import customersRoutes from './modules/customers/customers.routes';
import dashboardRoutes from './modules/dashboard/dashboard.routes';
import handoversRoutes from './modules/handovers/handovers.routes';
import localitiesRoutes from './modules/localities/localities.routes';
import paymentsRoutes from './modules/payments/payments.routes';
import reportsRoutes from './modules/reports/reports.routes';
import workersRoutes from './modules/workers/workers.routes';

const app = express();

// Disable Express ETag and force no-store on /api so OkHttp/mobile clients never serve stale 304 responses across role switches or mutations.
app.set('etag', false);

// Trust only the exact configured reverse-proxy hop count (1 for Cloud Run GFE, 2 for External ALB + Cloud Run, 0 locally)
// so client-injected X-Forwarded-For values cannot spoof req.ip or bypass rate limits.
app.set('trust proxy', env.TRUST_PROXY_HOPS);

app.use(helmet());
app.use(
  cors({
    origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(',').map((s) => s.trim()),
    credentials: true,
  }),
);
app.use(compression());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(requestLoggerMiddleware);
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  next();
});

if (env.NODE_ENV !== 'test') {
  app.use(
    '/api',
    rateLimit({
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      max: env.RATE_LIMIT_MAX,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        success: false,
        error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later.' },
      },
    }),
  );
}

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.get('/health/ready', async (_req, res) => {
  const health = await checkDatabaseHealth();
  if (!health.ok) {
    return res.status(503).json({
      status: 'not_ready',
      db: 'unavailable',
      latencyMs: health.latencyMs,
      timestamp: new Date().toISOString(),
      ...(env.NODE_ENV !== 'production' && health.error ? { reason: health.error } : {}),
    });
  }

  return res.json({
    status: 'ready',
    db: 'connected',
    latencyMs: health.latencyMs,
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/admins', adminsRoutes);
app.use('/api/workers', workersRoutes);
app.use('/api/localities', localitiesRoutes);
app.use('/api/customers', customersRoutes);
app.use('/api/customer-imports', importsRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/handovers', handoversRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/audit-logs', auditRoutes);

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    error: { code: 'NOT_FOUND', message: 'API endpoint not found' },
  });
});

app.use(errorHandler);

export default app;
