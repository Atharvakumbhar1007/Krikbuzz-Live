# Phase 04 Evidence (Sanitized)

Date: 2026-12-21
Status: **Locally verified (browser/screenshots unverified; deployed 50-client verification pending)**
Phase 05 started: **No**
Committed, pushed, or deployed: **No**

## Prerequisite — Phase 03 startup recovery fix

Recorded in full in [phase-03.md](phase-03.md):

- Independent review of original Phase 03 passed `30` unit/contract tests, `16` real PostgreSQL tests, `13` deliveries (max steady-state gap `2.519s`), restart to `seq 15`, and REST `since=9`, but discovered `lastSeq` remained `0` when the server started before PostgreSQL.
- Applied `phase-03-startup.patch` cleanly to `server/main.ts` (`matchScheduler.start()` called unconditionally once after `app.listen`).
- Added `tests/integration/startupRecovery.test.ts` (toggleable local TCP proxy initially rejecting DB connections, asserting `/api/health=200`, `/api/ready=503`, then opening proxy to an isolated `krikbuzz_test` schema and verifying `/api/ready=200` and `seq 1, 2` without admin POST, browser, or restart).
- Passed locally (`startupRecovery.test.ts` ran cleanly in both pre-Phase-04 and Phase 04 suites).
- Separate suggested commit: `fix: resume demo when PostgreSQL becomes available after startup`.

## Local environment (Phase 04)

- OS: Windows NT `10.0.26300.0` (PowerShell `5.1`)
- Node.js: `v24.14.0`, npm: `11.9.0`, Git: `2.53.0.windows.1`
- PostgreSQL: `PostgreSQL 17.12` healthy in `krikbuzz-live-postgres-1` (`127.0.0.1:5432->5432/tcp`)
- Databases: `krikbuzz_dev` (migrations `001`, `002`, `003` applied) and distinct `krikbuzz_test` (isolated `test_kb_<16-hex>` schemas per test and ephemeral load probe)
- Port note: unrelated container `jobmarketiq-frontend` occupies `0.0.0.0:3000` and `0.0.0.0:5173`; left untouched. Direct `npm start` probe used `PORT=3100`.
- Dependencies added: `ws` `8.23.4`, `@types/ws` `8.18.2`.

## Commands executed and exit codes

| Command | Exit code | Observed result |
| --- | --- | --- |
| `npm ci --no-audit --no-fund` | `0` | `added 269 packages in 10s` |
| `npm run build` | `0` | `dist/client` (`index-BRpAhlI2.js` `341.09 kB`, `index-B1wFkUBm.css` `21.03 kB`) built in `243ms`; `dist-server` compiled cleanly |
| `npm run typecheck` | `0` | `tsconfig.json`, `tsconfig.server.json`, and `tsconfig.tests.json` clean |
| `npm run lint` | `0` | `0` errors, `0` warnings |
| `npm run db:migrate` (run 1) | `0` | `Migrations complete: applied=0 skipped=3 total=3` |
| `npm run db:migrate` (run 2) | `0` | `Migrations complete: applied=0 skipped=3 total=3` |
| `npm test -- --run` | `0` | `Test Files 5 passed (5)`, `Tests 36 passed (36)` (`health.test.ts`: 10, `cricket.test.ts`: 8, `realtimeAndStore.test.ts`: 6, `healthClient.test.ts`: 6, `authValidation.test.ts`: 6) |
| `npm run test:integration` | `0` | `Test Files 5 passed (5)`, `Tests 21 passed (21)` (`db.test.ts`: 6, `auth.test.ts`: 5, `matches.test.ts`: 5, `realtime.test.ts`: 4, `startupRecovery.test.ts`: 1) |
| `npm run smoke` | `0` | `http://127.0.0.1:51199`: health `{"status":"ok"}`, ready `{"status":"ready"}`, asset `/assets/index-BRpAhlI2.js`, SPA `200`, missing API `404`, `/ws` HTTP `404` / WS upgrade `open`, missing asset `404`, `matches=200(demo seq=7)`, `balls=200(7)`, `simulateUnauth=401` |
| Direct `npm start` probe (`PORT=3100`) | `0` | `home=200 health=200 ready=200 matches=200 wsHttp=404 wsUpgrade=true authMe=401(no-store) missingApi=404 missingAsset=404` |
| `npm run test:ws-load` (**local**) | `0` | `50` clients × `30` live balls = `1500/1500`, `missing=0`, `duplicates=0`, `outOfOrder=0`, `restMismatch=0`, `max=150ms < 1000ms`, `10`-client reconnect mid-replay clean |

## Local 50-client WebSocket load & reconnect results

> **Scope note:** Measured on a **local** loopback self-hosted run (`127.0.0.1`, shared host clock, offset `0ms`). This does **not** certify remote/deployed latency. **Deployed 50-client verification remains pending** because no user-authorized staging endpoint was provided.

- **Target:** `50` simultaneous raw `ws` clients × `30` consecutive new live balls (`1,500` receipts), `0` missing/duplicate/out-of-order/mismatch, every live receipt `< 1000ms` measured from `occurredAt` (includes DB insert, commit, enqueue, serialize, WS send, loopback delivery, and JSON parse).
- **Run command:** `npm run test:ws-load` (`node scripts/ws-load-probe.mjs`, isolated `krikbuzz_test` schema, ephemeral port `51218`, `startSeq=1`).
- **Observed results (`env=local`):**
  - `ALL_CLIENTS_READY=50`
  - `RECEIPTS total=1500 expected=1500 missing=0 duplicates=0 outOfOrder=0 restMismatch=0`
  - `LATENCY_MS env=local min=6 avg=26 p50=19 p95=59 p99=149 max=150 threshold=<1000`
  - Late receipts (`>= 1000ms`): `0`
  - `GEN_GAP_MS min=2453 max=2573` (real `2500ms` target cadence under 50 concurrent readers)
- **Separate reconnect scenario (`env=local`):**
  - `10` clients disconnected and reconnected from `since=27` across active commits through `seq=32`.
  - `RECONNECT_SCENARIO clients=10 fromSeq=27 toSeq=32 missing=0 duplicates=0 outOfOrder=0`

## Defects caught and fixed during Phase 04 verification

1. **Byte-for-byte JSON equality (`restMismatch=1500` on first load run):**
   - Initial `test:ws-load` delivered all `1500/1500` frames with `missing=0 duplicates=0 outOfOrder=0` and `max=99ms`, but failed strict `JSON.stringify(r.ball) !== JSON.stringify(truth)` because PostgreSQL `JSONB` returns `score_after` keys sorted by length then alphabetically whereas `createScoreDto` constructs `{ runs, wickets, legalBalls, overs, runRate }`.
   - Fix: rebuilt `score` in `toBallEventDto` (`server/matches/service.ts`) in canonical `createScoreDto` key order without altering values. Reran full suite + `test:ws-load` → `restMismatch=0`.
2. **TypeScript and ESLint cleanup:**
   - Added `isClientClosed(client)` helper in `server/realtime/hub.ts` to avoid stale TS control-flow narrowing across `await` boundaries (`TS2367`).
   - Narrowed `outcome.action === 'applied'` before reading `outcome.shouldRefreshSnapshot` in `client/src/features/match/useMatchFeed.ts`.
   - Added explicit `.js` extensions to `shared/` imports in `client/src/features/match/matchStore.ts` for `tsconfig.tests.json` (`nodenext`).
   - Switched mutable ref bindings in `server/main.ts` and `tests/integration/realtime.test.ts` to `const` box objects (`prefer-const`).

## Architecture walkthrough notes

### 1. How the replay barrier avoids gaps

When a socket upgrades at `/ws?matchId=demo&since=S`, `handleConnection` in `server/realtime/hub.ts` inserts the client into `subscribersByMatch` in `catching_up` mode **before** calling `matchService.openBallsStream` to read the committed head `H`. Any live ball committed while SQL pages `S < seq <= H` are read is appended to `client.buffer` instead of sent immediately (so live traffic can never overtake replay). Once all pages up to `H` have been sent, `catchUpClient` enters a synchronous drain loop with **no `await` between the final buffered drain and `client.mode = 'live'`**: duplicates `<= lastContiguousSeq` are discarded, contiguous items advance `lastContiguousSeq`, and any gap triggers another SQL catch-up pass before switching to `live`. Even if a post-commit callback is ever missed, `drainDispatchQueue` detects `item.seq > knownHead + 1` and repairs from SQL, and periodic `runRepairCheckOnce()` compares `lastDispatchedSeqByMatch` and live socket cursors against `SELECT last_seq`.

### 2. Why a slow client must not block a match

`runTick` in `server/matches/service.ts` invokes `onCommitted` after `COMMIT`, and `server/main.ts` wires it to `realtimeHub.enqueueCommittedBall(ball)` — a non-blocking push onto a bounded in-memory `dispatchQueue` returning immediately. The simulator tick never awaits WebSocket sends, history replay, or network drainage. Each ball is serialized once and fanned out across a snapshot of subscriber objects with `perMessageDeflate: false`. If a single consumer's `ws.bufferedAmount + byteLength` exceeds `WS_MAX_BUFFERED_BYTES` (`262144` bytes default) or its replay buffer hits `WS_MAX_QUEUE_LENGTH` (`200` default), `disconnectSlowClient` closes only that socket with retryable close code `1013`, freeing memory while healthy sockets and the 2.5s simulator continue uninterrupted. On the database side, `openBallsStream` uses brief `pool.query` calls for head `H` and each immutable keyset page rather than holding a `pg.PoolClient` across slow HTTP/WS drains, and `writeWithBackpressure` in `server/matches/routes.ts` explicitly removes losing `'drain'` and `'close'` listeners after every wait.

### 3. How gateways could scale later (Redis Pub/Sub + SQL gap recovery)

In a multi-gateway deployment (optional G1 architecture in `PROJECT_CONTEXT.md`), one fenced writer process commits deliveries to PostgreSQL and publishes each committed event (or match head notification) to Redis Pub/Sub. Multiple stateless WebSocket gateway instances subscribe to Redis, deduplicate by `(matchId, seq)`, and broadcast locally to their own sockets. **Redis is not the replay log**: if a Redis publication is dropped or a gateway restarts, each gateway's periodic SQL head comparison and replay barrier fall back to PostgreSQL (`balls` PK `(match_id, seq)`) to fill gaps cleanly. Shared auth/AI rate limits would likewise move from per-process memory to atomic shared storage before running multiple gateways. This horizontal architecture is **not** implemented or measured in Phase 04.

## Unverified / remaining items

- **Interactive browser verification and screenshots (`360px` & `1366px`):** **Unverified** — Chrome remote debugging was not enabled in this environment (`%LOCALAPPDATA%\Google\Chrome\User Data\DevToolsActivePort` absent). No screenshots were fabricated.
- **Deployed 50-client verification:** **Pending** — local loopback results are labelled `env=local`; no external staging endpoint is authorized yet.
- **GitHub Actions CI:** **Not observed** — no push performed.
- **Phase 05+ features:** Predictions, chat, and AI commentary/Ask are intentionally not started.
