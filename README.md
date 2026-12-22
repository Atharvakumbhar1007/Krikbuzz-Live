# Krikbuzz Live

India AI Open 2026 — Full Stack Developer Build.

- **Live Deployment (Railway):** https://krikbuzz-live-production-1c822e07.up.railway.app
- **System Architecture:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **Production Runbook:** [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)

Krikbuzz Live is an AI-powered, installable real-time cricket match centre featuring a persistent PostgreSQL T20 simulator (`2.5s` deliveries), raw ordered WebSocket streaming with long-disconnect replay, over predictions and competition leaderboard, AI-moderated fan chat, async AI ball commentary, database-grounded **Ask the match** Q&A, offline IndexedDB scorecard persistence, and a mobile-first stadium UI.

## Feature Status Across Implemented Phases

| Phase | Scope | Status |
| --- | --- | --- |
| **01 · Foundation** | Fastify 5 + React 19 + Vite 8 + PostgreSQL 17 pool, numbered SQL migrations, `/api/health`, `/api/ready`, SPA routing | Implemented & verified |
| **02 · Auth & Roles** | Argon2id password hashing, 256-bit SHA-256 session tokens, in-memory client auth, RBAC (`fan` / `admin`), IP rate limits | Implemented & verified |
| **03 · Cricket Engine** | Persistent deterministic T20 simulator (`2.5s` cadence, `FOR UPDATE` locks), `/api/matches`, `/balls`, admin `/simulate` | Implemented & verified |
| **04 · Real-Time Feed** | Raw `ws` `/ws?matchId=demo&since=N` replay + live fan-out, origin check, slow-consumer `1013` isolation, gap repair | Implemented & verified |
| **05 · Predictions** | Next-over bucket picks (`0-5`, `6-10`, `11+`), `+10`/`+3`/`+0` atomic settlement & innings voiding, cycle leaderboard | Implemented & verified |
| **06 · Moderated Chat** | Continuous chat history (`before`/`limit`), `5/10s` per-user limiter, deterministic + Groq (`openai/gpt-oss-20b`) moderation | Implemented & verified |
| **07 · AI Commentary & Ask** | Async `FOR UPDATE SKIP LOCKED` commentary worker + `commentary_variant_cache`; SQL-grounded `Ask` with shortcut & intent routing | Implemented & verified |
| **08 · Production & Quota Fixes** | Railway build/migrate startup, deployment runbook, Ask shortcut protection & `12s`/`3s` Groq rate-limit pacing fixes (PR #1–#2) | Implemented & verified |
| **09 · Offline PWA** | Manifest, original icons, Workbox shell-only SW (`/api` & `/ws` excluded), IndexedDB scorecard (`36` balls), bounded retry & 130+ ball replay (PR #3) | Implemented & verified |
| **10 · Sports UI/UX** | Midnight stadium navy design system, team emblems, live ball animations, podium leaderboard, dynamic header offset mobile nav (PR #4) | Implemented & verified |
| **12 · Final Docs** | Root `ARCHITECTURE.md`, reviewer guide, consolidated local vs. production evidence, secret/history audit, AI usage log | Completed (`docs/final-submission`) |

## Reviewer Account Instructions (Safe Public Access)

- Public visitors can watch live/simulated scores, view ball-by-ball commentary, view the leaderboard, read fan chat, inspect the offline cached scorecard, and use **Ask the match** without signing in.
- To test **Over Predictions** and **Fan Chat** on https://krikbuzz-live-production-1c822e07.up.railway.app or locally:
  1. Select **Account** -> **Create account**.
  2. Register a standard `'fan'` account using any display name, valid email address, and password (`8–128` characters).
  3. Switch back to **Live Match** (or return automatically from the prediction/chat sign-in prompt).
  4. **Security notes:** Sessions store opaque bearer tokens strictly in React memory (`Cache-Control: no-store`); refreshing the browser clears your session and signs you out safely. No default password or shared admin credential is published or hardcoded; `/api/matches/:id/simulate` admin access is strictly out-of-band.

## Technical Highlights Across Phases 01–10

- `GET /api/health` — liveness check returning exact HTTP 200 JSON `{"status":"ok"}` (independent of PostgreSQL).
- `GET /api/ready` — readiness check running a bounded `SELECT 1` against PostgreSQL (200 `{"status":"ready"}` or sanitized 503).
- Auth APIs: `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout` (Argon2id, 32-byte SHA-256 session digests, 24h TTL, `Cache-Control: no-store`, direct-IP rate limits, reusable `requireAuth`/`requireAdmin`).
- `GET /api/matches` — returns `{matches:[...]}` containing `demo` (`Deccan Comets vs Coastal Strikers`), teams, cycle, innings, `lastSeq`, score, active batters/bowler, target when chasing, and scheduling metadata from a single coherent row.
- `GET /api/matches/:id/balls?since=42` — streams `{balls:[...]}` strictly ascending where `seq > since` through a fixed high-water mark `H` using indexed keyset pagination, backpressure handling, and disconnect cleanup. Defaults `since` to `0`, returns `{"balls":[]}` when `since === H`, rejects invalid/repeated/negative/fractional/unsafe/future cursors with `400`, and returns `404` for unknown matches.
- `POST /api/matches/:id/simulate` — protected by real `requireAdmin` (`401` unauthenticated, `403` fan, `404` unknown match, `200` idempotent start for `demo` without forcing deliveries or resetting history).
- Migrations: `001_foundation.sql` (`users`), `002_sessions.sql` (`sessions`), `003_match_engine.sql` (`players`, `matches`, `innings`, `balls` with idempotent fictional roster and `demo` seed), `004_predictions.sql` (`predictions` with unique pick constraint, coherence checks, and lookup indexes), `005_chat.sql` (`chat_messages` continuous match-scoped history with cycle marker and descending index), and `006_commentary.sql` (`commentary` job queue + output ledger and `commentary_variant_cache` finite generic model cache).
- AI ball commentary & grounded Ask the Match (Phase 07):
  - Background commentary worker (`server/commentary/worker.ts`) claims pending jobs via `FOR UPDATE SKIP LOCKED` prioritizing recent `seq DESC`, releases the DB connection before calling Groq (`openai/gpt-oss-20b`), recovers expired leases, retries `429`/errors with backoff, validates strict delivery-only single sentences (`server/commentary/validator.ts`), caches validated generic variants in PostgreSQL (`provenance: 'fresh' | 'cache_reused'`), and broadcasts secondary `{type:"commentary",matchId,ballSeq,line}` events without touching ball cursors.
  - `GET /api/matches/:id/commentary?from=...&to=...` — bounded range lookup (default latest `36`, max span `100`).
  - `POST /api/matches/:id/ask` — public read-only endpoint (`{question}`, `1–300` Unicode code points, per-IP rate limit with `429` + `Retry-After`). Rejects prompt/SQL injection deterministically, routes six exact UI shortcuts and “Who is the top scorer?” directly to SQL-backed handlers, uses Groq for other questions strictly to classify allowlisted intents/parameters (`score`, `top_scorer`, `batter_runs`, `wickets`, `run_rate`, `target`, `last_completed_over`, `fours`, `sixes`, `unsupported`), verifies roster names against the question, reads a single `REPEATABLE READ READ ONLY` PostgreSQL snapshot, constructs all numeric answers deterministically in TypeScript, and returns exact `{"answer":"..."}` on `200` (or `400`/`404`/`429`/`503`).
- Real-time fan chat & AI moderation:
  - `GET /api/matches/:id/chat?before=<id>&limit=50` — public oldest-first history pages (`default 50`, `cap 100`, exclusive `before` cursor independent of `balls.seq`, `hasMore`, `nextBeforeId`).
  - `POST /api/matches/:id/chat` — Bearer `requireAuth` (`no-store`), strict `{text}` (`1..500` Unicode code points, preserves emoji/Hindi, blocks control chars except `\n`), rolling **5 attempts / 10 seconds per authenticated user** across tabs/tokens/matches (`429` + `Retry-After`), narrow deterministic abuse filter + real Groq structured-output LLM adapter (`openai/gpt-oss-20b`, English/Hindi/Hinglish), `422` for blocked content, fail-closed `503` when credentials/provider are unavailable. Accepted messages persist before broadcasting `{type:"chat",matchId,message}` over the existing WebSocket.
- Over predictions & live leaderboard:
  - `POST /api/matches/:id/predictions` — Bearer auth (`no-store`), strict `{innings, over, bucket, expectedCycle?}` validation, `FOR UPDATE` row locking against simulator ticks, distinct `409` codes (`STALE_CYCLE`, `OVER_LOCKED`, `PREDICTIONS_CLOSED`, `INVALID_WINDOW`, `DUPLICATE_PREDICTION`).
  - `GET /api/matches/:id/leaderboard` — public `{matchId, cycle, asOfSeq, leaderboard:[{rank, userId, name, points}]}` with optional `?cycle=` history lookup, competition ranks (`1, 1, 3`), deterministic `userId` tie order, settled `0`-point entrants included, zero emails/pending picks exposed.
  - `GET /api/matches/:id/predictions/me` — Bearer auth (`no-store`) personal pick history and server-authoritative `nextPredictable`.
  - Automatic exactly-once settlement inside the tick transaction on the 6th legal ball or innings end, voiding never-started picks in the finished innings only (preserving valid innings 2 picks), and broadcasting non-ball `type: "leaderboard"` and `type: "match_summary"` WebSocket events.
- `GET /ws?matchId=demo&since=42` — raw public read-only WebSocket (`ws`, no Socket.IO, no tokens in URL) streaming plain JSON `BallEventDto` frames identical to REST with ordered replay before live updates, origin allowlist (permitting originless clients), ping/pong heartbeat, slow-consumer `1013` isolation, unsolicited write `1008` rejection, and missed-callback SQL gap repair. Non-upgrade HTTP requests to `GET /ws` return JSON `404`.
- Automatic background match simulator (`server/matches/scheduler.ts`) targeting **2.5s** between deliveries once the server starts (even if PostgreSQL becomes available after startup, with bounded backoff and no viewers required), using `SELECT ... FOR UPDATE` row locking and resuming cleanly with one overdue delivery after restart.
- Mobile-first dark-stadium **Live Match Centre** (`client/src/features/match/`) showing the real `demo` match (`Deccan Comets vs Coastal Strikers`), visible `Simulated live` badge, sticky scoreboard, active crease sourced from snapshot refreshes, current over strip retaining extras, factual delivery feed, caught-up reconnect banner, stale/offline/retry/loading/empty states, polite coalesced screen-reader announcements, and reduced-motion support. Secondary **Account** and **Diagnostics** tabs stay mounted so tab switches never drop the WebSocket or in-memory auth session.
- **Installable Offline PWA & Scorecard (Phase 09):**
  - Production Web App Manifest (`client/public/manifest.webmanifest`) with original cricket-themed PNG icons (`192x192`, `512x512`, `512x512` maskable, `180x180` Apple touch icon).
  - Workbox service worker (`vite-plugin-pwa`, `registerType: 'prompt'`, `clientsClaim: true`, `skipWaiting: false`) precaching static shell assets only, strictly excluding `/api/*` and `/ws` from navigation fallbacks and runtime caching (`runtimeCaching: []`), and prompting users with `<UpdateAvailable />` on new deployments without mid-match reloads.
  - Bounded IndexedDB offline scorecard store (`client/src/features/offline/scorecardStorage.ts`) saving validated public match state and up to 36 recent balls asynchronously (zero tokens, passwords, emails, or private data), displaying `"You're offline. Showing the last saved score."` + `"Last updated at <time>"`, disabling online-only actions offline, and replaying missed balls contiguously on reconnect.

See [docs/PHASE_09.md](docs/PHASE_09.md) for PWA architecture, lifecycle, cache exclusions, installation steps, and browser testing details.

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
| `npm test -- --run` | Runs pure unit tests (`tests/unit/**`) and contract tests (`tests/contract/**`) with Fastify inject (no DB required). |
| `npm run test:integration` | Runs real PostgreSQL integration tests (`tests/integration/**`) using `TEST_DATABASE_URL` only in isolated random schemas. |
| `npm run db:migrate` | Runs pending numbered SQL migrations using `DATABASE_URL`. |
| `npm run build` | Builds Vite client into `dist/client` and compiles server into `dist-server/`. |
| `npm start` | Cross-platform launcher (`node scripts/start.mjs`) that forces `NODE_ENV=production`, checks built artifacts, respects an explicit `PORT`, and runs `dist-server/server/main.js` (no `tsx`). |
| `npm run smoke` | Launches compiled production server on an ephemeral local port and verifies `/api/health`, `/api/ready`, `/`, built JS asset, SPA fallback, missing API/asset 404s, non-upgrade `GET /ws` JSON 404, real WS upgrade open, match/balls APIs, and unauthenticated simulate `401`. |
| `npm run test:pwa` | Launches compiled production server against an isolated `TEST_DATABASE_URL` schema and runs 6 real-browser Playwright offline PWA scenarios (online install/SW control, offline refresh, missed-ball reconnect recovery, Cache Storage/IDB privacy audit, repeat transitions, and empty-storage offline state). |
| `npm run test:ui` | Runs `scripts/phase10-ui-smoke.mjs` in Chromium across desktop & mobile (`320px`–`1440px`), verifying branding/scoreboard, filters, Ask, predictions, podium leaderboard, chat, auth password toggle, keyboard nav, reduced motion, offline/reconnecting states, single WebSocket connection, and `test-results/phase10/` screenshots. |
| `npm run test:ws-load` | Runs `scripts/ws-load-probe.mjs` (50 simultaneous raw `ws` clients × 30 consecutive live balls + 10-client reconnect mid-replay). Defaults to a self-hosted ephemeral local run on an isolated `krikbuzz_test` schema; pass `--url <baseUrl>` or `WS_LOAD_URL` for a staging target. |
| `npm run test:ai-smoke` | Explicitly invoked low-volume live Groq moderation smoke (`scripts/moderation-smoke.mjs`: 1 benign + 1 abusive synthetic sample). Requires server-only `GROQ_API_KEY`; exits `2` cleanly if unconfigured. |
| `npm run test:p7-ai-smoke` | Opt-in Phase 07 live Groq smoke (`scripts/phase07-ai-smoke.mjs`). Skips cleanly without `--live`; pass `--live` to run 3 synthetic commentary + 3 Ask intent calls. |
| `npm run review:zip` | Creates and verifies sanitized archives (`Krikbuzz-Live-Phase10.zip` source package + `Krikbuzz-Live-Phase10-Screenshots.zip` visual evidence) from explicit allowlists, blocking `.env`, secrets, build outputs, `.git`, and prior archives. |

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

## Cricket Simulation & Match APIs

- **Teams & format:** Fictional T20 (`20` overs / `120` legal balls or `10` wickets per innings) between **Deccan Comets** (`dc-01..dc-11`) and **Coastal Strikers** (`cs-01..cs-11`), with 5 designated bowlers per side (positions 7–11, max 4 overs each, no consecutive overs).
- **Outcomes:** `dot`, `1`, `2`, `3`, `4`, `6`, `bowled`, `wide` (`+1` extra, illegal), `no_ball` (`+1` extra, illegal, sets free hit). Subsequent illegals preserve free hit; `bowled` is disallowed on a free hit. Extras count toward team/over totals only, never batter runs.
- **Rollover & restart:** Completed innings or matches keep their terminal score until the next scheduled tick (no extra pause), then transition to innings 2 (`target = innings1 + 1`) or `cycle + 1` (rotating teams) without ever resetting `seq`. On restart after downtime, the scheduler delivers **one** overdue ball immediately and schedules forward (`now + 2500ms`) with no catch-up burst.
- **Why row locking prevents duplicate balls:** Every tick acquires one PostgreSQL client, opens a transaction, executes `SELECT ... FROM matches WHERE id = 'demo' FOR UPDATE`, re-checks `next_ball_at`, assigns `last_seq + 1` (never a global `SERIAL` sequence), inserts the delivery, updates `innings` and `matches`, and commits. Concurrent ticks serialize on the row lock and the second exits with `not_due` — zero gaps, zero duplicate sequence numbers.

Example match summary (`GET /api/matches`):

```json
{
  "matches": [
    {
      "id": "demo",
      "title": "Deccan Comets vs Coastal Strikers",
      "cycle": 1,
      "innings": 1,
      "lastSeq": 14,
      "homeTeam": "Deccan Comets",
      "awayTeam": "Coastal Strikers",
      "battingTeam": "Deccan Comets",
      "bowlingTeam": "Coastal Strikers",
      "target": null,
      "score": { "runs": 13, "wickets": 0, "legalBalls": 13, "overs": "2.1", "runRate": 6 },
      "freeHit": false,
      "striker": { "id": "dc-02", "name": "Kabir Menon" },
      "nonStriker": { "id": "dc-01", "name": "Aarav Rao" },
      "bowler": { "id": "cs-07", "name": "Omkar Sawant" },
      "inningsComplete": false,
      "matchComplete": false,
      "lastResult": null,
      "nextBallAt": "2026-12-21T09:15:49.093Z",
      "updatedAt": "2026-12-21T09:15:46.606Z"
    }
  ]
}
```

Example ball history (`GET /api/matches/demo/balls?since=11`):

```json
{
  "balls": [
    {
      "type": "ball",
      "matchId": "demo",
      "seq": 12,
      "cycle": 1,
      "innings": 1,
      "over": 2,
      "kind": "no_ball",
      "batRuns": 0,
      "extras": 1,
      "isLegal": false,
      "isWicket": false,
      "freeHit": false,
      "strikerId": "dc-01",
      "striker": "Aarav Rao",
      "nonStrikerId": "dc-02",
      "nonStriker": "Kabir Menon",
      "bowlerId": "cs-08",
      "bowler": "Manav Gill",
      "dismissedId": null,
      "dismissed": null,
      "score": { "runs": 12, "wickets": 0, "legalBalls": 11, "overs": "1.5", "runRate": 6.55 },
      "occurredAt": "2026-12-21T09:15:41.591Z",
      "commentary": null
    }
  ]
}
```

Admin simulate control (`POST /api/matches/demo/simulate`, Bearer admin required):

```bash
curl -X POST http://127.0.0.1:3100/api/matches/demo/simulate \
  -H "Authorization: Bearer <admin-token>"
# 200 {"matchId":"demo","status":"running","alreadyRunning":true}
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

## Real-Time WebSocket Stream (`GET /ws`)

```text
ws://127.0.0.1:3100/ws?matchId=demo&since=42
```

- **Public read-only:** Never put tokens in query strings. Unsolicited client frames close with `1008`.
- **Exact payload equality:** Each frame is one plain JSON `BallEventDto` with `"type": "ball"` and integer `seq`, identical to `GET /api/matches/:id/balls`.
- **Replay then live:** Clients bootstrap from `GET /api/matches`, fetch display history with `since=max(0, lastSeq - 36)`, and subscribe from `lastSeq`. The hub registers the socket as `catching_up` before reading head `H`, replays `since < seq <= H` via brief pool queries, buffers live arrivals, drops duplicates `<= H`, repairs gaps, and switches synchronously to `live`.
- **Non-blocking & isolated:** `onCommitted` enqueues asynchronously; slow consumers exceeding `WS_MAX_BUFFERED_BYTES` or `WS_MAX_QUEUE_LENGTH` are disconnected with `1013` retryable close without stalling the simulator or other readers.
- **Origin policy:** Supplied `Origin` headers are checked against same-host and `WS_ALLOWED_ORIGINS`; originless CLI/test clients are permitted.
- **Non-upgrade requests:** Plain HTTP `GET /ws` returns JSON `404` so smoke checks and API error handling remain strict.

## Over Predictions & Scoring Rules

- **Eligibility window (server-authoritative, never client clock):**
  - Before any ball in an innings: over `1` is open.
  - During over `N`: over `N + 1` is open (kept open after the 6th legal ball until over `N + 1`'s first delivery).
  - First delivery of an over locks it immediately — even a `wide` or `no_ball`. When `legalBalls % 6 === 0`, the server checks the highest persisted `over_no` in `balls` for `(cycle, innings)`.
  - During over `20` or after an early end of innings `1`: innings `2` over `1` opens immediately.
  - During over `20` of innings `2` or after match completion: closed (`nextPredictable: null`) until the next cycle begins.
- **Scoring (`bat_runs + extras` summed per over):**
  - Buckets: `0–5` (index `0`), `6–10` (index `1`), `11+` (index `2`).
  - Index distance `0` → **`+10`**, distance `1` → **`+3`**, distance `2` → **`+0`**.
  - Started partial final overs settle on actual runs; never-started picks in the finished innings are marked `void` without touching valid innings 2 picks.
  - Standings derive from `SUM(points)` over `status = 'settled'` rows per cycle, sorted descending with deterministic `userId` tie order and shared competition ranks (`1, 1, 3`).

## Fan Chat & AI Moderation Configuration (Server-Only)

Configure these variables in your ignored local `.env` or host secret manager (never prefix with `VITE_` and never commit real keys):

- `AI_PROVIDER=groq`
- `AI_MODERATION_MODEL=openai/gpt-oss-20b` (Groq production model supporting `json_schema` strict structured outputs)
- `GROQ_API_KEY=` (leave empty locally when running without live AI; moderation fails closed with HTTP `503 MODERATION_UNAVAILABLE` rather than faking approval)
- `AI_MODERATION_TIMEOUT_MS=4000`
- `AI_MODERATION_MAX_CONCURRENCY=4`
- `CHAT_RATE_LIMIT_MAX=5` and `CHAT_RATE_LIMIT_WINDOW_MS=10000`
- `AI_COMMENTARY_MODEL=openai/gpt-oss-20b`, `AI_COMMENTARY_TIMEOUT_MS=5000`, `AI_COMMENTARY_CACHE_VARIANTS=3`
- `AI_ASK_MODEL=openai/gpt-oss-20b`, `AI_ASK_TIMEOUT_MS=5000`
- `ASK_RATE_LIMIT_MAX=10` and `ASK_RATE_LIMIT_WINDOW_MS=60000`

When `GROQ_API_KEY` is configured, verify live moderation and Phase 07 AI integrations with:

```bash
npm run build
npm run test:ai-smoke
node scripts/moderation-seven.mjs --live
node scripts/phase07-ai-smoke.mjs --live
```

*Scaling note:* Single-instance rolling rate limits live in process memory. Before running multiple gateway instances, move the rolling limiter to atomic shared storage (e.g., Redis sorted sets / Lua script) alongside Redis Pub/Sub fan-out.

## Environment Variables

See `.env.example` for the full list of names (`NODE_ENV`, `HOST`, `PORT`, `LOG_LEVEL`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT`, `DATABASE_URL`, `TEST_DATABASE_URL`, `DB_POOL_MAX`, `DB_CONNECT_TIMEOUT_MS`, `READY_TIMEOUT_MS`, `SESSION_TTL_SECONDS`, `AUTH_SIGNUP_RATE_LIMIT_MAX`, `AUTH_LOGIN_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MS`, `WS_ALLOWED_ORIGINS`, `WS_MAX_BUFFERED_BYTES`, `WS_MAX_QUEUE_LENGTH`, `WS_HEARTBEAT_INTERVAL_MS`, `WS_REPAIR_INTERVAL_MS`, `WS_MAX_PAYLOAD_BYTES`, `VITE_DEV_PORT`, `API_PORT`). Never prefix database or secret variables with `VITE_`.

## Verification Evidence Summary (`docs/evidence/`)

Detailed raw logs and command transcripts across all milestones live in [docs/evidence/](docs/evidence/phase-01.md) (`phase-01.md` through `phase-10.md`). Local and live production evidence are deliberately separated:

### 1. Local Automated, Browser & Load Evidence

Measured against local production builds (`npm run build`) and isolated local PostgreSQL 17 schemas (`krikbuzz_test`):

- **Typecheck & Lint:** `npm run typecheck` (`0`) and `npm run lint` (`0` warnings/errors).
- **Unit & Contract Suite (`npm test -- --run`):** `11` files / **`101` passed** (`0` failed, `0` skipped), covering cricket rules, auth validation & security headers, SW exclusions, IndexedDB backoff/stale-write guards (`fake-indexeddb`), UI helpers, commentary provenance, and Ask intent grounding.
- **PostgreSQL Integration Suite (`npm run test:integration`):** `8` files / **`32` passed** (`0` failed, `0` skipped) in isolated schemas covering Argon2id auth/sessions, atomic tick locking, prediction settlement concurrency (`20` parallel submissions -> `1` row), chat moderation/cursors, WS replay/isolation, startup DB recovery, and SQL-verified Ask snapshots.
- **Local `50 × 30` WebSocket Load Probe (`npm run test:ws-load -- --clients 50 --balls 30`):** `1,500 / 1,500` deliveries (`0` missing, `0` duplicates, `0` out-of-order, `0` REST mismatches), local loopback latency `min=8ms avg=27ms p50=21ms p95=71ms max=85ms`, `10` reconnects clean (`seq 27..32`), plus `5s` AI commentary delay + `1.2s` moderation delay isolation (`50/50` delivered, `ballMaxLatencyMs=85ms`). *Note: loopback latencies do not certify remote network latency.*
- **Playwright Offline PWA Smoke (`npm run test:pwa`, two consecutive runs):** Passed Scenarios A–F including 1 initial navigation (no `clientsClaim` reload), offline cached shell reload, `131` and `132` contiguous replayed balls after disconnect across innings (`1` WebSocket, `120` UI bound, `36` IDB bound), `0` `/api` or `/ws` URLs in Cache Storage, repeat transitions, and offline empty state.
- **Playwright Multi-Viewport UI Smoke (`npm run test:ui`):** Passed all `8` viewports (`320×640` through `1440×900`) with zero horizontal overflow, verified `--kb-header-height` sticky header clearance for all 5 mobile bottom nav links across `320px–768px`, keyboard navigation, password toggle, podium settlement, and `prefers-reduced-motion`.
- **Live Groq Adapter Verification (Phase 06–07, opt-in):** Verified `openai/gpt-oss-20b` JSON-schema moderation (`test:ai-smoke`, `moderation-seven.mjs --live` `7/7`), commentary (`3/3`), and Ask intent classification (`3/3`).

### 2. Live Production Checks (`https://krikbuzz-live-production-1c822e07.up.railway.app`)

- **Automated Railway Probes (21 Dec 2026, pre-rate-limit-mitigation PR #2; [phase-08.md](docs/evidence/phase-08.md)):**
  - Verified HTTP `200` on `/`, `/api/health`, `/api/ready`, `/api/matches`, `/api/matches/demo/balls`, `/api/matches/demo/leaderboard`, `/api/matches/demo/commentary`, and `30/30` complete commentary lines (`11` fresh, `19` reused).
  - Read-only 50-client Python WebSocket probe (`seq 42..71`): `1,500 / 1,500` receipts (`0` missing/duplicate/out-of-order, REST match verified), generation gap `<= 2.506s`, remote median `188ms`, `p95=276ms`, `max=411ms`, reconnect (`since=67` -> `68..77`) in order.
  - Observed `503 ASK_UNAVAILABLE` during Groq `429` bursts on 21 Dec before later succeeding (`Aarav Rao` at `63` runs through ball `90`), prompting PR #2 (`fix/ai-rate-limit`).
- **Manual Production Verification Reported by Atharva:**
  - Confirmed live score updates streaming continuously on the deployed Railway site.
  - Confirmed **Ask the match** `"Who is top scorer?"` returning grounded match stats.
  - Confirmed over prediction settlement awarding and displaying **`3` points** (adjacent bucket).
  - Confirmed fan chat posting and displaying moderated messages.
  - Confirmed cached offline scorecard rendering after page reload while offline.
  - Confirmed live ball updates resuming automatically after network reconnection.

## Honest AI Usage Log

| Tool | How It Assisted | Human & Automated Verification Applied |
| --- | --- | --- |
| **Antigravity** | System architecture planning, TypeScript/React/Fastify implementation across Phases 01–10.1, SQL schema & invariant design, unit/integration/Playwright test authoring, PWA offline queue & replay race debugging, and final submission docs (`ARCHITECTURE.md`, `README.md`, evidence consolidation). | Every change was validated via strict `tsc --noEmit`, `eslint .`, `101` Vitest unit/contract tests, `32` isolated PostgreSQL 17 integration tests comparing against independent SQL queries, Chromium Playwright offline/UI tests across `320px–1440px`, `50`-client WS load probes, and secret scans. |
| **ChatGPT** | Supplementary product review, Railway troubleshooting diagnostics, and copy/UI polish ideation. | Cross-checked all suggestions against actual source code, migrations, HTTP/WS contracts, and local/production logs before adopting; verified behavior manually in the deployed app and automated test suites. |

## Deployment & Walkthrough

- Architecture diagram, PostgreSQL data model, replay/settlement flows & security guarantees: [ARCHITECTURE.md](ARCHITECTURE.md).
- Production rehearsal runbook, environment variable names, TLS/WSS routing, backup/rollback, AI quota controls, and 100,000-fan scale-out architecture: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- Timed 20-minute competition walkthrough script: [docs/walkthrough.md](docs/walkthrough.md).
- Verification evidence by phase: `docs/evidence/phase-01.md` through `docs/evidence/phase-10.md`.

## Troubleshooting

- **Docker Engine unreachable on Windows:** Open Docker Desktop and wait until the Linux engine starts (`docker info` succeeds and `\\.\pipe\docker_engine` exists) before running `docker compose up -d`.
- **`TEST_DATABASE_URL` rejected:** Integration tests never fall back to `DATABASE_URL`, require a loopback host (`127.0.0.1`, `localhost`, `::1`), and require the database name to include `test`.
- **Port already in use:** Set `PORT` / `API_PORT` / `VITE_DEV_PORT` in your local `.env`.
- **Managed PostgreSQL TLS (later deployment):** Enable verified TLS in `DATABASE_URL` (`?sslmode=require` or host-recommended SSL settings) when connecting to remote managed databases.
