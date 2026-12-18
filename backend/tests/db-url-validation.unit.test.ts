import { describe, expect, it } from 'vitest';
import {
  validateDirectDatabaseUrl,
  validateRuntimeDatabaseUrl,
} from '../src/config/dbValidation';

describe('Database URL validation (runtime pooled vs direct migrations/backups)', () => {
  it('enforces -pooler hostname on Neon runtime DATABASE_URL without leaking secrets', () => {
    const secret = 'SuperSecretPass99!';
    const unpooledNeon = `postgresql://neondb_owner:${secret}@ep-cool-bird-1234.us-east-2.aws.neon.tech/cable_tv_db?sslmode=require`;
    const pooledNeon = `postgresql://neondb_owner:${secret}@ep-cool-bird-1234-pooler.us-east-2.aws.neon.tech/cable_tv_db?sslmode=require&connection_limit=5`;

    expect(() =>
      validateRuntimeDatabaseUrl(pooledNeon, { nodeEnv: 'production', dbProvider: 'neon' }),
    ).not.toThrow();

    try {
      validateRuntimeDatabaseUrl(unpooledNeon, { nodeEnv: 'production', dbProvider: 'neon' });
      throw new Error('Expected validation error');
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).toContain('-pooler');
      expect(msg).not.toContain(secret);
      expect(msg).not.toContain('neondb_owner');
    }
  });

  it('allows local/Docker PostgreSQL in production when explicitly configured via DB_PROVIDER=postgres|local', () => {
    const dockerUrl = 'postgresql://postgres:localpw@postgres:5432/cable_tv_db?schema=public';
    expect(() =>
      validateRuntimeDatabaseUrl(dockerUrl, { nodeEnv: 'production', dbProvider: 'postgres' }),
    ).not.toThrow();
    expect(() =>
      validateRuntimeDatabaseUrl(dockerUrl, { nodeEnv: 'development', dbProvider: 'local' }),
    ).not.toThrow();
  });

  it('requires explicit non-pooled DIRECT_URL in production/Neon and rejects fallback or -pooler hosts', () => {
    const secret = 'DirectSecretPass42!';
    const pooled = `postgresql://neondb_owner:${secret}@ep-cool-bird-pooler.us-east-2.aws.neon.tech/cable_tv_db`;
    const direct = `postgresql://neondb_owner:${secret}@ep-cool-bird.us-east-2.aws.neon.tech/cable_tv_db?sslmode=require`;

    expect(() =>
      validateDirectDatabaseUrl(undefined, {
        nodeEnv: 'production',
        dbProvider: 'neon',
        fallbackDatabaseUrl: pooled,
      }),
    ).toThrow(/DIRECT_URL must be explicitly set/);

    expect(() =>
      validateDirectDatabaseUrl('${DATABASE_URL}', {
        nodeEnv: 'production',
        dbProvider: 'local',
        fallbackDatabaseUrl: direct,
      }),
    ).toThrow(/DIRECT_URL must be explicitly set/);

    try {
      validateDirectDatabaseUrl(pooled, { nodeEnv: 'production', dbProvider: 'neon' });
      throw new Error('Expected pooled DIRECT_URL rejection');
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).toContain('-pooler');
      expect(msg).not.toContain(secret);
    }

    expect(
      validateDirectDatabaseUrl(direct, { nodeEnv: 'production', dbProvider: 'neon' }),
    ).toBe(direct);
  });

  it('preserves local development fallback when running locally', () => {
    const localUrl = 'postgresql://postgres:local@127.0.0.1:5433/cable_tv_db?schema=public';
    expect(
      validateDirectDatabaseUrl('${DATABASE_URL}', {
        nodeEnv: 'development',
        dbProvider: 'local',
        fallbackDatabaseUrl: localUrl,
      }),
    ).toBe(localUrl);
  });
});
