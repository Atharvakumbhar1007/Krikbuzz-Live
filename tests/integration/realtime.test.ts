import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp } from '../../server/app.js';
import { loadEnvFileIfPresent, validatePostgresUrl } from '../../server/config.js';
import { runMigrations } from '../../server/db/migrate.js';
import { createPool } from '../../server/db/pool.js';
import { createMatchService } from '../../server/matches/service.js';
import { createRealtimeHub } from '../../server/realtime/hub.js';
import { ballEventSchema, type BallEventDto } from '../../shared/contracts.js';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const SAFE_SCHEMA_NAME = /^test_kb_[0-9a-f]{16}$/;

function assertSafeDistinctTestDatabaseUrl(raw: string | undefined): string {
  if (!raw || raw.trim().length === 0) {
    throw new Error('TEST_DATABASE_URL is required.');
  }
  const validated = validatePostgresUrl(raw, 'TEST_DATABASE_URL');
  const parsed = new URL(validated);
  const hostname = parsed.hostname.toLowerCase();
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, '')).toLowerCase();
  if (!LOOPBACK_HOSTS.has(hostname) || /prod|production|staging/.test(dbName) || !dbName.includes('test')) {
    throw new Error(`Unsafe TEST_DATABASE_URL target "${hostname}/${dbName}".`);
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

async function withSchemaScopedPool<T>(
  adminPool: pg.Pool,
  connectionString: string,
  poolMax: number,
  fn: (schemaPool: pg.Pool) => Promise<T>,
): Promise<T> {
  const schemaName = `test_kb_${randomBytes(8).toString('hex')}`;
  if (!SAFE_SCHEMA_NAME.test(schemaName)) {
    throw new Error('Unsafe schema name.');
  }
  await adminPool.query(`CREATE SCHEMA "${schemaName}"`);

  const scopedUrl = new URL(connectionString);
  scopedUrl.searchParams.set('options', `-c search_path=${schemaName}`);
  const isolatedPool = createPool({
    connectionString: scopedUrl.toString(),
    max: poolMax,
    connectionTimeoutMillis: 5000,
  });

  try {
    await runMigrations({ pool: isolatedPool });
    return await fn(isolatedPool);
  } finally {
    await isolatedPool.end();
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
  }
}

function waitForMessages(ws: WebSocket, count: number, timeoutMs = 8000): Promise<BallEventDto[]> {
  return new Promise((resolve, reject) => {
    const items: BallEventDto[] = [];
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${count} WS messages (got ${items.length}).`));
    }, timeoutMs);

    const onMessage = (raw: WebSocket.RawData) => {
      items.push(ballEventSchema.parse(JSON.parse(raw.toString('utf8'))));
      if (items.length >= count) {
        cleanup();
        resolve(items);
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = (code: number) => {
      cleanup();
      reject(new Error(`WS closed early with code ${code} after ${items.length}/${count} messages.`));
    };
    const cleanup = () => {
      clearTimeout(timer);
      ws.removeListener('message', onMessage);
      ws.removeListener('error', onError);
      ws.removeListener('close', onClose);
    };

    ws.on('message', onMessage);
    ws.on('error', onError);
    ws.on('close', onClose);
  });
}

function waitForOpen(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.OPEN) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });
}

function waitForUpgradeRejection(url: string, headers?: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, headers ? { headers } : undefined);
    ws.once('unexpected-response', (_req, res) => {
      const code = res.statusCode ?? 0;
      res.resume();
      ws.terminate();
      resolve(code);
    });
    ws.once('open', () => {
      ws.close();
      reject(new Error(`Expected upgrade rejection for ${url}, but connection opened.`));
    });
    ws.once('error', () => {
      // Handled by unexpected-response.
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

describe('Phase 04 realtime WebSocket integration tests (real PostgreSQL)', () => {
  it('validates upgrade requests, origins, tokens-in-URL, unknown match, and future cursor while keeping non-upgrade JSON 404', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, 2, async (schemaPool) => {
      const matchService = createMatchService({ pool: schemaPool });
      const hub = createRealtimeHub({
        matchService,
        isProduction: true,
        allowedOrigins: ['https://allowed.example.com'],
      });
      const app = await buildApp({ logger: false, matchService, realtimeHub: hub });
      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const wsBase = baseUrl.replace(/^http:/, 'ws:');

      try {
        // Non-upgrade HTTP GET /ws remains JSON 404.
        const httpWs = await fetch(`${baseUrl}/ws`);
        expect(httpWs.status).toBe(404);
        expect(httpWs.headers.get('content-type')).toContain('application/json');

        expect(await waitForUpgradeRejection(`${wsBase}/ws`)).toBe(400);
        expect(await waitForUpgradeRejection(`${wsBase}/ws?matchId=demo&since=-1`)).toBe(400);
        expect(await waitForUpgradeRejection(`${wsBase}/ws?matchId=demo&since=1&since=2`)).toBe(400);
        expect(await waitForUpgradeRejection(`${wsBase}/ws?matchId=demo&since=99`)).toBe(400);
        expect(await waitForUpgradeRejection(`${wsBase}/ws?matchId=demo&token=secret`)).toBe(400);
        expect(await waitForUpgradeRejection(`${wsBase}/ws?matchId=unknown`)).toBe(404);
        expect(
          await waitForUpgradeRejection(`${wsBase}/ws?matchId=demo`, {
            Origin: 'https://evil.example.net',
          }),
        ).toBe(403);

        // Allowed browser origin succeeds.
        const allowedWs = new WebSocket(`${wsBase}/ws?matchId=demo&since=0`, {
          headers: { Origin: 'https://allowed.example.com' },
        });
        await waitForOpen(allowedWs);
        allowedWs.close();

        // Originless client succeeds.
        const originlessWs = new WebSocket(`${wsBase}/ws?matchId=demo`);
        await waitForOpen(originlessWs);
        originlessWs.close();
      } finally {
        await hub.close();
        await app.close();
      }
    });
  });

  it('guarantees exact REST/WS equality, replay from 0 and head, commit mid-replay, duplicates, and small-pool concurrency', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, 2, async (schemaPool) => {
      let clock = Date.UTC(2026, 11, 21, 11, 0, 0);
      await schemaPool.query('UPDATE matches SET next_ball_at = $1::timestamptz WHERE id = $2', [
        new Date(clock).toISOString(),
        'demo',
      ]);

      const hubRef: { current?: ReturnType<typeof createRealtimeHub> } = {};
      const matchService = createMatchService({
        pool: schemaPool,
        ballPageSize: 2,
        now: () => clock,
        onCommitted: (ball) => {
          hubRef.current?.enqueueCommittedBall(ball);
        },
      });
      const hub = createRealtimeHub({
        matchService,
        replayPageSize: 2,
        repairIntervalMs: 5000,
      });
      hubRef.current = hub;

      const app = await buildApp({ logger: false, matchService, realtimeHub: hub, ballPageSize: 2 });
      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const wsBase = baseUrl.replace(/^http:/, 'ws:');

      try {
        // Seed 6 initial balls.
        for (let i = 0; i < 6; i += 1) {
          clock += 2500;
          await matchService.runTick({ forceDue: true });
        }

        // Connect from 0 AND trigger 3 new commits right during replay!
        const wsZero = new WebSocket(`${wsBase}/ws?matchId=demo&since=0`);
        const zeroMsgsPromise = waitForMessages(wsZero, 9);
        await waitForOpen(wsZero);

        // Simultaneously commit balls 7, 8, 9 while replay runs on a pool of size 2!
        const commitPromises = [];
        for (let i = 0; i < 3; i += 1) {
          clock += 2500;
          commitPromises.push(matchService.runTick({ forceDue: true }));
        }
        await Promise.all(commitPromises);

        const zeroMsgs = await zeroMsgsPromise;
        expect(zeroMsgs.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);

        // Cross-check exact byte/object equality against REST.
        const restBody = (await (await fetch(`${baseUrl}/api/matches/demo/balls?since=0`)).json()) as {
          balls: BallEventDto[];
        };
        expect(zeroMsgs).toEqual(restBody.balls);

        // Reconnect from head (9) receives NO old balls, only live ball 10 (even if enqueued twice).
        const wsHead = new WebSocket(`${wsBase}/ws?matchId=demo&since=9`);
        const headMsgsPromise = waitForMessages(wsHead, 1);
        await waitForOpen(wsHead);
        await sleep(100);

        clock += 2500;
        const tick10 = await matchService.runTick({ forceDue: true });
        if (tick10.status === 'committed') {
          // Deliberate duplicate enqueue must be ignored.
          hub.enqueueCommittedBall(tick10.ball);
        }
        const headMsgs = await headMsgsPromise;
        expect(headMsgs.map((b) => b.seq)).toEqual([10]);
        await sleep(80);
        expect(wsHead.readyState).toBe(WebSocket.OPEN);

        wsZero.close();
        wsHead.close();
      } finally {
        await hub.close();
        await app.close();
      }
    });
  });

  it('recovers missed callbacks, repairs out-of-order enqueue, isolates matches, rejects writes, handles ping timeout and clean shutdown', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, 3, async (schemaPool) => {
      let clock = Date.UTC(2026, 11, 21, 11, 30, 0);
      await schemaPool.query('UPDATE matches SET next_ball_at = $1::timestamptz WHERE id = $2', [
        new Date(clock).toISOString(),
        'demo',
      ]);

      // Create a second match row to verify isolation.
      await schemaPool.query(
        `INSERT INTO matches (id, title, home_team, away_team, cycle, innings, last_seq, current_state, next_ball_at)
         SELECT 'other', title, home_team, away_team, cycle, innings, 0, current_state, next_ball_at
         FROM matches WHERE id = 'demo'`,
      );

      // Suppress callback for ball 2 deliberately to test missed-callback SQL repair & out-of-order handling.
      const hubRef: { current?: ReturnType<typeof createRealtimeHub> } = {};
      const matchService = createMatchService({
        pool: schemaPool,
        now: () => clock,
        onCommitted: (ball) => {
          if (ball.seq === 2 && ball.matchId === 'demo') {
            return; // Deliberate missed callback.
          }
          hubRef.current?.enqueueCommittedBall(ball);
        },
      });
      const hub = createRealtimeHub({
        matchService,
        heartbeatIntervalMs: 80,
        repairIntervalMs: 5000,
      });
      hubRef.current = hub;

      const app = await buildApp({ logger: false, matchService, realtimeHub: hub });
      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const wsBase = baseUrl.replace(/^http:/, 'ws:');

      try {
        const demoWs = new WebSocket(`${wsBase}/ws?matchId=demo&since=0`);
        const demoPromise = waitForMessages(demoWs, 3);
        await waitForOpen(demoWs);

        // Ball 1 normal, Ball 2 callback dropped, Ball 3 arrives out-of-order -> hub repairs Ball 2 from SQL first!
        clock += 2500;
        await matchService.runTick({ matchId: 'demo', forceDue: true });
        clock += 2500;
        await matchService.runTick({ matchId: 'demo', forceDue: true });
        clock += 2500;
        await matchService.runTick({ matchId: 'demo', forceDue: true });

        const received = await demoPromise;
        expect(received.map((b) => b.seq)).toEqual([1, 2, 3]);

        // Unsolicited message on read-only socket closes with 1008.
        const writerWs = new WebSocket(`${wsBase}/ws?matchId=demo&since=3`);
        await waitForOpen(writerWs);
        const closeCode = await new Promise<number>((resolve) => {
          writerWs.once('close', (code) => resolve(code));
          writerWs.send('hello');
        });
        expect(closeCode).toBe(1008);

        // Missed callback while no subsequent ball arrives is recovered by runRepairCheckOnce().
        const silentDemoWs = new WebSocket(`${wsBase}/ws?matchId=demo&since=3`);
        const silentPromise = waitForMessages(silentDemoWs, 1);
        await waitForOpen(silentDemoWs);
        const silentTick = createMatchService({ pool: schemaPool, now: () => clock + 5000 });
        await silentTick.runTick({ matchId: 'demo', forceDue: true }); // seq 4 without callback!
        await hub.runRepairCheckOnce();
        const repaired = await silentPromise;
        expect(repaired.map((b) => b.seq)).toEqual([4]);

        // Ping timeout disconnects unresponsive client cleanly.
        const deadWs = new WebSocket(`${wsBase}/ws?matchId=demo&since=4`, {
          autoPong: false,
        } as WebSocket.ClientOptions);
        await waitForOpen(deadWs);
        hub.start();
        const terminated = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), 1500);
          deadWs.once('close', () => {
            clearTimeout(timer);
            resolve(true);
          });
        });
        expect(terminated).toBe(true);

        // Clean shutdown sends 1001 to open clients and drops subscribers to 0.
        const shutdownCode = await new Promise<number>((resolve) => {
          demoWs.once('close', (code) => resolve(code));
          void hub.close();
        });
        expect(shutdownCode).toBe(1001);
        expect(hub.getSubscriberCount()).toBe(0);
        silentDemoWs.terminate();
      } finally {
        await hub.close();
        await app.close();
      }
    });
  });

  it('disconnects mid-replay cleanly, disconnects only slow consumers, and survives hub restart', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, 3, async (schemaPool) => {
      let clock = Date.UTC(2026, 11, 21, 12, 0, 0);
      await schemaPool.query('UPDATE matches SET next_ball_at = $1::timestamptz WHERE id = $2', [
        new Date(clock).toISOString(),
        'demo',
      ]);

      const matchService = createMatchService({ pool: schemaPool, now: () => clock });
      for (let i = 0; i < 15; i += 1) {
        clock += 2500;
        await matchService.runTick({ forceDue: true });
      }

      const hub1 = createRealtimeHub({
        matchService,
        replayPageSize: 2,
        maxBufferedBytes: 64, // Tiny budget forces slow-consumer guard on replay without affecting healthy hub.
      });
      const app1 = await buildApp({ logger: false, matchService, realtimeHub: hub1 });
      const baseUrl1 = await app1.listen({ host: '127.0.0.1', port: 0 });
      const wsBase1 = baseUrl1.replace(/^http:/, 'ws:');

      try {
        // Disconnect immediately mid-replay.
        const dropWs = new WebSocket(`${wsBase1}/ws?matchId=demo&since=0`);
        await waitForOpen(dropWs);
        dropWs.once('message', () => dropWs.terminate());
        await sleep(150);
        expect(hub1.getSubscriberCount('demo')).toBe(0);
      } finally {
        await hub1.close();
        await app1.close();
      }

      // Restart fresh hub #2 with healthy budget: reconnect from seq 15 gets seq 16.
      const hub2Ref: { current?: ReturnType<typeof createRealtimeHub> } = {};
      const matchService2 = createMatchService({
        pool: schemaPool,
        now: () => clock,
        onCommitted: (ball) => {
          hub2Ref.current?.enqueueCommittedBall(ball);
        },
      });
      const hub2 = createRealtimeHub({ matchService: matchService2, replayPageSize: 4 });
      hub2Ref.current = hub2;
      const app2 = await buildApp({ logger: false, matchService: matchService2, realtimeHub: hub2 });
      const baseUrl2 = await app2.listen({ host: '127.0.0.1', port: 0 });
      const wsBase2 = baseUrl2.replace(/^http:/, 'ws:');

      try {
        const resumed = new WebSocket(`${wsBase2}/ws?matchId=demo&since=15`);
        const resumedPromise = waitForMessages(resumed, 1);
        await waitForOpen(resumed);
        clock += 2500;
        await matchService2.runTick({ forceDue: true });
        const resumedMsgs = await resumedPromise;
        expect(resumedMsgs.map((b) => b.seq)).toEqual([16]);
        resumed.close();
      } finally {
        await hub2.close();
        await app2.close();
      }
    });
  });
});
