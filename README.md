# Krikbuzz Live

India AI Open 2026 — Full Stack Developer Build.

This repository currently implements **Phase 01 (Foundation)** and **Phase 02 (Authentication and Roles)**: a typed React + Vite frontend and Fastify + PostgreSQL backend with health/readiness endpoints, transactional numbered SQL migrations (`001_foundation.sql`, `002_sessions.sql`), Argon2id password hashing, opaque server-side sessions, role-based guards, and accessible login/signup UI.

## What exists in Phases 01–02

- `GET /api/health` — liveness check returning exact HTTP 200 JSON `{"status":"ok"}` (independent of PostgreSQL).
- `GET /api/ready` — readiness check running a bounded `SELECT 1` against PostgreSQL (200 `{"status":"ready"}` or sanitized 503).
- `POST /api/auth/signup` — creates a `'fan'` user and session atomically (`201`, `{token,user}`). Rejects unexpected fields including `role` (`400`), preserves password whitespace (`8–128` chars), returns `409` on duplicate normalized email (including concurrent requests).
- `POST /api/auth/login` — verifies password with Argon2id (using a cached valid dummy hash for absent emails) and issues a fresh independent session (`200`, `{token,user}`), or generic `401` on failure.
- `GET /api/auth/me` — returns `{user}` for a valid non-revoked, unexpired `Authorization: Bearer <token>` session (`401` otherwise). Loads current `role` from PostgreSQL on every request.
- `POST /api/auth/logout` — revokes only the presented session (`204`).
- Reusable `requireAuth` and `requireAdmin` Fastify guards (tested against test-only routes; no fake simulate endpoint in production).
- Unknown `/api/*`, `/ws`, and missing static assets return non-HTML 404 responses; valid SPA routes fall back to built `index.html` in production.
- Numbered SQL migration runner (`server/db/migrate.ts`) with advisory locking, SHA-256 checksum verification, per-migration transactions, and `schema_migrations` ledger.
- Migrations: `001_foundation.sql` (`users`) and `002_sessions.sql` (`sessions` storing 32-byte SHA-256 `token_hash` digests with `ON DELETE CASCADE`, `user_id` and `expires_at` indexes, sane expiry checks).
- Mobile-first UI with the live `GET /api/health` diagnostic and accessible **Sign in / Create account** forms. Session tokens are held **in memory only** — refreshing the browser signs the user out.

No match simulation, scores, WebSockets, predictions, chat, or AI features exist yet.

## Prerequisites

- **Node.js 24 LTS** and **npm**
- **Docker Desktop** with Compose v2 (or a dedicated local PostgreSQL 17 instance)

## Local Setup

1. Install dependencies from the lockfile:

   ```bash
   npm ci
   ```

2. Create a local ignored `.env` file from `.env.example` and replace the password placeholder with a random local-only password. Never commit `.env`.

   On PowerShell (Windows):

   ```powershell
   Copy-Item .env.example .env
   ```

   Update `POSTGRES_PASSWORD`, `DATABASE_URL`, and `TEST_DATABASE_URL` in `.env` with matching local-only credentials.

3. Start PostgreSQL via Docker Compose and wait until healthy:

   ```powershell
   docker compose up -d
   docker compose ps
   ```

4. Create the separate local test database (`krikbuzz_test`).

   - **On Windows (Docker Compose):**

     ```powershell
     docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d postgres -c "CREATE DATABASE krikbuzz_test;"'
     ```

   - **In CI (GitHub Actions):**

     ```bash
     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE krikbuzz_test;"
     ```

5. Run migrations twice to verify idempotency:

   ```powershell
   npm run db:migrate
   npm run db:migrate
   ```

   The second run must report `applied=0`.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Starts Fastify API (`tsx watch`) and Vite dev server (proxies `/api` and reserves `/ws` with `ws: true`). |
| `npm run typecheck` | Runs strict TypeScript checks across client, server, and tests. |
| `npm run lint` | Runs ESLint across TypeScript, React, and `.mjs` scripts. |
| `npm test -- --run` | Runs contract tests (`tests/contract/**`) with Fastify inject (no DB required). |
| `npm run test:integration` | Runs real PostgreSQL integration tests (`tests/integration/**`) using `TEST_DATABASE_URL` only in isolated random schemas. |
| `npm run db:migrate` | Runs pending numbered SQL migrations using `DATABASE_URL`. |
| `npm run build` | Builds Vite client into `dist/client` and compiles server into `dist-server/`. |
| `npm start` | Cross-platform launcher (`node scripts/start.mjs`) that forces `NODE_ENV=production`, checks built artifacts, respects an explicit `PORT`, and runs `dist-server/server/main.js` (no `tsx`). |
| `npm run smoke` | Launches compiled production server on an ephemeral local port and verifies `/api/health`, `/api/ready`, `/`, built JS asset, SPA fallback, missing API/WS/asset 404s. |
| `npm run review:zip` | Creates and verifies a sanitized source-code review ZIP (`Krikbuzz-Live-Phase-02-Review.zip`) from an explicit allowlist, blocking `.env`, secrets, build outputs, `.git`, and prior archives. |

Compiled migration execution (no `tsx`):

```bash
node dist-server/server/db/migrate.js
```

## Production Startup & Host Configuration

- `npm start` runs `node scripts/start.mjs`, which sets `NODE_ENV=production` cross-platform on Windows and Linux without `cross-env` or Bash syntax, verifies `dist/client/index.html` and `dist-server/server/main.js`, and imports the compiled server.
- Explicit `PORT` from the hosting provider or shell takes precedence over `.env` (`process.loadEnvFile` never overrides existing environment variables).
- `HOST` is optional: when unset it defaults to `127.0.0.1` in `development`/`test` and `0.0.0.0` in `production`. Leave `HOST` commented out on cloud hosts so the server binds all container interfaces; keep `HOST=127.0.0.1` in local `.env` if you want loopback-only local `npm start`.

Example local production check on an explicit port:

```powershell
$env:PORT = '3100'
npm start
```

## Checking Health and Readiness

```bash
curl -i http://127.0.0.1:3000/api/health
# HTTP/1.1 200 OK
# {"status":"ok"}

curl -i http://127.0.0.1:3000/api/ready
# HTTP/1.1 200 OK (when PostgreSQL is reachable)
# {"status":"ready"}
```

## Authentication, Security, and Rate Limits

- **Password hashing:** `@node-rs/argon2` (`Argon2id`, `19 MiB` / `19456 KiB` memory, `2` iterations, parallelism `1`, random salt per password). Absent emails verify against a valid cached dummy hash before returning the generic `401`.
- **Sessions:** 32 cryptographically random bytes encoded as 43-character unpadded base64url. Only the 32-byte SHA-256 digest (`bytea`) is stored in PostgreSQL `sessions`. Default lifetime is **24 hours** (`SESSION_TTL_SECONDS=86400`). Every `/api/auth/*` response sets `Cache-Control: no-store`.
- **Rate limits (per direct socket IP, `trustProxy: false`):** Defaults are **5 signups per 15 minutes** (`AUTH_SIGNUP_RATE_LIMIT_MAX=5`) and **10 logins per 15 minutes** (`AUTH_LOGIN_RATE_LIMIT_MAX=10`, `AUTH_RATE_LIMIT_WINDOW_MS=900000`). Requests exceeding the limit receive `429` with `Retry-After` before Argon2id hashing runs. Arbitrary `X-Forwarded-For` headers are not trusted.
- **Browser session storage:** Tokens stay strictly in React memory (never `localStorage`, `sessionStorage`, cookies, or URLs). Refreshing the page signs the browser out.
- **Out-of-band local admin promotion (no hardcoded admin or public endpoint):** Sign up normally through `/api/auth/signup` as a `'fan'`, then deliberately promote that account directly in PostgreSQL:

  ```powershell
  docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "UPDATE users SET role = '\''admin'\'' WHERE email = lower(btrim('\''chosen-admin@example.com'\''));"'
  ```

  Existing active tokens pick up the updated role immediately on the next request because `requireAuth` / `requireAdmin` load `users.role` from PostgreSQL on every protected call.

## Environment Variables

See `.env.example` for the full list of names (`NODE_ENV`, `HOST`, `PORT`, `LOG_LEVEL`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT`, `DATABASE_URL`, `TEST_DATABASE_URL`, `DB_POOL_MAX`, `DB_CONNECT_TIMEOUT_MS`, `READY_TIMEOUT_MS`, `SESSION_TTL_SECONDS`, `AUTH_SIGNUP_RATE_LIMIT_MAX`, `AUTH_LOGIN_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MS`, `VITE_DEV_PORT`, `API_PORT`). Never prefix database or secret variables with `VITE_`.

## Troubleshooting

- **Docker Engine unreachable on Windows:** Open Docker Desktop and wait until the Linux engine starts (`docker info` succeeds and `\\.\pipe\docker_engine` exists) before running `docker compose up -d`.
- **`TEST_DATABASE_URL` rejected:** Integration tests never fall back to `DATABASE_URL`, require a loopback host (`127.0.0.1`, `localhost`, `::1`), and require the database name to include `test`.
- **Port already in use:** Set `PORT` / `API_PORT` / `VITE_DEV_PORT` in your local `.env`.
- **Managed PostgreSQL TLS (later deployment):** Enable verified TLS in `DATABASE_URL` (`?sslmode=require` or host-recommended SSL settings) when connecting to remote managed databases.
