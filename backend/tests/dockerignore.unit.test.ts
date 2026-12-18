import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const DOCKERIGNORE_PATH = path.resolve(__dirname, '../.dockerignore');

function evaluateDockerIgnore(patterns: string[], relPath: string): boolean {
  let ignored = false;
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = cleanRel.split('/');
  const baseName = segments[segments.length - 1];

  for (const rawLine of patterns) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const negate = line.startsWith('!');
    const pat = (negate ? line.slice(1) : line).replace(/^\/+/, '');

    let matched = false;
    if (pat === cleanRel || pat === baseName || segments[0] === pat) {
      matched = true;
    } else if (pat.includes('/') || pat.includes('*')) {
      const regexSrc = pat
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*/g, '::DOUBLE_STAR::')
        .replace(/\*/g, '[^/]*')
        .replace(/::DOUBLE_STAR::/g, '.*');
      const re = new RegExp(`^${regexSrc}$`);
      matched = re.test(cleanRel) || (!pat.includes('/') && re.test(baseName));
    }

    if (matched) {
      ignored = !negate;
    }
  }
  return ignored;
}

describe('.dockerignore & Dockerfile build-context hygiene', () => {
  const patterns = fs.readFileSync(DOCKERIGNORE_PATH, 'utf8').split(/\r?\n/);

  it('excludes secrets, uploads, backups, node_modules, dist, and arbitrary SQL dumps', () => {
    expect(evaluateDockerIgnore(patterns, '.env')).toBe(true);
    expect(evaluateDockerIgnore(patterns, '.env.production')).toBe(true);
    expect(evaluateDockerIgnore(patterns, 'uploads/payments/abc.png')).toBe(true);
    expect(evaluateDockerIgnore(patterns, 'backups/prod.dump')).toBe(true);
    expect(evaluateDockerIgnore(patterns, 'node_modules/@prisma/client/index.js')).toBe(true);
    expect(evaluateDockerIgnore(patterns, 'dist/server.js')).toBe(true);
    expect(evaluateDockerIgnore(patterns, 'local_dump.sql')).toBe(true);
    expect(evaluateDockerIgnore(patterns, 'backups/cable_tv.sql')).toBe(true);
    expect(evaluateDockerIgnore(patterns, 'cable_tv_db.dump')).toBe(true);
  });

  it('preserves Prisma migration SQL files and safe .env.example', () => {
    expect(evaluateDockerIgnore(patterns, 'prisma/schema.prisma')).toBe(false);
    expect(
      evaluateDockerIgnore(patterns, 'prisma/migrations/20261217051959_init/migration.sql'),
    ).toBe(false);
    expect(
      evaluateDockerIgnore(
        patterns,
        'prisma/migrations/20261217104500_p03_customer_search_indexes/migration.sql',
      ),
    ).toBe(false);
    expect(evaluateDockerIgnore(patterns, '.env.example')).toBe(false);
  });
});
