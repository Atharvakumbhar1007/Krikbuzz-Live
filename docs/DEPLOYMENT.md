# Krikbuzz Live | Deployment & Operations Runbook

India AI Open 2026 — Production Rehearsal Guide (Phase 08).

> **Note:** No cloud infrastructure has been provisioned or purchased as part of this repository. All public deployment checks remain **pending** until an authorized always-on host is configured.

## 1. Runtime & Process Architecture

A **single long-running Node.js 24 LTS process** serves:

- Compiled React SPA (`dist/client/`) with GET/HEAD fallback to `index.html` (excluding `/api/*`, `/ws`, and asset paths with extensions).
- Fastify REST API (`/api/*`).
- Raw WebSocket upgrade endpoint (`GET /ws?matchId=demo&since=<seq>` via `ws`, `perMessageDeflate: false`).
- Single background match simulator (`server/matches/scheduler.ts`, 2.5s target cadence, PostgreSQL `FOR UPDATE` row lock).
- Single background AI commentary worker (`server/commentary/worker.ts`, `FOR UPDATE SKIP LOCKED`, releases DB connection before network calls).

Because the simulator runs inside this process and must stay active continuously even with zero viewers, **do not deploy on free tiers that sleep after idle periods** (for example, Render Free sleeps after 15 minutes without inbound HTTP traffic). Choose an always-on instance in a region close to your managed PostgreSQL instance.

## 2. Exact Verified Build, Migration & Startup Commands

```bash
# 1. Clean locked install
npm ci --no-audit --no-fund

# 2. Typecheck, lint, unit/contract tests
npm run typecheck
npm run lint
npm test -- --run

# 3. Build client (dist/client) and server (dist-server)
npm run build

# 4. Run pending migrations ONCE before starting traffic (no tsx required)
node dist-server/server/db/migrate.js

# 5. Start the production server (respects hosting provider PORT)
npm start
```

`npm start` executes `node scripts/start.mjs`, which forces `NODE_ENV=production`, checks that `dist/client/index.html` and `dist-server/server/main.js` exist, and imports `dist-server/server/main.js`. When `HOST` is unset in production, Fastify binds `0.0.0.0` on `PORT`.

## 3. Environment Variables (Names Only — Never Commit Values)

Configure these exclusively through your host secret manager or ignored local `.env`. **Never** prefix secrets or DB URLs with `VITE_`.

| Group | Variable Names |
| --- | --- |
| Server | `NODE_ENV`, `HOST` (optional; defaults `0.0.0.0` in prod), `PORT`, `LOG_LEVEL` |
| Database | `DATABASE_URL` (enable verified TLS in prod, e.g. `?sslmode=require`), `DB_POOL_MAX`, `DB_CONNECT_TIMEOUT_MS`, `READY_TIMEOUT_MS` |
| Auth & Sessions | `SESSION_TTL_SECONDS`, `AUTH_SIGNUP_RATE_LIMIT_MAX`, `AUTH_LOGIN_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MS` |
| WebSockets | `WS_ALLOWED_ORIGINS` (comma-separated HTTPS origins), `WS_MAX_BUFFERED_BYTES`, `WS_MAX_QUEUE_LENGTH`, `WS_HEARTBEAT_INTERVAL_MS`, `WS_REPAIR_INTERVAL_MS`, `WS_MAX_PAYLOAD_BYTES` |
| Chat & AI (server-only) | `CHAT_RATE_LIMIT_MAX`, `CHAT_RATE_LIMIT_WINDOW_MS`, `AI_PROVIDER`, `GROQ_API_KEY`, `AI_MODERATION_MODEL`, `AI_MODERATION_TIMEOUT_MS`, `AI_MODERATION_MAX_CONCURRENCY`, `AI_COMMENTARY_MODEL`, `AI_COMMENTARY_TIMEOUT_MS`, `AI_COMMENTARY_CACHE_VARIANTS`, `AI_ASK_MODEL`, `AI_ASK_TIMEOUT_MS`, `ASK_RATE_LIMIT_MAX`, `ASK_RATE_LIMIT_WINDOW_MS` |
| Test / Local Only | `TEST_DATABASE_URL` (separate loopback test DB), `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT`, `VITE_DEV_PORT`, `API_PORT` |

## 4. Migration Order, Persistence, Backup & Rollback

- Migrations `001_foundation.sql` through `006_commentary.sql` are strictly forward-only, numbered, checksummed, and tracked in `schema_migrations`.
- Always apply `node dist-server/server/db/migrate.js` **once** before routing new release traffic. Running it twice is safe (`applied=0`).
- **Backup before release:** Run `pg_dump --format=custom --no-owner --file=krikbuzz-pre-release.dump "$DATABASE_URL"` (or trigger a managed PostgreSQL snapshot).
- **Non-destructive rollback:** Because migrations `001`–`006` are additive, roll back the application image/process to the previous commit without dropping tables or deleting `pgdata`. Restore from a DB snapshot only for unrecoverable data corruption.
- **Restart recovery:** On startup after downtime, the simulator emits **one** overdue delivery immediately and schedules forward (`now + 2500ms`) with zero catch-up burst and no sequence reset. If PostgreSQL becomes reachable after the Node process starts, the scheduler retries with bounded backoff and resumes automatically.

## 5. TLS, WebSocket Routing & Health Checks

- Terminate HTTPS at the host proxy/load balancer and forward `Upgrade: websocket` / `Connection: upgrade` on `/ws` with idle timeouts `>= 60s`.
- Set `WS_ALLOWED_ORIGINS=https://your-host.example` so browser origins are validated while originless test probes remain permitted.
- **Health check (liveness):** `GET /api/health` → must return HTTP `200` `{"status":"ok"}` (independent of PostgreSQL).
- **Readiness check:** `GET /api/ready` → returns HTTP `200` `{"status":"ready"}` or sanitized `503`.
- **Single-writer rule:** Run exactly **one** instance while using the in-process simulator and in-memory rate limiters.

## 6. AI Provider Quota Controls & Degradation

- At 2.5s per ball, the simulator emits `34,560` balls/day (`241,920`/week).
- Commentary uses a **finite generic delivery-only variant cache** (`commentary_variant_cache`, capped by `AI_COMMENTARY_CACHE_VARIANTS`, default `3`) keyed by delivery facts + prompt version. Once cached, repeated outcomes reuse validated model lines (`provenance: 'cache_reused'`) with zero additional LLM calls.
- **Never** make an AI call per viewer.
- If `GROQ_API_KEY` is missing or hits `429`/timeout:
  - Balls, WebSocket replay, predictions, and leaderboards continue uninterrupted.
  - Chat moderation fails closed (`503 MODERATION_UNAVAILABLE`).
  - Ask returns `503 ASK_UNAVAILABLE`.
  - Commentary backs off and retries with `FOR UPDATE SKIP LOCKED`, surfacing honest `pending` / `unavailable` status in the UI.

## 7. Public Verification Checklist (Run Only After Authorized Deploy)

Before running the remote load probe, confirm it creates 2 synthetic fan accounts (`probe-a-*` / `probe-b-*`) and places over predictions on `demo`. Then run:

```bash
curl -i https://YOUR-HOST/api/health
curl -i https://YOUR-HOST/api/ready
npm run test:ws-load -- --url https://YOUR-HOST --clients 50 --balls 30
```

Require `1,500/1,500` receipts, `0` missing/duplicate/out-of-order/REST mismatches, `max < 1000 ms`, generation gaps `<= 3000 ms`, and note any remote clock-offset uncertainty. Verify WSS upgrade, SPA refresh, mobile `360px` viewport, and demo continuity across a controlled restart.

## 8. Scale-Out Plan for 100,000 Concurrent Fans

At 100,000 viewers, a single 500-byte ball payload represents **~50 MB per tick** (~160 Mbps raw egress before TLS/framing/chat/AI). The bottleneck shifts from PostgreSQL writes (1 tick / 2.5s) to socket memory, TLS termination, egress bandwidth, slow clients, and reconnect storms:

1. **Single fenced writer (leader election):** Run a dedicated simulator/settlement writer with a PostgreSQL advisory lock or lease fencing token so exactly one process writes `balls` and `commentary`.
2. **Sharded stateless WebSocket gateways:** Scale out horizontally behind a Layer-4/Layer-7 load balancer (each gateway holding ~5k–10k sockets) using `serializeOnce` per tick.
3. **Shared fan-out bus:** Publish committed ball/chat/leaderboard/commentary events via **Redis Pub/Sub** (or NATS) after DB commit. Treat Pub/Sub strictly as a low-latency nudge — **PostgreSQL remains the durable replay log**.
4. **Durable gap repair:** Each gateway tracks `lastDispatchedSeqByMatch` and queries PostgreSQL keyset pages whenever a Pub/Sub message arrives out of order or is dropped.
5. **Slow-client isolation & reconnect jitter:** Keep bounded per-socket send buffers (`1013` retryable close), cap replay concurrency, and stagger client exponential backoff with jitter to absorb thundering herds after a gateway restart.
6. **Shared rate limits:** Move auth, chat (`5 / 10s` per user), and Ask rolling windows from in-process memory to atomic Redis sorted sets / Lua scripts.
7. **CDN & edge caching:** Serve immutable `dist/client/assets/*` via CDN with long cache headers and keep `/api/matches/:id/balls` immutable pages cacheable where appropriate.
