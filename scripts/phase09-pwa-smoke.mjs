/* global window, document, indexedDB, caches */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { chromium } from 'playwright-core';
import { createMatchService } from '../dist-server/server/matches/service.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(rootDir, '.env');
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const serverEntry = path.join(rootDir, 'dist-server', 'server', 'main.js');
const clientIndex = path.join(rootDir, 'dist', 'client', 'index.html');
const clientSw = path.join(rootDir, 'dist', 'client', 'sw.js');
const screenshotDir = path.join(rootDir, 'test-results', 'phase09');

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

async function waitForReady(baseUrl, child, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() < start + timeoutMs) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/ready`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/ready`);
}

function resolveBrowserExecutable() {
  const candidates = [
    process.env.PLAYWRIGHT_EXECUTABLE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

async function readStoredScorecard(page) {
  return page.evaluate(async () => {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('krikbuzz-offline-db', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('scorecards')) {
          db.createObjectStore('scorecards', { keyPath: 'matchId' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('scorecards', 'readonly');
        const getReq = tx.objectStore('scorecards').get('demo');
        getReq.onsuccess = () => {
          db.close();
          resolve(getReq.result ?? null);
        };
        getReq.onerror = () => {
          db.close();
          reject(getReq.error);
        };
      };
      req.onerror = () => reject(req.error);
    });
  });
}

async function clearStoredScorecardOnly(page) {
  return page.evaluate(async () => {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('krikbuzz-offline-db', 1);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('scorecards', 'readwrite');
        tx.objectStore('scorecards').delete('demo');
        tx.oncomplete = () => {
          db.close();
          resolve(true);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      };
      req.onerror = () => reject(req.error);
    });
  });
}

async function getDiagnosticsValues(page) {
  return page.evaluate(() => {
    const dts = Array.from(document.querySelectorAll('dt'));
    const map = {};
    for (const dt of dts) {
      const key = dt.textContent?.trim();
      const val = dt.nextElementSibling?.textContent?.trim();
      if (key && val !== undefined) {
        map[key] = val;
      }
    }
    return map;
  });
}

async function assertNoHorizontalOverflow(page, widths) {
  const original = page.viewportSize() ?? { width: 1366, height: 768 };
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    await sleep(100);
    const overflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > document.documentElement.clientWidth;
    });
    assert.equal(overflow, false, `Horizontal overflow detected at viewport width ${width}px`);
  }
  await page.setViewportSize(original);
}

async function runPwaScenarios(baseUrl, scopedPool) {
  mkdirSync(screenshotDir, { recursive: true });
  const executablePath = resolveBrowserExecutable();
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
  });

  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
  });

  try {
    const page = await context.newPage();

    let documentNavigationCount = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        documentNavigationCount += 1;
      }
    });

    // Instrument WebSocket creation & delivered ball sequence numbers for strict replay verification.
    await page.addInitScript(() => {
      const OrigWS = window.WebSocket;
      const sockets = [];
      const socketEvents = [];
      const receivedBallSeqs = [];
      window.__kbGetOpenWsCount = () =>
        sockets.filter((s) => s.readyState === 0 || s.readyState === 1).length;
      window.__kbGetSocketUrls = () => socketEvents.slice(0, 20);
      window.__kbClearReceivedBallSeqs = () => {
        receivedBallSeqs.length = 0;
        socketEvents.length = 0;
      };
      window.__kbGetReceivedBallSeqs = () => [...receivedBallSeqs];
      window.WebSocket = function (url, protocols) {
        const ws = protocols !== undefined ? new OrigWS(url, protocols) : new OrigWS(url);
        const id = sockets.length;
        sockets.push(ws);
        socketEvents.push({ id, ev: 'create', url: String(url), t: Date.now() });
        ws.addEventListener('open', () => {
          socketEvents.push({ id, ev: 'open', t: Date.now() });
        });
        ws.addEventListener('close', (ce) => {
          socketEvents.push({ id, ev: 'close', code: ce.code, reason: ce.reason, t: Date.now() });
        });
        ws.addEventListener('message', (event) => {
          if (typeof event.data !== 'string') return;
          try {
            const parsed = JSON.parse(event.data);
            if (parsed && parsed.type === 'ball' && typeof parsed.seq === 'number') {
              receivedBallSeqs.push(parsed.seq);
              socketEvents.push({ id, ev: 'ball', seq: parsed.seq });
            } else if (parsed && parsed.type) {
              socketEvents.push({ id, ev: parsed.type });
            }
          } catch {
            // ignore non-JSON
          }
        });
        return ws;
      };
      window.WebSocket.prototype = OrigWS.prototype;
      Object.assign(window.WebSocket, OrigWS);
    });

    // SCENARIO A — Online startup & single navigation check (no reload on first SW claim)
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByText('Simulated live').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForFunction(
      async () => {
        if (!('serviceWorker' in navigator)) return false;
        const reg = await navigator.serviceWorker.ready;
        return Boolean(reg.active) && navigator.serviceWorker.controller !== null;
      },
      null,
      { timeout: 15000 },
    );

    // Wait for at least 2 balls and confirm first SW activation did NOT trigger a second navigation.
    await page.waitForFunction(
      async () => {
        const req = indexedDB.open('krikbuzz-offline-db', 1);
        return new Promise((resolve) => {
          req.onupgradeneeded = () => resolve(false);
          req.onsuccess = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('scorecards')) {
              db.close();
              resolve(false);
              return;
            }
            const tx = db.transaction('scorecards', 'readonly');
            const getReq = tx.objectStore('scorecards').get('demo');
            getReq.onsuccess = () => {
              db.close();
              const snap = getReq.result;
              resolve(Boolean(snap && snap.lastContiguousSeq >= 2));
            };
            getReq.onerror = () => {
              db.close();
              resolve(false);
            };
          };
          req.onerror = () => resolve(false);
        });
      },
      null,
      { timeout: 20000 },
    );

    await sleep(500);
    const navEntriesCount = await page.evaluate(
      () => performance.getEntriesByType('navigation').length,
    );
    assert.equal(
      documentNavigationCount,
      1,
      `Expected exactly 1 initial document navigation on first visit, got ${documentNavigationCount}`,
    );
    assert.equal(
      navEntriesCount,
      1,
      `Expected 1 navigation performance entry on first visit, got ${navEntriesCount}`,
    );

    // Verify manifest & icons over HTTP.
    const manifestRes = await page.request.get(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status(), 200, 'manifest.webmanifest should return 200');
    const manifest = await manifestRes.json();
    assert.equal(manifest.name, 'Krikbuzz Live');
    assert.equal(manifest.short_name, 'Krikbuzz');
    assert.equal(manifest.display, 'standalone');
    for (const icon of manifest.icons) {
      const iconRes = await page.request.get(`${baseUrl}${icon.src}`);
      assert.equal(iconRes.status(), 200, `Icon ${icon.src} should return 200`);
      assert.match(iconRes.headers()['content-type'] ?? '', /^image\/png/);
    }
    const appleRes = await page.request.get(`${baseUrl}/icons/apple-touch-icon.png`);
    assert.equal(appleRes.status(), 200, 'apple-touch-icon.png should return 200');

    await assertNoHorizontalOverflow(page, [360, 390, 768, 1366]);
    await page.screenshot({ path: path.join(screenshotDir, 'online.png'), fullPage: false });

    const onlineSnapshot = await readStoredScorecard(page);
    assert.ok(onlineSnapshot, 'Expected persisted scorecard during online startup');
    console.log(
      `SCENARIO_A_PASS seq=${onlineSnapshot.lastContiguousSeq} score=${onlineSnapshot.match.score.runs}/${onlineSnapshot.match.score.wickets} overs=${onlineSnapshot.match.score.overs} controlled=true navigations=${documentNavigationCount}`,
    );

    // SCENARIO B — Offline refresh
    // Disconnect FIRST, wait for offline transition and queued IDB write flush, then capture
    // the stable pre-reload snapshot so concurrent simulator ticks cannot race the capture.
    await context.setOffline(true);
    await page.getByText('Saved offline').first().waitFor({ state: 'visible', timeout: 8000 });
    await sleep(150);

    const beforeOfflineSnapshot = await readStoredScorecard(page);
    assert.ok(beforeOfflineSnapshot, 'Expected persisted scorecard after going offline');
    const diagBeforeReload = await getDiagnosticsValues(page);
    assert.equal(
      Number(diagBeforeReload['Last contiguous seq']),
      beforeOfflineSnapshot.lastContiguousSeq,
      'Diagnostics seq and IndexedDB snapshot must match once offline',
    );
    const offlineSeq = beforeOfflineSnapshot.lastContiguousSeq;
    const expectedScoreText = `${beforeOfflineSnapshot.match.score.runs}/${beforeOfflineSnapshot.match.score.wickets}`;
    const expectedOversText = `(${beforeOfflineSnapshot.match.score.overs} ov)`;

    await page.reload({ waitUntil: 'domcontentloaded' });

    await page
      .locator('p', { hasText: "You're offline. Showing the last saved score." })
      .waitFor({
        state: 'visible',
        timeout: 10000,
      });
    await page.locator('p', { hasText: /Last updated at / }).waitFor({
      state: 'visible',
      timeout: 5000,
    });
    await page.getByText('Saved offline').first().waitFor({ state: 'visible', timeout: 5000 });
    const simLiveCountOffline = await page.getByText('Simulated live').count();
    assert.equal(simLiveCountOffline, 0, 'Simulated live label must NOT appear while offline');

    await page.getByText(beforeOfflineSnapshot.match.battingTeam).first().waitFor({
      state: 'visible',
      timeout: 5000,
    });
    await page.getByText(expectedScoreText).first().waitFor({ state: 'visible', timeout: 5000 });
    await page.getByText(expectedOversText).first().waitFor({ state: 'visible', timeout: 5000 });

    const askDisabled = await page.locator('#ask-panel button[type="submit"]').isDisabled();
    assert.equal(askDisabled, true, 'Ask submit button must be disabled offline');
    const predictBtnDisabled = await page
      .locator('#predict-panel button', { hasText: 'Sign in to predict' })
      .isDisabled();
    assert.equal(predictBtnDisabled, true, 'Predict sign-in button must be disabled offline');
    const chatBtnDisabled = await page
      .locator('#chat-panel button', { hasText: 'Sign in to chat' })
      .isDisabled();
    assert.equal(chatBtnDisabled, true, 'Chat sign-in button must be disabled offline');

    await page.getByRole('button', { name: 'Account' }).click();
    const authSubmitDisabled = await page
      .getByRole('tabpanel')
      .locator('button[type="submit"]')
      .isDisabled();
    assert.equal(authSubmitDisabled, true, 'Auth submit button must be disabled offline');
    await page.getByRole('button', { name: 'Live Match' }).click();

    await sleep(3000);
    const diagOffline = await getDiagnosticsValues(page);
    assert.equal(
      Number(diagOffline['Last contiguous seq']),
      offlineSeq,
      'Sequence must not advance while offline',
    );
    await page.screenshot({ path: path.join(screenshotDir, 'offline.png'), fullPage: false });
    console.log(`SCENARIO_B_PASS offlineSeq=${offlineSeq} score=${expectedScoreText}`);

    // SCENARIO C — Long-disconnection replay (>120 balls across innings boundary)
    // Advance the isolated local test schema quickly using production MatchService.runTick({ forceDue: true }).
    const matchService = createMatchService({ pool: scopedPool });
    const ballsToAdvance = 130;
    const advancedBallSeqs = [];
    for (let i = 0; i < ballsToAdvance; i += 1) {
      const tick = await matchService.runTick({ forceDue: true });
      assert.equal(tick.status, 'committed', `Expected committed tick at iteration ${i}`);
      advancedBallSeqs.push(tick.ball.seq);
    }
    const targetHeadAfterAdvance = advancedBallSeqs[advancedBallSeqs.length - 1];
    assert.ok(
      targetHeadAfterAdvance >= offlineSeq + ballsToAdvance,
      'Expected isolated DB to advance by at least 130 balls',
    );

    await page.evaluate(() => window.__kbClearReceivedBallSeqs());
    await context.setOffline(false);

    await page.getByText('Simulated live').waitFor({ state: 'visible', timeout: 20000 });
    await page.waitForFunction(
      (minSeq) => {
        const dts = Array.from(document.querySelectorAll('dt'));
        for (const dt of dts) {
          if (dt.textContent?.trim() === 'Last contiguous seq') {
            const val = Number(dt.nextElementSibling?.textContent?.trim());
            return Number.isInteger(val) && val >= minSeq;
          }
        }
        return false;
      },
      targetHeadAfterAdvance,
      { timeout: 20000 },
    );

    // Allow REPLAY_SETTLE_MS banner + async IndexedDB persistence to flush.
    await sleep(600);

    const recordedSeqs = await page.evaluate(() => window.__kbGetReceivedBallSeqs());
    const socketUrls = await page.evaluate(() => window.__kbGetSocketUrls());
    const afterReconnectSnap = await readStoredScorecard(page);
    assert.ok(afterReconnectSnap, 'Expected persisted scorecard after long reconnect');
    const finalSeq = afterReconnectSnap.lastContiguousSeq;
    assert.ok(finalSeq >= targetHeadAfterAdvance, `Expected finalSeq >= ${targetHeadAfterAdvance}, got ${finalSeq}`);

    // Independently verify EVERY single sequence number from offlineSeq + 1 .. finalSeq was delivered & processed!
    const expectedCount = finalSeq - offlineSeq;
    assert.ok(expectedCount >= ballsToAdvance, `Expected >= ${ballsToAdvance} missed balls replayed, got ${expectedCount}`);
    const uniqueRecorded = [];
    const seen = new Set();
    for (const seq of recordedSeqs) {
      if (seq > offlineSeq && seq <= finalSeq) {
        if (seen.has(seq)) {
          throw new Error(`Duplicate replayed seq ${seq} observed on WebSocket. urls=${JSON.stringify(socketUrls)} seqs=${JSON.stringify(recordedSeqs.slice(0, 30))}`);
        }
        seen.add(seq);
        uniqueRecorded.push(seq);
      }
    }
    assert.equal(
      uniqueRecorded.length,
      expectedCount,
      `Missing deliveries during long replay: expected ${expectedCount} seqs (${offlineSeq + 1}..${finalSeq}), received ${uniqueRecorded.length}`,
    );
    for (let i = 0; i < expectedCount; i += 1) {
      assert.equal(
        uniqueRecorded[i],
        offlineSeq + 1 + i,
        `Out-of-order or skipped sequence at index ${i}: expected ${offlineSeq + 1 + i}, got ${uniqueRecorded[i]}`,
      );
    }

    // Verify bounded UI DOM history (<= 120) and bounded IndexedDB history (<= 36).
    const feedBallCount = await page.locator('#feed-panel ol > li').count();
    assert.ok(feedBallCount > 0 && feedBallCount <= 120, `Expected bounded UI feed <= 120, got ${feedBallCount}`);
    assert.ok(
      afterReconnectSnap.recentBalls.length <= 36,
      `Expected bounded IDB recentBalls <= 36, got ${afterReconnectSnap.recentBalls.length}`,
    );

    // Verify caught-up notice reflects exact processed balls & wickets and ran over 1 socket.
    const wicketCountRes = await scopedPool.query(
      "SELECT COUNT(*)::int AS wickets FROM balls WHERE match_id = 'demo' AND seq > $1 AND seq <= $2 AND is_wicket = true",
      [offlineSeq, finalSeq],
    );
    const expectedWickets = wicketCountRes.rows[0]?.wickets ?? 0;
    const expectedBallText = `Caught up on ${expectedCount} ${expectedCount === 1 ? 'ball' : 'balls'}`;
    const expectedWicketSuffix =
      expectedWickets > 0
        ? ` · ${expectedWickets} ${expectedWickets === 1 ? 'wicket' : 'wickets'}`
        : '';
    const caughtUpBanner = page.locator('[class*="caughtUpBanner"]');
    await caughtUpBanner.waitFor({ state: 'visible', timeout: 5000 });
    const bannerText = (await caughtUpBanner.textContent())?.trim() ?? '';
    assert.equal(
      bannerText,
      `${expectedBallText}${expectedWicketSuffix}`,
      `Expected exact caught-up banner "${expectedBallText}${expectedWicketSuffix}", got "${bannerText}"`,
    );
    const createCount = socketUrls.filter((e) => e.ev === 'create').length;
    assert.equal(createCount, 1, `Expected 1 WebSocket opened for long replay, got ${createCount}`);

    await page.screenshot({ path: path.join(screenshotDir, 'reconnected.png'), fullPage: false });
    console.log(
      `SCENARIO_C_PASS recoveredFrom=${offlineSeq} toSeq=${finalSeq} replayedExact=${uniqueRecorded.length} wickets=${expectedWickets} sockets=${createCount} uiFeedCount=${feedBallCount} idbCount=${afterReconnectSnap.recentBalls.length}`,
    );

    // SCENARIO D — Cache Storage & IndexedDB privacy inspection
    const cacheUrls = await page.evaluate(async () => {
      const names = await caches.keys();
      const urls = [];
      for (const name of names) {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        for (const req of requests) {
          urls.push(req.url);
        }
      }
      return urls;
    });
    assert.ok(cacheUrls.length > 0, 'Expected precached shell entries in Cache Storage');
    for (const cachedUrl of cacheUrls) {
      const parsed = new URL(cachedUrl);
      assert.ok(!parsed.pathname.startsWith('/api'), `Forbidden API URL in cache: ${cachedUrl}`);
      assert.ok(!parsed.pathname.startsWith('/ws'), `Forbidden WS URL in cache: ${cachedUrl}`);
    }
    const idbJson = JSON.stringify(afterReconnectSnap);
    assert.ok(!idbJson.includes('password'), 'No password in IndexedDB');
    assert.ok(!idbJson.includes('Bearer '), 'No token in IndexedDB');
    assert.ok(!idbJson.includes('@'), 'No email in IndexedDB');
    console.log(`SCENARIO_D_PASS cachedAssets=${cacheUrls.length} apiUrlsCached=0`);

    // SCENARIO E — Repeat offline/online transitions
    for (let cycle = 0; cycle < 2; cycle += 1) {
      await context.setOffline(true);
      await page.getByText('Saved offline').first().waitFor({ state: 'visible', timeout: 8000 });
      await sleep(1000);
      await context.setOffline(false);
      await page.getByText('Simulated live').waitFor({ state: 'visible', timeout: 15000 });
    }
    const openWsCount = await page.evaluate(() => window.__kbGetOpenWsCount());
    assert.equal(openWsCount, 1, `Expected exactly 1 open WebSocket after repeat transitions, got ${openWsCount}`);
    console.log(`SCENARIO_E_PASS repeatTransitions=2 openWebSockets=${openWsCount}`);

    // SCENARIO F — Empty scorecard storage offline
    await clearStoredScorecardOnly(page);
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page
      .locator('p', {
        hasText: 'No saved match is available yet. Connect to the internet to load the latest score.',
      })
      .waitFor({ state: 'visible', timeout: 10000 });
    await page.screenshot({ path: path.join(screenshotDir, 'offline-empty.png'), fullPage: false });
    console.log('SCENARIO_F_PASS emptyOfflineState=true');
  } finally {
    await context.close();
    await browser.close();
  }
}

async function main() {
  assert.ok(existsSync(serverEntry), 'dist-server/server/main.js missing. Run npm run build first.');
  assert.ok(existsSync(clientIndex), 'dist/client/index.html missing. Run npm run build first.');
  assert.ok(existsSync(clientSw), 'dist/client/sw.js missing. Run npm run build first.');

  const testDbUrlRaw = process.env.TEST_DATABASE_URL;
  assert.ok(testDbUrlRaw, 'TEST_DATABASE_URL is required for Phase 09 PWA smoke test.');
  const testUrl = new URL(testDbUrlRaw);
  const dbName = decodeURIComponent(testUrl.pathname.replace(/^\/+/, '')).toLowerCase();
  assert.ok(
    ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(testUrl.hostname.toLowerCase()) &&
      dbName.includes('test') &&
      !/prod|production|staging/.test(dbName),
    'Refusing unsafe TEST_DATABASE_URL.',
  );

  const schemaName = `test_kb_${randomBytes(8).toString('hex')}`;
  const scopedUrl = new URL(testDbUrlRaw);
  scopedUrl.searchParams.set('options', `-c search_path=${schemaName}`);

  const adminPool = new pg.Pool({ connectionString: testDbUrlRaw, max: 2 });
  const scopedPool = new pg.Pool({ connectionString: scopedUrl.toString(), max: 2 });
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

    await waitForReady(baseUrl, child, 15000);
    await runPwaScenarios(baseUrl, scopedPool);
    console.log(`PHASE09_PWA_SMOKE_PASS screenshots=${screenshotDir}`);
  } finally {
    await stopChild(child);
    await scopedPool.end();
    if (/^test_kb_[0-9a-f]{16}$/.test(schemaName)) {
      await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    }
    await adminPool.end();
  }
}

main().catch((error) => {
  process.stderr.write(`PWA_SMOKE_FAILED: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
