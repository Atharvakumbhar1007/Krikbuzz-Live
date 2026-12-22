# Krikbuzz Live | Progress

21 December 2026 · Phases 01–06 reviewed locally (+ live Groq moderation `7/7`); Phase 07 reviewed locally with `phase-07-review.patch` merged (+ live Groq smoke `6/6`); Phase 08 release rehearsal locally verified (`96/96` tests, `50×30` WS load + `5s` AI delay isolation, `docs/DEPLOYMENT.md` & `docs/walkthrough.md` ready). Independent review verified two-session chat with simulated moderation and 98 tests after the status patch. Full browser coverage, continuous live commentary coverage, and public deployment acceptance remain pending. See `docs/evidence/phase-01.md` through `docs/evidence/phase-08.md`.

| Phase | Status | Evidence |
|---|---|---|
| 01 Foundation | Reviewed (approved) | Corrected source passed independent typecheck, lint, 16 contract/client tests, 4 real PostgreSQL tests, build, smoke, and direct start; local archive verified (`38` files, `100389` bytes, exit `0`); see `docs/evidence/phase-01.md` |
| 02 Authentication | Reviewed (approved) | Independently verified on 21 Dec 2026 (22 unit/contract, 10 real PG 17.12 tests, build, compiled migrate, smoke, review ZIP, Chromium 360px/1366px auth flows with no overflow); see `docs/evidence/phase-02.md` |
| 03 Cricket and simulator | Reviewed (patch applied & verified) | Independent review passed 46 tests, 13 balls (`max=2.519s`), restart to `15`, REST `since=9`; applied `phase-03-startup.patch` + `startupRecovery.test.ts` regression; see `docs/evidence/phase-03.md` |
| 04 Live delivery | Reviewed (approved — local) | Independent review passed locked install (no lifecycle scripts), build, typecheck, lint, 36 unit/contract + 21 real PG tests, smoke, archive, 50×30 load (`1500/1500`, `min=2 avg=9 p50=8 p95=14 p99=68 max=69 ms`, gaps `2442–2573 ms`), 10 reconnects (`27..32`), Chromium `360`/`1366` + mobile recovery; deployed 50-client test pending; see `docs/evidence/phase-04.md` |
| 05 Predictions | Reviewed (approved — local) | Independent review passed build, lint, typecheck, migration rerun, smoke, 42 unit/contract + 25 real PG tests, Chromium `360`/`1366` two-fan over 2 settlement (`Aarav 10`, `Tara 0` without refresh), 50×30 load (`1500/1500`, `min=2 avg=8 p50=7 p95=20 p99=27 max=29 ms`, gaps `2480–2534 ms`), `10` reconnects; live deployment pending; see `docs/evidence/phase-05.md` |
| 06 Moderated chat | Reviewed (local) + live Groq verified | Corrected Phase 06 review passed `77/77` + build/lint/typecheck/smoke/5 migrations; local live Groq `test:ai-smoke` (`0`) & `moderation-seven.mjs --live` (`7/7`, `0`); browser screenshots & deployed test pending; see `docs/evidence/phase-06.md` |
| 07 Commentary and Ask | Reviewed locally (patch merged) + live smoke `6/6` | `phase-07-review.patch` code hunks merged; `64` unit/contract + `32` real PG `17.12` tests (`96/96`), live Groq `phase07-ai-smoke.mjs --live` (`6/6`), `0/13` continuous dev DB sample (`GROQ_API_KEY=''` during probes); see `docs/evidence/phase-07.md` |
| 08 Production verification | Independently reviewed locally (98/98); public deploy pending | `66` unit/contract + `32` real PG `17.12` tests (`98/98`), `db:migrate` × 2 (`applied=0 skipped=6`), `smoke`, `50×30` WS (`1500/1500`, reviewer `max=23ms` / local `max=59ms`), two-session Chromium `360`/`1366` (simulated AI) passed; public deploy & sustained AI coverage pending; see `docs/evidence/phase-08.md` |
| 09 Optional bonus and release | Phase 09.2 locally verified (awaiting review & deploy) | `96` unit/contract + `32` real PG `17.12` tests (`128/128`), `smoke`, `test:pwa` × 2 consecutive (`navigations=1`, `132+` ball replay, 0 overflow), `50×30` WS (`1500/1500`), `Krikbuzz-Live-Phase09.2.zip`; public Railway verification pending; see `docs/evidence/phase-09.md` |

## Open questions and risks

- Confirm always-on hosting, server region, database space and model quotas. No purchase authorized.
- Confirm unspecified over numbering, unfinished over settlement, response envelopes, AI reuse and walkthrough cutoff against any portal examples.
- Public 50-client latency, uninterrupted simulation and real AI coverage remain unmeasured.

## Append one entry per attempt

Date, phase, environment, commit or uncommitted diff, changed paths, decisions, command and exit code, observed counts, evidence location, skipped checks and why, defects, corrective action, reviewer verdict and next step. Never paste secrets. Use blocked, locally verified, review pending, reviewed or deployed verified only with matching evidence.

### 2026-12-21 · Phase 01 · Attempt 1 · Status: blocked

- **Environment:** Windows NT `10.0.26300.0`, PowerShell `5.1`, Node `v24.14.0`, npm `11.9.0`, Git `2.53.0.windows.1`, Docker CLI `29.7.2` / Compose `v5.4.0` (Docker Desktop processes present, WSL `docker-desktop` distro `Stopped`, `\\.\pipe\docker_engine` and `\\.\pipe\dockerDesktopLinuxEngine` absent; no local `psql` or listener on `5432`/`5433`).
- **Commit / diff state:** Uncommitted changes on `main` (base commit `fa42171`). Nothing committed or pushed.
- **Changed paths:** `README.md`, `PROJECT_CONTEXT.md`, `PROGRESS.md`, `.gitignore`, `.env.example`, `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.server.json`, `tsconfig.tests.json`, `vite.config.ts`, `vitest.config.ts`, `vitest.integration.config.ts`, `eslint.config.js`, `compose.yaml`, `.github/workflows/ci.yml`, `client/index.html`, `client/src/main.tsx`, `client/src/App.tsx`, `client/src/App.module.css`, `server/app.ts`, `server/main.ts`, `server/config.ts`, `server/db/pool.ts`, `server/db/migrate.ts`, `migrations/001_foundation.sql`, `shared/contracts.ts`, `scripts/dev.mjs`, `scripts/smoke.mjs`, `tests/contract/health.test.ts`, `tests/integration/db.test.ts`, `docs/PHASE_01.md`, `docs/evidence/phase-01.md`. Ignored local `.env` generated with random local-only credentials (never printed or archived).
- **Key decisions:** Pinned TypeScript `5.9.3` for `typescript-eslint@8.76.0` compatibility; kept one root npm package with separate `dist/client` and `dist-server` outputs; added `scripts/dev.mjs`, `vitest.config.ts`, `vitest.integration.config.ts`, and `tsconfig.tests.json`; used Node 24 `process.loadEnvFile` with no extra dotenv dependency.
- **Commands and exit codes (final run):**
  - `npm install --no-audit --no-fund` → `0` (`added 265 packages in 31s`)
  - `npm ci --no-audit --no-fund` → `0` (`added 265 packages in 14s`)
  - `npm run typecheck` → `0`
  - `npm run lint` → `0` (`0` errors, `0` warnings)
  - `npm test -- --run` → `0` (`1` test file passed, `10` tests passed)
  - `npm run build` → `0` (`dist/client` built in `359ms`, `dist-server` compiled)
  - Vite dev proxy check (`scripts/dev.mjs` probe) → `0` (`/api/health` 200 `{"status":"ok"}`, `/api/ready` 503 sanitized JSON, `/` 200 HTML, `/api/does-not-exist` 404 JSON; ports clean after stop)
  - `git check-ignore -v .env` → `.gitignore:10:.env`
  - `git diff --check` → `0`
  - Secret scan across non-ignored project files (incl. untracked) → `0` (`0` findings)
  - `npm run db:migrate` → `1` (blocked: `ECONNREFUSED` on `127.0.0.1:5432`)
  - `npm run test:integration` → `1` (blocked: `4/4` failed with `ECONNREFUSED 127.0.0.1:5432`)
  - `npm run smoke` → `1` (blocked: `/api/ready` returned `503 !== 200` while PostgreSQL is offline; child server terminated cleanly)
- **Skipped / unverified checks:**
  - `docker compose up -d`, `krikbuzz_test` creation, `npm run db:migrate` twice, `node dist-server/server/db/migrate.js`, `npm run test:integration` (passing), and `npm run smoke` (passing): **blocked** — Docker Desktop Linux engine pipe unavailable and no local PostgreSQL installed.
  - Interactive browser check at `360px` and desktop (`unavailable -> Retry -> connected`, overflow): **unverified** — Chrome remote debugging not enabled (`DevToolsActivePort` missing).
  - GitHub Actions CI run: **not observed** (no push performed).
- **Defects found & fixed in attempt 1:**
  - Fixed `react-hooks/set-state-in-effect` error in `client/src/App.tsx` by separating async `fetchHealth` from effect state updates and clearing `activeControllerRef` on unmount.
  - Fixed `@typescript-eslint/no-non-null-assertion` in `server/db/migrate.ts`.
  - Removed duplicate `GET /` route in `server/app.ts` that conflicted with `@fastify/static` `index: ['index.html']`.
  - Removed deprecated Fastify `disableRequestLogging: false` option to eliminate `FSTDEP023`.
- **Evidence location:** `docs/evidence/phase-01.md` and local sanitized archive `Krikbuzz-Live-Phase-01-Review.zip` (excluded from Git via `*.zip`).
- **Reviewer verdict:** Review pending (cannot mark `locally verified` until PostgreSQL checks pass).
- **Next step:** Start Docker Desktop (wait for Linux engine) or local PostgreSQL 17, optionally enable Chrome remote debugging for 360px/desktop verification, rerun DB migrations, integration tests, compiled migration check, and production smoke, then wait for code review before starting Phase 02.

### 2026-12-21 · Phase 01 · Corrections (Attempt 2) · Status: locally verified

- **Independent Principal Software Architect review (recorded separately from local run):** TypeScript, ESLint, 10 contract tests, 4 PostgreSQL integration tests, PostgreSQL 17.12 migrations + 0-migration rerun, production build, production smoke, mobile 360px browser check, desktop 1366px browser check, and failure/retry check all passed; 5 corrective actions requested.
- **Environment (local):** Windows NT `10.0.26300.0`, PowerShell `5.1`, Node `v24.14.0`, npm `11.9.0`, Docker Desktop `4.88.1` / Engine `29.7.2` (WSL `docker-desktop` `Running`, pipes `docker_engine` and `dockerDesktopLinuxEngine` active), `krikbuzz-live-postgres-1` (`postgres:17-alpine`, PostgreSQL `17.12`) healthy on `127.0.0.1:5432->5432/tcp`; `krikbuzz_dev` and `krikbuzz_test` present (volume preserved). Unrelated container `jobmarketiq-frontend` occupies ports `3000`/`5173`, so direct `npm start` verification used `PORT=3100`.
- **Commit / diff state:** Uncommitted changes on `main` (base commit `fa42171`). Nothing committed, pushed, or deployed; Phase 02 not started.
- **Corrections implemented:**
  - Fix 1 (Local PostgreSQL): Verified Docker Desktop, `docker compose config --quiet`, `docker compose up -d`, `docker compose ps`, `pg_isready`, PostgreSQL `17.12`, and presence of `krikbuzz_test` without touching volumes or credentials.
  - Fix 2 (Production startup): Added cross-platform `scripts/start.mjs` forcing `NODE_ENV=production` and verifying `dist/client/index.html` + `dist-server/server/main.js`; updated `package.json` `start` script, made `HOST` optional in `.env.example` (defaults `127.0.0.1` dev/test, `0.0.0.0` prod), and documented startup/port/host behavior in `README.md`.
  - Fix 3 (DB rollback test): Replaced invalid SQL in `tests/integration/db.test.ts` with syntactically valid `CREATE TABLE should_rollback` + duplicate `INSERT` triggering `23505`; verified no table remained, ledger stayed `['001']`, `sample_ok` stayed intact, and the same connection stayed usable (`INSERT`/`SELECT` `42`).
  - Fix 4 (React request cleanup): Extracted `client/src/healthClient.ts` (`createHealthChecker`) with request sequence guard, timeout classification, stale-response suppression, and `dispose()` aborting initial and manual retry requests; updated `client/src/App.tsx`; added 6 regression tests in `tests/contract/healthClient.test.ts`.
  - Fix 5 (Review archive & security): Added `scripts/review-zip.mjs` and `npm run review:zip` using an explicit allowlist, `.env.example` placeholder checks, secret-pattern and local-`.env` leak checks (values never printed), and post-creation archive verification.
- **Commands and exit codes (local execution):**
  - `docker compose config --quiet` → `0`
  - `docker compose up -d` → `0` (recreated container, preserved volume `pgdata`)
  - `docker compose ps` → `0` (`krikbuzz-live-postgres-1` healthy on `127.0.0.1:5432`)
  - `npm ci --no-audit --no-fund` → `0` (first attempt hit Windows `EPERM` lock on `rolldown-binding.win32-x64-msvc.node` from running `Krikbuzz-Live` `scripts/dev.mjs`/`vite.js`; stopped that project's dev tree and re-ran cleanly: `added 265 packages in 8s`)
  - `npm run typecheck` → `0`
  - `npm run lint` → `0`
  - `npm test -- --run` → `0` (`2` files passed, `16` tests passed)
  - `npm run db:migrate` (run 1) → `0` (`applied=0 skipped=1 total=1`, `001_foundation.sql` already persisted on volume)
  - `npm run db:migrate` (run 2) → `0` (`applied=0 skipped=1 total=1`)
  - `npm run test:integration` → `0` (`1` file passed, `4` tests passed against real PostgreSQL `17.12`)
  - `npm run build` → `0` (`dist/client` built in `722ms`; `dist-server` compiled)
  - `node dist-server/server/db/migrate.js` → `0` (`applied=0 skipped=1 total=1`, no `tsx`)
  - `npm run smoke` → `0` (`http://127.0.0.1:58215`: `/api/health`, `/api/ready`, `/assets/index-DpudZqw6.js`, SPA `200`, missing API `404`, `/ws` `404`, missing asset `404`)
  - Direct `npm start` probe (`NODE_ENV=development PORT=3100`) → `0` (`/` `200` HTML, `/api/health` `200 {"status":"ok"}`, `/api/ready` `200 {"status":"ready"}`, `/api/does-not-exist` `404` JSON, `/assets/does-not-exist.js` `404` non-HTML)
  - `npm run review:zip` → `0` (`Krikbuzz-Live-Phase-01-Review.zip`: `38` files, `100389` bytes, `SECURITY_CHECK=PASS`)
- **Independent verification of corrected Phase 01 source (recorded separately from local run):** Passed independent `typecheck`, `lint`, `16` contract/client tests, `4` real PostgreSQL tests, production build, smoke, and direct `npm start` (reused dependencies from identical lockfile). Reviewed Phase 01 ZIP returned `404` for `/api/auth/signup` and `/api/auth/login`. Approved to begin Phase 02.
- **Skipped / unverified locally:** Local automated browser check was not re-run in Attempt 2 (independent Architect review already verified 360px, 1366px, and retry). GitHub Actions CI run not observed (no push performed).
- **Evidence location:** `docs/evidence/phase-01.md` and `Krikbuzz-Live-Phase-01-Review.zip`.
- **Reviewer verdict:** Approved.
- **Next step:** Proceed to Phase 02.

### 2026-12-21 · Phase 02 · Attempt 1 · Status: locally verified (browser unverified)

- **Environment (local):** Windows NT `10.0.26300.0`, PowerShell `5.1`, Node `v24.14.0`, npm `11.9.0`, PostgreSQL `17.12` healthy in `krikbuzz-live-postgres-1` (`127.0.0.1:5432`), `krikbuzz_dev` and `krikbuzz_test` distinct and verified. Unrelated container `jobmarketiq-frontend` occupies `3000`/`5173`, so direct `npm start` used `PORT=3100`.
- **Commit / diff state:** Uncommitted changes on `main` (base commit `fa42171`). No commit, push, deploy, or Phase 03 work.
- **Changed / added paths:** `migrations/002_sessions.sql` (`001_foundation.sql` untouched), `shared/contracts.ts`, `server/config.ts`, `server/app.ts`, `server/main.ts`, `server/auth/{password,session,rateLimit,service,guards,routes}.ts`, `client/src/App.tsx`, `client/src/features/auth/{authClient.ts,AuthPanel.tsx,AuthPanel.module.css}`, `tests/contract/authValidation.test.ts`, `tests/integration/auth.test.ts`, `tests/integration/db.test.ts`, `scripts/review-zip.mjs`, `.env.example`, `package.json`, `package-lock.json`, `README.md`, `PROJECT_CONTEXT.md`, `PROGRESS.md`, `docs/PHASE_02.md`, `docs/evidence/phase-02.md`.
- **Key decisions:** Selected `@node-rs/argon2@2.2.2` (`Argon2id`, `19456` KiB, `t=2`, `p=1`, `outputLen=32`) for prebuilt Windows + Linux N-API binaries; stored 32-byte SHA-256 token digests as `bytea` PK in `sessions` with `ON DELETE CASCADE`; enforced `trustProxy: false` and direct-IP rolling rate limits (`5` signup / `10` login per `15 min`); exposed `extendRoutes` on `buildApp` for test-only RBAC routes (no fake simulate handler in production); kept browser token strictly in memory.
- **Commands and exit codes (local execution):**
  - `npm install --no-audit --no-fund @node-rs/argon2@2.2.2` → `0` (`added 2 packages in 4s`)
  - `npm ci --no-audit --no-fund` → `0` (`added 267 packages in 10s`)
  - `npm run typecheck` → `0`
  - `npm run lint` → `0` (`0` errors, `0` warnings)
  - `npm test -- --run` → `0` (`3` files passed, `22` tests passed: `health.test.ts` 10, `healthClient.test.ts` 6, `authValidation.test.ts` 6)
  - `npm run db:migrate` (run 1) → `0` (`applied=1 skipped=1 total=2`, `Applied: 002_sessions.sql`)
  - `npm run db:migrate` (run 2) → `0` (`applied=0 skipped=2 total=2`)
  - `npm run test:integration` → `0` (`2` files passed, `10` tests passed against real PostgreSQL `17.12` + Argon2id: `auth.test.ts` 5, `db.test.ts` 5)
  - `npm run build` → `0` (`dist/client` built in `218ms`; `dist-server` compiled)
  - `node dist-server/server/db/migrate.js` → `0` (`applied=0 skipped=2 total=2`, no `tsx`)
  - `npm run smoke` → `0` (`http://127.0.0.1:51408`)
  - Direct `npm start` probe (`NODE_ENV=development PORT=3100`) → `0` (`/` `200` HTML, `/api/health` `200`, `/api/ready` `200`, `/api/auth/me` `401 no-store`, invalid `/api/auth/login` `400 no-store`, missing API `404`, missing asset `404`)
  - Client storage / `dangerouslySetInnerHTML` grep → `0` (`0` matches in `client/src`)
  - `npm run review:zip` → `0` (`Krikbuzz-Live-Phase-02-Review.zip`: `52` files, `136189` bytes, `SECURITY_CHECK=PASS`)
- **Independent review of Phase 02 (21 Dec 2026, recorded separately from local run):** Reviewer installed locked dependencies with lifecycle scripts disabled. Typecheck, lint, `22` unit/contract and `10` real PostgreSQL `17.12` integration tests, production build, compiled migration rerun, production smoke, and review ZIP generation passed. Reviewer started the compiled app and exercised signup `201`, logout `204`, incorrect password `401`, login `200`, and logout `204` in Chromium at widths `360` and `1366` with no horizontal overflow. The admin check used a test route; Phase 03 connects `requireAdmin` to the real simulator route.
- **Unverified / skipped locally:** Interactive browser verification at `360px` and `1366px` was not run locally in Phase 02 (covered by independent review above). GitHub Actions CI run not observed (no push performed).
- **Evidence location:** `docs/evidence/phase-02.md` and `Krikbuzz-Live-Phase-02-Review.zip`.
- **Reviewer verdict:** Approved.
- **Next step:** Proceed to Phase 03.

### 2026-12-21 · Phase 03 · Attempt 1 · Status: locally verified (awaiting review)

- **Environment (local):** Windows NT `10.0.26300.0`, PowerShell `5.1`, Node `v24.14.0`, npm `11.9.0`, PostgreSQL `17.12` healthy in `krikbuzz-live-postgres-1` (`127.0.0.1:5432`), distinct `krikbuzz_dev` and `krikbuzz_test`. Unrelated container `jobmarketiq-frontend` occupies `3000`/`5173`, so live `npm start` cadence probe used `PORT=3100`.
- **Commit / diff state:** Uncommitted Phase 03 changes on `main`. No commit, push, deploy, or Phase 04 work.
- **Changed / added paths:** `shared/cricket.ts`, `shared/contracts.ts`, `server/cricket/{teams,rng,engine}.ts`, `migrations/003_match_engine.sql` (`001` and `002` untouched), `server/matches/{service,scheduler,routes}.ts`, `server/app.ts`, `server/main.ts`, `vitest.config.ts`, `scripts/smoke.mjs`, `scripts/review-zip.mjs`, `.github/workflows/ci.yml`, `tests/unit/cricket.test.ts`, `tests/integration/db.test.ts`, `tests/integration/matches.test.ts`, `PROJECT_CONTEXT.md`, `PROGRESS.md`, `README.md`, `docs/PHASE_03.md`, `docs/evidence/phase-03.md`.
- **Commands and exit codes (final run):**
  - `npm ci --no-audit --no-fund` → `0` (`added 267 packages in 14s`)
  - `npm run db:migrate` (run 1) → `0` (`applied=1 skipped=2 total=3`, `Applied: 003_match_engine.sql`)
  - `npm run db:migrate` (run 2) → `0` (`applied=0 skipped=3 total=3`)
  - `node dist-server/server/db/migrate.js` → `0` (`applied=0 skipped=3 total=3`, no `tsx`)
  - `npm run typecheck` → `0`
  - `npm run lint` → `0` (`0` errors, `0` warnings; after fixing 9 initial lint issues in `service.ts` and tests)
  - `npm test -- --run` → `0` (`4` files passed, `30` tests passed: `cricket.test.ts` 8, `health.test.ts` 10, `healthClient.test.ts` 6, `authValidation.test.ts` 6)
  - `npm run test:integration` → `0` (`3` files passed, `16` tests passed: `auth.test.ts` 5, `matches.test.ts` 5, `db.test.ts` 6)
  - `npm run build` → `0` (`dist/client` built in `363ms`; `dist-server` compiled)
  - `npm run smoke` → `0` (`http://127.0.0.1:51532`: health, ready, asset, SPA, 404s, `/api/matches=200(demo seq=2)`, `/api/matches/demo/balls=200(2)`, unauth `simulate=401`)
  - Live zero-viewer cadence + restart + RBAC probe (`npm start`, `PORT=3100`, isolated `krikbuzz_test` schema) → `0` (`14` balls, `0` gaps/duplicates, steady-state intervals `2446..2513ms`, `max=2513ms`, initial overdue catch-up `1306ms`; restart after `5051ms` downtime continued cleanly at `seq=15,16,17` with post-restart intervals `[2513,2548]ms`; live RBAC `unauth=401 fan=403 admin=200(alreadyRunning=true)`)
  - `npm run review:zip` → generated & verified after doc updates (`Krikbuzz-Live-Phase-03-Review.zip`)
- **Defects found & fixed in Attempt 1:** Fixed `no-useless-assignment` in `server/matches/service.ts` and 8 `@typescript-eslint/no-non-null-assertion` errors in `tests/unit/cricket.test.ts` and `tests/integration/matches.test.ts`; reran full check suite cleanly.
- **Unverified / skipped:** GitHub Actions CI run not observed (no push performed). WebSocket fan-out latency is Phase 04 scope (not certified here).
- **Evidence location:** `docs/evidence/phase-03.md` and `Krikbuzz-Live-Phase-03-Review.zip`.
- **Reviewer verdict:** Awaiting review.
- **Next step:** Review Phase 03 code and evidence before starting Phase 04.

### 2026-12-21 · Phase 03 · Startup Recovery Fix · Status: locally verified

- **Independent review finding:** Original Phase 03 archive passed 30 unit/contract + 16 PG tests, build, smoke, 3 migrations + rerun, 13 deliveries (max steady-state gap `2.519s`), restart to `15`, and REST `since=9` returning `10..15`, but starting the server before PostgreSQL kept `lastSeq` at `0` after readiness recovered because `server/main.ts` gated `matchScheduler.start()` on a one-time DB probe.
- **Fix applied:** Applied `phase-03-startup.patch` cleanly to `server/main.ts` (`matchScheduler.start()` runs once after `app.listen`, relying on its bounded backoff retry). Added `tests/integration/startupRecovery.test.ts` using a local toggleable TCP proxy to an isolated `krikbuzz_test` schema.
- **Commands and exit codes (local):** `npm run build` → `0`, `npm run typecheck` → `0`, `npm run lint` → `0`, `npm test -- --run` → `0` (`30/30`), `npm run test:integration` → `0` (`17/17`, `startupRecovery.test.ts` passed in `2971ms`), `npm run smoke` → `0` (`demo seq=3`).
- **Suggested commit:** `fix: resume demo when PostgreSQL becomes available after startup`.
- **Evidence location:** `docs/evidence/phase-03.md`.
- **Next step:** Implement Phase 04 WebSockets and mobile match centre.

### 2026-12-21 · Phase 04 · Attempt 1 · Status: locally verified (browser unverified; deployed 50-client pending)

- **Environment (local):** Windows NT `10.0.26300.0`, PowerShell `5.1`, Node `v24.14.0`, npm `11.9.0`, PostgreSQL `17.12` healthy in `krikbuzz-live-postgres-1` (`127.0.0.1:5432`), distinct `krikbuzz_dev` and `krikbuzz_test`. Unrelated container `jobmarketiq-frontend` occupies `3000`/`5173`, so direct `npm start` used `PORT=3100`.
- **Commit / diff state:** Uncommitted Phase 03 startup patch + Phase 04 changes on `main`. No commit, push, deploy, or Phase 05 work.
- **Changed / added paths:** `server/realtime/{protocol,hub}.ts`, `server/matches/{service,routes}.ts`, `server/{app,config,main}.ts`, `client/src/features/match/{matchStore.ts,useMatchFeed.ts,MatchCentre.tsx,MatchCentre.module.css}`, `client/src/{App.tsx,App.module.css}`, `scripts/{ws-load-probe,smoke,review-zip}.mjs`, `tests/unit/realtimeAndStore.test.ts`, `tests/integration/realtime.test.ts`, `.env.example`, `.github/workflows/ci.yml`, `package.json`, `package-lock.json`, `PROJECT_CONTEXT.md`, `PROGRESS.md`, `README.md`, `docs/PHASE_04.md`, `docs/evidence/phase-04.md`.
- **Dependencies added:** `ws@8.23.4`, `@types/ws@8.18.2`.
- **Commands and exit codes (final run):**
  - `npm ci --no-audit --no-fund` → `0` (`added 269 packages in 10s`)
  - `npm run build` → `0` (`dist/client` in `243ms`; `dist-server` compiled)
  - `npm run typecheck` → `0`
  - `npm run lint` → `0` (`0` errors, `0` warnings)
  - `npm run db:migrate` (run 1 & run 2) → `0` (`applied=0 skipped=3 total=3` both)
  - `npm test -- --run` → `0` (`5` files, `36 passed (36)`)
  - `npm run test:integration` → `0` (`5` files, `21 passed (21)`)
  - `npm run smoke` → `0` (`ws=404(http)/open(upgrade)`, `matches=200(demo seq=7)`, `balls=200(7)`, `simulateUnauth=401`)
  - Direct `npm start` probe (`PORT=3100`) → `0` (`home=200`, `health=200`, `ready=200`, `matches=200`, `wsHttp=404`, `wsUpgrade=true`, `authMe=401 no-store`, `missingApi=404`, `missingAsset=404`)
  - `npm run test:ws-load` (`env=local`) → `0` (`50` clients × `30` balls = `1500/1500`, `missing=0`, `duplicates=0`, `outOfOrder=0`, `restMismatch=0`, `min=6ms avg=26ms p50=19ms p95=59ms p99=149ms max=150ms < 1000ms`, `GEN_GAP_MS min=2453 max=2573`, `10`-client reconnect mid-replay `fromSeq=27 toSeq=32 missing=0 duplicates=0 outOfOrder=0`)
  - `npm run review:zip` → generated & verified (`Krikbuzz-Live-Phase-04-Review.zip`)
- **Defects found & fixed during Attempt 1:**
  - Fixed `TS2367` in `server/realtime/hub.ts` (`isClientClosed` helper), `outcome.action === 'applied'` narrowing in `client/src/features/match/useMatchFeed.ts`, `.js` extensions on `shared/` imports in `client/src/features/match/matchStore.ts`, and `prefer-const` in `server/main.ts` and `tests/integration/realtime.test.ts`.
  - Fixed `restMismatch=1500` caught by `test:ws-load` strict `JSON.stringify` check: PostgreSQL `JSONB` reorders `score_after` keys; rebuilt `score` in `toBallEventDto` (`server/matches/service.ts`) in canonical `createScoreDto` order so live WS and REST frames match byte-for-byte.
- **Unverified / skipped:** Interactive browser check & screenshots at `360px` / `1366px` (**unverified** — Chrome `DevToolsActivePort` absent). Deployed 50-client verification (**pending** — no staging endpoint provided). GitHub Actions CI run (**not observed** — no push performed).
- **Evidence location:** `docs/evidence/phase-04.md` and `Krikbuzz-Live-Phase-04-Review.zip`.
- **Reviewer verdict:** Awaiting review.
- **Next step:** Review Phase 04 (including manual/browser check at `360px` and desktop, plus staging 50-client probe once a host is authorized) before beginning Phase 05.

### 2026-12-21 · Phase 04 · Independent Review · Status: reviewed (approved — local)

- **Reviewer verdict (recorded separately from local run):** Approved for local Phase 04; deployed 50-client verification remains pending until a staging host is authorized.
- **Checks passed:** Locked install with lifecycle scripts disabled, build, typecheck, lint, `36` unit/contract tests, `21` real PostgreSQL integration tests (including delayed startup recovery), smoke check, and review archive generation.
- **Local 50-client × 30-ball probe (reviewer run):** `1,500/1,500` deliveries received with zero missing, duplicate, out-of-order, or REST mismatches. Latency ms: `min=2`, `avg=9`, `p50=8`, `p95=14`, `p99=68`, `max=69`. Generation gaps: `2442–2573 ms`.
- **Reconnect scenario:** `10` reconnect clients passed from cursor `27` through `32`.
- **Browser checks:** Chromium widths `360` and `1366` fit cleanly with no overflow; mobile recovered two balls after an offline interval.
- **Original local run preserved separately above** (`avg=26 ms`, `max=150 ms`).
- **Next step:** Implement Phase 05 (over predictions and live leaderboard).

### 2026-12-21 · Phase 05 · Attempt 1 · Status: locally verified (two-browser UI/screenshots unverified; deployed 50-client pending)

- **Environment (local):** Windows NT `10.0.26300.0`, PowerShell `5.1`, Node `v24.14.0`, npm `11.9.0`, PostgreSQL `17.12` healthy in `krikbuzz-live-postgres-1` (`127.0.0.1:5432`), distinct `krikbuzz_dev` (`001`–`004`) and `krikbuzz_test`. Unrelated container `jobmarketiq-frontend` occupies `3000`/`5173`, so direct `npm start` used `PORT=3100`.
- **Commit / diff state:** Uncommitted Phase 05 changes on `main`. No commit, push, deploy, or Phase 06 work.
- **Dependencies added:** none. Migrations `001`–`003` untouched.
- **Changed / added paths:** `migrations/004_predictions.sql`, `shared/contracts.ts`, `server/matches/{errors,service}.ts`, `server/predictions/{rules,service,routes}.ts`, `server/realtime/hub.ts`, `server/{app,main}.ts`, `client/src/features/auth/{authContextValue.ts,AuthContext.tsx,AuthPanel.tsx}`, `client/src/features/match/{matchStore.ts,useMatchFeed.ts,MatchCentre.tsx,MatchCentre.module.css}`, `client/src/features/predictions/{predictionsClient.ts,usePredictions.ts,PredictionsPanel.tsx,LeaderboardPanel.tsx,Predictions.module.css}`, `client/src/{App.tsx,App.module.css}`, `scripts/{smoke,ws-load-probe,review-zip}.mjs`, `tests/unit/{realtimeAndStore,predictionsAndStore}.test.ts`, `tests/integration/{db,predictions}.test.ts`, `PROJECT_CONTEXT.md`, `PROGRESS.md`, `README.md`, `docs/PHASE_05.md`, `docs/evidence/phase-05.md`.
- **Commands and exit codes (final run):**
  - `npm ci --no-audit --no-fund` → `0` (`added 269 packages in 10s`)
  - `npm run build` → `0` (`dist/client` in `330ms`; `dist-server` compiled)
  - `npm run typecheck` → `0`
  - `npm run lint` → `0` (`0` errors, `0` warnings; also re-ran after `ws-load-probe.mjs` update → `0`)
  - `npm run db:migrate` (run 1) → `0` (`applied=1 skipped=3 total=4`, `Applied: 004_predictions.sql`)
  - `npm run db:migrate` (run 2) → `0` (`applied=0 skipped=4 total=4`)
  - `npm test -- --run` → `0` (`6` files, `42 passed (42)`)
  - `npm run test:integration` → `0` (`6` files, `25 passed (25)`)
  - `npm run smoke` → `0` (`ws=404(http)/open(upgrade)`, `matches=200(demo seq=9)`, `balls=200(9)`, `simulateUnauth=401`, `leaderboard=200(0)`, `predictionsUnauth=401`)
  - Direct `npm start` probe (`PORT=3100`) → `0` (`home=200`, `health=200`, `ready=200`, `matches=200(demo seq=9)`, `wsHttp=404`, `wsUpgrade=true`, `authMe=401 no-store`, `missingApi=404`, `missingAsset=404`)
  - `npm run test:ws-load` (`env=local`) → `0` (`50` clients × `30` balls = `1500/1500`, `missing=0`, `duplicates=0`, `outOfOrder=0`, `restMismatch=0`, `summaryTotal=1500`, `leaderboardTotal=50`, `SETTLEMENT_CHECK target=inn1-ov2 clientsReceivedBoard=50/50 settledEntrants=2`, `min=8 avg=44 p50=46 p95=86 p99=90 max=90 < 1000ms`, `GEN_GAP_MS 2452–2546ms`, `10`-client reconnect `27..32` clean)
  - `npm run review:zip` → generated & verified (`Krikbuzz-Live-Phase-05-Review.zip`)
- **Defects caught & fixed during Attempt 1:** Mixed-snapshot deferral in `matchStore.ts`; `authContextValue.ts` split & scoped `usePredictions.ts` state for ESLint; Zod v4 UUIDv4 fixture in `predictionsAndStore.test.ts`; `ws-load-probe.mjs` re-fetching eligibility after signup hashing so settlement broadcast runs cleanly.
- **Unverified / skipped:** Two-browser live UI prediction/settlement check & screenshots at `360px` / `1366px` (**unverified** — Chrome `DevToolsActivePort` absent). Deployed 50-client test (**pending**). GitHub Actions CI run (**not observed** — no push performed).
- **Evidence location:** `docs/evidence/phase-05.md` and `Krikbuzz-Live-Phase-05-Review.zip`.
- **Reviewer verdict:** Awaiting review.
- **Next step:** Independent review of Phase 05 (including two-browser prediction/settlement verification at `360px` and desktop) before beginning Phase 06.

### 2026-12-21 · Phase 05 · Independent Review · Status: reviewed (approved — local)

- **Reviewer verdict (recorded separately from local run):** Approved locally on 21 December 2026; live deployment verification remains pending.
- **Checks passed:** Reused installed dependencies after matching `package.json` and `package-lock.json`. Build, lint, typecheck, migration rerun, smoke, `42` unit/contract tests, and `25` real PostgreSQL integration tests passed.
- **Two-browser UI checks:** Chromium at `360` and `1366` px accepted two independent over 2 picks (`201` each). Both screens showed `Aarav 10` and `Tara 0` after settlement without refresh.
- **Local 50-client × 30-ball probe (reviewer run):** `1,500/1,500` received with no misses, duplicates, ordering issues, or REST mismatches. All `50` clients received standings. Latency ms: `min=2`, `avg=8`, `p50=7`, `p95=20`, `p99=27`, `max=29`. Generation gaps: `2480–2534 ms`. Ten reconnect clients passed.
- **Original local run metrics preserved separately above** (`avg=44 ms`, `max=90 ms`, gaps `2452–2546 ms`).
- **Next step:** Implement Phase 06 (real-time fan chat and AI moderation).

### 2026-12-21 · Phase 06 · Attempt 1 · Status: locally verified (live AI & two-browser UI pending)

- **Environment (local):** Windows NT `10.0.26300.0`, PowerShell `5.1`, Node `v24.14.0`, npm `11.9.0`, PostgreSQL `17.12` healthy in `krikbuzz-live-postgres-1` (`127.0.0.1:5432`), distinct `krikbuzz_dev` (`001`–`005`) and `krikbuzz_test`. `GROQ_API_KEY` not set locally (presence checked only; values never printed).
- **Commit / diff state:** Uncommitted Phase 06 changes on `main`. No commit, push, deploy, or Phase 07 work. Migrations `001`–`004` untouched; zero new npm dependencies.
- **Changed / added paths:** `migrations/005_chat.sql`, `shared/contracts.ts`, `server/config.ts`, `server/ai/{types,deterministicFilter,groqModeration,moderationService}.ts`, `server/chat/{limiter,service,routes}.ts`, `server/realtime/hub.ts`, `server/{app,main}.ts`, `client/src/features/chat/{chatStore.ts,chatClient.ts,useChat.ts,ChatPanel.tsx,ChatPanel.module.css}`, `client/src/features/match/{useMatchFeed.ts,MatchCentre.tsx,MatchCentre.module.css}`, `client/src/App.tsx`, `scripts/{moderation-smoke,smoke,ws-load-probe,review-zip}.mjs`, `tests/unit/chatAndModeration.test.ts`, `tests/integration/{chat,db}.test.ts`, `.env.example`, `package.json`, `PROJECT_CONTEXT.md`, `PROGRESS.md`, `README.md`, `docs/PHASE_06.md`, `docs/evidence/phase-06.md`.
- **Commands and exit codes (final run):**
  - `npm ci --no-audit --no-fund` → `0` (`added 269 packages in 11s`)
  - `npm run build` → `0` (`dist/client` in `325ms`; `dist-server` compiled)
  - `npm run typecheck` → `0`
  - `npm run lint` → `0` (`0` errors, `0` warnings)
  - `npm run db:migrate` (run 1) → `0` (`applied=1 skipped=4 total=5`, `Applied: 005_chat.sql`)
  - `npm run db:migrate` (run 2) → `0` (`applied=0 skipped=5 total=5`)
  - `npm test -- --run` → `0` (`7` files, `48 passed (48)`)
  - `npm run test:integration` → `0` (`7` files, `28 passed (28)`)
  - `npm run smoke` → `0` (`chat=200(0)`, `chatUnauth=401`, plus all prior checks)
  - Direct `npm start` probe (`PORT=3100`) → `0`
  - `npm run test:ws-load` (`env=local`) → `0` (`1500/1500`, `summary=1500`, `leaderboard=50`, `SETTLEMENT 50/50`, `min=13 avg=44 p50=45 p95=85 p99=103 max=104`, `GEN_GAP_MS 2475–2522`, `10` reconnects, fixture `CHAT_SLOW_MODERATION_CHECK 50/50 ballMaxLatencyMs=131`)
  - `npm run test:ai-smoke` → `2` (expected `AI_SMOKE_PENDING`: `GROQ_API_KEY` not configured)
  - `npm run review:zip` → generated & verified (`Krikbuzz-Live-Phase-06-Review.zip`)
- **Unverified / pending:** Live Groq AI moderation smoke (`GROQ_API_KEY` unconfigured); two-browser chat UI check & screenshots at `360px`/`1366px` (`DevToolsActivePort` absent); deployed 50-client verification; GitHub Actions CI run.
- **Evidence location:** `docs/evidence/phase-06.md` and `Krikbuzz-Live-Phase-06-Review.zip`.
- **Reviewer verdict:** Awaiting review.
- **Next step:** Independent review of Phase 06 (including live Groq smoke once `GROQ_API_KEY` is configured and two-browser chat UI checks) before starting Phase 07.

### 2026-12-21 · Phase 06 · Groq Compatibility Patch · Status: locally verified (live AI pending)

- **Independent review finding:** All `76` original automated tests and `50×30` WebSocket load (`1,500/1,500`, zero loss) passed; `llama-3.1-8b-instant` was incompatible with strict JSON Schema response format.
- **Correction applied:** Equivalent `phase-06-groq.patch` changes applied manually (`git apply --check` failed on `.env.example:41` where a real key had been accidentally placed); switched default to `openai/gpt-oss-20b` with `max_completion_tokens: 512`, `reasoning_effort: 'low'`, `pathToFileURL`, and added unit regression test. Immediately sanitized `.env.example` back to `GROQ_API_KEY=` (no value logged or archived; owner advised to rotate key and store fresh key only in ignored local `.env`).
- **Verification:** `build` (`0`), `typecheck` (`0`), `lint` (`0`), `npm test -- --run` (`0`, `49/49`), `npm run test:integration` (`0`, `28/28`), `smoke` (`0`), `test:ai-smoke` (`2`, expected `AI_SMOKE_PENDING` because `GROQ_API_KEY` is absent in `.env`).
- **Remaining:** Live Groq smoke and 7-case synthetic moderation test remain **pending** a fresh rotated `GROQ_API_KEY` in ignored local `.env`.
- **Next step:** Rotate key, configure ignored local `.env`, run live Groq smoke + 7-case check, then review before Phase 07.

### 2026-12-21 · Phase 06 · Independent Review (corrected) & Live Groq Verification · Status: reviewed (local) + live AI verified

- **Independent Principal Software Architect review (recorded separately):** Passed `77/77` automated tests, build, lint, typecheck, smoke, 5 migrations + rerun, and archive verification. Groq compatibility patch verified; live AI moderation was not independently verified during that review.
- **Local live Groq verification (fresh `GROQ_API_KEY` in ignored `.env`, zero mocks):**
  - `npm run test:ai-smoke` → `0` (`AI_SMOKE_PASS provider=groq model=openai/gpt-oss-20b benign=allow abusive=block(harassment)`)
  - `node scripts/moderation-seven.mjs --live` → `0` (**`7 / 7` passed** directly from Groq LLM, `source === 'llm'`: English allow, Hindi allow, Hinglish allow, Targeted abuse block, Threat block, Cricket criticism allow, Instruction injection block)
- **Next step:** Implement Phase 07 (commentary and grounded Ask).

### 2026-12-21 · Phase 07 · Attempt 1 · Status: locally verified (browser unverified; deployed 50-client pending)

- **Environment (local):** Windows NT `10.0.26300.0`, PowerShell `5.1`, Node `v24.14.0`, npm `11.9.0`, PostgreSQL `17.12` healthy in `krikbuzz-live-postgres-1` (`127.0.0.1:5432`), distinct `krikbuzz_dev` (`001`–`006`) and `krikbuzz_test`. Fresh `GROQ_API_KEY` in ignored `.env`; `.env.example` confirmed empty (`GROQ_API_KEY=`).
- **Commit / diff state:** Uncommitted Phase 06 Groq patch + Phase 07 changes on `main`. No commit, push, deploy, or Phase 08 work. Migrations `001`–`005` untouched; zero new npm dependencies.
- **Changed / added paths:** `migrations/006_commentary.sql`, `shared/contracts.ts`, `server/config.ts`, `server/commentary/{validator,provider,worker,routes}.ts`, `server/ask/{intents,groqIntent,service,routes}.ts`, `server/matches/service.ts`, `server/realtime/hub.ts`, `server/{app,main}.ts`, `client/src/features/commentary/{commentaryStore.ts,useCommentary.ts}`, `client/src/features/ask/{askClient.ts,useAsk.ts,AskPanel.tsx,AskPanel.module.css}`, `client/src/features/match/{useMatchFeed.ts,MatchCentre.tsx,MatchCentre.module.css}`, `client/src/App.tsx`, `scripts/{moderation-seven,phase07-ai-smoke,smoke,ws-load-probe,review-zip}.mjs`, `tests/unit/commentaryAndAsk.test.ts`, `tests/integration/{commentaryAndAsk,db}.test.ts`, `.env.example`, `package.json`, `PROJECT_CONTEXT.md`, `PROGRESS.md`, `README.md`, `docs/PHASE_07.md`, `docs/evidence/{phase-06,phase-07}.md`.
- **Commands and exit codes (final run):**
  - `npm ci --no-audit --no-fund` → `0` (`added 269 packages in 12s`)
  - `npm run db:migrate` (run 1 & 2) → `0` (`applied=1 skipped=5 total=6` then `applied=0 skipped=6 total=6`)
  - `npm run build` → `0` (`dist/client` in `406ms`; `dist-server` compiled)
  - `npm run typecheck` → `0`
  - `npm run lint` → `0` (`0` errors, `0` warnings)
  - `npm test -- --run` → `0` (`8` files, `57 passed (57)`)
  - `npm run test:integration` → `0` (`8` files, `32 passed (32)`)
  - `npm run smoke` → `0` (`commentary=200(13)`, `askBad=400`, `askUnknown=404`, plus all prior checks)
  - Direct `npm start` probe (`PORT=3100`) → `0` (`home=200`, `health=200`, `ready=200`, `matches=200`, `commentary=200`, `badAsk=400`, `wsHttp=404`, `wsUpgrade=true`, `missApi=404`, `missAsset=404`)
  - `npm run test:ws-load` (`env=local`) → `0` (`1500/1500`, `missing=0`, `duplicates=0`, `outOfOrder=0`, `restMismatch=0`, `min=16 avg=58 p50=52 p95=137 p99=142 max=145`, `GEN_GAP_MS 1667–2704`, `SETTLEMENT_CHECK 50/50`, `10` reconnects, fixture `AI_DELAY_ISOLATION_CHECK commentaryDelayMs=5000 moderationDelayMs=1200 50/50 ballMaxLatencyMs=82 maxBallGapMs=2506`)
  - `npm run test:p7-ai-smoke` (no `--live`) → `0` (`PHASE07_AI_SMOKE_SKIPPED`)
  - `node scripts/phase07-ai-smoke.mjs --live` → Run 1 exit `1` (`commentary=1/3`, `ask=3/3`), refined prompt → Run 2 exit `0` (**`commentary=3/3`, `ask=3/3`, `totalFailed=0`**)
  - `npm run review:zip` → generated & verified (`Krikbuzz-Live-Phase-07-Review.zip`)
- **Unverified / remaining:** Browser UI checks & screenshots at `360px`/`1366px` (`DevToolsActivePort` absent); deployed 50-client test; GitHub Actions CI run.
- **Evidence location:** `docs/evidence/phase-07.md` and `Krikbuzz-Live-Phase-07-Review.zip`.
- **Reviewer verdict:** Awaiting review.
- **Next step:** Independent review of Phase 07 before starting Phase 08.

### 2026-12-21 · Phase 08 · Release Rehearsal (Attempt 1) · Status: locally verified (browser & public deploy pending)

- **Environment:** Windows NT `10.0.26300.0`, PowerShell `5.1`, Node `v24.14.0`, npm `11.9.0`, PostgreSQL `17.12` healthy in `krikbuzz-live-postgres-1` (`127.0.0.1:5432`). `.env` ignored and untracked; `.env.example` `GROQ_API_KEY=` empty.
- **Changes:** Merged `phase-07-review.patch` code hunks into `server/commentary/validator.ts` and `tests/unit/commentaryAndAsk.test.ts` (preserving newer local live Groq evidence); updated `commentaryStore.ts`, `useCommentary.ts`, and `MatchCentre.tsx` to display `AI commentary unavailable` for exhausted (`status === 'failed'`) jobs; added `docs/DEPLOYMENT.md`, `docs/walkthrough.md`, `docs/evidence/phase-08.md`; updated `README.md`, `PROJECT_CONTEXT.md`, `PROGRESS.md`, `docs/evidence/phase-07.md`, and `scripts/review-zip.mjs` (`Krikbuzz-Live-Phase-08-Review.zip`).
- **Commands & exit codes:**
  - `npm run typecheck` → `0`
  - `npm run lint` → `0` (`0` errors, `0` warnings)
  - `npm test -- --run` → `0` (`8` files, **`64/64`** passed)
  - `npm run build` → `0` (`dist/client` in `370ms`; `dist-server` compiled)
  - `npm run test:integration` → `0` (`8` files, **`32/32`** passed)
  - `npm run db:migrate` × 2 → `0`, `0` (`applied=0 skipped=6 total=6` both)
  - `npm run smoke` → `0` (`demo seq=14`, `commentary=200(14)`, `askBad=400`, `askUnknown=404`)
  - `npm run test:ws-load -- --clients 50 --balls 30` → `0` (`1500/1500`, `missing=0`, `duplicates=0`, `outOfOrder=0`, `restMismatch=0`, `min=9 avg=30 p50=20 p95=79 p99=101 max=101 ms`, `GEN_GAP_MS 2147–2860`, `SETTLEMENT_CHECK 50/50`, `10` reconnects, fixture `AI_DELAY_ISOLATION_CHECK 50/50 ballMaxLatencyMs=133 maxBallGapMs=2537`)
- **Coverage sample (`krikbuzz_dev`, `2026-12-21T12:47:07.181757Z`):** `13` balls (`seq 1..13`), `13` commentary rows → `completed=0`, `fresh=0`, `cache_reused=0`, `pending=13`, `processing=0`, `failed=0`.
- **Pending / unverified:** Two-session browser UI & screenshots (`DevToolsActivePort` absent); continuous live commentary coverage on an always-on host; public deployed 50-client test; GitHub Actions CI run.
- **Evidence location:** `docs/evidence/phase-08.md`, `docs/DEPLOYMENT.md`, `docs/walkthrough.md`, and `Krikbuzz-Live-Phase-08-Review.zip`.
- **Next step:** Review Phase 08 archive before authorizing any push, commit, or public deployment.

### 2026-12-21 · Phase 08B · Post-review patch verification · Status: locally verified (public deploy pending)

- **Patch applied:** `phase-08-review.patch` applied cleanly (`commentaryStore.ts` terminal state preservation, neutral `"No commentary available yet"` copy, 2 regression unit tests, independent review records preserved separately).
- **Commands & exit codes:** `typecheck` (`0`), `lint` (`0`), `npm test -- --run` (`0`, **`66/66`**), `build` (`0`), `node dist-server/server/db/migrate.js` × 2 (`0`, `0`; `applied=0 skipped=6`), `test:integration` (`0`, **`32/32`**), `smoke` (`0`), `test:ws-load -- --clients 50 --balls 30` (`0`; `1500/1500`, `min=6 avg=21 p50=17 p95=56 p99=58 max=59 ms`, `GEN_GAP_MS 2458–2555`, `10` reconnects, `5s` AI delay isolation `50/50`, `ballMaxLatencyMs=77 ms`), `npm start` restart continuity probe (`0`; `16 → 17 → 18`, `deltaDuringRestart=1`, `burstAfterRestart=0`).
- **Pending:** Public always-on host deployment & remote `50×30` probe, full two-session browser coverage (beyond the independent chat screenshots), and continuous live Groq commentary coverage. Offline PWA deferred until public core verification.

### 2026-12-21 · Phase 08B · Independent Review · Status: reviewed locally (`98/98`), public checks pending

- Recorded in full in `docs/evidence/phase-08.md`: `134/134` nested review ZIP files matched (outer handoff ZIP contained a private `.env` — never distribute parent folder). Node `24.24.0`, PG `17.12`: `66` unit/contract + `32` integration passed, `50×30` (`1,500/1,500`, `p95=17ms`, `max=23ms`, gap `2,515ms`, `5s` AI delay `max=85ms`), two-session Chromium `360×800`/`1366×768` (simulated AI) verified predictions (`201`), top scorer `Aarav Rao` (`5` bat runs at seq `3`), chat `422`/`429`, and 7s offline recovery to cursor `9`. Public deployment, live Groq sustained coverage, and origin-checked browser WSS remain **pending**.

### 2026-12-21 · Phase 08C Independent Review & Railway Prep · Status: local ready (public deploy & key rotation pending)

- **Independent Phase 08C review (separate from local runs):** Verified `134` matching files with only three documentation changes, reused previous lockfile-matched dependencies, built the app, applied six migrations and skipped all six on rerun. `npm start` served `/`, `/api/health`, `/api/ready`, `/api/matches`, and demo balls with HTTP `200` and delivered sequences `1` to `3` over a local socket. The `98`-test and `50`-client results belong to the unchanged Phase 08B build; no public or live-provider results were measured in that review.
- **Railway config added:** `railway.json` (build `npm ci --include=dev && npm run build`, pre-deploy `node dist-server/server/db/migrate.js`, start `npm start`, healthcheck `/api/ready`), added to `scripts/review-zip.mjs`.
- **Security blocker identified (no push/rewrite performed):** Local Git history scan flagged `gsk_` key patterns in commits `e59df89` and `96e3fa7` (from the earlier `.env.example` incident). Working tree `.env.example` is clean and `.env` is ignored/untracked. Revoke that key before publishing or deploying.

### 2026-12-21 · Clean Release Branch Preparation (`release/phase-08-clean`) · Status: staged & verified locally

- **Separate worktree:** Created `c:\SPRK TECT\Krikbuzz-Live-release` on branch `release/phase-08-clean` directly from `origin/main` (`e766e74`). Preserved original working tree and local `main` history untouched.
- **Clean lineage:** Verified `git merge-base --is-ancestor 96e3fa7 HEAD` → `1` and `e59df89` → `1` (exposed commits are not ancestors). `origin/main` history scan (`gsk_`) returned `0` hits.
- **Sanitized transfer:** Staged the `135`-file allowlisted source tree (including `railway.json`), excluding `.env`, `.git`, `node_modules`, `dist`, `dist-server`, archives, and patches. Worktree file scan + branch history scan returned `0` secrets.
- **Isolated clean-worktree verification:** `npm ci --include=dev --no-audit --no-fund` (`0`), `npm run typecheck` (`0`), `npm run lint` (`0`), `npm test -- --run` (`0`, **`66/66`**), `npm run build` (`0`), `npm run test:integration` (`0`, **`32/32`** using transient env `TEST_DATABASE_URL` with zero `.env` in worktree).
- **Not performed:** No commit, push, force-push, branch deletion, history rewrite, or deployment.

## 22 December 2026 | AI reliability

Public REST and WebSocket checks passed after migration startup was fixed. Railway reported three upstream 429 errors for Ask on 21 December. A subsequent answer matched stored bat runs. The local shortcut and commentary pacing changes passed 98 tests. Pending deployment and public retesting of shortcuts, free-form questions and sustained commentary coverage. See docs/evidence/phase-08.md.

### 2026-12-22 · Phase 09 · Offline PWA & Timestamped Scorecard · Status: locally verified (awaiting review & deploy)

- **Environment:** Windows NT `10.0.26300.0` (PowerShell `5.1`), Node `v24.14.0`, npm `11.9.0`, isolated disposable `postgres:17-alpine` (`PostgreSQL 17.12` on `127.0.0.1:5433`), Chrome via `playwright-core@1.66.1`.
- **Branch / diff state:** `feature/offline-pwa` (base `a8a08fb`). No commit, push, merge, or deploy.
- **Dependencies added (devOnly):** `vite-plugin-pwa@2.0.0`, `fake-indexeddb@6.2.9`, `playwright-core@1.66.1`.
- **Changed / added paths:** `client/public/manifest.webmanifest`, `client/public/icons/{icon-192,icon-512,maskable-512,apple-touch-icon}.png`, `client/index.html`, `vite.config.ts`, `server/app.ts`, `tsconfig.tests.json`, `package.json`, `package-lock.json`, `client/src/App.{tsx,module.css}`, `client/src/features/pwa/{registerPwa.ts,useInstallPrompt.ts,InstallAppButton.tsx,UpdateAvailable.tsx,Pwa.module.css}`, `client/src/features/offline/{offlineTypes.ts,scorecardStorage.ts,OfflineBanner.tsx,OfflineBanner.module.css}`, `client/src/features/match/{matchStore.ts,useMatchFeed.ts,MatchCentre.tsx}`, `client/src/features/auth/AuthPanel.tsx`, `client/src/features/ask/AskPanel.tsx`, `client/src/features/predictions/PredictionsPanel.tsx`, `client/src/features/chat/ChatPanel.tsx`, `tests/unit/{offlineScorecard,pwa}.test.ts`, `scripts/{phase09-pwa-smoke,review-zip}.mjs`, `README.md`, `PROJECT_CONTEXT.md`, `PROGRESS.md`, `docs/PHASE_09.md`, `docs/evidence/phase-09.md`.
- **Verification:** `typecheck` (`0`), `lint` (`0`), `npm test -- --run` (`0`, `10` files / `82` tests), `db:migrate` × 2 (`0`), `test:integration` (`0`, `8` files / `32` tests), `build` (`0`), `smoke` (`0`), `test:pwa` (`0`, Scenarios A–F + `360`/`390`/`768`/`1366` overflow checks), `test:ws-load -- --clients 50 --balls 30` (`0`, `1500/1500`, `min=6 avg=16 p50=15 p95=28 p99=32 max=33 ms`, `GEN_GAP_MS 2489..2509`, `10` reconnects clean, `5s` AI delay isolation `50/50`), `review:zip` (`Krikbuzz-Live-Phase09.zip`).
- **Pending:** Deploying `feature/offline-pwa` to Railway and verifying HTTPS PWA installability, offline reload, and live recovery in production.

### 2026-12-22 · Phase 09.1 · Offline PWA Reliability Corrections · Status: locally verified (awaiting review & deploy)

- **Reproduced issues fixed:**
  1. **Long-disconnection replay gap (>120 balls):** Removed `MAX_RETAINED_BALLS` cap from `canAttemptReplay`, fixed synchronous `stateRef.current` update in `commitState` (`useMatchFeed.ts`) so rapid multi-ball replay bursts do not read stale React batched state and trigger false gap reconnects, added `O(1)` contiguous append in `matchStore.ts`, switched sync watchdog to progress-aware inactivity (`SYNC_STALL_MS = 8000`), and added truthful `resyncedNotice` when replay is genuinely impossible.
  2. **First-visit SW reload (`registerPwa.ts`):** Restricted `controllerchange` reload strictly to `userAcceptedUpdate === true` (`applyUpdate()`), preventing initial `clients.claim()` activation from triggering a second page navigation on first visit.
  3. **Snapshot persistence hardening (`scorecardStorage.ts`, `useMatchFeed.ts`):** Extracted `createScorecardPersistenceQueue` so cancelled renders or failed writes never suppress future saves and `authoritativeReplace` survives transient errors.
- **Added tests:** `tests/unit/offlineScorecard.test.ts` (+4 tests: 121-ball replay + bounded UI/IDB, 250-ball replay across innings + live deliveries, cancelled/superseded queue writes, failed persistence retry), `tests/unit/pwa.test.ts` (+1 test: 0 reload on first `clients.claim()` vs 1 reload on accepted update), `scripts/phase09-pwa-smoke.mjs` (1-navigation check on first visit + 130+ ball isolated DB advance & exact sequence/wicket/single-socket replay verification).
- **Archive:** `Krikbuzz-Live-Phase09.1.zip`. See `docs/PHASE_09.md` and `docs/evidence/phase-09.md`.

### 2026-12-22 · Phase 09.2 · Final Offline Storage Reliability Fix · Status: locally verified (awaiting review & deploy)

- **Fixes applied:**
  1. **Failed write stale misclassification (`scorecardStorage.ts`):** Separated `latestPersistedByMatch` from `latestSubmittedByMatch` with generation-guarded rollback on failure so retrying an identical snapshot after a failed IDB open/write succeeds cleanly while newer concurrent writes still supersede older ones.
  2. **Bounded retry backoff (`createScorecardPersistenceQueue`):** Replaced immediate `0ms` retry loops with `[500, 1000, 2000]` ms exponential backoff (max 3 retries), single `500ms` confirmation halt for persistent `'unavailable'`/`'denied'` storage, non-bypassable active backoff timers, and counter reset upon success.
  3. **Browser smoke transition determinism (`scripts/phase09-pwa-smoke.mjs`):** Set offline and wait for `Saved offline` + IDB flush before capturing `beforeOfflineSnapshot`.
- **Added tests:** 9 fake-indexeddb + Vitest fake-timer regression tests in `tests/unit/offlineScorecard.test.ts` (`96` unit/contract tests total); ran `npm run test:pwa` twice consecutively.
- **Archive:** `Krikbuzz-Live-Phase09.2.zip`. See `docs/PHASE_09.md` and `docs/evidence/phase-09.md`.

### 2026-12-22 · Phase 10 · UI/UX Refinement & Competition Polish · Status: locally verified (production deploy verification pending)

- **Branch / base:** `feature/ui-ux-refinement` from `003f04b`. No commit, push, merge, or deploy.
- **UI & design system additions:** `client/src/styles/{tokens,globals,motion}.css`, `client/src/components/ui/{Button,StatusBadge,Avatar,Skeleton,EmptyState,Icon,Ui.module}.*`, `client/src/features/match/{teamIdentity.ts,TeamEmblem.tsx,matchViewHelpers.ts}`, plus cohesive refinements across `App`, `MatchCentre`, `AskPanel` / `useAsk`, `PredictionsPanel`, `LeaderboardPanel`, `ChatPanel`, `AuthPanel`, `OfflineBanner`, `InstallAppButton`, `UpdateAvailable`, `commentaryStore` / `useCommentary`, `manifest.webmanifest`, `index.html`, and regenerated PNG icons (`192`, `512`, `maskable-512`, `apple-touch-icon`).
- **Verification results:** `typecheck` (`0`), `lint` (`0`), `npm test -- --run` (`0`, `11` files / `101` tests), `test:integration` (`0`, `8` files / `32` tests), `build` (`0`), `smoke` (`0`), `test:pwa` × 2 consecutively (`0`, both runs passed Scenarios A–F incl. 131 & 132 replayed balls, `navigations=1`, `openWebSockets=1`), `test:ui` (`0`, all 8 viewports `320px`–`1440px` zero overflow + mobile bottom-nav clearance + reduced-motion + interactive flows + before/after visual screenshots), `test:ws-load -- --clients 50 --balls 30` (`0`, `1500/1500`, `p95=71ms`, `max=85ms`, `50/50` AI isolation).
- **Archives:** `Krikbuzz-Live-Phase10.zip` and `Krikbuzz-Live-Phase10-Screenshots.zip`. See `docs/PHASE_10.md` and `docs/evidence/phase-10.md`.

### 2026-12-22 · Phase 10.1 · Mobile Navigation Positioning Fix · Status: locally verified (awaiting deploy)

- **Fix applied:** Measured sticky `<header>` height dynamically via `ResizeObserver` in `App.tsx` (`--kb-header-height` with cleanup on unmount), set `scroll-padding-top: calc(var(--kb-header-height, 128px) + 12px)` and `scroll-behavior: auto` in `globals.css`, and removed hardcoded `84px` `scroll-margin-top` rules from `MatchCentre.module.css`.
- **Extended regression:** `scripts/phase10-ui-smoke.mjs` clicks all 5 bottom navigation destinations (`Predict`, `Ask AI`, `Chat`, `Ranks`, `Live`) across `320×640`, `360×800`, `390×844`, `430×932`, and `768×1024` including live ticks, verifying bounding rectangles, zero overflow, and single WebSocket connection.
- **Archive:** `Krikbuzz-Live-Phase10.1.zip`. See `docs/PHASE_10.md` and `docs/evidence/phase-10.md`.

### 2026-12-22 · Phase 12 · Final Submission Documentation (`docs/final-submission`) · Status: verified locally & production checks recorded (ready for commit/review)

- **Branch & scope:** `docs/final-submission` based on `origin/main` (`70281e9`). Documentation-only changes (`ARCHITECTURE.md`, `README.md`, `PROGRESS.md`, `PROJECT_CONTEXT.md`); zero runtime code, API, migration, or `railway.json` changes.
- **Added / updated documentation:**
  - Created root [ARCHITECTURE.md](ARCHITECTURE.md) with Mermaid system & ER diagrams, verified frontend/backend/DB/Groq/WS/PWA module inventory, migration-verified PostgreSQL constraints, ordered delivery & long-disconnect replay flow, atomic prediction settlement, security & AI fail-closed protections, Railway deployment config, and 100k scaling trade-offs.
  - Updated [README.md](README.md) with the live Railway URL (`https://krikbuzz-live-production-1c822e07.up.railway.app`), Phase 01–12 status table, safe `'fan'` reviewer signup instructions, clearly separated local (`101` unit/contract, `32` PG integration, `test:pwa` × 2, `test:ui`, `50×30` WS load) vs. Railway production automated checks (`docs/evidence/phase-08.md`), manual production verification checks reported by Atharva (live score updates, Ask Top Scorer, prediction settlement showing `3` points, moderated fan chat, cached offline scorecard reload, and live updates resuming after reconnect), and an honest Antigravity + ChatGPT AI usage log.
- **Contract, secret & history audit:**
  - Verified all required API routes and `ALLOWED_ASK_INTENTS` (`score`, `top_scorer`, `batter_runs`, `wickets`, `run_rate`, `target`, `last_completed_over`, `fours`, `sixes`, `unsupported`) match runtime files with zero renames. No separate brief file exists in the workspace beyond `PROJECT_CONTEXT.md` §5.
  - Reachable Git history spans **2 days** (`2026-12-21` to `2026-12-22`, `18` commits from `fa42171` to `70281e9`).
  - Secret scan: `0` API tokens/private keys in tracked `HEAD` files; reachable historical commit `96e3fa7` (`.env.example`) retains an earlier `gsk_` pattern (replaced cleanly in `.env.example` prior to `origin/main` PR merges; ensure that historical key is revoked/rotated).
