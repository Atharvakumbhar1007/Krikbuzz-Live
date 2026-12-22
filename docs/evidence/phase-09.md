# Phase 09, 09.1 & 09.2 Evidence — Installable Offline PWA & Scorecard (Sanitized)

Date: 2026-12-22
Branch: `feature/offline-pwa` (starting commit `a8a08fb`)
Status: **Phase 09.2 locally verified (96 unit/contract tests + 32 real PostgreSQL integration tests + production smoke + 2 consecutive 6-scenario Playwright real-browser offline & 130+ ball replay runs + 50×30 WebSocket load probe passed; public Railway verification pending)**
Committed, pushed, or deployed: **No**

## 1. Phase 09.1 & 09.2 Reproduced Failures & Fixes

1. **Long-disconnection replay (>120 balls):** Reproduced skipping 85+ deliveries when `gap > MAX_RETAINED_BALLS (120)` and fixed a synchronous `stateRef.current` React batching race during rapid multi-ball replay bursts. Replays all valid contiguous cursors over `/ws` with a progress-aware inactivity watchdog (`8000ms`) and truthful `resyncedNotice` on incompatible resets.
2. **First-visit service worker reload:** Fixed `clientsClaim: true` firing `controllerchange` and triggering `window.location.reload()` on first visit; reloads strictly once after `userAcceptedUpdate` via `applyUpdate()`.
3. **Failed write stale misclassification & tight retry loop (Phase 09.2):** Separated `latestPersistedByMatch` from `latestSubmittedByMatch` with generation-guarded rollback on failure so identical retries succeed; implemented `[500, 1000, 2000]` ms exponential backoff (max 3 transient retries) and `500ms` single-confirmation halt for persistent `'unavailable'`/`'denied'` storage.
4. **Browser smoke offline transition race (Phase 09.2):** Sets `context.setOffline(true)` and awaits `Saved offline` + IDB flush before capturing `beforeOfflineSnapshot`.

## 2. Environment

- OS: Windows NT `10.0.26300.0` (PowerShell `5.1`)
- Node.js: `v24.14.0`, npm: `11.9.0`, Git: `2.53.0.windows.1`
- PostgreSQL: Isolated disposable `postgres:17-alpine` (`PostgreSQL 17.12` on `127.0.0.1:5433`) with `krikbuzz_dev` (migrated `001`–`006`) and `krikbuzz_test` (isolated `test_kb_<16-hex>` schemas)
- Browser automation: `playwright-core@1.66.1` driving local Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`)
- Secret hygiene: No `.env` file committed or archived; `GROQ_API_KEY` empty in local probes; `.env.example` unchanged (`GROQ_API_KEY=`); zero secrets printed or archived.

## 3. Automated Verification Commands & Results

- **Unit & contract (`npm test -- --run`):** `10` files, `96` tests (`66` baseline + `23` `offlineScorecard.test.ts` incl. 9 Phase 09.2 fake-indexeddb/fake-timer tests + `7` `pwa.test.ts`).
- **Real PostgreSQL integration (`npm run test:integration`):** `8` files, `32` tests.
- **Browser PWA offline & long-replay suite (`npm run test:pwa` × 2 consecutive runs):**
  - `SCENARIO_A_PASS`: 1 initial document navigation (`navigations=1`), SW active & controlling page, manifest/icons `200`, zero horizontal overflow at `360px`, `390px`, `768px`, `1366px`.
  - `SCENARIO_B_PASS`: Offline snapshot captured after disconnect, offline reload renders cached shell, `Saved offline` label, `"You're offline. Showing the last saved score."`, `"Last updated at <time>"`, disabled Ask/Predict/Chat/Auth writes, and stable cursor.
  - `SCENARIO_C_PASS`: Isolated DB advanced by `130` deliveries across innings boundary (`runTick({ forceDue: true })`); client reconnected over `1` WebSocket, processed every single missed sequence contiguously (`0` duplicates, `0` skipped), rendered exact caught-up ball and wicket counts, and bounded UI DOM (`<= 120`) and IDB (`<= 36`) history.
  - `SCENARIO_D_PASS`: Cache Storage contains 8 static shell assets and `0` `/api` or `/ws` URLs; IndexedDB contains zero credentials/emails.
  - `SCENARIO_E_PASS`: Repeat offline/online transitions retain `openWebSockets=1`.
  - `SCENARIO_F_PASS`: Empty IndexedDB offline displays `"No saved match is available yet. Connect to the internet to load the latest score."`.
- **Archive:** `Krikbuzz-Live-Phase09.2.zip`.

Screenshots captured locally under `test-results/phase09/` (excluded from Git and review archives): `online.png`, `offline.png`, `reconnected.png`, `offline-empty.png`.

## 4. Pending Production Verification

- Deploying `feature/offline-pwa` to Railway and verifying HTTPS service worker registration, `manifest.webmanifest`, offline reload, and reconnection against the live production URL remains **pending** until authorized push/deploy.
