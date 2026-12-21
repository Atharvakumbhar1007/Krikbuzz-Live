import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ChatModerator, ModerationOutcome } from '../../server/ai/types.js';
import { buildApp } from '../../server/app.js';
import { createDefaultAuthRateLimiters } from '../../server/auth/routes.js';
import { createAuthService } from '../../server/auth/service.js';
import { createChatRateLimiter } from '../../server/chat/limiter.js';
import { createChatService } from '../../server/chat/service.js';
import { loadEnvFileIfPresent, validatePostgresUrl } from '../../server/config.js';
import { runMigrations } from '../../server/db/migrate.js';
import { createPool } from '../../server/db/pool.js';
import { createMatchService } from '../../server/matches/service.js';
import { createRealtimeHub } from '../../server/realtime/hub.js';
import {
  authSuccessResponseSchema,
  chatCreatedResponseSchema,
  chatEventSchema,
  chatHistoryResponseSchema,
  errorResponseSchema,
} from '../../shared/contracts.js';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const SAFE_SCHEMA_NAME = /^test_kb_[0-9a-f]{16}$/;

function assertSafeDistinctTestDatabaseUrl(raw: string | undefined): string {
  if (!raw || raw.trim().length === 0) {
    throw new Error('TEST_DATABASE_URL is required for chat integration tests.');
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
    max: 6,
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

async function signup(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  name: string,
): Promise<{ token: string; userId: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/signup',
    payload: { email, password: 'chat-test-password-123', name },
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
  adminPool = createPool({ connectionString: testDatabaseUrl, max: 2, connectionTimeoutMillis: 5000 });
});

afterAll(async () => {
  if (adminPool) {
    await adminPool.end();
  }
});

describe('Phase 06 chat, moderation, rate-limit, and realtime integration tests (real PostgreSQL)', () => {
  it('enforces auth, 400/404 without burning quota, 5/10s across sessions, independent users, 422/503 fail-closed, and zero leaks', async () => {
    await withSchemaPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      let nowMs = 1_000_000;
      let moderatorCalls = 0;
      let nextDecision: ModerationOutcome = {
        decision: 'allow',
        source: 'llm',
        provider: 'fixture',
        model: 'fixture-v1',
      };

      const moderator: ChatModerator = {
        moderate: async (text) => {
          moderatorCalls += 1;
          if (text.includes('ghatiya')) {
            return {
              decision: 'block',
              source: 'llm',
              provider: 'fixture',
              model: 'fixture-v1',
              category: 'harassment',
            };
          }
          return nextDecision;
        },
      };

      const authService = createAuthService({ pool: schemaPool });
      const matchService = createMatchService({ pool: schemaPool });
      const chatService = createChatService(schemaPool);
      const chatRateLimiter = createChatRateLimiter({ now: () => nowMs });
      const hub = createRealtimeHub({ matchService, repairIntervalMs: 5000 });

      const app = await buildApp({
        logger: false,
        authService,
        authRateLimiters: createDefaultAuthRateLimiters({ signupMax: 20, loginMax: 20 }),
        matchService,
        chatService,
        chatRateLimiter,
        chatModerator: moderator,
        realtimeHub: hub,
      });

      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const ws = new WebSocket(`${baseUrl.replace(/^http:/, 'ws:')}/ws?matchId=demo&since=0`);
      const wsChats: unknown[] = [];
      ws.on('message', (raw) => {
        const parsed = JSON.parse(raw.toString('utf8')) as { type?: string };
        if (parsed.type === 'chat') {
          wsChats.push(parsed);
        }
      });

      try {
        await waitForOpen(ws);

        // 401 unauthenticated
        const unauth = await app.inject({
          method: 'POST',
          url: '/api/matches/demo/chat',
          payload: { text: 'Hello' },
        });
        expect(unauth.statusCode).toBe(401);
        expect(unauth.headers['cache-control']).toBe('no-store');

        const fanA = await signup(app, 'chat.a@example.com', 'Fan Alpha');
        const fanB = await signup(app, 'chat.b@example.com', 'Fan Beta');

        // Second login session for fanA (must share the SAME per-user rolling limit!).
        const loginA2 = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'chat.a@example.com', password: 'chat-test-password-123' },
        });
        const tokenA2 = authSuccessResponseSchema.parse(JSON.parse(loginA2.body)).token;

        // Invalid body & unknown match do NOT burn quota or invoke moderator.
        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/api/matches/demo/chat',
              headers: { authorization: `Bearer ${fanA.token}` },
              payload: { text: '   ', userId: fanB.userId },
            })
          ).statusCode,
        ).toBe(400);
        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/api/matches/unknown/chat',
              headers: { authorization: `Bearer ${fanA.token}` },
              payload: { text: 'Hello' },
            })
          ).statusCode,
        ).toBe(404);
        expect(moderatorCalls).toBe(0);

        // Simultaneous 6 requests from fanA across 2 sessions -> 5 allowed, 6th rejected 429 with Retry-After and 0 extra moderator call!
        const burst = await Promise.all(
          Array.from({ length: 6 }, (_, idx) =>
            app.inject({
              method: 'POST',
              url: '/api/matches/demo/chat',
              headers: { authorization: `Bearer ${idx % 2 === 0 ? fanA.token : tokenA2}` },
              payload: { text: `Message ${idx + 1}` },
            }),
          ),
        );
        expect(burst.filter((r) => r.statusCode === 201)).toHaveLength(5);
        const limited = burst.filter((r) => r.statusCode === 429);
        expect(limited).toHaveLength(1);
        expect(Number(limited[0]?.headers['retry-after'] ?? '0')).toBeGreaterThanOrEqual(1);
        expect(moderatorCalls).toBe(5);

        // Fan B on the SAME IP still succeeds immediately (limit is per userId, not IP!).
        const bOk = await app.inject({
          method: 'POST',
          url: '/api/matches/demo/chat',
          headers: { authorization: `Bearer ${fanB.token}` },
          payload: { text: 'Clean shot! शानदार!' },
        });
        expect(bOk.statusCode).toBe(201);
        const bDto = chatCreatedResponseSchema.parse(JSON.parse(bOk.body)).message;
        expect(bDto.text).toBe('Clean shot! शानदार!');
        expect(JSON.stringify(bDto)).not.toContain('@example.com');

        // Blocked message (422) counts against quota, leaves zero SQL rows and zero WS broadcasts.
        const blocked = await app.inject({
          method: 'POST',
          url: '/api/matches/demo/chat',
          headers: { authorization: `Bearer ${fanB.token}` },
          payload: { text: 'Tum ghatiya ho' },
        });
        expect(blocked.statusCode).toBe(422);
        expect(errorResponseSchema.parse(JSON.parse(blocked.body)).code).toBe('MESSAGE_BLOCKED');

        // Unavailable moderator (503) fails closed, persists nothing, broadcasts nothing.
        nextDecision = {
          decision: 'unavailable',
          provider: 'fixture',
          model: 'fixture-v1',
          reason: 'timeout',
        };
        const unavailable = await app.inject({
          method: 'POST',
          url: '/api/matches/demo/chat',
          headers: { authorization: `Bearer ${fanB.token}` },
          payload: { text: 'Should fail closed' },
        });
        expect(unavailable.statusCode).toBe(503);
        expect(errorResponseSchema.parse(JSON.parse(unavailable.body)).code).toBe(
          'MODERATION_UNAVAILABLE',
        );

        await new Promise((r) => setTimeout(r, 120));
        expect(wsChats).toHaveLength(6); // Only the 5 accepted from A + 1 accepted from B!
        for (const ev of wsChats) {
          expect(chatEventSchema.safeParse(ev).success).toBe(true);
        }

        const historyRes = await app.inject({ method: 'GET', url: '/api/matches/demo/chat' });
        expect(historyRes.statusCode).toBe(200);
        expect(historyRes.body).not.toContain('@example.com');
        expect(historyRes.body).not.toContain('ghatiya');
        expect(historyRes.body).not.toContain('Should fail closed');
        const history = chatHistoryResponseSchema.parse(JSON.parse(historyRes.body));
        expect(history.messages).toHaveLength(6);
        expect(history.messages.map((m) => m.id)).toEqual([1, 2, 3, 4, 5, 6]);
        expect(history.hasMore).toBe(false);

        // Advance clock by 10,000 ms -> fanA slot reopens cleanly.
        nowMs += 10000;
        nextDecision = { decision: 'allow', source: 'llm', provider: 'fixture', model: 'fixture-v1' };
        const reopened = await app.inject({
          method: 'POST',
          url: '/api/matches/demo/chat',
          headers: { authorization: `Bearer ${fanA.token}` },
          payload: { text: 'Back after cooldown!' },
        });
        expect(reopened.statusCode).toBe(201);
      } finally {
        ws.close();
        await hub.close();
        await app.close();
      }
    });
  });

  it('supports exclusive cursor paging, match isolation, persistence after restart, failed write safety, and slow moderation while balls continue', async () => {
    await withSchemaPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      let clock = Date.UTC(2026, 11, 21, 14, 0, 0);
      await schemaPool.query('UPDATE matches SET next_ball_at = $1::timestamptz WHERE id = $2', [
        new Date(clock).toISOString(),
        'demo',
      ]);
      await schemaPool.query(
        `INSERT INTO matches (id, title, home_team, away_team, cycle, innings, last_seq, current_state, next_ball_at)
         SELECT 'other', title, home_team, away_team, cycle, innings, 0, current_state, next_ball_at
         FROM matches WHERE id = 'demo'`,
      );

      const authService = createAuthService({ pool: schemaPool });
      const hubRef: { current?: ReturnType<typeof createRealtimeHub> } = {};
      const matchService = createMatchService({
        pool: schemaPool,
        now: () => clock,
        onCommitted: (ball) => {
          hubRef.current?.enqueueCommittedBall(ball);
        },
      });
      const hub = createRealtimeHub({ matchService, repairIntervalMs: 5000 });
      hubRef.current = hub;

      const chatService = createChatService(schemaPool);
      const chatModerator: ChatModerator = {
        moderate: async (text) => {
          if (text.includes('SLOW')) {
            await new Promise((r) => setTimeout(r, 350));
          }
          return { decision: 'allow', source: 'llm', provider: 'fixture', model: 'fixture-v1' };
        },
      };

      const app = await buildApp({
        logger: false,
        authService,
        authRateLimiters: createDefaultAuthRateLimiters({ signupMax: 20, loginMax: 20 }),
        matchService,
        chatService,
        chatRateLimiter: createChatRateLimiter({ maxAttempts: 20 }),
        chatModerator,
        realtimeHub: hub,
      });

      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const wsDemo = new WebSocket(`${baseUrl.replace(/^http:/, 'ws:')}/ws?matchId=demo&since=0`);
      const wsOther = new WebSocket(`${baseUrl.replace(/^http:/, 'ws:')}/ws?matchId=other&since=0`);
      const demoBallSeqs: number[] = [];
      const otherChats: unknown[] = [];
      wsDemo.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as { type?: string; seq?: number };
        if (msg.type === 'ball' && typeof msg.seq === 'number') demoBallSeqs.push(msg.seq);
      });
      wsOther.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as { type?: string };
        if (msg.type === 'chat') otherChats.push(msg);
      });

      try {
        await Promise.all([waitForOpen(wsDemo), waitForOpen(wsOther)]);
        const fan = await signup(app, 'pager@example.com', 'Pager Fan');

        // Start a SLOW moderation request while committing two live balls on demo concurrently.
        const slowChatPromise = app.inject({
          method: 'POST',
          url: '/api/matches/demo/chat',
          headers: { authorization: `Bearer ${fan.token}` },
          payload: { text: 'SLOW message during live balls' },
        });
        clock += 2500;
        await matchService.runTick({ matchId: 'demo', forceDue: true });
        clock += 2500;
        await matchService.runTick({ matchId: 'demo', forceDue: true });
        const slowChatRes = await slowChatPromise;
        expect(slowChatRes.statusCode).toBe(201);

        // Add 6 more messages and verify pagination (limit=3, oldest-first, exclusive before cursor).
        for (let i = 1; i <= 6; i += 1) {
          const r = await app.inject({
            method: 'POST',
            url: '/api/matches/demo/chat',
            headers: { authorization: `Bearer ${fan.token}` },
            payload: { text: `Page msg ${i}` },
          });
          expect(r.statusCode).toBe(201);
        }

        const page1 = chatHistoryResponseSchema.parse(
          JSON.parse((await app.inject({ method: 'GET', url: '/api/matches/demo/chat?limit=3' })).body),
        );
        expect(page1.messages.map((m) => m.text)).toEqual(['Page msg 4', 'Page msg 5', 'Page msg 6']);
        expect(page1.hasMore).toBe(true);
        expect(page1.nextBeforeId).toBe(page1.messages[0]?.id);

        const page2 = chatHistoryResponseSchema.parse(
          JSON.parse(
            (await app.inject({ method: 'GET', url: `/api/matches/demo/chat?limit=3&before=${page1.nextBeforeId}` })).body,
          ),
        );
        expect(page2.messages.map((m) => m.text)).toEqual(['Page msg 1', 'Page msg 2', 'Page msg 3']);
        expect(page2.hasMore).toBe(true);

        // Invalid limit / before rejected with 400.
        for (const q of ['?limit=0', '?limit=101', '?before=0', '?before=-1', '?before=abc', '?limit=1&limit=2']) {
          expect((await app.inject({ method: 'GET', url: `/api/matches/demo/chat${q}` })).statusCode).toBe(400);
        }

        // Chat did NOT leak into match 'other', and live balls on demo delivered cleanly.
        await new Promise((r) => setTimeout(r, 120));
        expect(otherChats).toHaveLength(0);
        expect(demoBallSeqs).toEqual([1, 2]);
        expect(await matchService.getHeadSeq('demo')).toBe(2);

        // Persistence across fresh pool.
        const freshPool = createPool({ connectionString: testDatabaseUrl, max: 1 });
        try {
          const check = await freshPool.connect();
          try {
            const schemaName = (await schemaPool.query<{ s: string }>('SELECT current_schema() AS s')).rows[0]?.s;
            if (schemaName) await check.query(`SET search_path TO "${schemaName}"`);
            const cnt = await check.query<{ c: string }>(
              "SELECT count(*)::text AS c FROM chat_messages WHERE match_id = 'demo'",
            );
            expect(cnt.rows[0]?.c).toBe('7');
          } finally {
            check.release();
          }
        } finally {
          await freshPool.end();
        }
      } finally {
        wsDemo.close();
        wsOther.close();
        await hub.close();
        await app.close();
      }

      // Failed DB write must NOT broadcast to sockets.
      const failHub = createRealtimeHub({ matchService, repairIntervalMs: 5000 });
      const failingChatService = {
        ...chatService,
        insertAcceptedMessage: async () => {
          throw new Error('simulated db write failure');
        },
      };
      const failApp = await buildApp({
        logger: false,
        authService,
        authRateLimiters: createDefaultAuthRateLimiters({ signupMax: 20, loginMax: 20 }),
        matchService,
        chatService: failingChatService,
        chatRateLimiter: createChatRateLimiter({ maxAttempts: 10 }),
        chatModerator: {
          moderate: async () => ({ decision: 'allow', source: 'llm', provider: 'fixture', model: 'm' }),
        },
        realtimeHub: failHub,
      });
      const failUrl = await failApp.listen({ host: '127.0.0.1', port: 0 });
      const failWs = new WebSocket(`${failUrl.replace(/^http:/, 'ws:')}/ws?matchId=demo&since=0`);
      const leakedChats: unknown[] = [];
      failWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as { type?: string };
        if (msg.type === 'chat') leakedChats.push(msg);
      });
      try {
        await waitForOpen(failWs);
        const failFan = await signup(failApp, 'fail@example.com', 'Fail Fan');
        const failRes = await failApp.inject({
          method: 'POST',
          url: '/api/matches/demo/chat',
          headers: { authorization: `Bearer ${failFan.token}` },
          payload: { text: 'Should not broadcast' },
        });
        expect(failRes.statusCode).toBe(500);
        await new Promise((r) => setTimeout(r, 100));
        expect(leakedChats).toHaveLength(0);
      } finally {
        failWs.close();
        await failHub.close();
        await failApp.close();
      }
    });
  });
});
