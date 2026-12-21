import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { ConfigError, loadEnvFileIfPresent, requireDatabaseUrl } from '../config.js';
import { createPool } from './pool.js';

const MIGRATION_FILENAME_PATTERN = /^(\d{3,})_[a-z0-9_]+\.sql$/;

export interface MigrationRecord {
  version: string;
  filename: string;
  checksum: string;
}

export interface MigrationResult {
  applied: string[];
  skipped: string[];
  total: number;
}

export interface RunMigrationsOptions {
  pool?: pg.Pool;
  client?: pg.PoolClient;
  migrationsDir?: string;
}

export function resolveMigrationsDir(fromMetaUrl = import.meta.url): string {
  const currentDir = path.dirname(fileURLToPath(fromMetaUrl));
  const candidates = [
    path.resolve(currentDir, '../../migrations'),
    path.resolve(currentDir, '../../../migrations'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error('Unable to locate migrations directory.');
}

function normalizeSql(content: string): string {
  return content.replace(/\r\n/g, '\n');
}

function computeChecksum(normalizedSql: string): string {
  return createHash('sha256').update(normalizedSql, 'utf8').digest('hex');
}

async function loadMigrationFiles(
  migrationsDir: string,
): Promise<Array<{ version: string; filename: string; sql: string; checksum: string }>> {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const sqlEntries = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.sql'));
  const seenVersions = new Set<string>();
  const migrations: Array<{
    version: string;
    numericVersion: bigint;
    filename: string;
    sql: string;
    checksum: string;
  }> = [];

  for (const entry of sqlEntries) {
    const match = MIGRATION_FILENAME_PATTERN.exec(entry.name);
    if (!match || !match[1]) {
      throw new Error(`Invalid migration filename: ${entry.name}`);
    }
    const version = match[1];
    const numericVersion = BigInt(version);
    const key = numericVersion.toString();
    if (seenVersions.has(key)) {
      throw new Error(`Duplicate migration version detected for ${entry.name}`);
    }
    seenVersions.add(key);

    const rawSql = await readFile(path.join(migrationsDir, entry.name), 'utf8');
    const sql = normalizeSql(rawSql);
    migrations.push({
      version,
      numericVersion,
      filename: entry.name,
      sql,
      checksum: computeChecksum(sql),
    });
  }

  migrations.sort((a, b) => (a.numericVersion < b.numericVersion ? -1 : a.numericVersion > b.numericVersion ? 1 : 0));

  return migrations.map(({ version, filename, sql, checksum }) => ({
    version,
    filename,
    sql,
    checksum,
  }));
}

export async function runMigrations(options: RunMigrationsOptions): Promise<MigrationResult> {
  const { pool, client: providedClient } = options;
  if (!providedClient && !pool) {
    throw new Error('runMigrations requires either a pg client or pool.');
  }

  const migrationsDir = options.migrationsDir ?? resolveMigrationsDir();
  const migrations = await loadMigrationFiles(migrationsDir);
  const ownsClient = providedClient === undefined;
  const client = providedClient ?? (await (pool as pg.Pool).connect());

  let shouldDestroyClient = false;
  let lockAcquired = false;

  try {
    await client.query(
      "SELECT pg_advisory_lock(hashtextextended(current_schema() || ':krikbuzz_schema_migrations', 0))",
    );
    lockAcquired = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        filename text NOT NULL,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const existingRows = await client.query<MigrationRecord>(
      'SELECT version, filename, checksum FROM schema_migrations ORDER BY version ASC',
    );
    const existingByVersion = new Map<string, MigrationRecord>();
    for (const row of existingRows.rows) {
      existingByVersion.set(row.version, row);
    }

    const applied: string[] = [];
    const skipped: string[] = [];

    for (const migration of migrations) {
      const existing = existingByVersion.get(migration.version);
      if (existing) {
        if (existing.checksum !== migration.checksum) {
          throw new Error(
            `Checksum mismatch for already-applied migration ${migration.filename} (version ${migration.version}).`,
          );
        }
        skipped.push(migration.filename);
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(migration.sql);
        await client.query(
          'INSERT INTO schema_migrations (version, filename, checksum) VALUES ($1, $2, $3)',
          [migration.version, migration.filename, migration.checksum],
        );
        await client.query('COMMIT');
        applied.push(migration.filename);
      } catch (migrationError) {
        try {
          await client.query('ROLLBACK');
        } catch {
          shouldDestroyClient = true;
        }
        throw migrationError;
      }
    }

    return {
      applied,
      skipped,
      total: migrations.length,
    };
  } finally {
    if (lockAcquired && !shouldDestroyClient) {
      try {
        await client.query(
          "SELECT pg_advisory_unlock(hashtextextended(current_schema() || ':krikbuzz_schema_migrations', 0))",
        );
      } catch {
        shouldDestroyClient = true;
      }
    }
    if (ownsClient) {
      client.release(shouldDestroyClient);
    }
  }
}

function isDirectExecution(): boolean {
  const entryPath = process.argv[1];
  if (!entryPath) {
    return false;
  }
  return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(entryPath);
}

async function main(): Promise<void> {
  loadEnvFileIfPresent();
  const databaseUrl = requireDatabaseUrl();
  const pool = createPool({
    connectionString: databaseUrl,
    max: 2,
    onError: (code) => {
      process.stderr.write(`Migration pool error (${code})\n`);
    },
  });

  try {
    const result = await runMigrations({ pool });
    process.stdout.write(
      `Migrations complete: applied=${result.applied.length} skipped=${result.skipped.length} total=${result.total}\n`,
    );
    if (result.applied.length > 0) {
      process.stdout.write(`Applied: ${result.applied.join(', ')}\n`);
    }
  } finally {
    await pool.end();
  }
}

if (isDirectExecution()) {
  main().catch((error: unknown) => {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
    } else if (error instanceof Error) {
      const code = (error as { code?: unknown }).code;
      const suffix = typeof code === 'string' ? ` (code: ${code})` : '';
      process.stderr.write(`Migration failed: ${error.name}${suffix}\n`);
    } else {
      process.stderr.write('Migration failed with an unknown error.\n');
    }
    process.exitCode = 1;
  });
}
