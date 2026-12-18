import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const PS1_SCRIPT = path.resolve(__dirname, '../../scripts/backup-db.ps1');
const SH_SCRIPT = path.resolve(__dirname, '../../scripts/backup-db.sh');

function runPsDryRun(envOverrides: Record<string, string | undefined>) {
  const cleanEnv = { ...process.env };
  delete cleanEnv.DATABASE_URL;
  delete cleanEnv.DIRECT_URL;
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete cleanEnv[k];
    else cleanEnv[k] = v;
  }

  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS1_SCRIPT, '-DryRun'],
    { env: cleanEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
}

describe('Backup scripts validation (dry-run only, no real DB connection)', () => {
  it('fails cleanly when DIRECT_URL is missing or uses ${DATABASE_URL}', () => {
    expect(() =>
      runPsDryRun({ DATABASE_URL: 'postgresql://postgres:secret123@127.0.0.1:5433/cable_tv_db' }),
    ).toThrow();

    expect(() =>
      runPsDryRun({ DIRECT_URL: '${DATABASE_URL}' }),
    ).toThrow();
  });

  it('rejects pooled -pooler endpoints cleanly without exposing credentials', () => {
    const secret = 'PoolSecretValue88!';
    try {
      runPsDryRun({
        DIRECT_URL: `postgresql://neondb_owner:${secret}@ep-sample-pooler.us-east-2.aws.neon.tech/cable_tv_db?sslmode=require`,
      });
      throw new Error('Expected backup script to reject -pooler endpoint');
    } catch (err: any) {
      const combined = `${err.stdout ?? ''}${err.stderr ?? ''}`;
      expect(combined).toContain('-pooler');
      expect(combined).not.toContain(secret);
    }
  });

  it('constructs dry-run pg_dump command cleanly for direct endpoint without leaking credentials', () => {
    const secret = 'DirectSecretValue77!';
    const out = runPsDryRun({
      DIRECT_URL: `postgresql://neondb_owner:${secret}@ep-sample.us-east-2.aws.neon.tech/cable_tv_db?sslmode=require`,
    });

    expect(out).toContain('DRY_RUN: Verified non-pooled DIRECT_URL host (ep-sample.us-east-2.aws.neon.tech).');
    expect(out).toContain('pg_dump <DIRECT_URL_REDACTED>');
    expect(out).toContain('pg_restore --clean --if-exists');
    expect(out).not.toContain(secret);
    expect(out).not.toContain('neondb_owner');
  });

  it('keeps backup-db.sh POSIX-portable (no GNU sed /I flag) with strict DIRECT_URL checks', () => {
    const shContent = fs.readFileSync(SH_SCRIPT, 'utf8');
    expect(shContent.startsWith('#!/usr/bin/env sh')).toBe(true);
    expect(shContent).toContain('DIRECT_VAL="${DIRECT_URL:-}"');
    expect(shContent).toContain('grep -qi -- \'-pooler\'');
    expect(shContent).toContain('--dry-run');
    expect(shContent).toContain('RETENTION_DAYS="${RETENTION_DAYS:-14}"');
    expect(shContent).not.toMatch(/\|\s*sed\b[^\n]*\/I\b/);
    expect(shContent).toContain('tolower(');
  });
});
