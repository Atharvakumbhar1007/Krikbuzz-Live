# Krikbuzz Live | Progress

21 December 2026 · Phase 01 independently reviewed and approved; Phase 02 authentication and RBAC implemented and locally verified (browser check unverified). See `docs/evidence/phase-01.md` and `docs/evidence/phase-02.md`.

| Phase | Status | Evidence |
|---|---|---|
| 01 Foundation | Reviewed (approved) | Corrected source passed independent typecheck, lint, 16 contract/client tests, 4 real PostgreSQL tests, build, smoke, and direct start; local archive verified (`38` files, `100389` bytes, exit `0`); see `docs/evidence/phase-01.md` |
| 02 Authentication | Locally verified (browser unverified) | `002_sessions.sql`, Argon2id, sessions, RBAC guards, auth UI, 22 contract/unit + 10 real PostgreSQL integration tests, build, smoke, and `npm start` passed; interactive browser check unverified; see `docs/evidence/phase-02.md` |
| 03 Cricket and simulator | Planned | None |
| 04 Live delivery | Planned | None |
| 05 Predictions | Planned | None |
| 06 Moderated chat | Planned | None |
| 07 Commentary and Ask | Planned | None |
| 08 Production verification | Planned | None |
| 09 Optional bonus and release | Planned | None |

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
  - `npm run review:zip` → executed immediately after doc updates (`Krikbuzz-Live-Phase-02-Review.zip`)
- **Unverified / skipped checks:**
  - Interactive browser verification at `360px` and `1366px` (signup, login, error, logout): **unverified** — Chrome remote debugging not active (`DevToolsActivePort` absent). No screenshots captured.
  - GitHub Actions CI run: **not observed** (no push performed).
- **Evidence location:** `docs/evidence/phase-02.md` and `Krikbuzz-Live-Phase-02-Review.zip`.
- **Reviewer verdict:** Review pending.
- **Next step:** Review Phase 02 code and run interactive browser checks at `360px`/`1366px`, then approve commits and Phase 03 start.


