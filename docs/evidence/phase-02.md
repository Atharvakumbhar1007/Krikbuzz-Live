# Phase 02 Evidence (Sanitized)

Date: 2026-12-21
Status: **Locally verified** (interactive browser check **unverified** — Chrome remote debugging not enabled)
Phase 03 started: **No**
Committed, pushed, or deployed: **No** (base commit `fa42171` on `main`)

## Phase 01 baseline status (independent review recorded separately)

- Corrected Phase 01 source passed independent Principal Software Architect verification: TypeScript, ESLint, `16` contract/client tests, `4` real PostgreSQL integration tests, production build, smoke, and direct `npm start` (reusing dependencies from the identical lockfile).
- The reviewed Phase 01 archive returned `404` for `/api/auth/signup` and `/api/auth/login`.
- Local Phase 01 review archive `Krikbuzz-Live-Phase-01-Review.zip` verified cleanly (`38` files, `100389` bytes, exit `0`).

## Local environment (Phase 02)

- OS: Windows NT `10.0.26300.0` (PowerShell `5.1`)
- Node.js: `v24.14.0`, npm: `11.9.0`, Git: `2.53.0.windows.1`
- PostgreSQL: `PostgreSQL 17.12 on x86_64-pc-linux-musl` in healthy Docker container `krikbuzz-live-postgres-1` on `127.0.0.1:5432->5432/tcp`
- Databases: `krikbuzz_dev` (ledger: `001_foundation.sql`, `002_sessions.sql`) and distinct `krikbuzz_test` (isolated random `test_kb_<16-hex>` schemas per test via `options=-c search_path=...`)
- Port note: unrelated container `jobmarketiq-frontend` occupies `0.0.0.0:3000` and `0.0.0.0:5173` (left untouched); direct `npm start` verification ran on `PORT=3100`.
- Added dependency: `@node-rs/argon2@2.2.2` (`algorithm: 2` Argon2id, `version: 1` v19, `memoryCost: 19456` KiB, `timeCost: 2`, `parallelism: 1`, `outputLen: 32`).

## Actual local execution results

| Command | Exit code | Observed result |
| --- | --- | --- |
| `npm install --no-audit --no-fund @node-rs/argon2@2.2.2` | `0` | `added 2 packages in 4s` |
| `npm ci --no-audit --no-fund` | `0` | `added 267 packages in 10s` |
| `npm run typecheck` | `0` | `tsconfig.json`, `tsconfig.server.json`, and `tsconfig.tests.json` clean |
| `npm run lint` | `0` | `0` errors, `0` warnings |
| `npm test -- --run` | `0` | `Test Files 3 passed (3)`, `Tests 22 passed (22)` (`health.test.ts`: 10, `healthClient.test.ts`: 6, `authValidation.test.ts`: 6) |
| `npm run db:migrate` (run 1) | `0` | `Migrations complete: applied=1 skipped=1 total=2`, `Applied: 002_sessions.sql` |
| `npm run db:migrate` (run 2) | `0` | `Migrations complete: applied=0 skipped=2 total=2` |
| `npm run test:integration` | `0` | `Test Files 2 passed (2)`, `Tests 10 passed (10)` (`auth.test.ts`: 5, `db.test.ts`: 5 — real PostgreSQL `17.12` + real Argon2id) |
| `npm run build` | `0` | `dist/client/index.html` (`1.13 kB`), `index-DnKuPfqm.css` (`10.38 kB`), `index-C2_t1c73.js` (`315.13 kB`) built in `218ms`; `dist-server` compiled |
| `node dist-server/server/db/migrate.js` | `0` | `Migrations complete: applied=0 skipped=2 total=2` (no `tsx`) |
| `npm run smoke` | `0` | `Smoke passed on http://127.0.0.1:51408: /api/health={"status":"ok"}, /api/ready={"status":"ready"}, asset=/assets/index-C2_t1c73.js, spa=200, missingApi=404, ws=404, missingAsset=404` |
| Direct `npm start` (`NODE_ENV=development PORT=3100`) | `0` | `GET /` `200` HTML, `/api/health` `200`, `/api/ready` `200`, `/api/auth/me` `401 (no-store)`, invalid `/api/auth/login` `400 (no-store)`, missing API `404`, missing asset `404` |
| Client storage / `dangerouslySetInnerHTML` check | `0` | `0` matches for `localStorage`, `sessionStorage`, `document.cookie`, or `dangerouslySetInnerHTML` under `client/src` |
| Dev ledger check (`schema_migrations`) | `0` | `001|001_foundation.sql`, `002|002_sessions.sql` |

## Unverified checks

- **Interactive browser verification (mobile `360px` and desktop `1366px`: signup, login, error, logout):** **unverified** — `DevToolsActivePort` is absent (`devtools_active_port=False`), so Chrome remote debugging is not enabled on this host. No screenshots were captured.
- **GitHub Actions CI:** **not observed** (no push performed).

## Security & architecture explanations

1. **Password hashing vs. session tokens:**
   - Passwords are low-entropy human secrets and can be reused across services, so we hash them with **Argon2id** (`19 MiB` memory, `2` iterations, parallelism `1`, random 16-byte salt per password) — intentionally slow and memory-hard to resist offline GPU cracking even if the `users` table leaks.
   - Session tokens are high-entropy machine secrets (`32` cryptographically random bytes = `256` bits, encoded as 43 base64url characters). Brute-forcing a 256-bit random token is infeasible, so we store its fast **SHA-256** digest (`bytea`) as `sessions.token_hash` instead of the raw bearer token. That lets every API request verify sessions quickly while ensuring a database read leak cannot impersonate active users.

2. **`401 Unauthorized` vs. `403 Forbidden`:**
   - **`401`** means *authentication failed*: the request is missing a Bearer token, uses the wrong scheme or format, presents an unknown/revoked/expired token, or failed login (generic `Invalid email or password.` for both unknown email and wrong password).
   - **`403`** means *authentication succeeded, but authorization failed*: the caller has a valid session for a real `'fan'` account and attempted an `'admin'`-only operation (`requireAdmin`).

3. **How atomic transactions prevent orphaned accounts:**
   - During `POST /api/auth/signup`, password hashing runs **before** opening the PostgreSQL transaction (so DB locks are never held during CPU/memory-heavy Argon2id work). Then one `PoolClient` executes `BEGIN`, inserts the `users` row (default role `'fan'`), inserts the `sessions` row, and executes `COMMIT`. If inserting the session fails (verified by the trigger-based integration test `rolls back user creation atomically when session insertion fails`), `ROLLBACK` runs on the same client so zero orphaned `users` rows remain. Concurrent duplicate signups rely on `users_email_key` (`23505`) inside the transaction and translate cleanly to `409 EMAIL_EXISTS`.

## Test coverage summary (`tests/integration/auth.test.ts` & `db.test.ts`)

- Fresh migration of `001` + `002`, idempotent rerun, and persistence after pool reconnect.
- Upgrading an existing `001` user when applying `002_sessions.sql`, session creation, rerun, and `ON DELETE CASCADE` deletion.
- Constraint checks: duplicate normalized email (`23505`), unnormalized email (`23514`), invalid role (`23514`).
- Syntactically valid SQL migration rollback (`23505` duplicate PK insert) leaving no table, unchanged ledger, intact prior migration, and usable connection.
- Concurrent duplicate signup (`201` + `409`), normalized email, strict response keys, real Argon2id parameters (`algorithm=2`, `m>=19456`, `t>=2`, `p=1`, `saltLen>=16`), SHA-256-only session storage, password whitespace preservation, and role injection rejection (`400`).
- Atomic signup rollback on session insert failure (0 orphaned users).
- Login parity (dummy Argon2id hash verify for absent email, identical `401` body), independent sessions, single-session logout (`204`), expired/revoked/malformed/Basic/missing tokens (`401`).
- `requireAuth` and `requireAdmin` guards on test-only routes attached via `extendRoutes`: `401` unauth, `200`/`403` fan, immediate DB role promotion (`200`) and demotion (`403`) on the same token, provisioned admin fixture login, and session persistence across rebuilding the Fastify app.
- Pre-hash rate limiting (`429` + `Retry-After`) and captured Pino log check confirming no password, raw token, token hash, Argon2id hash, or DB URL appears in logs.

## Remaining limitations

- In-memory rolling rate limiters are per-process (single-instance MVP); multi-instance horizontal scaling would require shared atomic storage (e.g., Redis).
- Browser session tokens live only in React memory; refreshing the page signs the browser out.
- Interactive `360px` and `1366px` browser flows (signup, login, inline/server error, logout) require manual or remote-debugging-enabled Chrome verification.
- Unrelated Docker container `jobmarketiq-frontend` currently holds ports `3000`/`5173` on this machine.
- `POST /api/matches/:id/simulate` is intentionally not registered until Phase 03 creates the simulator.
