import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp } from '../../server/app.js';
import { createDefaultAuthRateLimiters } from '../../server/auth/routes.js';
import { createAuthService } from '../../server/auth/service.js';
import { loadEnvFileIfPresent, validatePostgresUrl } from '../../server/config.js';
import { runMigrations } from '../../server/db/migrate.js';
import { createPool } from '../../server/db/pool.js';
import { createMatchService } from '../../server/matches/service.js';
import {
  createPredictionService,
  PredictionConflictError,
  settlePredictionsInTx,
} from '../../server/predictions/service.js';
import { createRealtimeHub } from '../../server/realtime/hub.js';
import {
  authSuccessResponseSchema,
  errorResponseSchema,
  leaderboardEventSchema,
  leaderboardResponseSchema,
  matchesResponseSchema,
  myPredictionsResponseSchema,
  predictionCreatedResponseSchema,
} from '../../shared/contracts.js';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const SAFE_SCHEMA_NAME = /^test_kb_[0-9a-f]{16}$/;

function assertSafeDistinctTestDatabaseUrl(raw: string | undefined): string {
  if (!raw || raw.trim().length === 0) {
    throw new Error('TEST_DATABASE_URL is required for prediction integration tests.');
  }
  const validated = validatePostgresUrl(raw, 'TEST_DATABASE_URL');
  const parsed = new URL(validated);
  const hostname = parsed.hostname.toLowerCase();
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, '')).toLowerCase();

  if (!LOOPBACK_HOSTS.has(hostname) || /prod|production|staging/.test(dbName) || !dbName.includes('test')) {
    throw new Error(`Refusing unsafe TEST_DATABASE_URL (${hostname}/${dbName}).`);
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

async function withSchemaPool<T>(
  adminPool: pg.Pool,
  connectionString: string,
  fn: (schemaPool: pg.Pool, schemaName: string) => Promise<T>,
  max = 8,
): Promise<T> {
  const schemaName = `test_kb_${randomBytes(8).toString('hex')}`;
  if (!SAFE_SCHEMA_NAME.test(schemaName)) {
    throw new Error('Invalid schema name.');
  }
  await adminPool.query(`CREATE SCHEMA "${schemaName}"`);
  const scopedUrl = new URL(connectionString);
  scopedUrl.searchParams.set('options', `-c search_path=${schemaName}`);
  const pool = createPool({
    connectionString: scopedUrl.toString(),
    max,
    connectionTimeoutMillis: 5000,
  });

  try {
    await runMigrations({ pool });
    return await fn(pool, schemaName);
  } finally {
    await pool.end();
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
  }
}

async function signupFan(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  name: string,
): Promise<{ token: string; userId: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/signup',
    payload: { email, password: 'test-fan-password-123', name },
  });
  expect(res.statusCode).toBe(201);
  const parsed = authSuccessResponseSchema.parse(JSON.parse(res.body));
  return { token: parsed.token, userId: parsed.user.id };
}

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS open timed out')), 5000);
    ws.once('open', () => {
      clearTimeout(timer);
      resolve();
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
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

describe('Phase 05 predictions, settlement, concurrency, and live leaderboard tests', () => {
  it('enforces auth, strict DTO validation, no-store, lock windows, extras locking, and cycle rollover', async () => {
    await withSchemaPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      let clock = Date.UTC(2026, 11, 21, 13, 0, 0);
      await schemaPool.query('UPDATE matches SET next_ball_at = $1::timestamptz WHERE id = $2', [
        new Date(clock).toISOString(),
        'demo',
      ]);

      const authService = createAuthService({ pool: schemaPool });
      const predictionService = createPredictionService(schemaPool);
      const matchService = createMatchService({ pool: schemaPool, now: () => clock });
      const app = await buildApp({
        logger: false,
        authService,
        authRateLimiters: createDefaultAuthRateLimiters({ signupMax: 20, loginMax: 20 }),
        matchService,
        predictionService,
      });

      try {
        // 401 unauthenticated on private routes
        const unauthPost = await app.inject({
          method: 'POST',
          url: '/api/matches/demo/predictions',
          payload: { innings: 1, over: 1, bucket: '6-10' },
        });
        expect(unauthPost.statusCode).toBe(401);
        expect(unauthPost.headers['cache-control']).toBe('no-store');

        const unauthMe = await app.inject({
          method: 'GET',
          url: '/api/matches/demo/predictions/me',
        });
        expect(unauthMe.statusCode).toBe(401);
        expect(unauthMe.headers['cache-control']).toBe('no-store');

        const fan = await signupFan(app, 'fan.a@example.com', 'Fan A');
        const headers = { authorization: `Bearer ${fan.token}` };

        // 400 malformed / injected fields
        for (const payload of [
          { innings: 1, over: 1, bucket: '6-10', userId: 'evil' },
          { innings: 1, over: 1, bucket: '6-10', points: 10 },
          { innings: 1, over: 1, bucket: '6-10', role: 'admin' },
          { innings: 1, over: 1, bucket: 'invalid' },
        ]) {
          const bad = await app.inject({
            method: 'POST',
            url: '/api/matches/demo/predictions',
            headers,
            payload,
          });
          expect(bad.statusCode).toBe(400);
          expect(bad.headers['cache-control']).toBe('no-store');
        }

        // 404 unknown match
        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/api/matches/missing/predictions',
              headers,
              payload: { innings: 1, over: 1, bucket: '6-10' },
            })
          ).statusCode,
        ).toBe(404);

        // Before ball 1, match summary advertises cycle 1 innings 1 over 1.
        const initialSnap = matchesResponseSchema.parse(
          JSON.parse((await app.inject({ method: 'GET', url: '/api/matches' })).body),
        );
        expect(initialSnap.matches[0]?.nextPredictable).toEqual({
          cycle: 1,
          innings: 1,
          over: 1,
        });

        // Stale cycle rejected with 409 STALE_CYCLE.
        const staleCycle = await app.inject({
          method: 'POST',
          url: '/api/matches/demo/predictions',
          headers,
          payload: { innings: 1, over: 1, bucket: '0-5', expectedCycle: 99 },
        });
        expect(staleCycle.statusCode).toBe(409);
        expect(errorResponseSchema.parse(JSON.parse(staleCycle.body)).code).toBe('STALE_CYCLE');

        // Too-far-ahead over rejected with 409 INVALID_WINDOW.
        const wrongWindow = await app.inject({
          method: 'POST',
          url: '/api/matches/demo/predictions',
          headers,
          payload: { innings: 1, over: 3, bucket: '0-5' },
        });
        expect(wrongWindow.statusCode).toBe(409);
        expect(errorResponseSchema.parse(JSON.parse(wrongWindow.body)).code).toBe('INVALID_WINDOW');

        // Wide as ball 1 of innings 1 LOCKS over 1 and advances window to over 2!
        clock += 2500;
        await matchService.runTick({ forceDue: true, outcomeOverride: 'wide' });

        const lockedByWide = await app.inject({
          method: 'POST',
          url: '/api/matches/demo/predictions',
          headers,
          payload: { innings: 1, over: 1, bucket: '0-5' },
        });
        expect(lockedByWide.statusCode).toBe(409);
        expect(errorResponseSchema.parse(JSON.parse(lockedByWide.body)).code).toBe('OVER_LOCKED');

        const afterWide = matchesResponseSchema.parse(
          JSON.parse((await app.inject({ method: 'GET', url: '/api/matches' })).body),
        );
        expect(afterWide.matches[0]?.nextPredictable).toEqual({
          cycle: 1,
          innings: 1,
          over: 2,
        });

        // Complete over 1 (6 legal dots) -> over 2 stays open between overs!
        for (let i = 0; i < 6; i += 1) {
          clock += 2500;
          await matchService.runTick({ forceDue: true, outcomeOverride: 'dot' });
        }

        const betweenOvers = matchesResponseSchema.parse(
          JSON.parse((await app.inject({ method: 'GET', url: '/api/matches' })).body),
        );
        expect(betweenOvers.matches[0]?.nextPredictable).toEqual({
          cycle: 1,
          innings: 1,
          over: 2,
        });

        // Valid pick for over 2 returns 201 and no-store; repeat returns 409 DUPLICATE_PREDICTION.
        const created = await app.inject({
          method: 'POST',
          url: '/api/matches/demo/predictions',
          headers,
          payload: { innings: 1, over: 2, bucket: '0-5', expectedCycle: 1 },
        });
        expect(created.statusCode).toBe(201);
        expect(created.headers['cache-control']).toBe('no-store');
        const createdDto = predictionCreatedResponseSchema.parse(JSON.parse(created.body)).prediction;
        expect(createdDto.status).toBe('pending');
        expect(createdDto.points).toBeNull();

        // Public leaderboard must NOT reveal pending picks or emails.
        const publicBoard = await app.inject({
          method: 'GET',
          url: '/api/matches/demo/leaderboard',
        });
        expect(publicBoard.statusCode).toBe(200);
        expect(publicBoard.body).not.toContain('fan.a@example.com');
        expect(leaderboardResponseSchema.parse(JSON.parse(publicBoard.body)).leaderboard).toEqual([]);

        // First ball of over 2 is a no-ball -> over 2 is locked for another user!
        clock += 2500;
        await matchService.runTick({ forceDue: true, outcomeOverride: 'no_ball' });
        const fanB = await signupFan(app, 'fan.b@example.com', 'Fan B');
        const lockedByNoBall = await app.inject({
          method: 'POST',
          url: '/api/matches/demo/predictions',
          headers: { authorization: `Bearer ${fanB.token}` },
          payload: { innings: 1, over: 2, bucket: '6-10' },
        });
        expect(lockedByNoBall.statusCode).toBe(409);
        expect(errorResponseSchema.parse(JSON.parse(lockedByNoBall.body)).code).toBe('OVER_LOCKED');

        // Personal history returns no-store and contains only Fan A's own pick.
        const myRes = await app.inject({
          method: 'GET',
          url: '/api/matches/demo/predictions/me',
          headers,
        });
        expect(myRes.statusCode).toBe(200);
        expect(myRes.headers['cache-control']).toBe('no-store');
        const myParsed = myPredictionsResponseSchema.parse(JSON.parse(myRes.body));
        expect(myParsed.predictions).toHaveLength(1);
        expect(myParsed.predictions[0]?.id).toBe(createdDto.id);

        // Invalid leaderboard cycle query returns 400.
        for (const q of ['?cycle=0', '?cycle=-1', '?cycle=abc', '?cycle=2', '?cycle=1&cycle=1']) {
          const badCycle = await app.inject({
            method: 'GET',
            url: `/api/matches/demo/leaderboard${q}`,
          });
          expect(badCycle.statusCode).toBe(400);
        }
      } finally {
        await app.close();
      }
    });
  });

  it('settles deterministic scores (10/3/0), shared ranks (1,1,3), partial final over, chase on extra, void, and cycle history', async () => {
    await withSchemaPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      let clock = Date.UTC(2026, 11, 21, 13, 15, 0);
      await schemaPool.query('UPDATE matches SET next_ball_at = $1::timestamptz WHERE id = $2', [
        new Date(clock).toISOString(),
        'demo',
      ]);

      const hubRef: { current?: ReturnType<typeof createRealtimeHub> } = {};
      const matchService = createMatchService({
        pool: schemaPool,
        now: () => clock,
        onCommitted: (ball) => {
          hubRef.current?.enqueueCommittedBall(ball);
        },
        onSummaryCommitted: (summary) => {
          hubRef.current?.enqueueMatchSummary(summary);
        },
        onLeaderboardChanged: (event) => {
          hubRef.current?.enqueueLeaderboardUpdate(event);
        },
      });
      const hub = createRealtimeHub({ matchService, repairIntervalMs: 5000 });
      hubRef.current = hub;

      const authService = createAuthService({ pool: schemaPool });
      const predictionService = createPredictionService(schemaPool);
      const app = await buildApp({
        logger: false,
        authService,
        authRateLimiters: createDefaultAuthRateLimiters({ signupMax: 20, loginMax: 20 }),
        matchService,
        predictionService,
        realtimeHub: hub,
      });

      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const ws = new WebSocket(`${baseUrl.replace(/^http:/, 'ws:')}/ws?matchId=demo&since=0`);
      const wsLeaderboardEvents: unknown[] = [];
      const wsBallSeqs: number[] = [];
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as { type?: string; seq?: number };
        if (msg.type === 'ball' && typeof msg.seq === 'number') {
          wsBallSeqs.push(msg.seq);
        } else if (msg.type === 'leaderboard') {
          wsLeaderboardEvents.push(msg);
        }
      });

      try {
        await waitForOpen(ws);

        const fan1 = await signupFan(app, 'alpha@example.com', 'Alpha');
        const fan2 = await signupFan(app, 'beta@example.com', 'Beta');
        const fan3 = await signupFan(app, 'gamma@example.com', 'Gamma');

        // Over 1 picks: fan1=0-5, fan2=6-10, fan3=11+.
        for (const [fan, bucket] of [
          [fan1, '0-5'],
          [fan2, '6-10'],
          [fan3, '11+'],
        ] as const) {
          const res = await app.inject({
            method: 'POST',
            url: '/api/matches/demo/predictions',
            headers: { authorization: `Bearer ${fan.token}` },
            payload: { innings: 1, over: 1, bucket },
          });
          expect(res.statusCode).toBe(201);
        }

        // Bowl over 1 = 8 runs (6-10): wide(1), 4, 2, 1, dot, dot, dot => total 8.
        // Expected: fan1 (0-5) +3, fan2 (6-10) +10, fan3 (11+) +3.
        for (const kind of ['wide', '4', '2', '1', 'dot', 'dot', 'dot'] as const) {
          clock += 2500;
          await matchService.runTick({ forceDue: true, outcomeOverride: kind });
        }

        // Over 2 picks: fan1=11+, fan2=0-5, fan3=11+.
        for (const [fan, bucket] of [
          [fan1, '11+'],
          [fan2, '0-5'],
          [fan3, '11+'],
        ] as const) {
          const res = await app.inject({
            method: 'POST',
            url: '/api/matches/demo/predictions',
            headers: { authorization: `Bearer ${fan.token}` },
            payload: { innings: 1, over: 2, bucket },
          });
          expect(res.statusCode).toBe(201);
        }

        // Seed one never-started future over pick (inn 1 over 3) directly to verify voiding on innings end.
        await schemaPool.query(
          `INSERT INTO predictions (match_id, user_id, cycle, innings, over_no, bucket)
           VALUES ('demo', $1, 1, 1, 3, '0-5')`,
          [fan1.userId],
        );

        // Over 2: 6, 6, 10 wickets (wait: 6 + 6 + 10 bowled -> partial over 2 ends all out at 12 runs = 11+!).
        // First 4 wickets fall in over 2 (balls 1..6 legal -> wait, 2 sixes + 4 bowled = 6 legal balls; let's do over 2 = 6, 6, dot, dot, dot, dot = 12 runs, then over 3 = 10 wickets!).
        for (const kind of ['6', '6', 'dot', 'dot', 'dot', 'dot'] as const) {
          clock += 2500;
          await matchService.runTick({ forceDue: true, outcomeOverride: kind });
        }
        // Totals after over 2 (over 1=8 [6-10], over 2=12 [11+]):
        // fan1: 3 + 10 = 13
        // fan2: 10 + 0 = 10
        // fan3: 3 + 10 = 13  -> Shared competition ranks: 1, 1, 3!

        const boardAfterOver2 = leaderboardResponseSchema.parse(
          JSON.parse((await app.inject({ method: 'GET', url: '/api/matches/demo/leaderboard' })).body),
        );
        const expectedOrder = [fan1.userId, fan3.userId].sort();
        expect(boardAfterOver2.leaderboard.map((e) => e.rank)).toEqual([1, 1, 3]);
        expect(boardAfterOver2.leaderboard.map((e) => e.userId)).toEqual([
          ...expectedOrder,
          fan2.userId,
        ]);
        expect(boardAfterOver2.leaderboard.map((e) => e.points)).toEqual([13, 13, 10]);

        // Zero email leak on public leaderboard response.
        const rawBoard = JSON.stringify(boardAfterOver2);
        expect(rawBoard).not.toContain('@example.com');

        // Verify idempotent settlement: calling settlePredictionsInTx again changes 0 rows!
        const idemClient = await schemaPool.connect();
        try {
          await idemClient.query('BEGIN');
          const repeat = await settlePredictionsInTx(idemClient, {
            matchId: 'demo',
            cycle: 1,
            innings: 1,
            over: 2,
            settleCompletedOver: true,
            inningsEnded: false,
          });
          await idemClient.query('COMMIT');
          expect(repeat).toEqual({ settledCount: 0, voidedCount: 0 });
        } finally {
          idemClient.release();
        }

        // Remove the over 3 pick inserted above; instead test partial final over + void + innings 2 pick preservation!
        await schemaPool.query(
          'DELETE FROM predictions WHERE user_id = $1 AND innings = 1 AND over_no = 3',
          [fan1.userId],
        );
        // Place a valid pick on over 3 (will end mid-over all-out!)
        await app.inject({
          method: 'POST',
          url: '/api/matches/demo/predictions',
          headers: { authorization: `Bearer ${fan2.token}` },
          payload: { innings: 1, over: 3, bucket: '0-5' },
        });
        // Seed a never-started over 4 pick in innings 1 (should be VOIDED) and a valid innings 2 over 1 pick (must stay PENDING!).
        await schemaPool.query(
          `INSERT INTO predictions (match_id, user_id, cycle, innings, over_no, bucket)
           VALUES ('demo', $1, 1, 1, 4, '6-10'), ('demo', $1, 1, 2, 1, '0-5')`,
          [fan2.userId],
        );

        // Over 3 = 1, 1, 1, 1, then 6 bowled? Wait: only 6 legal balls fit per over -> 4 bowled in over 3 + 6 bowled in over 4 (Wait: total wickets = 10 -> 1 run + 5 bowled in over 3, then 5 bowled in over 4? Let's make over 3 end on 10 wickets by seeding 5 wickets? Easier: 10 wickets across over 3 (6 legal wickets) + over 4 (4 legal wickets)!).
        for (const kind of ['bowled', 'bowled', 'bowled', 'bowled', 'bowled', 'bowled'] as const) {
          clock += 2500;
          await matchService.runTick({ forceDue: true, outcomeOverride: kind });
        }
        // Now over 3 settled at 0 runs (fan2 had 0-5 -> +10 => total 20!).
        // Remove premature void test pick from over 4 and insert over 5 pick (never started in inn 1!).
        await schemaPool.query(
          'DELETE FROM predictions WHERE user_id = $1 AND innings = 1 AND over_no = 4',
          [fan2.userId],
        );
        await schemaPool.query(
          `INSERT INTO predictions (match_id, user_id, cycle, innings, over_no, bucket)
           VALUES ('demo', $1, 1, 1, 5, '11+')`,
          [fan2.userId],
        );
        // Partial over 4: 4 bowled -> innings 1 all out at 20 runs! Target = 21!
        for (const kind of ['bowled', 'bowled', 'bowled', 'bowled'] as const) {
          clock += 2500;
          await matchService.runTick({ forceDue: true, outcomeOverride: kind });
        }

        // Verify over 5 of innings 1 is VOID, while innings 2 over 1 is still PENDING!
        const checkInn1And2 = await schemaPool.query<{
          innings: number;
          over_no: number;
          status: string;
          points: number | null;
        }>(
          `SELECT innings, over_no, status, points
           FROM predictions
           WHERE user_id = $1 AND ((innings = 1 AND over_no = 5) OR (innings = 2 AND over_no = 1))
           ORDER BY innings ASC, over_no ASC`,
          [fan2.userId],
        );
        expect(checkInn1And2.rows).toEqual([
          { innings: 1, over_no: 5, status: 'void', points: null },
          { innings: 2, over_no: 1, status: 'pending', points: null },
        ]);

        // Successful chase on an extra (`wide`): 6 + 6 + 6 + 2 = 20, then `wide` = 21 (chase won!).
        // Total runs in innings 2 over 1 = 21 (11+), so fan2's 0-5 pick gets +0 (still included on leaderboard!).
        for (const kind of ['6', '6', '6', '2', 'wide'] as const) {
          clock += 2500;
          await matchService.runTick({ forceDue: true, outcomeOverride: kind });
        }

        const afterChase = myPredictionsResponseSchema.parse(
          JSON.parse(
            (
              await app.inject({
                method: 'GET',
                url: '/api/matches/demo/predictions/me',
                headers: { authorization: `Bearer ${fan2.token}` },
              })
            ).body,
          ),
        );
        expect(afterChase.nextPredictable).toBeNull();
        const inn2Pick = afterChase.predictions.find((p) => p.innings === 2 && p.over === 1);
        expect(inn2Pick?.status).toBe('settled');
        expect(inn2Pick?.actualRuns).toBe(21);
        expect(inn2Pick?.actualBucket).toBe('11+');
        expect(inn2Pick?.points).toBe(0);

        // Next ball starts Cycle 2 -> live leaderboard resets to empty, while ?cycle=1 keeps Cycle 1 intact!
        clock += 2500;
        await matchService.runTick({ forceDue: true, outcomeOverride: '1' });

        const cycle2Board = leaderboardResponseSchema.parse(
          JSON.parse((await app.inject({ method: 'GET', url: '/api/matches/demo/leaderboard' })).body),
        );
        expect(cycle2Board.cycle).toBe(2);
        expect(cycle2Board.leaderboard).toEqual([]);

        const cycle1History = leaderboardResponseSchema.parse(
          JSON.parse(
            (await app.inject({ method: 'GET', url: '/api/matches/demo/leaderboard?cycle=1' })).body,
          ),
        );
        expect(cycle1History.cycle).toBe(1);
        expect(cycle1History.leaderboard.find((e) => e.userId === fan2.userId)?.points).toBe(20);

        // Verify WS emitted contiguous ball sequences AND separate leaderboard events!
        await new Promise((r) => setTimeout(r, 150));
        expect(wsBallSeqs).toEqual(Array.from({ length: wsBallSeqs.length }, (_, idx) => idx + 1));
        expect(wsLeaderboardEvents.length).toBeGreaterThanOrEqual(3);
        for (const ev of wsLeaderboardEvents) {
          expect(leaderboardEventSchema.safeParse(ev).success).toBe(true);
        }

        // Verify a settled 0-point-only user appears on leaderboard.
        const zeroUser = await signupFan(app, 'zero@example.com', 'ZeroOnly');
        await schemaPool.query(
          `INSERT INTO predictions (match_id, user_id, cycle, innings, over_no, bucket, status, actual_runs, actual_bucket, points, settled_at)
           VALUES ('demo', $1, 2, 1, 1, '0-5', 'settled', 14, '11+', 0, now())`,
          [zeroUser.userId],
        );
        const zeroBoard = leaderboardResponseSchema.parse(
          JSON.parse((await app.inject({ method: 'GET', url: '/api/matches/demo/leaderboard' })).body),
        );
        expect(zeroBoard.leaderboard).toEqual([
          { rank: 1, userId: zeroUser.userId, name: 'ZeroOnly', points: 0 },
        ]);

        // Verify persistence across a completely fresh pool.
        const freshPool = createPool({ connectionString: testDatabaseUrl, max: 1 });
        try {
          const checkClient = await freshPool.connect();
          try {
            const schemaNameResult = await schemaPool.query<{ schema: string }>(
              'SELECT current_schema() AS schema',
            );
            const schemaName = schemaNameResult.rows[0]?.schema;
            if (schemaName) {
              await checkClient.query(`SET search_path TO "${schemaName}"`);
            }
            const persistedCount = await checkClient.query<{ count: string }>(
              'SELECT count(*)::text AS count FROM predictions WHERE match_id = $1',
              ['demo'],
            );
            expect(Number(persistedCount.rows[0]?.count ?? '0')).toBeGreaterThan(0);
          } finally {
            checkClient.release();
          }
        } finally {
          await freshPool.end();
        }
      } finally {
        ws.close();
        await hub.close();
        await app.close();
      }
    });
  });

  it('allows only 1 row across 20 concurrent submissions by one user, allows distinct users, handles both lock orderings, and rolls back settlement on error', async () => {
    await withSchemaPool(
      adminPool,
      testDatabaseUrl,
      async (schemaPool) => {
        let clock = Date.UTC(2026, 11, 21, 13, 45, 0);
        await schemaPool.query('UPDATE matches SET next_ball_at = $1::timestamptz WHERE id = $2', [
          new Date(clock).toISOString(),
          'demo',
        ]);

        const authService = createAuthService({ pool: schemaPool });
        const predictionService = createPredictionService(schemaPool);
        const matchService = createMatchService({ pool: schemaPool, now: () => clock });
        const app = await buildApp({
          logger: false,
          authService,
          authRateLimiters: createDefaultAuthRateLimiters({ signupMax: 20, loginMax: 20 }),
          matchService,
          predictionService,
        });

        try {
          const fanA = await signupFan(app, 'race.a@example.com', 'Race A');
          const fanB = await signupFan(app, 'race.b@example.com', 'Race B');

          // 20 concurrent submissions by the same user -> exactly 1 accepted, 19 duplicates!
          const burst = await Promise.all(
            Array.from({ length: 20 }, () =>
              app.inject({
                method: 'POST',
                url: '/api/matches/demo/predictions',
                headers: { authorization: `Bearer ${fanA.token}` },
                payload: { innings: 1, over: 1, bucket: '6-10' },
              }),
            ),
          );
          const createdCount = burst.filter((r) => r.statusCode === 201).length;
          const dupCount = burst.filter(
            (r) =>
              r.statusCode === 409 &&
              errorResponseSchema.parse(JSON.parse(r.body)).code === 'DUPLICATE_PREDICTION',
          ).length;
          expect(createdCount).toBe(1);
          expect(dupCount).toBe(19);

          // Distinct user succeeds on the same over!
          const distinctRes = await app.inject({
            method: 'POST',
            url: '/api/matches/demo/predictions',
            headers: { authorization: `Bearer ${fanB.token}` },
            payload: { innings: 1, over: 1, bucket: '0-5' },
          });
          expect(distinctRes.statusCode).toBe(201);

          // Ordering A: submission holds FOR UPDATE lock first, tick waits -> submission commits 201, then tick runs.
          const fanC = await signupFan(app, 'race.c@example.com', 'Race C');
          // Advance through over 1 (5 dots first so over 2 is eligible and ball 6 ends over 1).
          for (let i = 0; i < 5; i += 1) {
            clock += 2500;
            await matchService.runTick({ forceDue: true, outcomeOverride: 'dot' });
          }

          let releaseSubmitLock: () => void = () => {};
          let signalSubmitLocked: () => void = () => {};
          const submitLockHeld = new Promise<void>((r) => {
            signalSubmitLocked = r;
          });
          const submitProceed = new Promise<void>((r) => {
            releaseSubmitLock = r;
          });

          const subFirstPromise = predictionService.submitPrediction(
            'demo',
            fanC.userId,
            { innings: 1, over: 2, bucket: '6-10' },
            {
              afterLockForTest: async () => {
                signalSubmitLocked();
                await submitProceed;
              },
            },
          );
          await submitLockHeld;

          clock += 2500;
          const waitingTickPromise = matchService.runTick({
            forceDue: true,
            outcomeOverride: 'dot',
          });
          // Give tick a moment to block on FOR UPDATE.
          await new Promise((r) => setTimeout(r, 40));
          releaseSubmitLock();

          const subResult = await subFirstPromise;
          expect(subResult.status).toBe('pending');
          const tickResult = await waitingTickPromise;
          expect(tickResult.status).toBe('committed');

          // Rollback after settlement: injected error after settlement leaves over 1 picks pending!
          // (First check fanA & fanB over 1 were actually rolled back if ball 6 failed.)
          // Reset scenario cleanly on over 2: bowl 5 dots of over 2 first, then fail on ball 6 settlement!
          for (let i = 0; i < 5; i += 1) {
            clock += 2500;
            await matchService.runTick({ forceDue: true, outcomeOverride: 'dot' });
          }

          let releaseTickLock: () => void = () => {};
          let signalTickLocked: () => void = () => {};
          const tickLockHeld = new Promise<void>((r) => {
            signalTickLocked = r;
          });
          const tickProceed = new Promise<void>((r) => {
            releaseTickLock = r;
          });

          // Ordering B: tick locks demo FOR UPDATE and inserts ball 1 of over 3 first, while submission races!
          clock += 2500;
          await expect(
            matchService.runTick({
              forceDue: true,
              outcomeOverride: '6',
              afterSettlementForTest: async () => {
                throw new Error('injected post-settlement failure');
              },
            }),
          ).rejects.toThrow('injected post-settlement failure');

          // Because settlement rolled back, fanC's over 2 pick MUST still be pending with NULL points!
          const stillPending = await schemaPool.query<{ status: string; points: number | null }>(
            'SELECT status, points FROM predictions WHERE user_id = $1 AND innings = 1 AND over_no = 2',
            [fanC.userId],
          );
          expect(stillPending.rows).toEqual([{ status: 'pending', points: null }]);

          // Now finish over 2 cleanly -> fanC settles exactly once!
          clock += 2500;
          await matchService.runTick({ forceDue: true, outcomeOverride: '6' });
          const settledOnce = await schemaPool.query<{ status: string; points: number | null }>(
            'SELECT status, points FROM predictions WHERE user_id = $1 AND innings = 1 AND over_no = 2',
            [fanC.userId],
          );
          expect(settledOnce.rows).toEqual([{ status: 'settled', points: 10 }]);

          // Ordering B on over 3: tick acquires lock & inserts ball 1 of over 3 BEFORE submission runs.
          clock += 2500;
          const tickFirstPromise = matchService.runTick({
            forceDue: true,
            outcomeOverride: '1',
            afterBallInsertForTest: async () => {
              signalTickLocked();
              await tickProceed;
            },
          });
          await tickLockHeld;

          const racingSubmitPromise = predictionService.submitPrediction('demo', fanA.userId, {
            innings: 1,
            over: 3,
            bucket: '0-5',
          });
          await new Promise((r) => setTimeout(r, 40));
          releaseTickLock();

          await tickFirstPromise;
          await expect(racingSubmitPromise).rejects.toMatchObject({
            name: 'PredictionConflictError',
            code: 'OVER_LOCKED',
          } satisfies Partial<PredictionConflictError>);
        } finally {
          await app.close();
        }
      },
      12,
    );
  });
});
