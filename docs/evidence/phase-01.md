# Phase 01 Evidence (Sanitized)

Date: 2026-12-21
Status: **Locally verified** (after Phase 01 Corrections · Attempt 2; PostgreSQL `17.12` running locally)
Phase 02 started: **No**
Committed, pushed, or deployed: **No** (base commit `fa42171` on `main`)

---

## Attempt 2 · Phase 01 Corrections (2026-12-21)

### Independent Principal Software Architect Review (separate from local execution)

Reported by the Principal Software Architect prior to Attempt 2:
- TypeScript, ESLint, 10 contract tests, 4 PostgreSQL integration tests, PostgreSQL `17.12` migrations, 0-migration rerun, production build, production smoke, mobile `360px` browser check, desktop `1366px` browser check, and connection failure/retry all passed.
- Corrective actions requested: local PostgreSQL check, explicit cross-platform production mode for `npm start`, syntactically valid SQL rollback test (`23505`), React unmount/retry request cleanup with regression tests, and allowlisted `npm run review:zip`.

### Local environment (Attempt 2)

- OS: Windows NT `10.0.26300.0` (PowerShell `5.1`)
- Node.js: `v24.14.0`, npm: `11.9.0`, Git: `2.53.0.windows.1`
- Docker Desktop: `4.88.1` (`237512`), Engine: `29.7.2`, WSL `docker-desktop`: `Running`
- Pipes: `\\.\pipe\docker_engine` = `True`, `\\.\pipe\dockerDesktopLinuxEngine` = `True`
- PostgreSQL container: `krikbuzz-live-postgres-1` (`postgres:17-alpine`), `healthy`, loopback port `127.0.0.1:5432->5432/tcp`
- PostgreSQL version: `PostgreSQL 17.12 on x86_64-pc-linux-musl, compiled by gcc (Alpine 15.2.0) 15.2.0, 64-bit`
- Databases confirmed: `krikbuzz_dev`, `krikbuzz_test`, `postgres` (`krikbuzz_test` already existed; volume `pgdata` and `.env` credentials preserved untouched)
- Port note: Unrelated container `jobmarketiq-frontend` occupies `0.0.0.0:3000` and `0.0.0.0:5173`; it was left untouched. Direct `npm start` verification used explicit `PORT=3100`.
- Lock note: Initial `npm ci` hit Windows `EPERM` unlinking `rolldown-binding.win32-x64-msvc.node` held by running `Krikbuzz-Live` `scripts/dev.mjs`/`vite.js`; only that project dev tree was stopped before re-running `npm ci`.

### Local execution results (Attempt 2)

| Command | Exit code | Observed result |
| --- | --- | --- |
| `docker compose config --quiet` | `0` | Valid Compose configuration |
| `docker compose up -d` | `0` | Container recreated cleanly; named volume `pgdata` preserved |
| `docker compose ps` | `0` | `krikbuzz-live-postgres-1` `Up (healthy)` on `127.0.0.1:5432->5432/tcp` |
| `pg_isready` + DB check | `0` | `/run/postgresql:5432 - accepting connections`; PostgreSQL `17.12`; `krikbuzz_test` present |
| `npm ci --no-audit --no-fund` | `0` | `added 265 packages in 8s` (after stopping locked `Krikbuzz-Live` `vite.js` dev tree) |
| `npm run typecheck` | `0` | `tsconfig.json`, `tsconfig.server.json`, and `tsconfig.tests.json` all clean |
| `npm run lint` | `0` | `0` errors, `0` warnings |
| `npm test -- --run` | `0` | `Test Files 2 passed (2)`, `Tests 16 passed (16)` (`health.test.ts`: 10, `healthClient.test.ts`: 6) |
| `npm run db:migrate` (run 1) | `0` | `Migrations complete: applied=0 skipped=1 total=1` (`001_foundation.sql` already persisted on volume) |
| `npm run db:migrate` (run 2) | `0` | `Migrations complete: applied=0 skipped=1 total=1` |
| `npm run test:integration` | `0` | `Test Files 1 passed (1)`, `Tests 4 passed (4)` against real PostgreSQL `17.12` (incl. `23505` rollback + usable connection check) |
| `npm run build` | `0` | `dist/client/index.html` (`1.13 kB`), `assets/index-EMSwq7Bg.css` (`5.88 kB`), `assets/index-DpudZqw6.js` (`304.78 kB`) in `722ms`; `dist-server` compiled |
| `node dist-server/server/db/migrate.js` | `0` | `Migrations complete: applied=0 skipped=1 total=1` (compiled, no `tsx`) |
| `npm run smoke` | `0` | `Smoke passed on http://127.0.0.1:58215: /api/health={"status":"ok"}, /api/ready={"status":"ready"}, asset=/assets/index-DpudZqw6.js, spa=200, missingApi=404, ws=404, missingAsset=404` |
| Direct `npm start` (`NODE_ENV=development PORT=3100`) | `0` | `GET /` `200` HTML, `/api/health` `200 {"status":"ok"}`, `/api/ready` `200 {"status":"ready"}`, `/api/does-not-exist` `404` JSON, `/assets/does-not-exist.js` `404` non-HTML (forced production mode & respected explicit `PORT`) |

### Checks not re-run locally in Attempt 2

- Automated browser verification at `360px`/`1366px` was not re-run locally in Attempt 2 (separately passed in Principal Architect independent review).
- GitHub Actions CI run: **not observed** (no push performed).

### Corrections implemented in Attempt 2

1. **Fix 1 — Local PostgreSQL:** Verified healthy Docker Desktop Linux engine, Compose config, PostgreSQL `17.12`, and `krikbuzz_test` database without modifying volumes or credentials.
2. **Fix 2 — Production startup:** Added cross-platform `scripts/start.mjs` (forces `NODE_ENV=production`, checks built `dist/client/index.html` and `dist-server/server/main.js`, imports compiled server in-process), updated `package.json` `"start": "node scripts/start.mjs"`, documented `HOST` default (`127.0.0.1` dev/test, `0.0.0.0` prod) and explicit `PORT` precedence in `.env.example` and `README.md`.
3. **Fix 3 — DB rollback test:** Updated `tests/integration/db.test.ts` so `002_deliberate_failure.sql` executes syntactically valid SQL causing unique violation `23505`; verified no `should_rollback` table, ledger strictly `['001']`, `sample_ok` intact, and the same connection accepts subsequent `INSERT`/`SELECT`.
4. **Fix 4 — React request cleanup:** Added `client/src/healthClient.ts` (`createHealthChecker`) managing abort on `dispose()` (including manual retries), monotonic request sequencing against stale overwrites, and timeout messaging; refactored `client/src/App.tsx`; added 6 regression tests in `tests/contract/healthClient.test.ts`.
5. **Fix 5 — Review archive & security:** Added `scripts/review-zip.mjs` and `npm run review:zip` using an explicit allowlist, `.env.example` placeholder validation, secret-pattern and local-`.env` leak checks without printing values, and strict post-creation archive entry verification.

---

## Attempt 1 History (2026-12-21 · Superseded by Attempt 2)

Initial status: **Blocked** (PostgreSQL / Docker Desktop Linux engine unavailable; browser check unverified)

## Environment summary (Attempt 1)

- OS: Windows NT `10.0.26300.0` (PowerShell `5.1`)
- Node.js: `v24.14.0`
- npm: `11.9.0`
- Git: `2.53.0.windows.1`
- Docker CLI: `29.7.2` / Docker Compose: `v5.4.0`
- Docker daemon status: Docker Desktop processes running, WSL `docker-desktop` distro `Stopped`, `\\.\pipe\docker_engine` and `\\.\pipe\dockerDesktopLinuxEngine` absent (`docker ps` and `docker version` timed out).
- Local PostgreSQL: `psql` not on `PATH`; no Windows PostgreSQL service found; no listener on ports `5432` or `5433`.
- Secrets: Local `.env` generated with random credentials (values never displayed, committed, or archived).

## Commands executed and exit codes

### Passed checks

| Command | Exit code | Observed result |
| --- | --- | --- |
| `npm install --no-audit --no-fund` | `0` | `added 265 packages in 31s` (`package-lock.json` generated) |
| `npm ci --no-audit --no-fund` | `0` | `added 265 packages in 14s` |
| `npm run typecheck` | `0` | `tsconfig.json`, `tsconfig.server.json`, and `tsconfig.tests.json` all clean |
| `npm run lint` | `0` | `eslint .` reported 0 errors, 0 warnings |
| `npm test -- --run` | `0` | `Test Files 1 passed (1)`, `Tests 10 passed (10)`, zero deprecation warnings |
| `npm run build` | `0` | `dist/client/index.html` (`1.13 kB`), `assets/index-EMSwq7Bg.css` (`5.88 kB`), `assets/index-CIPJaQw-.js` (`304.32 kB`) built in `359ms`; `tsc -p tsconfig.server.json` exited `0` |
| Dev proxy probe (`scripts/dev.mjs`) | `0` | `GET /api/health` → `200 {"status":"ok"}`, `GET /api/ready` → `503 {"code":"SERVICE_UNAVAILABLE","message":"Database is unavailable."}`, `GET /` → `200` HTML (`Krikbuzz Live`), `GET /api/does-not-exist` → `404` JSON; ports `3000` and `5173` clear after termination |
| `git check-ignore -v .env` | `0` | `.gitignore:10:.env` |
| `git diff --check` | `0` | Clean (LF/CRLF warning only on `README.md`) |
| Secret scan (all non-ignored files, incl. untracked) | `0` | `0` findings (no keys, private keys, `VITE_` DB vars, or local `.env` password) |

### Blocked database checks (executed, failed cleanly due to PostgreSQL offline)

| Command | Exit code | Observed result |
| --- | --- | --- |
| `npm run db:migrate` | `1` | `Migration failed: Error (code: ECONNREFUSED)` (no secret/URL leaked) |
| `npm run test:integration` | `1` | `Test Files 1 failed (1)`, `Tests 4 failed (4)` — all failed with `ECONNREFUSED 127.0.0.1:5432` (real DB suite never mocked) |
| `npm run smoke` | `1` | `Smoke failed: Expected /api/ready status 200 ... 503 !== 200` (liveness returned 200 before readiness check; child terminated cleanly, no listeners left on `3000`/`5173`) |

### Not run / unverified checks

- `docker compose up -d` and creating `krikbuzz_test`: blocked (Docker Linux engine pipe unavailable).
- Second idempotent run of `npm run db:migrate` (`applied=0`) and `node dist-server/server/db/migrate.js`: blocked (requires running PostgreSQL).
- Interactive browser check at `360px` and desktop (`unavailable -> Retry -> connected`, horizontal overflow): **unverified** — browser automation could not attach to Chrome (`DevToolsActivePort` missing; Chrome remote debugging not enabled).
- GitHub Actions workflow (`.github/workflows/ci.yml`): **not observed** (no push performed).

## Defects discovered and fixed during verification

1. `client/src/App.tsx`: ESLint `react-hooks/set-state-in-effect` error on synchronous `setSnapshot` inside `useEffect` — refactored into async `fetchHealth` helper with explicit `handleRetry` and safe unmount ref cleanup.
2. `server/db/migrate.ts`: ESLint `@typescript-eslint/no-non-null-assertion` on `options.pool!` — replaced with narrowed local variables.
3. `server/app.ts`: `FastifyError: Method 'GET' already declared for route '/'` when registering an explicit `GET /` alongside `@fastify/static` (`index: ['index.html']`) — removed duplicate route.
4. `server/app.ts`: Fastify `FSTDEP023` warning for `disableRequestLogging: false` — removed redundant option.
5. `client/src/App.tsx`: Initial test run revealed unmount ref cleanup gap (`activeControllerRef.current = null`) — fixed before final check run.

## Next steps to clear Phase 01 gate

1. Start **Docker Desktop** until the Linux engine is ready (`docker info` succeeds), then run:
   - `docker compose up -d`
   - `docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d postgres -c "CREATE DATABASE krikbuzz_test;"'`
   - `npm run db:migrate` (twice — confirm second reports `applied=0`)
   - `node dist-server/server/db/migrate.js` (confirm compiled migration works without `tsx`)
   - `npm run test:integration`
   - `npm run smoke`
2. Optionally enable Chrome remote debugging (`chrome://inspect/#remote-debugging`) to verify `360px` and desktop layouts plus `Unavailable -> Retry -> Connected`.
