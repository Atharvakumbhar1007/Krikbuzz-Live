import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverEntry = path.join(rootDir, 'dist-server', 'server', 'main.js');
const envPath = path.join(rootDir, '.env');

if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

if (!existsSync(serverEntry)) {
  process.stderr.write('Compiled server not found at dist-server/server/main.js. Run npm run build first.\n');
  process.exit(1);
}

function getAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Could not resolve ephemeral port.')));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve(port);
        }
      });
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(baseUrl, child, deadlineMs) {
  const start = Date.now();
  while (Date.now() - start < deadlineMs) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        return;
      }
    } catch {
      // Retry until deadline.
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health after ${deadlineMs}ms`);
}

function terminateChild(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null || !child.pid) {
      resolve();
      return;
    }

    const done = () => {
      clearTimeout(timer);
      resolve();
    };

    child.once('exit', done);

    const timer = setTimeout(() => {
      if (child.exitCode === null && child.pid) {
        if (process.platform === 'win32') {
          const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
            stdio: 'ignore',
            windowsHide: true,
          });
          killer.once('exit', () => resolve());
          killer.once('error', () => resolve());
        } else {
          child.kill('SIGKILL');
          resolve();
        }
      } else {
        resolve();
      }
    }, 3000);

    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

async function run() {
  const port = await getAvailablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [serverEntry], {
    cwd: rootDir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      GROQ_API_KEY: '',
      LOG_LEVEL: 'error',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let stderrBuffer = '';
  child.stderr.on('data', (chunk) => {
    stderrBuffer += chunk.toString('utf8');
  });

  try {
    await waitForHealth(baseUrl, child, 15000);

    // 1. Strict health liveness check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200, 'Expected /api/health status 200');
    assert.match(healthRes.headers.get('content-type') ?? '', /^application\/json\b/);
    const healthText = await healthRes.text();
    assert.equal(healthText, '{"status":"ok"}', 'Expected exact health JSON body');

    // 2. Database readiness check
    const readyRes = await fetch(`${baseUrl}/api/ready`);
    assert.equal(readyRes.status, 200, 'Expected /api/ready status 200 (ensure PostgreSQL is running and DATABASE_URL is set)');
    assert.match(readyRes.headers.get('content-type') ?? '', /^application\/json\b/);
    const readyText = await readyRes.text();
    assert.equal(readyText, '{"status":"ready"}', 'Expected exact ready JSON body');

    // 3. Built client root HTML
    const rootRes = await fetch(`${baseUrl}/`);
    assert.equal(rootRes.status, 200, 'Expected / status 200');
    assert.match(rootRes.headers.get('content-type') ?? '', /^text\/html\b/);
    const html = await rootRes.text();
    assert.match(html, /<div id="root"><\/div>/, 'Expected root mount container in HTML');

    // 4. Referenced built JS asset
    const assetMatch = /src="(\/assets\/[^"]+\.js)"/.exec(html);
    assert.ok(assetMatch && assetMatch[1], 'Expected a referenced /assets/*.js script in index.html');
    const assetPath = assetMatch[1];
    const assetRes = await fetch(`${baseUrl}${assetPath}`);
    assert.equal(assetRes.status, 200, `Expected ${assetPath} status 200`);
    assert.match(assetRes.headers.get('content-type') ?? '', /(?:application|text)\/javascript\b/);
    const assetBody = await assetRes.text();
    assert.ok(assetBody.length > 0, 'Expected non-empty built JS asset');

    // 5. SPA route fallback works for browser refresh
    const spaRes = await fetch(`${baseUrl}/diagnostic/check`);
    assert.equal(spaRes.status, 200, 'Expected SPA route fallback status 200');
    assert.match(spaRes.headers.get('content-type') ?? '', /^text\/html\b/);
    const spaHtml = await spaRes.text();
    assert.match(spaHtml, /<div id="root"><\/div>/, 'Expected index.html for client route');

    // 6. Unknown /api/* returns JSON 404 (not HTML)
    const missingApiRes = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(missingApiRes.status, 404, 'Expected missing API route status 404');
    assert.match(missingApiRes.headers.get('content-type') ?? '', /^application\/json\b/);
    const missingApiBody = await missingApiRes.json();
    assert.equal(missingApiBody.code, 'NOT_FOUND');
    assert.ok(typeof missingApiBody.message === 'string' && missingApiBody.message.length > 0);

    // 7. /ws returns JSON 404 (not HTML)
    const wsRes = await fetch(`${baseUrl}/ws`);
    assert.equal(wsRes.status, 404, 'Expected /ws status 404 in Phase 01');
    assert.match(wsRes.headers.get('content-type') ?? '', /^application\/json\b/);

    // 8. Missing asset returns 404 (not HTML)
    const missingAssetRes = await fetch(`${baseUrl}/assets/does-not-exist.js`);
    assert.equal(missingAssetRes.status, 404, 'Expected missing asset status 404');
    const missingAssetCt = missingAssetRes.headers.get('content-type') ?? '';
    assert.ok(!missingAssetCt.includes('text/html'), 'Missing asset must not return HTML');

    // 9. Match REST endpoints & admin protection
    const matchesRes = await fetch(`${baseUrl}/api/matches`);
    assert.equal(matchesRes.status, 200, 'Expected /api/matches status 200');
    assert.match(matchesRes.headers.get('content-type') ?? '', /^application\/json\b/);
    const matchesBody = await matchesRes.json();
    assert.ok(Array.isArray(matchesBody.matches), 'Expected matches array');
    const demo = matchesBody.matches.find((m) => m.id === 'demo');
    assert.ok(demo, 'Expected demo match in /api/matches');

    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=0`);
    assert.equal(ballsRes.status, 200, 'Expected /api/matches/demo/balls status 200');
    assert.match(ballsRes.headers.get('content-type') ?? '', /^application\/json\b/);
    const ballsBody = await ballsRes.json();
    assert.ok(Array.isArray(ballsBody.balls), 'Expected balls array');

    const invalidCursorRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=-1`);
    assert.equal(invalidCursorRes.status, 400, 'Expected invalid since cursor status 400');
    assert.match(invalidCursorRes.headers.get('content-type') ?? '', /^application\/json\b/);

    const unknownMatchRes = await fetch(`${baseUrl}/api/matches/unknown-match/balls`);
    assert.equal(unknownMatchRes.status, 404, 'Expected unknown match status 404');
    assert.match(unknownMatchRes.headers.get('content-type') ?? '', /^application\/json\b/);

    const unauthSimulateRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
    });
    assert.equal(unauthSimulateRes.status, 401, 'Expected unauthenticated simulate status 401');

    // 9b. Predictions & leaderboard endpoints
    const leaderboardRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    assert.equal(leaderboardRes.status, 200, 'Expected /api/matches/demo/leaderboard status 200');
    assert.match(leaderboardRes.headers.get('content-type') ?? '', /^application\/json\b/);
    const leaderboardBody = await leaderboardRes.json();
    assert.ok(Array.isArray(leaderboardBody.leaderboard), 'Expected leaderboard array');

    const unauthMyPredRes = await fetch(`${baseUrl}/api/matches/demo/predictions/me`);
    assert.equal(unauthMyPredRes.status, 401, 'Expected unauthenticated predictions/me status 401');
    assert.equal(unauthMyPredRes.headers.get('cache-control'), 'no-store');

    const unauthPostPredRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    assert.equal(unauthPostPredRes.status, 401, 'Expected unauthenticated POST predictions status 401');
    assert.equal(unauthPostPredRes.headers.get('cache-control'), 'no-store');

    // 9c. Chat endpoints (public history + unauthenticated write rejected)
    const chatGetRes = await fetch(`${baseUrl}/api/matches/demo/chat`);
    assert.equal(chatGetRes.status, 200, 'Expected GET /api/matches/demo/chat status 200');
    assert.match(chatGetRes.headers.get('content-type') ?? '', /^application\/json\b/);
    const chatGetBody = await chatGetRes.json();
    assert.ok(Array.isArray(chatGetBody.messages), 'Expected messages array');
    assert.equal(typeof chatGetBody.hasMore, 'boolean', 'Expected boolean hasMore');

    const unauthChatPostRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello cricket fans' }),
    });
    assert.equal(unauthChatPostRes.status, 401, 'Expected unauthenticated POST chat status 401');
    assert.equal(unauthChatPostRes.headers.get('cache-control'), 'no-store');

    // 9d. Commentary & Ask endpoints
    const commentaryRes = await fetch(`${baseUrl}/api/matches/demo/commentary`);
    assert.equal(commentaryRes.status, 200, 'Expected GET /api/matches/demo/commentary status 200');
    assert.match(commentaryRes.headers.get('content-type') ?? '', /^application\/json\b/);
    const commentaryBody = await commentaryRes.json();
    assert.ok(Array.isArray(commentaryBody.entries), 'Expected commentary entries array');

    const badAskRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: '   ' }),
    });
    assert.equal(badAskRes.status, 400, 'Expected blank Ask question status 400');
    assert.match(badAskRes.headers.get('content-type') ?? '', /^application\/json\b/);

    const unknownAskRes = await fetch(`${baseUrl}/api/matches/unknown-match/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the score?' }),
    });
    assert.equal(unknownAskRes.status, 404, 'Expected unknown match Ask status 404');
    assert.match(unknownAskRes.headers.get('content-type') ?? '', /^application\/json\b/);

    // 10. Real WebSocket upgrade check (non-upgrade /ws remains JSON 404 above).
    const wsUrl = `${baseUrl.replace(/^http:/, 'ws:')}/ws?matchId=demo&since=${demo.lastSeq}`;
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error('WebSocket upgrade timed out in smoke check'));
      }, 5000);
      ws.once('open', () => {
        clearTimeout(timer);
        ws.close(1000, 'Smoke ok');
        resolve();
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    process.stdout.write(
      `Smoke passed on ${baseUrl}: /api/health=${healthText}, /api/ready=${readyText}, asset=${assetPath}, spa=200, missingApi=404, ws=404(http)/open(upgrade), missingAsset=404, matches=200(demo seq=${demo.lastSeq}), balls=200(${ballsBody.balls.length}), simulateUnauth=401, leaderboard=200(${leaderboardBody.leaderboard.length}), predictionsUnauth=401, chat=200(${chatGetBody.messages.length}), chatUnauth=401, commentary=200(${commentaryBody.entries.length}), askBad=400, askUnknown=404\n`,
    );
  } catch (error) {
    if (stderrBuffer.trim().length > 0) {
      process.stderr.write(`Server stderr:\n${stderrBuffer.trim()}\n`);
    }
    throw error;
  } finally {
    await terminateChild(child);
  }
}

run().catch((error) => {
  process.stderr.write(`Smoke failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
