import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import WebSocket from 'ws';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(rootDir, '.env');
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

function getArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return fallback;
}

const targetUrlArg = getArg('--url', process.env.WS_LOAD_URL ?? '');
const clientCount = Number(getArg('--clients', '50'));
const targetBalls = Number(getArg('--balls', '30'));
const maxLatencyMs = 1000;

assert.ok(Number.isInteger(clientCount) && clientCount >= 1, '--clients must be >= 1');
assert.ok(Number.isInteger(targetBalls) && targetBalls >= 1, '--balls must be >= 1');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getAvailablePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not resolve port.')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

function stopChild(child) {
  if (!child || child.exitCode !== null || !child.pid) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(), 5000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      killer.once('error', () => resolve());
    } else {
      child.kill('SIGTERM');
    }
  });
}

async function waitForHealth(baseUrl, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() < start + timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health`);
}

function openClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const receipts = [];
    const summaryEvents = [];
    const leaderboardEvents = [];
    const chatEvents = [];
    const commentaryEvents = [];
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`WebSocket open timed out: ${wsUrl}`));
    }, 10000);

    ws.once('open', () => {
      clearTimeout(timer);
      resolve({ ws, receipts, summaryEvents, leaderboardEvents, chatEvents, commentaryEvents });
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    ws.on('message', (raw) => {
      const receivedAtMs = Date.now();
      const parsed = JSON.parse(raw.toString('utf8'));
      if (parsed.type === 'match_summary') {
        summaryEvents.push(parsed);
        return;
      }
      if (parsed.type === 'leaderboard') {
        leaderboardEvents.push(parsed);
        return;
      }
      if (parsed.type === 'chat') {
        chatEvents.push(parsed);
        return;
      }
      if (parsed.type === 'commentary') {
        commentaryEvents.push(parsed);
        return;
      }
      if (parsed.type !== 'ball') {
        return;
      }
      receipts.push({
        ball: parsed,
        seq: parsed.seq,
        receivedAtMs,
        occurredAtMs: Date.parse(parsed.occurredAt),
        latencyMs: receivedAtMs - Date.parse(parsed.occurredAt),
      });
    });
  });
}

async function runLoad(baseUrl, envLabel) {
  const wsBase = baseUrl.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:');

  // 1. Snapshot before connecting 50 readers.
  const snapRes = await fetch(`${baseUrl}/api/matches`);
  assert.equal(snapRes.status, 200, 'GET /api/matches failed');
  const snapBody = await snapRes.json();
  const demo = snapBody.matches.find((m) => m.id === 'demo');
  assert.ok(demo, 'demo match missing');
  const startSeq = demo.lastSeq;

  console.log(`WS_LOAD_START env=${envLabel} url=${baseUrl} clients=${clientCount} targetBalls=${targetBalls} startSeq=${startSeq}`);

  // 2. Connect all clients and wait until every socket is OPEN.
  const clients = await Promise.all(
    Array.from({ length: clientCount }, () => openClient(`${wsBase}/ws?matchId=demo&since=${startSeq}`)),
  );
  console.log(`ALL_CLIENTS_READY=${clients.length}`);

  // Place two live predictions on the freshly-read next eligible over so settlement
  // leaderboard traffic runs concurrently with the 50-client ball broadcast check.
  let settlementOverTarget = null;
  let settlementBaselineBoards = [];
  try {
    const signupResA = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `probe-a-${Date.now()}@example.com`,
        password: 'probe-password-123',
        name: 'Probe Fan A',
      }),
    });
    const signupResB = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `probe-b-${Date.now()}@example.com`,
        password: 'probe-password-123',
        name: 'Probe Fan B',
      }),
    });
    if (signupResA.status === 201 && signupResB.status === 201) {
      const tokA = (await signupResA.json()).token;
      const tokB = (await signupResB.json()).token;
      // Read fresh eligibility AFTER signup hashing so over 1 locking right at boot never skips the check.
      const freshSnapRes = await fetch(`${baseUrl}/api/matches`);
      const freshDemo = freshSnapRes.ok
        ? (await freshSnapRes.json()).matches.find((m) => m.id === 'demo')
        : null;
      const target = freshDemo?.nextPredictable ?? null;
      if (target) {
        const pA = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
          body: JSON.stringify({
            innings: target.innings,
            over: target.over,
            bucket: '6-10',
            expectedCycle: target.cycle,
          }),
        });
        const pB = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokB}` },
          body: JSON.stringify({
            innings: target.innings,
            over: target.over,
            bucket: '0-5',
            expectedCycle: target.cycle,
          }),
        });
        if (pA.status === 201 && pB.status === 201) {
          settlementOverTarget = target;
          settlementBaselineBoards = clients.map((c) => c.leaderboardEvents.length);
        } else {
          console.log(`SETTLEMENT_CHECK_SKIPPED statusA=${pA.status} statusB=${pB.status}`);
        }
      }
    }
  } catch {
    // Optional settlement check degrades cleanly if auth rate limit applies on external target.
  }

  try {
    // Wait until every client receives at least `targetBalls` live deliveries.
    const deadlineMs = Date.now() + targetBalls * 3500 + 25000;
    while (Date.now() < deadlineMs) {
      const readyCount = clients.filter((c) => c.receipts.length >= targetBalls).length;
      if (readyCount === clients.length) {
        break;
      }
      await sleep(150);
    }

    // Grab the exact first `targetBalls` live receipts per client.
    const expectedFirst = startSeq + 1;
    const expectedLast = startSeq + targetBalls;
    const restRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=${startSeq}`);
    assert.equal(restRes.status, 200, 'REST truth fetch failed');
    const restBalls = (await restRes.json()).balls.filter((b) => b.seq <= expectedLast);
    assert.equal(restBalls.length, targetBalls, `Expected ${targetBalls} REST balls, got ${restBalls.length}`);

    const latencies = [];
    const lateReceipts = [];
    let duplicateCount = 0;
    let outOfOrderCount = 0;
    let missingCount = 0;
    let mismatchCount = 0;

    for (let ci = 0; ci < clients.length; ci += 1) {
      const recs = clients[ci].receipts.filter((r) => r.seq >= expectedFirst && r.seq <= expectedLast);
      const seen = new Set();
      let prevSeq = startSeq;
      for (const r of recs) {
        if (seen.has(r.seq)) {
          duplicateCount += 1;
          continue;
        }
        seen.add(r.seq);
        if (r.seq !== prevSeq + 1) {
          outOfOrderCount += 1;
        }
        prevSeq = r.seq;
        latencies.push(r.latencyMs);
        if (r.latencyMs >= maxLatencyMs) {
          lateReceipts.push({ client: ci, seq: r.seq, latencyMs: r.latencyMs });
        }
        const truth = restBalls[r.seq - expectedFirst];
        if (!truth || JSON.stringify(r.ball) !== JSON.stringify(truth)) {
          mismatchCount += 1;
        }
      }
      for (let seq = expectedFirst; seq <= expectedLast; seq += 1) {
        if (!seen.has(seq)) {
          missingCount += 1;
        }
      }
    }

    // Generation gap check across REST truth.
    const genIntervals = [];
    for (let i = 1; i < restBalls.length; i += 1) {
      genIntervals.push(Date.parse(restBalls[i].occurredAt) - Date.parse(restBalls[i - 1].occurredAt));
    }
    const maxGenGapMs = Math.max(...genIntervals);
    const minGenGapMs = Math.min(...genIntervals);

    const sortedLat = [...latencies].sort((a, b) => a - b);
    const minLat = sortedLat[0] ?? 0;
    const avgLat = sortedLat.length > 0 ? Math.round(sortedLat.reduce((a, b) => a + b, 0) / sortedLat.length) : 0;
    const p50 = percentile(sortedLat, 50);
    const p95 = percentile(sortedLat, 95);
    const p99 = percentile(sortedLat, 99);
    const maxLat = sortedLat[sortedLat.length - 1] ?? 0;

    const totalSummaryEvents = clients.reduce((sum, c) => sum + c.summaryEvents.length, 0);
    const totalLeaderboardEvents = clients.reduce((sum, c) => sum + c.leaderboardEvents.length, 0);
    const totalChatEvents = clients.reduce((sum, c) => sum + c.chatEvents.length, 0);
    const totalCommentaryEvents = clients.reduce((sum, c) => sum + c.commentaryEvents.length, 0);
    console.log(`RECEIPTS total=${latencies.length} expected=${clientCount * targetBalls} missing=${missingCount} duplicates=${duplicateCount} outOfOrder=${outOfOrderCount} restMismatch=${mismatchCount}`);
    console.log(`NON_BALL_EVENTS summaryTotal=${totalSummaryEvents} leaderboardTotal=${totalLeaderboardEvents} chatTotal=${totalChatEvents} commentaryTotal=${totalCommentaryEvents}`);
    if (settlementOverTarget) {
      const clientsWithLeaderboard = clients.filter(
        (c, idx) => c.leaderboardEvents.length > (settlementBaselineBoards[idx] ?? 0),
      ).length;
      const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
      const lbJson = lbRes.status === 200 ? await lbRes.json() : { leaderboard: [] };
      console.log(
        `SETTLEMENT_CHECK target=inn${settlementOverTarget.innings}-ov${settlementOverTarget.over} clientsReceivedBoard=${clientsWithLeaderboard}/${clients.length} settledEntrants=${lbJson.leaderboard.length}`,
      );
    }
    console.log(`LATENCY_MS env=${envLabel} min=${minLat} avg=${avgLat} p50=${p50} p95=${p95} p99=${p99} max=${maxLat} threshold=<${maxLatencyMs}`);
    console.log(`GEN_GAP_MS min=${minGenGapMs} max=${maxGenGapMs}`);
    if (envLabel === 'remote') {
      console.log('CLOCK_NOTE=remote probe latency includes clock offset uncertainty; verify host NTP sync.');
    } else {
      console.log('CLOCK_NOTE=local loopback probe (shared host clock, offset=0ms). This does NOT certify remote/deployed latency.');
    }
    if (lateReceipts.length > 0) {
      console.log(`LATE_RECEIPTS=${JSON.stringify(lateReceipts)}`);
    }

    // 3. Separate reconnect scenario with ball arriving mid-replay.
    const reconnectCount = Math.min(10, clients.length);
    const reconnectFromSeq = Math.max(startSeq, expectedLast - 4);
    for (let i = 0; i < reconnectCount; i += 1) {
      clients[i].ws.close(1000, 'Reconnect probe');
    }
    await sleep(200);

    // Wait until at least 1 new live ball arrives mid-reconnect window.
    const reconnected = await Promise.all(
      Array.from({ length: reconnectCount }, () =>
        openClient(`${wsBase}/ws?matchId=demo&since=${reconnectFromSeq}`),
      ),
    );
    const targetAfterReconnect = expectedLast + 1;
    const reconDeadline = Date.now() + 12000;
    while (Date.now() < reconDeadline) {
      const doneCount = reconnected.filter((c) =>
        c.receipts.some((r) => r.seq >= targetAfterReconnect),
      ).length;
      if (doneCount === reconnected.length) break;
      await sleep(100);
    }

    let reconMissing = 0;
    let reconDuplicates = 0;
    let reconOutOfOrder = 0;
    for (const rc of reconnected) {
      const seen = new Set();
      let prev = reconnectFromSeq;
      for (const r of rc.receipts) {
        if (seen.has(r.seq)) reconDuplicates += 1;
        seen.add(r.seq);
        if (r.seq !== prev + 1) reconOutOfOrder += 1;
        prev = r.seq;
      }
      for (let seq = reconnectFromSeq + 1; seq <= targetAfterReconnect; seq += 1) {
        if (!seen.has(seq)) reconMissing += 1;
      }
      rc.ws.close(1000, 'Done');
    }
    console.log(`RECONNECT_SCENARIO clients=${reconnectCount} fromSeq=${reconnectFromSeq} toSeq=${targetAfterReconnect} missing=${reconMissing} duplicates=${reconDuplicates} outOfOrder=${reconOutOfOrder}`);

    assert.equal(missingCount, 0, `Missing live receipts: ${missingCount}`);
    assert.equal(duplicateCount, 0, `Duplicate live receipts: ${duplicateCount}`);
    assert.equal(outOfOrderCount, 0, `Out-of-order live receipts: ${outOfOrderCount}`);
    assert.equal(mismatchCount, 0, `REST/WS payload mismatches: ${mismatchCount}`);
    assert.equal(lateReceipts.length, 0, `Receipts >= ${maxLatencyMs}ms detected: ${lateReceipts.length}`);
    assert.equal(reconMissing, 0, `Reconnect missing: ${reconMissing}`);
    assert.equal(reconDuplicates, 0, `Reconnect duplicates: ${reconDuplicates}`);
    assert.equal(reconOutOfOrder, 0, `Reconnect outOfOrder: ${reconOutOfOrder}`);
    assert.ok(maxGenGapMs <= 3000, `Generation gap exceeded 3000ms: ${maxGenGapMs}`);
    if (settlementOverTarget) {
      const clientsWithBoard = clients.filter(
        (c, idx) => c.leaderboardEvents.length > (settlementBaselineBoards[idx] ?? 0),
      ).length;
      assert.equal(clientsWithBoard, clients.length, `Not all clients received settlement leaderboard: ${clientsWithBoard}/${clients.length}`);
    }
  } finally {
    for (const c of clients) {
      if (c.ws.readyState === WebSocket.OPEN || c.ws.readyState === WebSocket.CONNECTING) {
        c.ws.close(1000, 'Cleanup');
      }
    }
  }
}

async function runSlowModerationChatCheck(adminPool, testDbUrlRaw) {
  const schemaName = `test_kb_${randomBytes(8).toString('hex')}`;
  const scopedUrl = new URL(testDbUrlRaw);
  scopedUrl.searchParams.set('options', `-c search_path=${schemaName}`);
  const pool = new pg.Pool({ connectionString: scopedUrl.toString(), max: 8 });
  const loadCompiled = (rel) => import(pathToFileURL(path.join(rootDir, 'dist-server', rel)).href);
  const { runMigrations } = await loadCompiled('server/db/migrate.js');
  const { buildApp } = await loadCompiled('server/app.js');
  const { createAuthService } = await loadCompiled('server/auth/service.js');
  const { createDefaultAuthRateLimiters } = await loadCompiled('server/auth/routes.js');
  const { createMatchService } = await loadCompiled('server/matches/service.js');
  const { createMatchScheduler } = await loadCompiled('server/matches/scheduler.js');
  const { createChatService } = await loadCompiled('server/chat/service.js');
  const { createChatRateLimiter } = await loadCompiled('server/chat/limiter.js');
  const { createCommentaryWorker } = await loadCompiled('server/commentary/worker.js');
  const { createRealtimeHub } = await loadCompiled('server/realtime/hub.js');

  let app = null;
  let hub = null;
  let scheduler = null;
  let commentaryWorker = null;
  try {
    await adminPool.query(`CREATE SCHEMA "${schemaName}"`);
    await runMigrations({ pool });

    const hubRef = {};
    const workerRef = {};
    const matchService = createMatchService({
      pool,
      onCommitted: (ball) => hubRef.current?.enqueueCommittedBall(ball),
      onSummaryCommitted: (summary) => hubRef.current?.enqueueMatchSummary(summary),
      onCommentaryQueued: () => workerRef.current?.wake(),
    });
    hub = createRealtimeHub({ matchService });
    hubRef.current = hub;
    scheduler = createMatchScheduler({ matchService });

    const slowCommentaryProvider = {
      providerName: 'fixture',
      modelName: 'slow-commentary-fixture',
      promptVersion: 'v1',
      generateLine: async (facts) => {
        await sleep(5000);
        const line = facts.isWicket
          ? 'Wicket falls on that delivery.'
          : facts.kind === 'wide'
            ? 'Wide ball, 1 extra added.'
            : facts.kind === 'no_ball'
              ? 'No ball, 1 extra added.'
              : facts.kind === 'dot'
                ? 'Dot ball, no run.'
                : facts.kind === '4'
                  ? 'Four runs added.'
                  : facts.kind === '6'
                    ? 'Six runs added.'
                    : facts.kind === '1'
                      ? 'Single taken, 1 run added.'
                      : facts.kind === '2'
                        ? 'Two runs taken.'
                        : 'Three runs taken.';
        return { ok: true, line, provider: 'fixture', model: 'slow-commentary-fixture', promptVersion: 'v1' };
      },
    };
    commentaryWorker = createCommentaryWorker({
      pool,
      provider: slowCommentaryProvider,
      maxCacheVariants: 3,
      pollIntervalMs: 250,
      onCommentaryReady: (event) => hubRef.current?.enqueueCommentary(event),
    });
    workerRef.current = commentaryWorker;

    const authService = createAuthService({ pool });
    const chatService = createChatService(pool);
    const slowFixtureModerator = {
      moderate: async () => {
        await sleep(1200);
        return { decision: 'allow', source: 'llm', provider: 'fixture', model: 'slow-fixture' };
      },
    };

    app = await buildApp({
      logger: false,
      authService,
      authRateLimiters: createDefaultAuthRateLimiters({ signupMax: 20, loginMax: 20 }),
      matchService,
      matchScheduler: scheduler,
      chatService,
      chatRateLimiter: createChatRateLimiter(),
      chatModerator: slowFixtureModerator,
      realtimeHub: hub,
    });
    const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
    const wsBase = baseUrl.replace(/^http:/, 'ws:');
    hub.start();
    commentaryWorker.start();
    scheduler.start();

    const clients = await Promise.all(
      Array.from({ length: clientCount }, () => openClient(`${wsBase}/ws?matchId=demo&since=0`)),
    );
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'slowchat@example.com',
        password: 'slow-chat-password-123',
        name: 'SlowChatFan',
      }),
    });
    assert.equal(signupRes.status, 201, 'Slow chat signup failed');
    const token = (await signupRes.json()).token;

    // Fire 3 concurrent slow-moderated chat messages while 5s delayed AI commentary runs alongside live balls.
    const chatPosts = Promise.all(
      [1, 2, 3].map((n) =>
        fetch(`${baseUrl}/api/matches/demo/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ text: `Live chat ${n} during slow moderation and commentary` }),
        }),
      ),
    );

    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      const doneBalls = clients.every((c) => c.receipts.length >= 4);
      const doneChats = clients.every((c) => c.chatEvents.length >= 3);
      const doneCommentary = clients.every((c) => c.commentaryEvents.length >= 1);
      if (doneBalls && doneChats && doneCommentary) break;
      await sleep(100);
    }

    const postResponses = await chatPosts;
    assert.ok(postResponses.every((r) => r.status === 201), 'Expected all 3 slow chat posts to return 201');
    const chatClientsReady = clients.filter((c) => c.chatEvents.length >= 3).length;
    const commentaryClientsReady = clients.filter((c) => c.commentaryEvents.length >= 1).length;
    const ballMaxLatency = Math.max(...clients.flatMap((c) => c.receipts.map((r) => r.latencyMs)));
    const firstClientSeqs = [...clients[0].receipts].sort((a, b) => a.seq - b.seq);
    const ballGaps = [];
    for (let i = 1; i < firstClientSeqs.length; i += 1) {
      ballGaps.push(firstClientSeqs[i].occurredAtMs - firstClientSeqs[i - 1].occurredAtMs);
    }
    const maxBallGapMs = ballGaps.length > 0 ? Math.max(...ballGaps) : 0;

    assert.equal(chatClientsReady, clients.length, `Not all clients received chat: ${chatClientsReady}/${clients.length}`);
    assert.equal(commentaryClientsReady, clients.length, `Not all clients received commentary: ${commentaryClientsReady}/${clients.length}`);
    assert.ok(ballMaxLatency < maxLatencyMs, `Ball latency exceeded threshold during slow AI: ${ballMaxLatency}ms`);
    assert.ok(maxBallGapMs <= 3000, `Ball generation gap exceeded 3000ms during 5s delayed AI commentary: ${maxBallGapMs}ms`);

    console.log(
      `AI_DELAY_ISOLATION_CHECK mode=fixture commentaryDelayMs=5000 moderationDelayMs=1200 clients=${clients.length} chatDelivered=${chatClientsReady}/${clients.length} commentaryDelivered=${commentaryClientsReady}/${clients.length} ballMaxLatencyMs=${ballMaxLatency} maxBallGapMs=${maxBallGapMs}`,
    );

    for (const c of clients) {
      c.ws.close(1000, 'Done');
    }
  } finally {
    if (scheduler) await scheduler.stop();
    if (commentaryWorker) await commentaryWorker.stop();
    if (hub) await hub.close();
    if (app) await app.close();
    await pool.end();
    if (/^test_kb_[0-9a-f]{16}$/.test(schemaName)) {
      await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    }
  }
}

async function main() {
  if (targetUrlArg) {
    const parsed = new URL(targetUrlArg);
    const isLocal = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname.toLowerCase());
    await runLoad(targetUrlArg.replace(/\/+$/, ''), isLocal ? 'local' : 'remote');
    return;
  }

  // Self-hosted local ephemeral run inside an isolated krikbuzz_test schema (never touches krikbuzz_dev).
  const testDbUrlRaw = process.env.TEST_DATABASE_URL;
  assert.ok(testDbUrlRaw, 'TEST_DATABASE_URL required when --url / WS_LOAD_URL is not supplied.');
  const testUrl = new URL(testDbUrlRaw);
  const dbName = decodeURIComponent(testUrl.pathname.replace(/^\/+/, '')).toLowerCase();
  assert.ok(
    ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(testUrl.hostname.toLowerCase()) &&
      dbName.includes('test') &&
      !/prod|production|staging/.test(dbName),
    'Refusing unsafe TEST_DATABASE_URL.',
  );

  const serverEntry = path.join(rootDir, 'dist-server', 'server', 'main.js');
  assert.ok(existsSync(serverEntry), 'dist-server/server/main.js missing; run npm run build first.');

  const schemaName = `test_kb_${randomBytes(8).toString('hex')}`;
  const scopedUrl = new URL(testDbUrlRaw);
  scopedUrl.searchParams.set('options', `-c search_path=${schemaName}`);

  const adminPool = new pg.Pool({ connectionString: testDbUrlRaw, max: 2 });
  let child = null;
  try {
    await adminPool.query(`CREATE SCHEMA "${schemaName}"`);

    const migrateChild = spawn(process.execPath, ['dist-server/server/db/migrate.js'], {
      cwd: rootDir,
      env: { ...process.env, DATABASE_URL: scopedUrl.toString() },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    await new Promise((resolve, reject) => {
      migrateChild.once('exit', (code) =>
        code === 0 ? resolve() : reject(new Error(`Compiled migrate failed (${code})`)),
      );
    });

    const port = await getAvailablePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [serverEntry], {
      cwd: rootDir,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(port),
        DATABASE_URL: scopedUrl.toString(),
        GROQ_API_KEY: '',
        LOG_LEVEL: 'error',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    await waitForHealth(baseUrl);
    await runLoad(baseUrl, 'local');
    await stopChild(child);
    child = null;
    await runSlowModerationChatCheck(adminPool, testDbUrlRaw);
  } finally {
    await stopChild(child);
    if (/^test_kb_[0-9a-f]{16}$/.test(schemaName)) {
      await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    }
    await adminPool.end();
  }
}

main().catch((error) => {
  process.stderr.write(`WS_LOAD_FAILED: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
