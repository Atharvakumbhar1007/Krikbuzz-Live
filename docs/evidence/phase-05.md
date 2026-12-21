# Phase 05 Evidence (Sanitized)

Date: 2026-12-21
Status: **Locally verified (two-browser UI/screenshots unverified; deployed 50-client test pending)**
Phase 06 started: **No**
Committed, pushed, or deployed: **No**

## Phase 04 independent review record (separate from local runs)

Recorded in full in [PROGRESS.md](../../PROGRESS.md):

- Approved for local Phase 04 on 21 Dec 2026 (deployed 50-client verification remains pending).
- Locked install (lifecycle scripts disabled), build, typecheck, lint, `36` unit/contract + `21` real PostgreSQL integration tests (incl. delayed startup recovery), smoke, and archive generation passed.
- Reviewer local 50-client × 30-ball probe: `1,500/1,500` received, zero missing/duplicate/out-of-order/REST mismatches; latency ms `min=2`, `avg=9`, `p50=8`, `p95=14`, `p99=68`, `max=69`; generation gaps `2442–2573 ms`; `10` reconnect clients passed from cursor `27` through `32`.
- Chromium widths `360` and `1366` fit cleanly; mobile recovered two balls after an offline interval.

## Local environment (Phase 05)

- OS: Windows NT `10.0.26300.0` (PowerShell `5.1`)
- Node.js: `v24.14.0`, npm: `11.9.0`, Git: `2.53.0.windows.1`
- PostgreSQL: `PostgreSQL 17.12` healthy in `krikbuzz-live-postgres-1` (`127.0.0.1:5432->5432/tcp`)
- Databases: `krikbuzz_dev` (migrated `001`–`004`) and distinct `krikbuzz_test` (isolated `test_kb_<16-hex>` schemas per test and ephemeral load probe)
- Port note: unrelated container `jobmarketiq-frontend` occupies `0.0.0.0:3000` and `0.0.0.0:5173`; left untouched. Direct `npm start` probe used `PORT=3100`.
- Dependencies added: none (`package-lock.json` unchanged).

## Commands executed and exit codes

| Command | Exit code | Observed result |
| --- | --- | --- |
| `npm ci --no-audit --no-fund` | `0` | `added 269 packages in 10s` |
| `npm run build` | `0` | `dist/client` (`index-DWxXCbzh.js` `363.32 kB`, `index-Ct8f7h_3.css` `28.81 kB`) in `330ms`; `dist-server` compiled |
| `npm run typecheck` | `0` | `tsconfig.json`, `tsconfig.server.json`, and `tsconfig.tests.json` clean |
| `npm run lint` | `0` | `0` errors, `0` warnings (also re-ran after `ws-load-probe.mjs` update → `0`) |
| `npm run db:migrate` (run 1) | `0` | `Migrations complete: applied=1 skipped=3 total=4`, `Applied: 004_predictions.sql` |
| `npm run db:migrate` (run 2) | `0` | `Migrations complete: applied=0 skipped=4 total=4` |
| `npm test -- --run` | `0` | `Test Files 6 passed (6)`, `Tests 42 passed (42)` (`health.test.ts`: 10, `cricket.test.ts`: 8, `realtimeAndStore.test.ts`: 6, `predictionsAndStore.test.ts`: 6, `healthClient.test.ts`: 6, `authValidation.test.ts`: 6) |
| `npm run test:integration` | `0` | `Test Files 6 passed (6)`, `Tests 25 passed (25)` (`db.test.ts`: 7, `auth.test.ts`: 5, `matches.test.ts`: 5, `predictions.test.ts`: 3, `realtime.test.ts`: 4, `startupRecovery.test.ts`: 1) |
| `npm run smoke` | `0` | `http://127.0.0.1:61597`: health `{"status":"ok"}`, ready `{"status":"ready"}`, asset `/assets/index-DWxXCbzh.js`, SPA `200`, missing API `404`, `/ws` HTTP `404` / WS upgrade `open`, missing asset `404`, `matches=200(demo seq=9)`, `balls=200(9)`, `simulateUnauth=401`, `leaderboard=200(0)`, `predictionsUnauth=401` |
| Direct `npm start` probe (`PORT=3100`) | `0` | `home=200 health=200 ready=200 matches=200(demo seq=9) wsHttp=404 wsUpgrade=true authMe=401(no-store) missingApi=404 missingAsset=404` |
| `npm run test:ws-load` (**local**, final run with settlement) | `0` | `50` clients × `30` balls = `1500/1500`, `missing=0`, `duplicates=0`, `outOfOrder=0`, `restMismatch=0`, `summaryTotal=1500`, `leaderboardTotal=50`, `SETTLEMENT_CHECK 50/50`, `max=90ms < 1000ms`, `GEN_GAP_MS 2452–2546ms`, `10` reconnects clean |

## Local 50-client WebSocket load & settlement broadcast results (`env=local`)

> **Scope note:** Measured on a **local** loopback self-hosted run (`127.0.0.1`, shared host clock, offset `0ms`). Does **not** certify remote/deployed latency. **Deployed 50-client verification remains pending.**

- **Final run (with concurrent live settlement broadcast on `inn1-ov2`):**
  - `WS_LOAD_START env=local url=http://127.0.0.1:61740 clients=50 targetBalls=30 startSeq=1`
  - `ALL_CLIENTS_READY=50`
  - `RECEIPTS total=1500 expected=1500 missing=0 duplicates=0 outOfOrder=0 restMismatch=0`
  - `NON_BALL_EVENTS summaryTotal=1500 leaderboardTotal=50`
  - `SETTLEMENT_CHECK target=inn1-ov2 clientsReceivedBoard=50/50 settledEntrants=2`
  - `LATENCY_MS env=local min=8 avg=44 p50=46 p95=86 p99=90 max=90 threshold=<1000`
  - `GEN_GAP_MS min=2452 max=2546`
  - `RECONNECT_SCENARIO clients=10 fromSeq=27 toSeq=32 missing=0 duplicates=0 outOfOrder=0`
- **Previous run (before settlement-probe target re-fetch fix; preserved for transparency):**
  - `startSeq=0`, `1500/1500`, `summaryTotal=1450`, `leaderboardTotal=0` (ball 1 locked over 1 during initial Argon2id signups), `min=15 avg=62 p50=43 p95=251 p99=309 max=310`, `GEN_GAP_MS min=1090 max=2528` (initial overdue catch-up ball 1 → ball 2). Re-fetching `/api/matches` after signup hashing resolved the probe race cleanly.

## Defects caught and fixed during Phase 05

1. **Mixed-snapshot regression guard (`client/src/features/match/matchStore.ts`):** Ahead snapshots (`lastSeq > lastContiguousSeq`) previously updated `displayScore`, which an older replayed ball could regress. Deferred ahead snapshots in `pendingAheadSnapshot` until contiguous replay reaches their exact cursor, covered by an explicit unit test.
2. **ESLint fixes:** Split `useAuth` / `AuthContext` into `client/src/features/auth/authContextValue.ts` (`react-refresh/only-export-components`) and eliminated synchronous `setState` in effects in `usePredictions.ts` by scoping private picks to `ownerUserId` (also preventing any single-frame flash of another user's picks on account switch) and using an async promise callback for initial leaderboard load.
3. **Zod v4 strict UUID check in unit test:** Updated test UUID literal in `tests/unit/predictionsAndStore.test.ts` to valid UUIDv4 format (`11111111-1111-4111-8111-111111111111`).
4. **Load probe settlement race (`scripts/ws-load-probe.mjs`):** Re-fetched `/api/matches` after signup Argon2id hashing so over 1 locking right at boot does not skip the live 2-fan settlement broadcast check.

## Tradeoffs and interview explanation — locking & exactly-once scoring

### Why both submission and simulator lock the `matches` row (`FOR UPDATE`)

A prediction submission and a simulator delivery tick both start a transaction and execute `SELECT ... FROM matches WHERE id = 'demo' FOR UPDATE`. Because they contend on the **same database row**, PostgreSQL strictly serializes every boundary race:
- If the **submission acquires the lock first**, it confirms no ball exists for the target over, inserts `status = 'pending'`, and commits; the waiting tick then wakes up, inserts ball 1 of that over, and later settles the pick.
- If the **tick acquires the lock first**, it inserts ball 1 (even a `wide` or `no_ball`) and commits; the waiting submission wakes up, sees `EXISTS (SELECT 1 FROM balls ...)` inside the lock, rolls back, and returns `409 OVER_LOCKED`.
- As a final belt-and-suspenders defense against 20 concurrent requests by the same user, `UNIQUE (match_id, cycle, innings, over_no, user_id)` guarantees at most one row can ever exist (`23505` maps to `409 DUPLICATE_PREDICTION`).

### How scoring stays exactly-once without an unguarded running counter

Inside the simulator's `runTick` transaction (after inserting the ball and **before** `COMMIT`, on the exact same `pg.PoolClient`), `settlePredictionsInTx` runs a set-based SQL `UPDATE predictions ... WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_no = $4 AND status = 'pending'` summing `bat_runs + extras` directly from `balls`. Because:
1. It is gated by `status = 'pending'`, repeating settlement updates `0` rows (idempotent).
2. If anything fails before `COMMIT`, PostgreSQL rolls back the ball, match snapshot, innings row, **and** prediction settlement together.
3. Leaderboard totals are derived via `SUM(points)` over `status = 'settled'` rows grouped by `user_id` (rather than adding to a mutable counter column), eliminating double-counting and drift.
4. On innings end, voiding uses `innings = $3 AND over_no > $4 AND status = 'pending'`, so valid pending picks for **innings 2** are never voided when innings 1 ends early.
5. Socket broadcasts (`ball` first, then non-ball `match_summary` and `leaderboard`) execute strictly **after** `COMMIT` via non-blocking `setImmediate` queues, so slow clients never stall ticks or hold DB locks.

### Key tradeoffs

- **No FK from `predictions` to `innings`:** Lets fans validly predict innings 2 over 1 during over 20 or early all-out of innings 1 before the innings 2 row is inserted.
- **Broadcast `match_summary` post-commit instead of REST polling per ball:** Keeps `BallEventDto` byte-for-byte identical to REST while eliminating `50+` REST calls per ball for active batters and `nextPredictable`. Fallback timer (`1500ms`) still recovers if a secondary frame were ever missed.
- **In-memory auth session token:** Refresh signs out, trading convenience for zero XSS-readable `localStorage` persistence.

## Unverified / remaining items

- **Two-browser live prediction/settlement UI check & screenshots (`360px` and `1366px`):** **Unverified** locally — Chrome remote debugging (`%LOCALAPPDATA%\Google\Chrome\User Data\DevToolsActivePort`) is not enabled in this environment. No screenshots were fabricated.
- **Deployed 50-client verification:** **Pending** — local loopback results are explicitly labelled `env=local`; no external staging URL is authorized.
- **GitHub Actions CI:** **Not observed** (no push performed).
- **Phase 06+:** Moderated chat and AI commentary/Ask are intentionally not started.

## Independent review of Phase 05 (21 December 2026 — recorded separately)

- **Verdict:** Approved locally on 21 December 2026. Live deployment verification remains pending.
- **Environment & checks:** Reused installed dependencies after matching `package.json` and `package-lock.json`. Build, lint, typecheck, migration rerun, smoke, `42` unit/contract tests, and `25` real PostgreSQL integration tests passed.
- **Two-browser UI:** Chromium at `360` and `1366` px accepted two independent over 2 picks (`201` each). Both screens displayed `Aarav 10` and `Tara 0` after settlement without page refresh.
- **Local 50-client × 30-ball probe:** `1,500/1,500` received, zero misses/duplicates/ordering issues/REST mismatches, all `50` clients received standings. Latency ms: `min=2`, `avg=8`, `p50=7`, `p95=20`, `p99=27`, `max=29`. Generation gaps: `2480–2534 ms`. Ten reconnect clients passed.
- **Prior local run preserved above** (`avg=44 ms`, `max=90 ms`, gaps `2452–2546 ms`).
