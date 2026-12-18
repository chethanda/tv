import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const CLOUD_SEVERITY: Record<LogLevel, string> = {
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARNING',
  error: 'ERROR',
};

const SENSITIVE_KEY_PARTS = [
  'password',
  'pass',
  'token',
  'secret',
  'authorization',
  'cookie',
  'database_url',
  'direct_url',
  'connectionstring',
  'jwt',
  'phnumber',
  'phone',
  'upiid',
  'vcnumber',
];

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9_]/g, '');
  return SENSITIVE_KEY_PARTS.some((part) => normalized.includes(part));
}

export function scrubUrlCredentials(text: string): string {
  return text.replace(/(postgres(?:ql)?:\/\/)([^@\s]+)(@)/gi, '$1[REDACTED]$3');
}

function safeReadProperty(obj: Record<string, unknown>, key: string): unknown {
  try {
    return obj[key];
  } catch {
    return '[UNREADABLE]';
  }
}

export function sanitizeLogContext(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'symbol') return value.toString();
  if (typeof value === 'function') return '[FUNCTION]';
  if (typeof value === 'string') return scrubUrlCredentials(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;

  if (depth > 4) return '[TRUNCATED]';

  if (typeof value === 'object') {
    const obj = value as object;
    if (seen.has(obj)) return '[CIRCULAR]';
    seen.add(obj);

    try {
      if (value instanceof Error) {
        const out: Record<string, unknown> = {};
        try {
          out.name = typeof value.name === 'string' ? value.name : 'Error';
          out.message =
            typeof value.message === 'string'
              ? scrubUrlCredentials(value.message)
              : 'Error';
          const maybeCode = (value as { code?: unknown }).code;
          if (typeof maybeCode === 'string' || typeof maybeCode === 'number') {
            out.code = maybeCode;
          }
          const maybeStatus = (value as { statusCode?: unknown }).statusCode;
          if (typeof maybeStatus === 'number') {
            out.statusCode = maybeStatus;
          }
          const maybeCause = (value as { cause?: unknown }).cause;
          if (maybeCause !== undefined) {
            out.cause = sanitizeLogContext(maybeCause, depth + 1, seen);
          }
        } catch {
          out.name = out.name ?? 'Error';
          out.message = out.message ?? '[UNREADABLE_ERROR]';
        }
        return out;
      }

      if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? '[INVALID_DATE]' : value.toISOString();
      }

      if (Array.isArray(value)) {
        return value.slice(0, 20).map((item) => sanitizeLogContext(item, depth + 1, seen));
      }

      // Copy enumerated properties into a clean plain object so custom throwing `.toJSON()` methods are never invoked.
      const clean: Record<string, unknown> = {};
      const record = value as Record<string, unknown>;
      for (const k of Object.keys(record)) {
        if (k === 'toJSON') continue;
        if (isSensitiveKey(k)) {
          clean[k] = '[REDACTED]';
        } else {
          const propVal = safeReadProperty(record, k);
          clean[k] = sanitizeLogContext(propVal, depth + 1, seen);
        }
      }
      return clean;
    } finally {
      seen.delete(obj);
    }
  }

  return String(value);
}

function getConfiguredLevel(): LogLevel {
  const raw = (process.env.LOG_LEVEL || 'info').toLowerCase();
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') {
    return raw;
  }
  return 'info';
}

export interface LogEntryInput {
  requestId?: string;
  [key: string]: unknown;
}

export function formatLogRecord(
  level: LogLevel,
  message: string,
  context?: LogEntryInput,
): string {
  const timestamp = new Date().toISOString();
  const severity = CLOUD_SEVERITY[level];
  const safeMessage =
    typeof message === 'string' ? scrubUrlCredentials(message) : String(message);

  try {
    const cleanContext = context
      ? (sanitizeLogContext(context) as Record<string, unknown>)
      : undefined;
    const payload = {
      timestamp,
      severity,
      level,
      ...(cleanContext && typeof cleanContext === 'object' ? cleanContext : {}),
      message: safeMessage,
    };
    return JSON.stringify(payload);
  } catch {
    return JSON.stringify({
      timestamp,
      severity,
      level,
      message: safeMessage,
      serializationFallback: true,
    });
  }
}

function writeLineSafe(stream: NodeJS.WriteStream, line: string): void {
  try {
    stream.write(`${line}\n`);
  } catch {
    // Fallback without throwing or re-entering logger
    try {
      if (stream !== process.stderr) {
        process.stderr.write(`${line}\n`);
      }
    } catch {
      // Output streams unavailable; do not crash application handler
    }
  }
}

function emit(level: LogLevel, message: string, context?: LogEntryInput): void {
  try {
    const configured = getConfiguredLevel();
    if (LEVEL_RANK[level] < LEVEL_RANK[configured]) {
      return;
    }
    const line = formatLogRecord(level, message, context);
    if (level === 'error' || level === 'warn') {
      writeLineSafe(process.stderr, line);
    } else {
      writeLineSafe(process.stdout, line);
    }
  } catch {
    // Logging must never crash a request handler
  }
}

export const logger = {
  debug: (message: string, context?: LogEntryInput) => emit('debug', message, context),
  info: (message: string, context?: LogEntryInput) => emit('info', message, context),
  warn: (message: string, context?: LogEntryInput) => emit('warn', message, context),
  error: (message: string, context?: LogEntryInput) => emit('error', message, context),
};

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

export function requestLoggerMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incomingId = req.header('x-request-id')?.trim();
  const requestId =
    incomingId && /^[a-zA-Z0-9._-]{4,64}$/.test(incomingId) ? incomingId : crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const latencyMs = Number((Number(process.hrtime.bigint() - start) / 1e6).toFixed(2));
    const isHealthProbe = req.path === '/health' || req.path === '/health/ready';
    const level: LogLevel =
      res.statusCode >= 500
        ? 'error'
        : res.statusCode >= 400
          ? 'warn'
          : isHealthProbe
            ? 'debug'
            : 'info';

    emit(level, 'HTTP request completed', {
      requestId,
      method: req.method,
      path: req.originalUrl?.split('?')[0] ?? req.path,
      statusCode: res.statusCode,
      latencyMs,
      clientIp: req.ip,
      userRole: req.user?.role,
    });
  });

  next();
}
