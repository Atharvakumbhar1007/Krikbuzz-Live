# Phase 09 — Offline Progressive Web App & Timestamped Scorecard

Date: 2026-12-22
Branch: `feature/offline-pwa`
Target requirement: India AI Open 2026 — Offline PWA bonus requirement

## 1. PWA Architecture Overview

Krikbuzz Live ships as an installable, offline-capable Progressive Web App built directly into the existing React 19 + TypeScript + Vite 8 client and Fastify 5 single-process production server:

- **Web App Manifest (`client/public/manifest.webmanifest`):** Defines application identity (`id: "/"`), name (`Krikbuzz Live`), short name (`Krikbuzz`), standalone display mode, `start_url: "/"`, `scope: "/"`, stadium green theme/background colors (`#0b1f18`, `#081812`), and original cricket-themed PNG icons (`192x192`, `512x512`, `512x512` maskable with safe zone margins, plus `180x180` Apple touch icon).
- **Service Worker (`vite-plugin-pwa` `2.0.0` + Workbox `generateSW`):** Configured in `vite.config.ts` with `registerType: 'prompt'`, `clientsClaim: true`, `skipWaiting: false`, `cleanupOutdatedCaches: true`, `runtimeCaching: []`, and strict `navigateFallbackDenylist` exclusions for `/api/*`, `/ws`, and asset files.
- **Offline Scorecard Storage (`client/src/features/offline/scorecardStorage.ts`):** Bounded IndexedDB store (`krikbuzz-offline-db` v1, object store `scorecards`) persisting strictly validated public cricket match snapshots and the most recent 36 deliveries (`MAX_OFFLINE_RECENT_BALLS`).
- **Offline-Aware Match Feed (`client/src/features/match/matchStore.ts`, `useMatchFeed.ts`):** Restores the last valid scorecard when offline, labels it honestly as saved with its real update timestamp, disables online-only writes while offline, and performs ordered missed-ball recovery on reconnect without duplicating deliveries or resetting the simulator.
- **Install & Update UX (`client/src/features/pwa/`):** Captures `beforeinstallprompt` cleanly without intrusive popups, surfaces iOS Safari Add-to-Home-Screen guidance only on iOS Safari, and notifies users with a non-disruptive `UpdateAvailable` bar when a new Railway deployment is waiting.

## 2. Service Worker Lifecycle & Cache Invalidation

1. **Disabled in ordinary dev:** `devOptions.enabled` is `false` and `registerPwa.ts` only registers `/sw.js` when `import.meta.env.PROD` (or explicit `VITE_ENABLE_PWA_DEV=true`) and `window.isSecureContext` hold. Ordinary `vite dev` HMR is untouched.
2. **First visit control:** With `clientsClaim: true` and `skipWaiting: false`, the first online visit caches the 8 static shell entries (`index.html`, hashed JS/CSS bundles, `manifest.webmanifest`, and 4 icons) and claims the active client so an immediate offline refresh works right after the first visit.
3. **Cache headers on Fastify (`server/app.ts`):** `/sw.js`, `/manifest.webmanifest`, `/`, and `/index.html` are served with `Cache-Control: no-cache` so browsers always revalidate the service worker and HTML shell on new Railway deployments; hashed `/assets/*` bundles use `public, max-age=31536000, immutable`.
4. **Prompted updates (`registerType: 'prompt'`):** When a new deployment ships, the new service worker installs in the background and pauses in `waiting`. `registerPwa.ts` surfaces `<UpdateAvailable />` so the fan can click **Refresh app** when convenient, posting `{ type: 'SKIP_WAITING' }` and reloading once via a guarded `controllerchange` listener (preventing reload loops and avoiding mid-ball interruptions).
5. **Cleanup:** Workbox `cleanupOutdatedCaches: true` removes only obsolete Workbox precaches without touching unrelated origin caches or IndexedDB scorecards.

## 3. Data Privacy Boundaries & Security Rules

- **Service worker exclusions:** `runtimeCaching` is explicitly `[]` and `navigateFallbackDenylist` blocks `/^\/api(?:\/|$)/`, `/^\/ws(?:\/|$)/`, and asset paths with extensions.
  - Zero caching of `/api/auth/*` (`Cache-Control: no-store`), bearer tokens, passwords, predictions, chat messages, Ask responses, admin routes, `/api/health`, `/api/ready`, `/ws`, or any `POST`/`PUT`/`PATCH`/`DELETE` requests.
  - Unknown `/api/*` and `/ws` HTTP requests always return JSON `404` from Fastify and are never masked by `index.html`.
- **IndexedDB privacy:** `offlineScorecardSnapshotSchema` uses strict Zod schemas (`matchSummarySchema` + `ballEventSchema`) containing strictly public match state (teams, score, overs, active batters/bowler, recent deliveries, `lastContiguousSeq`, and `savedAtMs`). No tokens, emails, passwords, private predictions, or chat messages are stored in IndexedDB.

## 4. Offline Storage Design & Edge-Case Handling

- **Coherence invariant:** `extractPersistableScorecard` only emits a snapshot when `hasAuthoritativeSync === true`, `!isOfflineSnapshot`, and `match.lastSeq === lastContiguousSeq`, preventing partial or mismatched batters/score state from being written.
- **Non-blocking async persistence:** `useMatchFeed` schedules IndexedDB writes via `setTimeout(..., 0)` outside `ws.onmessage` so socket framing is never blocked by serialization or IndexedDB I/O.
- **Race & stale write protection:** Writes are serialized per `matchId` in memory with a monotonic generation nonce and verified inside the IndexedDB `readwrite` transaction so delayed async writes (`seq = 5`) cannot overwrite newer snapshots (`seq = 10`). An explicit `authoritativeReplace` flag allows fresh REST bootstraps to replace stale data if a dev/test database was reset.
- **Failure resilience:** Gracefully handles unavailable `indexedDB`, `SecurityError` permission denial, `QuotaExceededError` (compacting history to 6 balls on retry), corrupted records (discarding and returning `corrupted`), incompatible `schemaVersion` (discarding and returning `incompatible`), and missing records (`empty`) without crashing the live application.
- **Async restore guard:** `restoreFromOfflineSnapshot` is ignored if `hasAuthoritativeSync` is already `true` or the live cursor is ahead, ensuring a slow IndexedDB read can never overwrite newer live server data.

## 5. Offline UX, Reconnection & Missed Ball Recovery

- **Offline state:** Displays `"You're offline. Showing the last saved score."` with the actual formatted saved timestamp (`"Last updated at <time>"`), changes the header pill from `"Simulated live"` to `"Saved offline"`, keeps the saved scorecard and recent deliveries readable without login, and stops any fake score progression.
- **Empty offline state:** When no saved scorecard exists offline, displays `"No saved match is available yet. Connect to the internet to load the latest score."` without generating fake score data.
- **Online-only writes disabled:** Predictions, Fan Chat, Ask the Match, and Sign in / Create account are disabled while offline with clear explanations and are never queued for background auto-submission.
- **Beyond `navigator.onLine`:** Network errors (`TypeError` / timeout) on `GET /api/matches` while `navigator.onLine` remains `true` also transition cleanly into the saved-score offline fallback without noisy repeated error banners.
- **Ordered recovery on reconnect (Phase 09.1 hardened):**
  1. Transitions to `reconnecting` (`Syncing score`).
  2. Fetches authoritative `GET /api/matches` snapshot first.
  3. If `cachedSeq > serverHead` (e.g., reset server) or cycle/innings mismatched at the same seq, resets cleanly from REST `bootstrapFromSnapshot` and surfaces a truthful `resyncedNotice` (`"Latest match score restored from server (seq N)."`), never claiming skipped balls were replayed.
  4. Otherwise connects `/ws?matchId=demo&since=<lastContiguousSeq>` regardless of gap size (121, 250, or more missed balls), keeps `connectionStatus === 'reconnecting'` until all missed deliveries through `serverHead` arrive in contiguous `seq` order, and updates `stateRef.current` synchronously in `commitState` so burst replay frames never misread stale React state.
  5. Uses a progress-aware inactivity watchdog (`SYNC_STALL_MS = 8000`) rather than a fixed timeout from `onopen` so healthy long replays never abort early.
  6. Deduplicates overlapping balls (`seq <= lastContiguousSeq`), bounds UI DOM entries (`120`) and IndexedDB history (`36`), promotes deferred `pendingAheadSnapshot` on innings/cycle rollover, restores `Simulated live` + `Live` only after synchronization completes, and re-fetches predictions/leaderboard/chat/commentary.

## 9. Phase 09.1 & 09.2 Reliability Corrections (22 December 2026)

1. **Long-disconnection replay (>120 balls):** Separated replay eligibility from UI retention (`MAX_RETAINED_BALLS = 120`), removed the 120-ball cap on WebSocket replay, fixed a React 19 state-batching race where `commitState` only updated `stateRef.current` inside `setState`'s async updater (causing false gap reconnect storms during 130+ ball burst replays), and added a progress-aware sync watchdog.
2. **First-visit service worker reload:** Guarded `controllerchange` in `registerPwa.ts` behind `userAcceptedUpdate` (set exclusively by `applyUpdate()`) so first-visit `clients.claim()` activation causes zero reloads and leaves the live WebSocket uninterrupted.
3. **Snapshot persistence & bounded backoff (Phase 09.1 + 09.2):**
   - Replaced the volatile `useEffect` timer with `createScorecardPersistenceQueue`.
   - Separated `latestPersistedByMatch` from `latestSubmittedByMatch` with generation-guarded rollback on failed writes so retrying an identical snapshot after a transient IDB failure succeeds instead of returning `'stale'`.
   - Added `[500, 1000, 2000]` ms exponential backoff (max 3 retries) for transient errors, single `500ms` confirmation halt for persistent `'unavailable'`/`'denied'` storage, non-bypassable active backoff across incoming balls, and failure-counter reset on success.

## 6. Installation & Offline Testing Instructions

### Installing the PWA
- **Desktop Chrome / Edge:** Visit the production URL (`https://...` or `http://127.0.0.1:<port>`), then click the **Install app** button in the header (or browser omnibox install icon) when prompted.
- **Android Chrome:** Tap **Install app** in the header or browser menu → **Install app**.
- **iOS Safari:** Tap **Install app** in the header to view the Safari **Share → Add to Home Screen** steps.

### Running Local Verification & Browser Offline Tests
```bash
npm run build
npm test -- --run
npm run test:integration
npm run smoke
npm run test:pwa
npm run test:ws-load -- --clients 50 --balls 30
```

## 7. Browser Compatibility & Known Limitations

- **Supported browsers:** Chromium / Chrome / Edge (full `beforeinstallprompt`, Workbox SW, IndexedDB), Firefox (Workbox SW + IndexedDB; no `beforeinstallprompt` so the install button stays hidden), Safari iOS/macOS (Workbox SW + IndexedDB + manual Add to Home Screen guide).
- **Private/incognito modes or disabled storage:** IndexedDB or Service Worker registration may be blocked; the live scorecard continues operating normally in memory without crashing.
- **In-memory auth sessions:** Auth bearer tokens remain strictly in React memory for security; an offline page reload signs the user out while keeping the public saved scorecard readable.
- **Background push notifications:** Out of scope for Phase 09; offline support covers shell caching, saved scorecard viewing, and foreground reconnect recovery.

## 8. How This Satisfies the Offline Scorecard Bonus & Interview Talking Points

- **Why the competition bonus is satisfied:** A fan can open Krikbuzz Live once online, lose connectivity or refresh completely offline, still open the app shell and read the authentic last confirmed cricket score, overs, batters, bowler, and recent deliveries with an honest saved timestamp (never masquerading as live), be prevented from submitting stale predictions/chat/Ask/auth writes, and automatically recover all missed balls in strict contiguous sequence order when connectivity returns.
- **Interview summary:** Explain the two-layer boundary — **Workbox precache** owns immutable static shell assets (`index.html`, JS/CSS bundles, icons, manifest) with `/api` and `/ws` strictly excluded, while **IndexedDB** owns validated public match snapshots (`matchSummary` + bounded `recentBalls` + `lastContiguousSeq` + `savedAtMs`). Separating static shell caching from dynamic match state prevents stale API responses, keeps auth tokens strictly out of browser persistence, and allows WebSocket replay (`?since=lastContiguousSeq`) to resume seamlessly after an offline reload.
