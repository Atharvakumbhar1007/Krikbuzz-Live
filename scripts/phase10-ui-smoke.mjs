/* global window, document, getComputedStyle */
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
const screenshotDir = path.join(rootDir, 'test-results', 'phase10');

const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
];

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

async function runUiVerification(baseUrl, scopedPool) {
  mkdirSync(screenshotDir, { recursive: true });
  const executablePath = resolveBrowserExecutable();
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
  });

  const matchService = createMatchService({ pool: scopedPool });
  const consoleErrors = [];
  const pageErrors = [];
  let allowNetworkErrors = false;
  let allowExpectedChat503 = false;

  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  try {
    const page = await context.newPage();

    let documentNavigationCount = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        documentNavigationCount += 1;
      }
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (
          allowNetworkErrors &&
          /ERR_INTERNET_DISCONNECTED|Failed to fetch|net::ERR_FAILED|WebSocket/i.test(text)
        ) {
          return;
        }
        if (allowExpectedChat503 && /503 \(Service Unavailable\)/.test(text)) {
          return;
        }
        consoleErrors.push(text);
      }
    });

    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.addInitScript(() => {
      const OrigWS = window.WebSocket;
      const sockets = [];
      window.__kbGetOpenWsCount = () =>
        sockets.filter((s) => s.readyState === 0 || s.readyState === 1).length;
      window.WebSocket = function (url, protocols) {
        const ws = protocols !== undefined ? new OrigWS(url, protocols) : new OrigWS(url);
        sockets.push(ws);
        return ws;
      };
      window.WebSocket.prototype = OrigWS.prototype;
      Object.assign(window.WebSocket, OrigWS);
    });

    // 1. Initial load & SW check (no auto-reload)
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

    // Seed several live deliveries in isolated test DB so feed, over strip, and stats are rich
    for (let i = 0; i < 4; i += 1) {
      await matchService.runTick({ forceDue: true });
    }

    await page.waitForFunction(
      () => document.querySelectorAll('#feed-panel ol > li').length >= 3,
      null,
      { timeout: 10000 },
    );
    await sleep(450);

    assert.equal(documentNavigationCount, 1, 'First visit must perform exactly 1 document navigation');

    // 2. Scoreboard visible above the fold & updates on new ball
    const heroBox = await page.locator('#scoreboard-section').boundingBox();
    assert.ok(heroBox && heroBox.y >= 0 && heroBox.y + heroBox.height <= 768, 'Scoreboard visible above fold');

    const beforeSeq = await page.evaluate(() => {
      const dts = Array.from(document.querySelectorAll('dt'));
      const dt = dts.find((el) => el.textContent?.trim() === 'Last contiguous seq');
      return Number(dt?.nextElementSibling?.textContent?.trim() ?? '0');
    });
    await matchService.runTick({ forceDue: true });
    await page.waitForFunction(
      (prev) => {
        const dts = Array.from(document.querySelectorAll('dt'));
        const dt = dts.find((el) => el.textContent?.trim() === 'Last contiguous seq');
        return Number(dt?.nextElementSibling?.textContent?.trim() ?? '0') > prev;
      },
      beforeSeq,
      { timeout: 10000 },
    );
    await sleep(300);

    await page.screenshot({ path: path.join(screenshotDir, 'after-desktop-live.png'), fullPage: false });

    // 3. Over strip and commentary + frontend delivery filters
    await page.locator('#feed-panel').scrollIntoViewIfNeeded();
    await sleep(200);
    await page.screenshot({ path: path.join(screenshotDir, 'after-over-and-commentary.png'), fullPage: false });

    await page.getByRole('button', { name: 'Boundaries', exact: true }).click();
    await page.getByRole('button', { name: 'Wickets', exact: true }).click();
    await page.getByRole('button', { name: 'All', exact: true }).click();

    // 4. Ask the Match shortcut + empty/disabled verification
    const askShortcut = page.locator('#ask-panel').getByRole('button', { name: 'What is the current score?' });
    await askShortcut.scrollIntoViewIfNeeded();
    await askShortcut.click();
    await page.locator('#ask-panel [role="status"]').first().waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForFunction(
      () => {
        const box = document.querySelector('#ask-panel');
        return Boolean(box && /Deccan Comets|score/i.test(box.textContent ?? '') && !/Checking persisted/i.test(box.textContent ?? ''));
      },
      null,
      { timeout: 10000 },
    );
    await page.screenshot({ path: path.join(screenshotDir, 'after-ask.png'), fullPage: false });

    // 5. Account login + keyboard tab switch + password visibility toggle + registration
    await page.getByRole('button', { name: 'Account' }).click();
    await page.getByRole('tab', { name: 'Sign in' }).waitFor({ state: 'visible' });
    await page.screenshot({ path: path.join(screenshotDir, 'after-login.png'), fullPage: false });

    await page.getByRole('tab', { name: 'Sign in' }).focus();
    await page.keyboard.press('ArrowRight');
    const signupSelected = await page.getByRole('tab', { name: 'Create account' }).getAttribute('aria-selected');
    assert.equal(signupSelected, 'true', 'ArrowRight should switch auth tab to Create account');

    const pwInput = page.locator('input[name="password"]');
    await pwInput.fill('Phase10Pass!2026');
    assert.equal(await pwInput.getAttribute('type'), 'password');
    await page.getByRole('button', { name: 'Show password' }).click();
    assert.equal(await pwInput.getAttribute('type'), 'text');
    await page.getByRole('button', { name: 'Hide password' }).click();
    assert.equal(await pwInput.getAttribute('type'), 'password');

    await page.locator('input[name="name"]').fill('Aarav Sharma');
    await page.locator('input[name="email"]').fill(`aarav.phase10.${Date.now()}@example.com`);
    await page.screenshot({ path: path.join(screenshotDir, 'after-register.png'), fullPage: false });
    await page.getByRole('tabpanel').locator('button[type="submit"]').click();
    await page.getByRole('button', { name: 'Log out' }).waitFor({ state: 'visible', timeout: 10000 });

    await page.getByRole('button', { name: 'Live Match' }).click();
    await page.locator('#predict-panel').scrollIntoViewIfNeeded();

    // 6. Predictions + multi-user real settlement + Leaderboard podium
    const matchInfoRes = await fetch(`${baseUrl}/api/matches`);
    assert.equal(matchInfoRes.ok, true, 'Match summary fetch must succeed');
    const matchListPayload = await matchInfoRes.json();
    const target = matchListPayload.matches?.find((m) => m.id === 'demo')?.nextPredictable;
    assert.ok(target, 'Expected open prediction target');

    const extraFans = [
      { name: 'Meera Nair', bucket: '0-5', email: `meera.nair.${Date.now()}@example.com` },
      { name: 'Rohan Joshi', bucket: '11+', email: `rohan.joshi.${Date.now()}@example.com` },
    ];
    for (const fan of extraFans) {
      const regRes = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: fan.name,
          email: fan.email,
          password: 'Phase10Fan!Password',
        }),
      });
      assert.equal(regRes.ok, true, `Extra fan signup failed for ${fan.name}`);
      const { token } = await regRes.json();
      const predRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          innings: target.innings,
          over: target.over,
          bucket: fan.bucket,
          expectedCycle: target.cycle,
        }),
      });
      assert.equal(predRes.ok, true, `Extra fan prediction failed for ${fan.name}`);
    }

    await page.locator('#predict-panel').getByText('6–10 runs', { exact: true }).click();
    await page.locator('#predict-panel button[type="submit"]').click();
    await page.locator('#predict-panel').getByText('Submitted', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
    await page.screenshot({ path: path.join(screenshotDir, 'after-predictions.png'), fullPage: false });

    // Advance deliveries until the predicted over settles in DB
    for (let i = 0; i < 32; i += 1) {
      await matchService.runTick({ forceDue: true });
      const { rows } = await scopedPool.query(
        `SELECT COUNT(*)::int AS settled_cnt FROM predictions WHERE status = 'settled'`,
      );
      if ((rows[0]?.settled_cnt ?? 0) >= 3) {
        break;
      }
    }

    // Brief network toggle triggers client onReconnected() -> fetches authoritative leaderboard & my picks
    allowNetworkErrors = true;
    await context.setOffline(true);
    await sleep(150);
    await context.setOffline(false);
    await page.getByText('Simulated live').waitFor({ state: 'visible', timeout: 15000 });
    allowNetworkErrors = false;

    await page.locator('#leaderboard-panel').scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () => {
        const panel = document.querySelector('#leaderboard-panel');
        const text = panel?.textContent ?? '';
        return text.includes('Aarav Sharma') && text.includes('Meera Nair') && text.includes('Rohan Joshi');
      },
      null,
      { timeout: 10000 },
    );
    await page.screenshot({ path: path.join(screenshotDir, 'after-leaderboard.png'), fullPage: false });

    // 7. Fan chat composer + honest 503 moderation-unavailable feedback (GROQ_API_KEY is unset in local test)
    const chatBox = page.locator('#chat-panel textarea');
    await chatBox.scrollIntoViewIfNeeded();
    await chatBox.fill('Great batting display from the Comets tonight!');
    allowExpectedChat503 = true;
    await page.locator('#chat-panel button[type="submit"]').click();
    await page
      .locator('#chat-panel')
      .getByText(/Chat moderation is temporarily unavailable/i)
      .waitFor({ state: 'visible', timeout: 10000 });
    allowExpectedChat503 = false;
    await page.screenshot({ path: path.join(screenshotDir, 'after-chat.png'), fullPage: false });

    // 8. Check WebSocket uniqueness
    const openWsCount = await page.evaluate(() => window.__kbGetOpenWsCount());
    assert.equal(openWsCount, 1, `Expected 1 active WebSocket, got ${openWsCount}`);

    const MOBILE_NAV_VIEWPORTS = new Set(['320x640', '360x800', '390x844', '430x932', '768x1024']);
    const BOTTOM_NAV_TARGETS = [
      { label: 'Predict', selector: '#predict-panel', headingSelector: '#predict-panel h2' },
      { label: 'Ask AI', selector: '#ask-panel', headingSelector: '#ask-panel h2' },
      { label: 'Chat', selector: '#chat-panel', headingSelector: '#chat-panel h2' },
      { label: 'Ranks', selector: '#leaderboard-panel', headingSelector: '#leaderboard-panel h2' },
      { label: 'Live', selector: '#scoreboard-section', headingSelector: '#scoreboard-section' },
    ];

    // 9. Check all 8 viewport sizes for horizontal overflow, measured header clearance, & mobile bottom nav
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      await sleep(160);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      assert.equal(overflow, false, `Horizontal overflow at ${vp.width}x${vp.height}`);

      const vpKey = `${vp.width}x${vp.height}`;
      if (MOBILE_NAV_VIEWPORTS.has(vpKey)) {
        const cssHeaderPx = await page.evaluate(() => {
          const val = getComputedStyle(document.documentElement).getPropertyValue('--kb-header-height').trim();
          const actual = Math.ceil(document.querySelector('header')?.getBoundingClientRect().height ?? 0);
          return { cssPx: Number.parseFloat(val || '0'), actual };
        });
        assert.ok(
          cssHeaderPx.cssPx > 0 && Math.abs(cssHeaderPx.cssPx - cssHeaderPx.actual) <= 2,
          `Expected --kb-header-height (${cssHeaderPx.cssPx}) to match measured header (${cssHeaderPx.actual}) at ${vpKey}`,
        );

        if (vpKey === '390x844') {
          await page.evaluate(() => window.scrollTo(0, 0));
          await sleep(150);
          await page.screenshot({ path: path.join(screenshotDir, 'after-mobile-live.png'), fullPage: false });
        }

        // Scroll to page bottom and confirm bottom nav does not cover the last interactive control
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await sleep(150);
        const navClearance = await page.evaluate(() => {
          const nav = document.querySelector('nav[aria-label="Match sections"]');
          const sendBtn = document.querySelector('#chat-panel button[type="submit"]');
          if (!nav || !sendBtn) return true;
          const navRect = nav.getBoundingClientRect();
          const btnRect = sendBtn.getBoundingClientRect();
          return btnRect.bottom <= navRect.top + 1;
        });
        assert.equal(navClearance, true, `Mobile bottom nav must not overlap bottom controls at ${vpKey}`);

        // Click every mobile bottom navigation destination, including mid-live-tick delivery
        for (let idx = 0; idx < BOTTOM_NAV_TARGETS.length; idx += 1) {
          const dest = BOTTOM_NAV_TARGETS[idx];
          if (idx === 1 || idx === 4) {
            await matchService.runTick({ forceDue: true });
          }
          await page
            .locator('nav[aria-label="Match sections"] a')
            .filter({ hasText: dest.label })
            .click();
          await sleep(160);

          const check = await page.evaluate(
            ({ selector, headingSelector }) => {
              const header = document.querySelector('header');
              const nav = document.querySelector('nav[aria-label="Match sections"]');
              const target = document.querySelector(selector);
              const heading = document.querySelector(headingSelector);
              if (!header || !nav || !target || !heading) {
                return { ok: false, reason: 'Missing element' };
              }
              const headerRect = header.getBoundingClientRect();
              const navRect = nav.getBoundingClientRect();
              const targetRect = target.getBoundingClientRect();
              const headingRect = heading.getBoundingClientRect();
              return {
                ok: true,
                headerBottom: Math.round(headerRect.bottom),
                navTop: Math.round(navRect.top),
                targetTop: Math.round(targetRect.top),
                headingTop: Math.round(headingRect.top),
                headingBottom: Math.round(headingRect.bottom),
                wsCount: window.__kbGetOpenWsCount(),
                overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
              };
            },
            dest,
          );

          assert.equal(check.ok, true, `Missing DOM elements for ${dest.label} at ${vpKey}`);
          assert.equal(check.overflow, false, `Overflow after navigating to ${dest.label} at ${vpKey}`);
          assert.equal(check.wsCount, 1, `Duplicate WebSocket after navigating to ${dest.label} at ${vpKey}`);
          assert.ok(
            check.targetTop >= check.headerBottom - 1,
            `${dest.label} targetTop (${check.targetTop}) covered by sticky headerBottom (${check.headerBottom}) at ${vpKey}`,
          );
          assert.ok(
            check.headingTop >= check.headerBottom - 1,
            `${dest.label} headingTop (${check.headingTop}) covered by sticky headerBottom (${check.headerBottom}) at ${vpKey}`,
          );
          assert.ok(
            check.headingTop < check.navTop && check.headingBottom <= check.navTop + 2,
            `${dest.label} heading (${check.headingTop}..${check.headingBottom}) not visible above mobile nav (${check.navTop}) at ${vpKey}`,
          );
        }
      }
    }

    // 10. Reduced motion check
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const animDur = await page.evaluate(() => {
      const el = document.querySelector('#scoreboard-section');
      return el ? getComputedStyle(el).animationDuration : '0s';
    });
    const numericDur = Number.parseFloat(animDur || '0');
    assert.ok(numericDur <= 0.01, `Reduced motion duration expected <= 0.01s, got ${animDur}`);
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // Restore desktop viewport for offline & reconnecting captures
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.evaluate(() => window.scrollTo(0, 0));

    // 11. Offline reload & Reconnecting capture
    allowNetworkErrors = true;
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Saved offline').waitFor({ state: 'visible', timeout: 15000 });
    await page
      .getByRole('paragraph')
      .filter({ hasText: "You're offline. Showing the last saved score." })
      .waitFor({ state: 'visible', timeout: 10000 });
    await page.screenshot({ path: path.join(screenshotDir, 'after-offline.png'), fullPage: false });

    // Hold REST & WS briefly when back online so Reconnecting state is observably captured
    await page.route('**/api/matches/demo*', async (route) => {
      await sleep(900);
      await route.continue();
    });
    await page.routeWebSocket(/\/ws/, async (ws) => {
      await sleep(900);
      const server = ws.connectToServer();
      ws.onMessage((msg) => server.send(msg));
      server.onMessage((msg) => ws.send(msg));
      ws.onClose((code, reason) => server.close({ code, reason }));
      server.onClose((code, reason) => ws.close({ code, reason }));
    });
    await context.setOffline(false);
    await page
      .getByRole('paragraph')
      .filter({ hasText: /Reconnecting — syncing missed deliveries/i })
      .waitFor({ state: 'visible', timeout: 10000 });
    await page.screenshot({ path: path.join(screenshotDir, 'after-reconnecting.png'), fullPage: false });
    await page.unroute('**/api/matches/demo*');
    await page.unrouteAll();

    await page.getByText('Simulated live').waitFor({ state: 'visible', timeout: 15000 });
    allowNetworkErrors = false;
    const postReconnectWs = await page.evaluate(() => window.__kbGetOpenWsCount());
    assert.equal(postReconnectWs, 1, 'Expected single WebSocket after reconnect');

    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
  } finally {
    await context.close();
    await browser.close();
  }
}

async function main() {
  assert.ok(existsSync(serverEntry), 'dist-server/server/main.js missing. Run npm run build first.');
  assert.ok(existsSync(clientIndex), 'dist/client/index.html missing. Run npm run build first.');

  const testDbUrlRaw = process.env.TEST_DATABASE_URL;
  assert.ok(testDbUrlRaw, 'TEST_DATABASE_URL is required for Phase 10 UI smoke test.');
  const testUrl = new URL(testDbUrlRaw);
  const dbName = decodeURIComponent(testUrl.pathname.replace(/^\/+/, '')).toLowerCase();
  assert.ok(
    ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(testUrl.hostname.toLowerCase()) &&
      dbName.includes('test') &&
      !/prod|production|staging/.test(dbName),
    'Refusing unsafe TEST_DATABASE_URL.',
  );

  const schemaName = `test_ui_${randomBytes(8).toString('hex')}`;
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
        WS_REPAIR_INTERVAL_MS: '350',
        GROQ_API_KEY: '',
        LOG_LEVEL: 'error',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    await waitForReady(baseUrl, child, 15000);
    await runUiVerification(baseUrl, scopedPool);
    console.log(`PHASE10_UI_SMOKE_PASS screenshots=${screenshotDir}`);
  } finally {
    await stopChild(child);
    await scopedPool.end();
    if (/^test_ui_[0-9a-f]{16}$/.test(schemaName)) {
      await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    }
    await adminPool.end();
  }
}

main().catch((error) => {
  process.stderr.write(`UI_SMOKE_FAILED: ${error instanceof Error ? error.stack || error.message : String(error)}\n`);
  process.exitCode = 1;
});
