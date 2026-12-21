# Phase 03 Evidence (Sanitized)

Date: 2026-12-21
Status: **Locally verified (awaiting review)**
Phase 04 started: **No**
Committed, pushed, or deployed: **No**

## Phase 02 independent review record (separate from local runs)

- Reviewed on 21 Dec 2026: reviewer installed locked dependencies with lifecycle scripts disabled.
- TypeScript, ESLint, `22` unit/contract tests, `10` real PostgreSQL `17.12` integration tests, production build, compiled migration rerun, production smoke, and review ZIP generation passed.
- Reviewer started the compiled app and exercised signup `201`, logout `204`, incorrect password `401`, login `200`, and logout `204` in Chromium at widths `360` and `1366` with no horizontal overflow.
- Admin check in Phase 02 used a test route; Phase 03 attaches `requireAdmin` to the real `POST /api/matches/:id/simulate` endpoint.

## Local environment (Phase 03)

- OS: Windows NT `10.0.26300.0` (PowerShell `5.1`)
- Node.js: `v24.14.0`, npm: `11.9.0`, Git: `2.53.0.windows.1`
- PostgreSQL: `PostgreSQL 17.12` healthy in `krikbuzz-live-postgres-1` (`127.0.0.1:5432->5432/tcp`)
- Databases: `krikbuzz_dev` (migrated to `001`, `002`, `003`) and distinct `krikbuzz_test` (isolated `test_kb_<16-hex>` schemas per test via `options=-c search_path=...`)
- Port note: unrelated container `jobmarketiq-frontend` occupies `0.0.0.0:3000` and `0.0.0.0:5173`; left untouched. Live production cadence probe ran on `PORT=3100`.
- Dependencies: no new packages added (`package-lock.json` unchanged from Phase 02).

## Commands executed and exit codes

| Command | Exit code | Observed result |
| --- | --- | --- |
| `npm ci --no-audit --no-fund` | `0` | `added 267 packages in 14s` |
| `npm run db:migrate` (run 1) | `0` | `Migrations complete: applied=1 skipped=2 total=3`, `Applied: 003_match_engine.sql` |
| `npm run db:migrate` (run 2) | `0` | `Migrations complete: applied=0 skipped=3 total=3` |
| `node dist-server/server/db/migrate.js` | `0` | `Migrations complete: applied=0 skipped=3 total=3` (compiled, no `tsx`) |
| `npm run typecheck` | `0` | `tsconfig.json`, `tsconfig.server.json`, and `tsconfig.tests.json` clean |
| `npm run lint` | `0` | `0` errors, `0` warnings (after fixing 9 initial lint issues) |
| `npm test -- --run` | `0` | `Test Files 4 passed (4)`, `Tests 30 passed (30)` (`cricket.test.ts`: 8, `health.test.ts`: 10, `healthClient.test.ts`: 6, `authValidation.test.ts`: 6) |
| `npm run test:integration` | `0` | `Test Files 3 passed (3)`, `Tests 16 passed (16)` (`auth.test.ts`: 5, `matches.test.ts`: 5, `db.test.ts`: 6) |
| `npm run build` | `0` | `dist/client` built in `363ms`; `dist-server` compiled |
| `npm run smoke` (run 1) | `0` | `http://127.0.0.1:54050`: `matches=200(demo seq=0)`, `balls=200(0)`, `simulateUnauth=401` |
| `npm run smoke` (run 2, post lint fix) | `0` | `http://127.0.0.1:51532`: `matches=200(demo seq=2)`, `balls=200(2)`, `simulateUnauth=401` (persisted seq continuity across restart) |
| Live cadence + restart + RBAC probe (`npm start`, `PORT=3100`, isolated schema) | `0` | `14` zero-viewer deliveries, `0` duplicates, `0` gaps, steady-state max `2513ms` (`<= 3000ms`), restart continued at `seq=15,16,17`, live RBAC `401/403/200` |

## Live zero-viewer cadence & restart measurements

*Target: `2500ms` between deliveries; acceptance ceiling: every steady-state interval `<= 3000ms`. This measures database tick persistence and REST truth only — it does **not** certify Phase 04 WebSocket latency.*

- **Zero-viewer steady-state window:** `33s`, `14` consecutive deliveries (`seq 1..14`), `DUPLICATES=0`, `GAPS=0`.
- **All intervals (`seq 1→14`):** `[1306, 2446, 2511, 2491, 2504, 2497, 2505, 2509, 2494, 2506, 2485, 2502, 2513]` ms (`min=1306ms`, `avg=2405ms`, `max=2513ms`).
  - *Note on `seq 1→2` (`1306ms`):* Migration `003` seeded `next_ball_at = now()` ~1.2s before server boot. Ball `1` executed immediately as overdue, and ball `2` landed cleanly on the original drift-free `scheduledDueMs + 2500` schedule.
  - **Steady-state intervals (`seq 2→14`, 12 intervals):** min `2446ms`, max `2513ms`, every interval within `±54ms` of `2500ms` (and well under `3000ms`).

| `seq` | Cycle | Innings | Over | Kind | Score | `occurredAt` (UTC) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 1 | 1 | `2` | `2/0 (0.1)` | `2026-12-21T09:15:15.337Z` |
| 2 | 1 | 1 | 1 | `3` | `5/0 (0.2)` | `2026-12-21T09:15:16.643Z` |
| 3 | 1 | 1 | 1 | `dot` | `5/0 (0.3)` | `2026-12-21T09:15:19.089Z` |
| 4 | 1 | 1 | 1 | `dot` | `5/0 (0.4)` | `2026-12-21T09:15:21.600Z` |
| 5 | 1 | 1 | 1 | `1` | `6/0 (0.5)` | `2026-12-21T09:15:24.091Z` |
| 6 | 1 | 1 | 1 | `1` | `7/0 (1.0)` | `2026-12-21T09:15:26.595Z` |
| 7 | 1 | 1 | 2 | `2` | `9/0 (1.1)` | `2026-12-21T09:15:29.092Z` |
| 8 | 1 | 1 | 2 | `dot` | `9/0 (1.2)` | `2026-12-21T09:15:31.597Z` |
| 9 | 1 | 1 | 2 | `dot` | `9/0 (1.3)` | `2026-12-21T09:15:34.106Z` |
| 10 | 1 | 1 | 2 | `dot` | `9/0 (1.4)` | `2026-12-21T09:15:36.600Z` |
| 11 | 1 | 1 | 2 | `2` | `11/0 (1.5)` | `2026-12-21T09:15:39.106Z` |
| 12 | 1 | 1 | 2 | `no_ball` | `12/0 (1.5)` | `2026-12-21T09:15:41.591Z` |
| 13 | 1 | 1 | 2 | `dot` | `12/0 (2.0)` | `2026-12-21T09:15:44.093Z` |
| 14 | 1 | 1 | 3 | `1` | `13/0 (2.1)` | `2026-12-21T09:15:46.606Z` |

- **Controlled restart continuity (distinguished from steady state):**
  - Controlled downtime: `5051ms`
  - First gap across stop/restart (`seq 14 → 15`): `8594ms` (downtime + boot + first overdue delivery)
  - Post-restart sequence: `15, 16, 17` (zero reset, zero gap, zero burst)
  - Post-restart steady-state intervals: `[2513, 2548]` ms
- **Live RBAC check on real `POST /api/matches/demo/simulate`:** unauthenticated → `401`, fan → `403`, out-of-band DB-promoted admin → `200` (`{"matchId":"demo","status":"running","alreadyRunning":true}`). No tokens printed.

## Why database locking prevents duplicate balls

Every simulator tick checks out one `pg.PoolClient`, starts a transaction (`BEGIN`), and locks the match row via `SELECT ... FROM matches WHERE id = 'demo' FOR UPDATE`. Two concurrent ticks (or processes) cannot proceed in parallel: the second blocks until the first commits or rolls back. Once the first commits `seq = last_seq + 1` and advances `next_ball_at`, the second acquires the lock, reads the updated `next_ball_at`, sees `now < next_ball_at`, rolls back cleanly, and returns `not_due`. Avoiding global `SERIAL` sequences guarantees that rolled-back transactions never create gaps in `seq`.

## Scoring assumptions and restart behavior

- T20 format: `120` legal balls or `10` wickets per innings; target in innings 2 is `innings1Runs + 1`.
- Allowed outcomes: `dot`, `1`, `2`, `3`, `4`, `6`, `bowled`, one-run `wide`, one-run `no_ball`. Free hit set on `no_ball`, preserved across subsequent illegal balls, cleared by the next legal delivery, and `bowled` is excluded on free hits (enforced in reducer, RNG, and DB `CHECK` constraint).
- Five bowlers per side (positions `7..11`), max `4` overs each, never consecutive overs, selected deterministically by fewest completed overs to prevent over-19/20 deadlock.
- Terminal deliveries preserve the innings/match final score; the *next* tick rolls over immediately to innings 2 or `cycle + 1` (rotating opening batting team) without resetting `seq`.
- After downtime, the scheduler delivers **one** overdue ball immediately and jumps `next_ball_at` forward to `now + 2500ms` so downtime never triggers a catch-up burst or resets history.

## Unresolved risks / skipped checks

- **GitHub Actions CI:** Not observed (no push performed).
- **Phase 04 WebSocket latency:** Not implemented or measured in Phase 03.
- **Unrelated container port occupancy:** `jobmarketiq-frontend` occupies `3000`/`5173` on this machine; live `npm start` probe used `PORT=3100`.
- **Single-instance scheduler:** Leader fencing across multiple writer instances is deferred (optional G1 architecture in `PROJECT_CONTEXT.md`).
- **Storage growth:** At `2.5s`/ball (`34,560` balls/day), monitor PostgreSQL disk usage before long unattended runs.

## Phase 03 startup recovery fix (21 Dec 2026)

### Independent review finding (recorded separately from local runs)

- Original Phase 03 archive passed independent review for `30` unit/contract tests, `16` real PostgreSQL tests, typecheck, lint, build, smoke, three migrations plus rerun, `13` deliveries (max steady-state gap `2.519s`), restart continuity to `seq 15`, and REST `since=9` returning `10..15`.
- Defect found: starting the server before PostgreSQL caused `/api/ready` to recover from `503` to `200`, while `lastSeq` stayed `0`, because a one-time readiness probe in `server/main.ts` prevented `matchScheduler.start()` from running its own bounded retry loop.

### Correction & local regression verification

- Applied `phase-03-startup.patch` cleanly via `git apply --check` and `git apply` (`server/main.ts` now calls `matchScheduler.start()` unconditionally once after `app.listen` whenever `matchScheduler` exists).
- Added `tests/integration/startupRecovery.test.ts`: launches compiled `dist-server/server/main.js` against a local toggleable TCP proxy initially rejecting connections (never stopping the user's DB), asserts `/api/health` is `200` and `/api/ready` is `503`, opens the proxy to a migrated isolated `krikbuzz_test` schema, and asserts `/api/ready` becomes `200` and at least two sequential balls (`seq 1, 2`) commit automatically with zero admin POST, browser, or restart.
- Local verification after patch: `build` (`0`), `typecheck` (`0`), `lint` (`0`), `npm test -- --run` (`0`, `30/30`), `npm run test:integration` (`0`, `17/17`, `startupRecovery.test.ts` passed in `2971ms`), `npm run smoke` (`0`, `demo seq=3`).
- Suggested commit for this correction: `fix: resume demo when PostgreSQL becomes available after startup`.
