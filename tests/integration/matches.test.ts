import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../server/app.js';
import { hashPassword } from '../../server/auth/password.js';
import { createDefaultAuthRateLimiters } from '../../server/auth/routes.js';
import { createAuthService } from '../../server/auth/service.js';
import { loadEnvFileIfPresent, validatePostgresUrl } from '../../server/config.js';
import { createInitialMatchState, foldBalls, type MatchEngineState } from '../../server/cricket/engine.js';
import { runMigrations } from '../../server/db/migrate.js';
import { createPool } from '../../server/db/pool.js';
import { createMatchScheduler } from '../../server/matches/scheduler.js';
import { createMatchService } from '../../server/matches/service.js';
import {
  authSuccessResponseSchema,
  ballsResponseSchema,
  errorResponseSchema,
  matchesResponseSchema,
  simulateResponseSchema,
} from '../../shared/contracts.js';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const SAFE_SCHEMA_NAME = /^test_kb_[0-9a-f]{16}$/;

function assertSafeDistinctTestDatabaseUrl(raw: string | undefined): string {
  if (!raw || raw.trim().length === 0) {
    throw new Error(
      'TEST_DATABASE_URL is required for match integration tests. Refusing to fall back to DATABASE_URL.',
    );
  }
  const validated = validatePostgresUrl(raw, 'TEST_DATABASE_URL');
  const parsed = new URL(validated);
  const hostname = parsed.hostname.toLowerCase();
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, '')).toLowerCase();

  if (!LOOPBACK_HOSTS.has(hostname)) {
    throw new Error(`Refusing non-loopback host "${hostname}" for integration tests.`);
  }
  if (/prod|production|staging/.test(dbName)) {
    throw new Error(`Refusing unsafe database "${dbName}".`);
  }
  if (!dbName.includes('test')) {
    throw new Error(`Database name "${dbName}" must include "test".`);
  }
  if (process.env.DATABASE_URL) {
    const devParsed = new URL(process.env.DATABASE_URL);
    const devKey = `${devParsed.hostname.toLowerCase()}:${devParsed.port || '5432'}/${decodeURIComponent(devParsed.pathname.replace(/^\/+/, '')).toLowerCase()}`;
    const testKey = `${hostname}:${parsed.port || '5432'}/${dbName}`;
    if (devKey === testKey) {
      throw new Error('TEST_DATABASE_URL must be distinct from DATABASE_URL.');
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

async function withSchemaScopedPool<T>(
  adminPool: pg.Pool,
  connectionString: string,
  fn: (schemaPool: pg.Pool, schemaName: string) => Promise<T>,
): Promise<T> {
  const schemaName = createSchemaName();
  await adminPool.query(`CREATE SCHEMA "${schemaName}"`);

  const scopedUrl = new URL(connectionString);
  scopedUrl.searchParams.set('options', `-c search_path=${schemaName}`);
  const isolatedPool = createPool({
    connectionString: scopedUrl.toString(),
    max: 6,
    connectionTimeoutMillis: 5000,
  });

  try {
    await runMigrations({ pool: isolatedPool });
    return await fn(isolatedPool, schemaName);
  } finally {
    await isolatedPool.end();
    if (SAFE_SCHEMA_NAME.test(schemaName)) {
      await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    }
  }
}

let testDatabaseUrl: string;
let adminPool: pg.Pool;

beforeAll(() => {
  loadEnvFileIfPresent();
  testDatabaseUrl = assertSafeDistinctTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  adminPool = createPool({
    connectionString: testDatabaseUrl,
    max: 2,
    connectionTimeoutMillis: 5000,
  });
});

afterAll(async () => {
  if (adminPool) {
    await adminPool.end();
  }
});

describe('Match engine persistence, concurrency, and API integration tests', () => {
  it('allows only one commit when two simultaneous due ticks race on demo row lock', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      let clock = Date.UTC(2026, 11, 21, 9, 0, 0);
      await schemaPool.query(
        'UPDATE matches SET next_ball_at = $1::timestamptz WHERE id = $2',
        [new Date(clock).toISOString(), 'demo'],
      );

      const service = createMatchService({
        pool: schemaPool,
        tickIntervalMs: 2500,
        now: () => clock,
      });

      const [a, b] = await Promise.all([service.runTick(), service.runTick()]);
      const statuses = [a.status, b.status].sort();
      expect(statuses).toEqual(['committed', 'not_due']);

      const committed = a.status === 'committed' ? a : b;
      expect(committed.status).toBe('committed');
      if (committed.status === 'committed') {
        expect(committed.ball.seq).toBe(1);
      }

      const ballsCount = await schemaPool.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM balls WHERE match_id = $1',
        ['demo'],
      );
      expect(ballsCount.rows[0]?.count).toBe('1');

      // Advance clock past next due time -> seq 2 commits cleanly.
      clock += 2500;
      const next = await service.runTick();
      expect(next.status).toBe('committed');
      if (next.status === 'committed') {
        expect(next.ball.seq).toBe(2);
      }
    });
  });

  it('rolls back ball, innings, and match snapshot on injected post-insert failure and isolates post-commit callback errors', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      const clock = Date.UTC(2026, 11, 21, 9, 10, 0);
      await schemaPool.query(
        'UPDATE matches SET next_ball_at = $1::timestamptz WHERE id = $2',
        [new Date(clock).toISOString(), 'demo'],
      );

      const postCommitErrors: unknown[] = [];
      const service = createMatchService({
        pool: schemaPool,
        now: () => clock,
        onCommitted: async () => {
          throw new Error('simulated broadcaster outage');
        },
        onPostCommitError: (err) => {
          postCommitErrors.push(err);
        },
      });

      await expect(
        service.runTick({
          forceDue: true,
          outcomeOverride: '4',
          afterBallInsertForTest: async () => {
            throw new Error('injected failure after insert');
          },
        }),
      ).rejects.toThrow('injected failure after insert');

      const afterRollback = await schemaPool.query<{ last_seq: string }>(
        'SELECT last_seq::text AS last_seq FROM matches WHERE id = $1',
        ['demo'],
      );
      expect(afterRollback.rows[0]?.last_seq).toBe('0');
      const ballsCount = await schemaPool.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM balls WHERE match_id = $1',
        ['demo'],
      );
      expect(ballsCount.rows[0]?.count).toBe('0');

      // Now commit succeeds as seq 1 (no skipped seq!) even though post-commit callback throws.
      const okTick = await service.runTick({ forceDue: true, outcomeOverride: '6' });
      expect(okTick.status).toBe('committed');
      if (okTick.status === 'committed') {
        expect(okTick.ball.seq).toBe(1);
        expect(okTick.ball.score.runs).toBe(6);
      }
      expect(postCommitErrors).toHaveLength(1);
    });
  });

  it('persists contiguous history across innings and cycles and matches foldBalls', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      let clock = Date.UTC(2026, 11, 21, 9, 20, 0);
      await schemaPool.query(
        'UPDATE matches SET next_ball_at = $1::timestamptz WHERE id = $2',
        [new Date(clock).toISOString(), 'demo'],
      );

      const initialMatchRow = await schemaPool.query<{ current_state: MatchEngineState }>(
        'SELECT current_state FROM matches WHERE id = $1',
        ['demo'],
      );
      const initialState = initialMatchRow.rows[0]?.current_state ?? createInitialMatchState(1);

      const service = createMatchService({
        pool: schemaPool,
        tickIntervalMs: 2500,
        now: () => clock,
      });

      // Deliver 23 fast wickets/runs spanning innings 1 all-out -> innings 2 chase win -> cycle 2 ball 1.
      const script = [
        '6',
        ...Array<'bowled'>(10).fill('bowled'), // 11 balls: innings 1 ends at 6/10
        '4',
        '4', // 2 balls: innings 2 ends with chase won (8/0 vs target 7)
        '1', // ball 14: cycle 2, innings 1 starts with rotated team!
      ] as const;

      for (const kind of script) {
        clock += 2500;
        const result = await service.runTick({ forceDue: true, outcomeOverride: kind });
        expect(result.status).toBe('committed');
      }

      const history = await service.readBallsSince('demo', 0, 4);
      expect(history.highWaterMark).toBe(14);
      expect(history.balls.map((b) => b.seq)).toEqual(
        Array.from({ length: 14 }, (_, idx) => idx + 1),
      );

      expect(history.balls[10]?.innings).toBe(1);
      expect(history.balls[10]?.score.wickets).toBe(10);
      expect(history.balls[11]?.cycle).toBe(1);
      expect(history.balls[11]?.innings).toBe(2);
      expect(history.balls[12]?.score.runs).toBe(8);
      expect(history.balls[13]?.cycle).toBe(2);
      expect(history.balls[13]?.innings).toBe(1);

      const folded = foldBalls(initialState, history.balls);
      const matchRow = await schemaPool.query<{ current_state: MatchEngineState; last_seq: string }>(
        'SELECT current_state, last_seq::text AS last_seq FROM matches WHERE id = $1',
        ['demo'],
      );
      expect(matchRow.rows[0]?.last_seq).toBe('14');
      const persistedState = matchRow.rows[0]?.current_state;
      expect(persistedState).toBeDefined();
      expect({ ...folded, rngState: 0 }).toEqual({
        ...persistedState,
        rngState: 0,
      });

      const inningsRows = await schemaPool.query<{
        cycle: number;
        innings: number;
        runs: number;
        wickets: number;
        ended_at: Date | null;
        result: string | null;
      }>(
        'SELECT cycle, innings, runs, wickets, ended_at, result FROM innings ORDER BY cycle ASC, innings ASC',
      );
      expect(inningsRows.rows).toHaveLength(3);
      expect(inningsRows.rows[0]?.runs).toBe(6);
      expect(inningsRows.rows[0]?.wickets).toBe(10);
      expect(inningsRows.rows[0]?.ended_at).toBeInstanceOf(Date);
      expect(inningsRows.rows[1]?.runs).toBe(8);
      expect(inningsRows.rows[1]?.result).toContain('Coastal Strikers won');
      expect(inningsRows.rows[2]?.cycle).toBe(2);
      expect(inningsRows.rows[2]?.runs).toBe(1);
    });
  });

  it('serves /api/matches, paginated/streamed /api/matches/:id/balls, cursor errors, and mid-read fixed H', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      let clock = Date.UTC(2026, 11, 21, 9, 30, 0);
      await schemaPool.query(
        'UPDATE matches SET next_ball_at = $1::timestamptz WHERE id = $2',
        [new Date(clock).toISOString(), 'demo'],
      );

      const matchService = createMatchService({
        pool: schemaPool,
        tickIntervalMs: 2500,
        ballPageSize: 3, // Force multi-page keyset reads.
        now: () => clock,
      });

      for (let i = 0; i < 8; i += 1) {
        clock += 2500;
        await matchService.runTick({ forceDue: true, outcomeOverride: '1' });
      }

      const app = await buildApp({
        logger: false,
        matchService,
        ballPageSize: 3,
      });

      try {
        const matchesRes = await app.inject({ method: 'GET', url: '/api/matches' });
        expect(matchesRes.statusCode).toBe(200);
        const matchesParsed = matchesResponseSchema.parse(JSON.parse(matchesRes.body));
        expect(matchesParsed.matches).toHaveLength(1);
        expect(matchesParsed.matches[0]?.id).toBe('demo');
        expect(matchesParsed.matches[0]?.lastSeq).toBe(8);
        expect(matchesParsed.matches[0]?.score.runs).toBe(8);

        // since=0 (and omitted) returns all 8 balls ascending.
        const defaultBalls = await app.inject({ method: 'GET', url: '/api/matches/demo/balls' });
        expect(defaultBalls.statusCode).toBe(200);
        const defaultParsed = ballsResponseSchema.parse(JSON.parse(defaultBalls.body));
        expect(defaultParsed.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

        // middle cursor
        const midBalls = await app.inject({ method: 'GET', url: '/api/matches/demo/balls?since=5' });
        expect(midBalls.statusCode).toBe(200);
        expect(ballsResponseSchema.parse(JSON.parse(midBalls.body)).balls.map((b) => b.seq)).toEqual([6, 7, 8]);

        // head cursor returns empty array
        const headBalls = await app.inject({ method: 'GET', url: '/api/matches/demo/balls?since=8' });
        expect(headBalls.statusCode).toBe(200);
        expect(headBalls.body).toBe('{"balls":[]}');

        // future cursor returns 400 FUTURE_CURSOR
        const futureBalls = await app.inject({ method: 'GET', url: '/api/matches/demo/balls?since=9' });
        expect(futureBalls.statusCode).toBe(400);
        expect(errorResponseSchema.parse(JSON.parse(futureBalls.body)).code).toBe('FUTURE_CURSOR');

        // invalid cursors return 400 INVALID_CURSOR
        for (const q of ['?since=-1', '?since=1.5', '?since=abc', '?since=1&since=2', '?since=9007199254740992']) {
          const bad = await app.inject({ method: 'GET', url: `/api/matches/demo/balls${q}` });
          expect(bad.statusCode).toBe(400);
          expect(errorResponseSchema.parse(JSON.parse(bad.body)).code).toBe('INVALID_CURSOR');
        }

        // unknown match returns 404
        const unknown = await app.inject({ method: 'GET', url: '/api/matches/unknown/balls' });
        expect(unknown.statusCode).toBe(404);

        // Arrival committed during multi-page read does NOT appear past fixed H=8.
        const stream = await matchService.openBallsStream('demo', 0, 3);
        expect(stream.highWaterMark).toBe(8);
        const streamedSeqs: number[] = [];
        try {
          let injectedArrival = false;
          await stream.iteratePages(async (page) => {
            streamedSeqs.push(...page.map((b) => b.seq));
            if (!injectedArrival) {
              injectedArrival = true;
              clock += 2500;
              await matchService.runTick({ forceDue: true, outcomeOverride: '4' });
            }
            return true;
          });
        } finally {
          stream.release();
        }
        expect(streamedSeqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

        // Subsequent read catches seq 9.
        const tail = await app.inject({ method: 'GET', url: '/api/matches/demo/balls?since=8' });
        expect(ballsResponseSchema.parse(JSON.parse(tail.body)).balls.map((b) => b.seq)).toEqual([9]);

        // Verify real HTTP streaming response works cleanly on ephemeral loopback port.
        const address = await app.listen({ host: '127.0.0.1', port: 0 });
        const httpRes = await fetch(`${address}/api/matches/demo/balls?since=0`);
        expect(httpRes.status).toBe(200);
        const httpParsed = ballsResponseSchema.parse(await httpRes.json());
        expect(httpParsed.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      } finally {
        await app.close();
      }
    });
  });

  it('protects POST /api/matches/:id/simulate with real RBAC, idempotent start, and restart continuity', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      let clock = Date.UTC(2026, 11, 21, 9, 40, 0);
      // Set next_ball_at far in the past to simulate downtime before restart.
      await schemaPool.query(
        'UPDATE matches SET next_ball_at = $1::timestamptz WHERE id = $2',
        [new Date(clock - 10 * 60 * 1000).toISOString(), 'demo'],
      );

      const authService = createAuthService({ pool: schemaPool });
      const adminPassword = 'phase3-admin-test-password';
      const adminHash = await hashPassword(adminPassword);
      await schemaPool.query(
        `INSERT INTO users (email, display_name, password_hash, role)
         VALUES ($1, $2, $3, 'admin')`,
        ['admin.p3@example.com', 'Admin P3', adminHash],
      );

      const matchService = createMatchService({
        pool: schemaPool,
        tickIntervalMs: 2500,
        now: () => clock,
      });

      // Deliver 1 overdue ball: jumps next_ball_at forward instead of bursting.
      const overdue = await matchService.runTick();
      expect(overdue.status).toBe('committed');
      if (overdue.status === 'committed') {
        expect(overdue.ball.seq).toBe(1);
        expect(overdue.nextBallAt.getTime()).toBe(clock + 2500);
      }

      const scheduler = createMatchScheduler({
        matchService,
        tickIntervalMs: 2500,
        now: () => clock,
      });

      const app = await buildApp({
        logger: false,
        authService,
        authRateLimiters: createDefaultAuthRateLimiters({ signupMax: 10, loginMax: 10 }),
        matchService,
        matchScheduler: scheduler,
      });

      try {
        // 401 unauthenticated
        expect(
          (await app.inject({ method: 'POST', url: '/api/matches/demo/simulate' })).statusCode,
        ).toBe(401);

        // Fan login -> 403
        const fanRes = await app.inject({
          method: 'POST',
          url: '/api/auth/signup',
          payload: { email: 'fan.p3@example.com', password: 'fan-password-123', name: 'Fan P3' },
        });
        const fanToken = authSuccessResponseSchema.parse(JSON.parse(fanRes.body)).token;
        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/api/matches/demo/simulate',
              headers: { authorization: `Bearer ${fanToken}` },
            })
          ).statusCode,
        ).toBe(403);

        // Admin login -> 404 unknown match, 200 demo (first start), 200 demo (idempotent repeat).
        const adminRes = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'admin.p3@example.com', password: adminPassword },
        });
        const adminToken = authSuccessResponseSchema.parse(JSON.parse(adminRes.body)).token;

        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/api/matches/nonexistent/simulate',
              headers: { authorization: `Bearer ${adminToken}` },
            })
          ).statusCode,
        ).toBe(404);

        const firstStart = await app.inject({
          method: 'POST',
          url: '/api/matches/demo/simulate',
          headers: { authorization: `Bearer ${adminToken}` },
        });
        expect(firstStart.statusCode).toBe(200);
        expect(simulateResponseSchema.parse(JSON.parse(firstStart.body))).toEqual({
          matchId: 'demo',
          status: 'running',
          alreadyRunning: false,
        });

        const secondStart = await app.inject({
          method: 'POST',
          url: '/api/matches/demo/simulate',
          headers: { authorization: `Bearer ${adminToken}` },
        });
        expect(secondStart.statusCode).toBe(200);
        expect(simulateResponseSchema.parse(JSON.parse(secondStart.body))).toEqual({
          matchId: 'demo',
          status: 'running',
          alreadyRunning: true,
        });

        // Stop cleanly before checking persisted seq wasn't reset or duplicated.
        await scheduler.stop();
        clock += 2500;
        const afterStop = await matchService.runTick();
        expect(afterStop.status).toBe('committed');
        if (afterStop.status === 'committed') {
          expect(afterStop.ball.seq).toBe(2);
        }
      } finally {
        await scheduler.stop();
        await app.close();
      }
    });
  });
});
