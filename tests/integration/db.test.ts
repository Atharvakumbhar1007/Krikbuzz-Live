import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFileIfPresent, validatePostgresUrl } from '../../server/config.js';
import { runMigrations } from '../../server/db/migrate.js';
import { checkDatabaseReady, createPool } from '../../server/db/pool.js';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const SAFE_SCHEMA_NAME = /^test_kb_[0-9a-f]{16}$/;

function assertSafeTestDatabaseUrl(raw: string | undefined): string {
  if (!raw || raw.trim().length === 0) {
    throw new Error(
      'TEST_DATABASE_URL is required for PostgreSQL integration tests. Refusing to fall back to DATABASE_URL.',
    );
  }
  const validated = validatePostgresUrl(raw, 'TEST_DATABASE_URL');
  const parsed = new URL(validated);
  const hostname = parsed.hostname.toLowerCase();
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, '')).toLowerCase();

  if (!LOOPBACK_HOSTS.has(hostname)) {
    throw new Error(
      `Refusing to run integration tests against non-loopback host "${hostname}". Use a local PostgreSQL test database.`,
    );
  }
  if (/prod|production|staging/.test(dbName)) {
    throw new Error(
      `Refusing to run integration tests against database "${dbName}".`,
    );
  }
  if (!dbName.includes('test')) {
    throw new Error(
      `Refusing to run integration tests against database "${dbName}". Database name must include "test".`,
    );
  }
  if (process.env.DATABASE_URL) {
    try {
      const devUrl = new URL(process.env.DATABASE_URL);
      const devKey = `${devUrl.hostname.toLowerCase()}:${devUrl.port || '5432'}/${decodeURIComponent(devUrl.pathname.replace(/^\/+/, '')).toLowerCase()}`;
      const testKey = `${hostname}:${parsed.port || '5432'}/${dbName}`;
      if (devKey === testKey) {
        throw new Error('TEST_DATABASE_URL must be distinct from DATABASE_URL.');
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('distinct from DATABASE_URL')) {
        throw error;
      }
    }
  }
  return validated;
}

function createSchemaName(): string {
  const name = `test_kb_${randomBytes(8).toString('hex')}`;
  if (!SAFE_SCHEMA_NAME.test(name)) {
    throw new Error('Generated schema name failed safety validation.');
  }
  return name;
}

async function withIsolatedSchema<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient, schemaName: string) => Promise<T>,
): Promise<T> {
  const schemaName = createSchemaName();
  const client = await pool.connect();
  try {
    await client.query(`CREATE SCHEMA "${schemaName}"`);
    await client.query(`SET search_path TO "${schemaName}"`);
    return await fn(client, schemaName);
  } finally {
    try {
      await client.query('SET search_path TO public');
    } catch {
      // Ignore if connection is broken; drop still runs via pool below if needed.
    }
    try {
      if (SAFE_SCHEMA_NAME.test(schemaName)) {
        await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      }
    } finally {
      client.release();
    }
  }
}

let testDatabaseUrl: string;
let pool: pg.Pool;

beforeAll(() => {
  loadEnvFileIfPresent();
  testDatabaseUrl = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  pool = createPool({
    connectionString: testDatabaseUrl,
    max: 4,
    connectionTimeoutMillis: 5000,
  });
});

afterAll(async () => {
  if (pool) {
    await pool.end();
  }
});

describe('PostgreSQL foundation integration tests', () => {
  it('reports readiness via SELECT 1 on a real PostgreSQL connection', async () => {
    const ready = await checkDatabaseReady(pool, 2000);
    expect(ready).toBe(true);
  });

  it('applies fresh migrations, skips on rerun, and persists data after reconnect', async () => {
    await withIsolatedSchema(pool, async (client, schemaName) => {
      const firstRun = await runMigrations({ client });
      expect(firstRun.applied).toEqual([
        '001_foundation.sql',
        '002_sessions.sql',
        '003_match_engine.sql',
        '004_predictions.sql',
        '005_chat.sql',
        '006_commentary.sql',
      ]);
      expect(firstRun.skipped).toEqual([]);
      expect(firstRun.total).toBe(6);

      const secondRun = await runMigrations({ client });
      expect(secondRun.applied).toEqual([]);
      expect(secondRun.skipped).toEqual([
        '001_foundation.sql',
        '002_sessions.sql',
        '003_match_engine.sql',
        '004_predictions.sql',
        '005_chat.sql',
        '006_commentary.sql',
      ]);
      expect(secondRun.total).toBe(6);

      const inserted = await client.query<{
        id: string;
        role: string;
        created_at: Date;
      }>(
        `INSERT INTO users (email, display_name, password_hash)
         VALUES ($1, $2, $3)
         RETURNING id, role, created_at`,
        ['fan.one@example.com', 'Fan One', 'argon2id-test-placeholder'],
      );
      expect(inserted.rows).toHaveLength(1);
      expect(inserted.rows[0]?.role).toBe('fan');
      expect(inserted.rows[0]?.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(inserted.rows[0]?.created_at).toBeInstanceOf(Date);

      // Reconnect with a completely fresh Pool and verify persistence.
      const reconnectPool = createPool({ connectionString: testDatabaseUrl, max: 1 });
      try {
        const reconnectedClient = await reconnectPool.connect();
        try {
          await reconnectedClient.query(`SET search_path TO "${schemaName}"`);
          const found = await reconnectedClient.query<{ email: string; role: string }>(
            'SELECT email, role FROM users WHERE email = $1',
            ['fan.one@example.com'],
          );
          expect(found.rows).toEqual([{ email: 'fan.one@example.com', role: 'fan' }]);

          const ledger = await reconnectedClient.query<{ version: string; filename: string }>(
            'SELECT version, filename FROM schema_migrations ORDER BY version ASC',
          );
          expect(ledger.rows).toEqual([
            { version: '001', filename: '001_foundation.sql' },
            { version: '002', filename: '002_sessions.sql' },
            { version: '003', filename: '003_match_engine.sql' },
            { version: '004', filename: '004_predictions.sql' },
            { version: '005', filename: '005_chat.sql' },
            { version: '006', filename: '006_commentary.sql' },
          ]);
        } finally {
          reconnectedClient.release();
        }
      } finally {
        await reconnectPool.end();
      }
    });
  });

  it('upgrades an existing 002 user and session cleanly when applying 003_match_engine.sql', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'krikbuzz-upgrade-003-'));
    try {
      const { copyFile } = await import('node:fs/promises');
      const migrationsRoot = path.resolve(process.cwd(), 'migrations');
      await copyFile(
        path.join(migrationsRoot, '001_foundation.sql'),
        path.join(tempDir, '001_foundation.sql'),
      );
      await copyFile(
        path.join(migrationsRoot, '002_sessions.sql'),
        path.join(tempDir, '002_sessions.sql'),
      );

      await withIsolatedSchema(pool, async (client) => {
        const initial = await runMigrations({ client, migrationsDir: tempDir });
        expect(initial.applied).toEqual(['001_foundation.sql', '002_sessions.sql']);

        const insertedUser = await client.query<{ id: string }>(
          `INSERT INTO users (email, display_name, password_hash)
           VALUES ($1, $2, $3)
           RETURNING id`,
          ['carryover@example.com', 'Carryover Fan', 'argon2id-placeholder'],
        );
        const userId = insertedUser.rows[0]?.id;
        expect(userId).toBeDefined();

        const tokenDigest = randomBytes(32);
        await client.query(
          `INSERT INTO sessions (token_hash, user_id, expires_at)
           VALUES ($1, $2, now() + interval '24 hours')`,
          [tokenDigest, userId],
        );

        await copyFile(
          path.join(migrationsRoot, '003_match_engine.sql'),
          path.join(tempDir, '003_match_engine.sql'),
        );
        const upgrade = await runMigrations({ client, migrationsDir: tempDir });
        expect(upgrade.applied).toEqual(['003_match_engine.sql']);
        expect(upgrade.skipped).toEqual(['001_foundation.sql', '002_sessions.sql']);
        expect(upgrade.total).toBe(3);

        const rerun = await runMigrations({ client, migrationsDir: tempDir });
        expect(rerun.applied).toEqual([]);
        expect(rerun.skipped).toEqual([
          '001_foundation.sql',
          '002_sessions.sql',
          '003_match_engine.sql',
        ]);

        // Existing user and session preserved intact.
        const sessionJoin = await client.query<{ email: string; role: string }>(
          `SELECT u.email, u.role
           FROM sessions s
           INNER JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = $1 AND s.revoked_at IS NULL`,
          [tokenDigest],
        );
        expect(sessionJoin.rows).toEqual([{ email: 'carryover@example.com', role: 'fan' }]);

        // Idempotent match engine seed present.
        const playerCount = await client.query<{ count: string }>(
          'SELECT count(*)::text AS count FROM players',
        );
        expect(playerCount.rows[0]?.count).toBe('22');

        const demoMatch = await client.query<{ id: string; last_seq: string; cycle: number; innings: number }>(
          'SELECT id, last_seq::text AS last_seq, cycle, innings FROM matches WHERE id = $1',
          ['demo'],
        );
        expect(demoMatch.rows).toEqual([{ id: 'demo', last_seq: '0', cycle: 1, innings: 1 }]);

        const initialInnings = await client.query<{ count: string }>(
          'SELECT count(*)::text AS count FROM innings WHERE match_id = $1 AND cycle = 1 AND innings = 1',
          ['demo'],
        );
        expect(initialInnings.rows[0]?.count).toBe('1');
      });
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('upgrades an existing 003 user, session, and ball cleanly when applying 004_predictions.sql and rerunning', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'krikbuzz-upgrade-004-'));
    try {
      const { copyFile } = await import('node:fs/promises');
      const migrationsRoot = path.resolve(process.cwd(), 'migrations');
      for (const file of ['001_foundation.sql', '002_sessions.sql', '003_match_engine.sql']) {
        await copyFile(path.join(migrationsRoot, file), path.join(tempDir, file));
      }

      await withIsolatedSchema(pool, async (client) => {
        const initial = await runMigrations({ client, migrationsDir: tempDir });
        expect(initial.total).toBe(3);

        const insertedUser = await client.query<{ id: string }>(
          `INSERT INTO users (email, display_name, password_hash)
           VALUES ($1, $2, $3)
           RETURNING id`,
          ['p4fan@example.com', 'P4 Fan', 'argon2id-placeholder'],
        );
        const userId = insertedUser.rows[0]?.id;
        expect(userId).toBeDefined();

        // Seed one committed delivery before applying 004.
        await client.query(
          `INSERT INTO balls (
             match_id, seq, cycle, innings, over_no, legal_index_before,
             striker_id, non_striker_id, bowler_id, kind, bat_runs, extras,
             is_legal, is_wicket, free_hit, dismissed_id, score_after, occurred_at
           ) VALUES (
             'demo', 1, 1, 1, 1, 0,
             'dc-01', 'dc-02', 'cs-07', '4', 4, 0,
             true, false, false, NULL,
             '{"runs":4,"wickets":0,"legalBalls":1,"overs":"0.1","runRate":24}'::jsonb,
             now()
           )`,
        );
        await client.query("UPDATE matches SET last_seq = 1 WHERE id = 'demo'");

        await copyFile(
          path.join(migrationsRoot, '004_predictions.sql'),
          path.join(tempDir, '004_predictions.sql'),
        );
        const upgrade = await runMigrations({ client, migrationsDir: tempDir });
        expect(upgrade.applied).toEqual(['004_predictions.sql']);
        expect(upgrade.total).toBe(4);

        const rerun = await runMigrations({ client, migrationsDir: tempDir });
        expect(rerun.applied).toEqual([]);
        expect(rerun.skipped).toEqual([
          '001_foundation.sql',
          '002_sessions.sql',
          '003_match_engine.sql',
          '004_predictions.sql',
        ]);

        // Existing user and ball remain completely intact, and predictions table accepts valid rows.
        const ballCount = await client.query<{ count: string }>(
          'SELECT count(*)::text AS count FROM balls WHERE match_id = $1',
          ['demo'],
        );
        expect(ballCount.rows[0]?.count).toBe('1');

        const insertedPick = await client.query<{ status: string }>(
          `INSERT INTO predictions (match_id, user_id, cycle, innings, over_no, bucket)
           VALUES ('demo', $1, 1, 1, 2, '6-10')
           RETURNING status`,
          [userId],
        );
        expect(insertedPick.rows[0]?.status).toBe('pending');
      });
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('upgrades an existing 004 user, ball, and prediction cleanly when applying 005_chat.sql and rerunning', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'krikbuzz-upgrade-005-'));
    try {
      const { copyFile } = await import('node:fs/promises');
      const migrationsRoot = path.resolve(process.cwd(), 'migrations');
      for (const file of [
        '001_foundation.sql',
        '002_sessions.sql',
        '003_match_engine.sql',
        '004_predictions.sql',
      ]) {
        await copyFile(path.join(migrationsRoot, file), path.join(tempDir, file));
      }

      await withIsolatedSchema(pool, async (client) => {
        const initial = await runMigrations({ client, migrationsDir: tempDir });
        expect(initial.total).toBe(4);

        const insertedUser = await client.query<{ id: string }>(
          `INSERT INTO users (email, display_name, password_hash)
           VALUES ($1, $2, $3)
           RETURNING id`,
          ['p5fan@example.com', 'P5 Fan', 'argon2id-placeholder'],
        );
        const userId = insertedUser.rows[0]?.id;
        expect(userId).toBeDefined();

        await client.query(
          `INSERT INTO predictions (match_id, user_id, cycle, innings, over_no, bucket)
           VALUES ('demo', $1, 1, 1, 1, '6-10')`,
          [userId],
        );

        await copyFile(
          path.join(migrationsRoot, '005_chat.sql'),
          path.join(tempDir, '005_chat.sql'),
        );
        const upgrade = await runMigrations({ client, migrationsDir: tempDir });
        expect(upgrade.applied).toEqual(['005_chat.sql']);
        expect(upgrade.total).toBe(5);

        const rerun = await runMigrations({ client, migrationsDir: tempDir });
        expect(rerun.applied).toEqual([]);
        expect(rerun.total).toBe(5);

        const insertedChat = await client.query<{ id: string; text: string }>(
          `INSERT INTO chat_messages (match_id, user_id, cycle, text)
           VALUES ('demo', $1, 1, 'शानदार छक्का! 🏏')
           RETURNING id::text AS id, text`,
          [userId],
        );
        expect(insertedChat.rows[0]?.id).toBe('1');
        expect(insertedChat.rows[0]?.text).toBe('शानदार छक्का! 🏏');

        const predCount = await client.query<{ c: string }>(
          'SELECT count(*)::text AS c FROM predictions WHERE user_id = $1',
          [userId],
        );
        expect(predCount.rows[0]?.c).toBe('1');
      });
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('upgrades an existing 005 user, ball, prediction, and chat message cleanly when applying 006_commentary.sql and rerunning', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'krikbuzz-upgrade-006-'));
    try {
      const { copyFile } = await import('node:fs/promises');
      const migrationsRoot = path.resolve(process.cwd(), 'migrations');
      for (const file of [
        '001_foundation.sql',
        '002_sessions.sql',
        '003_match_engine.sql',
        '004_predictions.sql',
        '005_chat.sql',
      ]) {
        await copyFile(path.join(migrationsRoot, file), path.join(tempDir, file));
      }

      await withIsolatedSchema(pool, async (client) => {
        const initial = await runMigrations({ client, migrationsDir: tempDir });
        expect(initial.total).toBe(5);

        const insertedUser = await client.query<{ id: string }>(
          `INSERT INTO users (email, display_name, password_hash)
           VALUES ($1, $2, $3)
           RETURNING id`,
          ['p6fan@example.com', 'P6 Fan', 'argon2id-placeholder'],
        );
        const userId = insertedUser.rows[0]?.id;
        expect(userId).toBeDefined();

        await client.query(
          `INSERT INTO balls (
             match_id, seq, cycle, innings, over_no, legal_index_before,
             striker_id, non_striker_id, bowler_id, kind, bat_runs, extras,
             is_legal, is_wicket, free_hit, dismissed_id, score_after, occurred_at
           ) VALUES (
             'demo', 1, 1, 1, 1, 0,
             'dc-01', 'dc-02', 'cs-07', '6', 6, 0,
             true, false, false, NULL,
             '{"runs":6,"wickets":0,"legalBalls":1,"overs":"0.1","runRate":36}'::jsonb,
             now()
           )`,
        );
        await client.query("UPDATE matches SET last_seq = 1 WHERE id = 'demo'");
        await client.query(
          `INSERT INTO chat_messages (match_id, user_id, cycle, text)
           VALUES ('demo', $1, 1, 'What a start!')`,
          [userId],
        );

        await copyFile(
          path.join(migrationsRoot, '006_commentary.sql'),
          path.join(tempDir, '006_commentary.sql'),
        );
        const upgrade = await runMigrations({ client, migrationsDir: tempDir });
        expect(upgrade.applied).toEqual(['006_commentary.sql']);
        expect(upgrade.skipped).toEqual([
          '001_foundation.sql',
          '002_sessions.sql',
          '003_match_engine.sql',
          '004_predictions.sql',
          '005_chat.sql',
        ]);
        expect(upgrade.total).toBe(6);

        const rerun = await runMigrations({ client, migrationsDir: tempDir });
        expect(rerun.applied).toEqual([]);
        expect(rerun.total).toBe(6);

        const insertedJob = await client.query<{ status: string }>(
          `INSERT INTO commentary (match_id, seq, status)
           VALUES ('demo', 1, 'pending')
           RETURNING status`,
        );
        expect(insertedJob.rows[0]?.status).toBe('pending');

        const chatCount = await client.query<{ c: string }>(
          'SELECT count(*)::text AS c FROM chat_messages WHERE user_id = $1',
          [userId],
        );
        expect(chatCount.rows[0]?.c).toBe('1');
      });
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('upgrades an existing 001 user cleanly when applying 002_sessions.sql and rerunning', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'krikbuzz-upgrade-'));
    try {
      const { copyFile } = await import('node:fs/promises');
      const migrationsRoot = path.resolve(process.cwd(), 'migrations');
      await copyFile(
        path.join(migrationsRoot, '001_foundation.sql'),
        path.join(tempDir, '001_foundation.sql'),
      );

      await withIsolatedSchema(pool, async (client) => {
        const only001 = await runMigrations({ client, migrationsDir: tempDir });
        expect(only001.applied).toEqual(['001_foundation.sql']);

        const insertedUser = await client.query<{ id: string }>(
          `INSERT INTO users (email, display_name, password_hash)
           VALUES ($1, $2, $3)
           RETURNING id`,
          ['existing.fan@example.com', 'Existing Fan', 'argon2id-upgrade-placeholder'],
        );
        const userId = insertedUser.rows[0]?.id;
        expect(userId).toBeDefined();

        // Now add 002_sessions.sql and upgrade.
        await copyFile(
          path.join(migrationsRoot, '002_sessions.sql'),
          path.join(tempDir, '002_sessions.sql'),
        );
        const upgradeRun = await runMigrations({ client, migrationsDir: tempDir });
        expect(upgradeRun.applied).toEqual(['002_sessions.sql']);
        expect(upgradeRun.skipped).toEqual(['001_foundation.sql']);
        expect(upgradeRun.total).toBe(2);

        // Confirm existing user still exists and can hold a cascading session.
        const tokenDigest = randomBytes(32);
        await client.query(
          `INSERT INTO sessions (token_hash, user_id, expires_at)
           VALUES ($1, $2, now() + interval '24 hours')`,
          [tokenDigest, userId],
        );

        const rerun = await runMigrations({ client, migrationsDir: tempDir });
        expect(rerun.applied).toEqual([]);
        expect(rerun.skipped).toEqual(['001_foundation.sql', '002_sessions.sql']);
        expect(rerun.total).toBe(2);

        const userCheck = await client.query<{ email: string; role: string }>(
          'SELECT email, role FROM users WHERE id = $1',
          [userId],
        );
        expect(userCheck.rows).toEqual([{ email: 'existing.fan@example.com', role: 'fan' }]);

        // Verify cascading delete removes sessions when user is deleted.
        await client.query('DELETE FROM users WHERE id = $1', [userId]);
        const remainingSessions = await client.query<{ count: string }>(
          'SELECT count(*)::text AS count FROM sessions WHERE user_id = $1',
          [userId],
        );
        expect(remainingSessions.rows[0]?.count).toBe('0');
      });
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('rejects duplicate normalized email, unnormalized email, and invalid role', async () => {
    await withIsolatedSchema(pool, async (client) => {
      await runMigrations({ client });

      await client.query(
        `INSERT INTO users (email, display_name, password_hash)
         VALUES ($1, $2, $3)`,
        ['duplicate@example.com', 'First User', 'hash-placeholder'],
      );

      await expect(
        client.query(
          `INSERT INTO users (email, display_name, password_hash)
           VALUES ($1, $2, $3)`,
          ['duplicate@example.com', 'Second User', 'hash-placeholder'],
        ),
      ).rejects.toMatchObject({ code: '23505' });

      await expect(
        client.query(
          `INSERT INTO users (email, display_name, password_hash)
           VALUES ($1, $2, $3)`,
          ['UpperCase@Example.com', 'Mixed Case', 'hash-placeholder'],
        ),
      ).rejects.toMatchObject({ code: '23514' });

      await expect(
        client.query(
          `INSERT INTO users (email, display_name, password_hash, role)
           VALUES ($1, $2, $3, $4)`,
          ['badrole@example.com', 'Bad Role', 'hash-placeholder', 'superadmin'],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    });
  });

  it('rolls back a deliberately failing migration completely without recording it in ledger', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'krikbuzz-migrations-'));
    try {
      await writeFile(
        path.join(tempDir, '001_initial.sql'),
        'CREATE TABLE sample_ok (id integer PRIMARY KEY);',
        'utf8',
      );
      await writeFile(
        path.join(tempDir, '002_deliberate_failure.sql'),
        `CREATE TABLE should_rollback (
  id integer PRIMARY KEY
);
INSERT INTO should_rollback (id) VALUES (1);
INSERT INTO should_rollback (id) VALUES (1);`,
        'utf8',
      );

      await withIsolatedSchema(pool, async (client, schemaName) => {
        await expect(runMigrations({ client, migrationsDir: tempDir })).rejects.toMatchObject({
          code: '23505',
        });

        // Verify the connection remains usable outside an aborted transaction block.
        await client.query('INSERT INTO sample_ok (id) VALUES ($1)', [42]);
        const persisted = await client.query<{ id: number }>('SELECT id FROM sample_ok');
        expect(persisted.rows).toEqual([{ id: 42 }]);

        const ledger = await client.query<{ version: string }>(
          'SELECT version FROM schema_migrations ORDER BY version ASC',
        );
        expect(ledger.rows).toEqual([{ version: '001' }]);

        const rolledBackTable = await client.query<{ exists: boolean }>(
          `SELECT EXISTS (
             SELECT 1
             FROM information_schema.tables
             WHERE table_schema = $1 AND table_name = 'should_rollback'
           ) AS exists`,
          [schemaName],
        );
        expect(rolledBackTable.rows[0]?.exists).toBe(false);

        const initialTable = await client.query<{ exists: boolean }>(
          `SELECT EXISTS (
             SELECT 1
             FROM information_schema.tables
             WHERE table_schema = $1 AND table_name = 'sample_ok'
           ) AS exists`,
          [schemaName],
        );
        expect(initialTable.rows[0]?.exists).toBe(true);
      });
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
