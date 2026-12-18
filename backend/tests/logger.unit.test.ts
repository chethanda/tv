import { describe, expect, it, vi } from 'vitest';
import { formatLogRecord, logger, sanitizeLogContext } from '../src/config/logger';

describe('Structured logger, crash protection & secret redaction', () => {
  it('outputs structured JSON with timestamp, severity, requestId and preserves Prisma error code', () => {
    const raw = formatLogRecord('error', 'Database pool failure', {
      requestId: 'req-abc-123',
      prismaCode: 'P2024',
      statusCode: 503,
      password: 'should-be-redacted',
      accessToken: 'jwt-secret-value',
      phNumber: '9876543210',
      upiId: 'merchant@upi',
      err: new Error('Connection failed for postgresql://admin:secretPass99@ep-host/db'),
    });

    const parsed = JSON.parse(raw);
    expect(parsed.timestamp).toBeTruthy();
    expect(parsed.severity).toBe('ERROR');
    expect(parsed.requestId).toBe('req-abc-123');
    expect(parsed.prismaCode).toBe('P2024');
    expect(parsed.statusCode).toBe(503);
    expect(parsed.password).toBe('[REDACTED]');
    expect(parsed.accessToken).toBe('[REDACTED]');
    expect(parsed.phNumber).toBe('[REDACTED]');
    expect(parsed.upiId).toBe('[REDACTED]');
    expect(parsed.err.message).not.toContain('secretPass99');
    expect(parsed.err.message).toContain('[REDACTED]');
  });

  it('handles direct and nested circular references safely via WeakSet', () => {
    const direct: Record<string, unknown> = { label: 'direct' };
    direct.self = direct;

    const root: Record<string, unknown> = { a: { b: {} } };
    ((root.a as Record<string, unknown>).b as Record<string, unknown>).backToRoot = root;

    const raw = formatLogRecord('info', 'Circular test', { direct, root });
    const parsed = JSON.parse(raw);

    expect(parsed.direct.label).toBe('direct');
    expect(parsed.direct.self).toBe('[CIRCULAR]');
    expect(parsed.root.a.b.backToRoot).toBe('[CIRCULAR]');
  });

  it('protects against throwing custom toJSON(), throwing getters, and BigInt values', () => {
    const evilToJson = {
      safeField: 'preserved',
      toJSON() {
        throw new Error('toJSON exploded');
      },
    };
    const throwingGetter: Record<string, unknown> = { ok: true };
    Object.defineProperty(throwingGetter, 'boom', {
      enumerable: true,
      get() {
        throw new Error('getter exploded');
      },
    });

    const raw = formatLogRecord('warn', 'Hostile context', {
      evilToJson,
      throwingGetter,
      bigCount: BigInt('9007199254740993123'),
    });

    const parsed = JSON.parse(raw);
    expect(parsed.evilToJson.safeField).toBe('preserved');
    expect(parsed.throwingGetter.ok).toBe(true);
    expect(parsed.throwingGetter.boom).toBe('[UNREADABLE]');
    expect(parsed.bigCount).toBe('9007199254740993123');
  });

  it('serializes Error objects with cause, code, and statusCode safely', () => {
    const rootErr = new Error('DB socket postgresql://u:pw123@host/db reset');
    const wrappedErr = new Error('Query failed', { cause: rootErr }) as Error & {
      code?: string;
      statusCode?: number;
    };
    wrappedErr.code = 'P1017';
    wrappedErr.statusCode = 503;

    const sanitized = sanitizeLogContext(wrappedErr) as Record<string, any>;
    expect(sanitized.name).toBe('Error');
    expect(sanitized.code).toBe('P1017');
    expect(sanitized.statusCode).toBe(503);
    expect(sanitized.cause.message).not.toContain('pw123');
    expect(sanitized.cause.message).toContain('[REDACTED]');
  });

  it('respects configured LOG_LEVEL threshold', () => {
    const prevLevel = process.env.LOG_LEVEL;
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      process.env.LOG_LEVEL = 'warn';
      logger.debug('debug msg');
      logger.info('info msg');
      logger.warn('warn msg');
      logger.error('error msg');

      expect(stdoutSpy).not.toHaveBeenCalled();
      expect(stderrSpy).toHaveBeenCalledTimes(2);
    } finally {
      if (prevLevel === undefined) delete process.env.LOG_LEVEL;
      else process.env.LOG_LEVEL = prevLevel;
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }
  });

  it('never crashes when stdout or stderr writes throw', () => {
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => {
      throw new Error('EPIPE');
    });
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => {
      throw new Error('EBADF');
    });
    try {
      expect(() => logger.info('stdout fails, stderr fallback also fails')).not.toThrow();
      expect(() => logger.error('stderr fails directly')).not.toThrow();
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }
  });

  it('redacts nested secrets cleanly', () => {
    const sanitized = sanitizeLogContext({
      headers: { Authorization: 'Bearer abc.def.ghi' },
      nested: { direct_url: 'postgresql://u:p@h/d', vcNumber1: 'VC12345', status: 'ACTIVE' },
    }) as Record<string, any>;

    expect(sanitized.headers.Authorization).toBe('[REDACTED]');
    expect(sanitized.nested.direct_url).toBe('[REDACTED]');
    expect(sanitized.nested.vcNumber1).toBe('[REDACTED]');
    expect(sanitized.nested.status).toBe('ACTIVE');
  });
});
