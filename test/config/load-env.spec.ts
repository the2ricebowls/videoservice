import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { loadEnvironment } from '../../src/config/load-env';

describe('loadEnvironment', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  afterEach(() => {
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it('loads missing variables from an env file', () => {
    delete process.env.DATABASE_URL;

    const tempDir = mkdtempSync(join(tmpdir(), 'tachrieng-env-'));
    const envFilePath = join(tempDir, '.env.test');

    try {
      writeFileSync(envFilePath, 'DATABASE_URL=postgresql://runtime:test@localhost:5432/postgres\n');

      loadEnvironment(envFilePath);

      expect(process.env.DATABASE_URL).toBe(
        'postgresql://runtime:test@localhost:5432/postgres'
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('does not override variables that are already present in the process environment', () => {
    process.env.DATABASE_URL = 'postgresql://shell:priority@localhost:5432/postgres';

    const tempDir = mkdtempSync(join(tmpdir(), 'tachrieng-env-'));
    const envFilePath = join(tempDir, '.env.test');

    try {
      writeFileSync(envFilePath, 'DATABASE_URL=postgresql://file:secondary@localhost:5432/postgres\n');

      loadEnvironment(envFilePath);

      expect(process.env.DATABASE_URL).toBe(
        'postgresql://shell:priority@localhost:5432/postgres'
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
