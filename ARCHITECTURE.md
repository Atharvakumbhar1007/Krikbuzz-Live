# Krikbuzz Live — System Architecture

India AI Open 2026 — Full Stack Developer Build  
Live Deployment: https://krikbuzz-live-production-1c822e07.up.railway.app

Krikbuzz Live is an AI-powered real-time cricket match centre and installable Progressive Web App (PWA) running as a **single long-running Node.js 24 LTS process** backed by **PostgreSQL 17** and **Groq** (`openai/gpt-oss-20b`). A deterministic, PostgreSQL-locked background simulator produces a live T20 delivery every `2.5s`, while fan chat moderation, per-ball commentary, and database-grounded match Q&A (`Ask the match`) run safely alongside it without ever blocking ball delivery or inventing match statistics.

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
  subgraph Client["Browser / Installable PWA (React 19 + Vite 8)"]
    UI["App Shell & MatchCentre UI"]
    Feed["useMatchFeed + matchStore<br/>(contiguous cursor + bounded 120-ball view)"]
    IDB["scorecardStorage Queue<br/>(IndexedDB: krikbuzz-offline-db)"]
    SW["Workbox Service Worker<br/>(static shell only; /api & /ws excluded)"]
    UI --> Feed
    Feed --> IDB
    UI --> SW
  end

  subgraph Server["Single Node.js 24 Process (Fastify 5 + ws)"]
    Static["@fastify/static (dist/client SPA)"]
    REST["REST API (/api/*)"]
    Hub["RealtimeHub (/ws?matchId=demo&since=N)"]
    Sched["MatchScheduler (2.5s cadence)"]
    CommW["CommentaryWorker (3s fresh pace)"]
    AIAdapt["Groq Adapters<br/>(Moderation, Commentary, Ask Intent)"]
  end

  subgraph PG["PostgreSQL 17 (Migrations 001–006)"]
    Tables["users, sessions, players, matches,<br/>innings, balls, predictions, chat_messages,<br/>commentary, commentary_variant_cache"]
  end

  Groq["Groq API (openai/gpt-oss-20b)<br/>Server-only GROQ_API_KEY"]

  Client -- "HTTPS /api/* (JSON)" --> REST
  Client -- "WSS /ws (raw JSON frames)" --> Hub
  REST --> PG
  Sched -- "SELECT ... FOR UPDATE tx" --> PG
  Sched -- "onCommitted async enqueue" --> Hub
  Sched -- "wake()" --> CommW
  CommW -- "FOR UPDATE SKIP LOCKED<br/>(DB released before HTTP)" --> PG
  CommW -- "enqueueCommentary" --> Hub
  REST --> AIAdapt
  CommW --> AIAdapt
  AIAdapt -- "HTTPS JSON Schema (server-only)" --> Groq
```

---

## 2. Runtime Components

### 2.1 Frontend & PWA (`client/`)

| Layer | Key Modules | Responsibility |
| --- | --- | --- |
| App Shell & Header | `client/src/App.tsx`, `client/src/main.tsx`, `client/src/healthClient.ts` | Single mounted tree keeping WebSocket & in-memory auth session alive across `Live Match`, `Account`, and `Diagnostics` tabs; publishes sticky `<header>` height via `ResizeObserver` to `--kb-header-height` for dynamic `scroll-padding-top` clearance. |
| Design System & UI | `client/src/styles/{tokens,globals,motion}.css`, `client/src/components/ui/*` | Midnight stadium navy palette (`#080F1C`–`#17263B`), system/tabular typography (zero external font fetches), reusable `Button`, `StatusBadge`, `Avatar`, `Skeleton`, `EmptyState`, and inline SVG `Icon`. Live-only animations (`<= 380ms`) honor `prefers-reduced-motion`. |
| Match Feed & State Machine | `client/src/features/match/{MatchCentre.tsx,matchStore.ts,useMatchFeed.ts,teamIdentity.ts,TeamEmblem.tsx,matchViewHelpers.ts}` | Synchronous `stateRef.current` cursor updates (`lastContiguousSeq`), bounded `120`-ball memory (`RECENT_DISPLAY_WINDOW = 36` on bootstrap), deferred ahead-snapshot guard (`pendingAheadSnapshot`), chasing RRR/remaining-balls display, loaded-window filters (`All \| Boundaries \| Wickets`), and progress-aware `8000ms` sync watchdog. |
| Interactive Features | `client/src/features/{ask,auth,chat,commentary,predictions}/` | Grounded `AskPanel` (6 exact shortcuts + 4-turn in-memory history), `AuthPanel` (in-memory token only, password visibility toggle, `ArrowLeft`/`ArrowRight` tabs), `ChatPanel` (smart scroll preservation + unread jump button + IME `isComposing` guard), `PredictionsPanel` (`0-5`, `6-10`, `11+`), `LeaderboardPanel` (Top-3 podium), `useCommentary` (`fresh` vs `cache_reused` provenance). |
| Offline Storage (`IndexedDB`) | `client/src/features/offline/{scorecardStorage.ts,offlineTypes.ts,OfflineBanner.tsx}` | `krikbuzz-offline-db` (`scorecards` store, `schemaVersion: 1`, `MAX_OFFLINE_RECENT_BALLS = 36`). Strict Zod validation on read/write, generation tracking separating `latestSubmittedByMatch` from `latestPersistedByMatch`, `[500, 1000, 2000]` ms exponential backoff (max 3 transient retries, single `500ms` persistent-block check), quota compaction fallback, and **zero** credentials/emails/tokens stored. |
| Service Worker Lifecycle | `vite.config.ts`, `client/src/features/pwa/{registerPwa.ts,useInstallPrompt.ts,InstallAppButton.tsx,UpdateAvailable.tsx}` | Workbox `generateSW` (`registerType: 'prompt'`, `clientsClaim: true`, `skipWaiting: false`, `cleanupOutdatedCaches: true`, `runtimeCaching: []`, `navigateFallbackDenylist: [/^\/api(?:\/|$)/, /^\/ws(?:\/|$)/, /\/[^/?]+\.[^/]+$/]`). Never auto-reloads on first SW claim; reloads strictly once after user accepts update via `<UpdateAvailable />`. |

### 2.2 Backend (`server/` & `shared/`)

| Module | Files | Responsibility |
| --- | --- | --- |
| App Assembly & Security Headers | `server/app.ts`, `server/main.ts`, `server/config.ts`, `scripts/start.mjs` | Validates strict config (`loadConfig`), attaches Fastify static serving + all route plugins, sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `no-store` on `/api/auth/*`, `no-cache` on `/`, `/index.html`, `/sw.js`, `/manifest.webmanifest`, `immutable` on `/assets/*`, JSON `404` on `/api/*` and `/ws`, and `trustProxy: false` for IP rate limiting. |
| Cricket Engine (Pure) | `shared/cricket.ts`, `shared/contracts.ts`, `server/cricket/{engine,rng,teams}.ts` | T20 rules (`20` overs / `120` legal balls or `10` wickets per innings), `9` ball kinds (`dot`, `1`, `2`, `3`, `4`, `6`, `bowled`, `wide`, `no_ball`), free-hit tracking, bowler rotation, deterministic `foldBalls`, and shared Zod DTO schemas. |
| Auth & Sessions | `server/auth/{routes,service,guards,password,session,rateLimit}.ts` | `@node-rs/argon2` (`19456 KiB`, `2` iterations, `1` parallelism) with dummy-hash login parity; 256-bit base64url bearer tokens stored strictly as 32-byte SHA-256 digests; `24h` TTL (`SESSION_TTL_SECONDS=86400`); DB role lookup (`fan` / `admin`) on every protected request. |
| Match Engine & Scheduler | `server/matches/{scheduler,service,routes,errors}.ts` | Continuous `2500ms` background tick (starts regardless of PostgreSQL readiness and retries with `500ms`–`5000ms` backoff). Keyset-paginated ball streaming (`parseSinceCursor`) up to high-water mark `H`. |
| Realtime WebSocket Hub | `server/realtime/{hub,protocol}.ts` | Raw `ws` server (`perMessageDeflate: false`) on `/ws`. Enforces origin allowlist (permitting originless clients), caps frames (`1024B`), rejects client messages (`1008`), disconnects slow clients (`1013`), sends `25s` pings, and repairs missed callbacks (`2000ms`). |
| Predictions & Leaderboard | `server/predictions/{routes,service,rules}.ts` | Validates prediction windows under `matches` `FOR UPDATE` locks (`409`: `STALE_CYCLE`, `OVER_LOCKED`, `PREDICTIONS_CLOSED`, `INVALID_WINDOW`, `DUPLICATE_PREDICTION`), settles/voids atomically on over/innings completion, and serves competition-ranked cycle standings. |
| Fan Chat & Moderation | `server/chat/{routes,service,limiter}.ts`, `server/ai/{moderationService,groqModeration,deterministicFilter}.ts` | Per-user `5 / 10s` rolling limiter (`429`), narrow deterministic abuse filter + Groq `openai/gpt-oss-20b` strict JSON schema moderation (`422` blocked, fail-closed `503` unavailable), persisted before WS broadcast. |
| AI Commentary & Ask | `server/commentary/{worker,provider,validator,routes}.ts`, `server/ask/{routes,service,groqIntent,intents}.ts` | Background `FOR UPDATE SKIP LOCKED` commentary worker + `commentary_variant_cache` (`max 3` variants/fact key) + strict single-sentence validator; SQL-grounded `Ask` handler with 6 exact UI shortcut bypasses, injection filter, Groq intent classification, and `REPEATABLE READ READ ONLY` snapshot queries. |

---

## 3. PostgreSQL Data Model & Relationships (`migrations/001`–`006`)

```mermaid
erDiagram
  users ||--o{ sessions : "has (CASCADE)"
  users ||--o{ predictions : "places (CASCADE)"
  users ||--o{ chat_messages : "sends (CASCADE)"
  matches ||--o{ innings : "tracks (CASCADE)"
  matches ||--o{ predictions : "scopes (CASCADE)"
  matches ||--o{ chat_messages : "scopes (CASCADE)"
  innings ||--o{ balls : "contains (CASCADE)"
  players ||--o{ balls : "striker/non_striker/bowler/dismissed"
  balls ||--o| commentary : "queued for (CASCADE)"

  users {
    uuid id PK
    text email UK
    text display_name
    text password_hash
    text role
    timestamptz created_at
  }
  sessions {
    bytea token_hash PK
    uuid user_id FK
    timestamptz created_at
    timestamptz expires_at
    timestamptz revoked_at
  }
  matches {
    text id PK
    text title
    text home_team
    text away_team
    integer cycle
    smallint innings
    bigint last_seq
    jsonb current_state
    timestamptz next_ball_at
  }
  innings {
    text match_id PK,FK
    integer cycle PK
    smallint innings PK
    text batting_team
    text bowling_team
    integer target
    integer runs
    smallint wickets
    smallint legal_balls
    text result
    text winner_team
  }
  players {
    text id PK
    text team
    text name
    smallint batting_position
    boolean is_bowler
  }
  balls {
    text match_id PK,FK
    bigint seq PK
    integer cycle
    smallint innings
    smallint over_no
    smallint legal_index_before
    text striker_id FK
    text non_striker_id FK
    text bowler_id FK
    text kind
    smallint bat_runs
    smallint extras
    boolean is_legal
    boolean is_wicket
    boolean free_hit
    text dismissed_id FK
    jsonb score_after
    timestamptz occurred_at
  }
  predictions {
    uuid id PK
    text match_id FK
    uuid user_id FK
    integer cycle
    smallint innings
    smallint over_no
    text bucket
    text status
    integer actual_runs
    text actual_bucket
    smallint points
  }
  chat_messages {
    bigserial id PK
    text match_id FK
    uuid user_id FK
    integer cycle
    text text
    timestamptz created_at
  }
  commentary {
    text match_id PK,FK
    bigint seq PK,FK
    text status
    integer attempts
    integer max_attempts
    timestamptz next_retry_at
    timestamptz lease_expires_at
    text line
    text provider
    text model
    text prompt_version
    text provenance
  }
  commentary_variant_cache {
    text fact_key PK
    smallint variant_index PK
    text line
    text provider
    text model
    text prompt_version
  }
```

### Schema Invariants Enforced at Database Level

- **Strict state coherence:**
  - `users`: enforces lowercase trimmed `email` (`UNIQUE`), valid roles (`'fan' | 'admin'`).
  - `sessions`: `octet_length(token_hash) = 32`, `expires_at > created_at`.
  - `balls`: composite FK `(match_id, cycle, innings) -> innings`, `striker_id <> non_striker_id`, `balls_no_bowled_on_free_hit_chk`, and `balls_outcome_consistency_chk` across all 9 `kind` variants.
  - `predictions`: `UNIQUE (match_id, cycle, innings, over_no, user_id)` and `predictions_state_coherence_chk` locking valid tuples for `pending`, `settled` (`actual_runs`, `actual_bucket`, `points IN (0, 3, 10)`), and `void`.
  - `chat_messages`: `char_length(text) BETWEEN 1 AND 500 AND text = btrim(text)`; uses independent `bigserial id` decoupled from `balls.seq`.
  - `commentary`: `commentary_state_coherence_chk` enforcing non-null `line`/`provider`/`model`/`prompt_version`/`provenance` and cleared lease strictly on `'completed'`, plus partial index `commentary_due_jobs_idx` (`WHERE status IN ('pending', 'processing')`).
  - `schema_migrations`: checksummed forward-only ledger populated by `server/db/migrate.ts`.

---

## 4. Real-Time Delivery, Offline Persistence & Reconnect Replay Flow

### 4.1 Tick Execution & Fan-Out

1. `MatchScheduler` triggers `matchService.runTick()` every `2500ms` (or runs **one** immediate overdue delivery on restart without emitting a catch-up burst).
2. `runTick` opens one `pg.PoolClient` transaction, executes `SELECT ... FROM matches WHERE id = 'demo' FOR UPDATE`, verifies `now() >= next_ball_at`, and exits early (`not_due`) if concurrent work already advanced it.
3. `applyDelivery` transitions batting/bowling state cleanly; `runTick` assigns `seq = last_seq + 1`, inserts into `balls`, updates `innings` and `matches`, settles/voids eligible `predictions` inside the same transaction, inserts a `'pending'` `commentary` row, and `COMMIT`s.
4. Post-commit hooks run asynchronously: `RealtimeHub` serializes JSON once and broadcasts `ball` + `match_summary` (plus `leaderboard` if predictions settled), while `CommentaryWorker.wake()` schedules async commentary work.

### 4.2 Ordered Replay & Long-Disconnection Recovery

1. **Client State & Persistence:** `useMatchFeed` holds `stateRef.current` synchronously updated before React `setState`, maintaining UI history bounded to `120` balls (`O(1)` contiguous append path) while queueing public-only snapshots (`<= 36` balls) to IndexedDB via `createScorecardPersistenceQueue` (`1` active write per match, generation-checked against stale overwrites).
2. **Offline Mode:** When `navigator.onLine === false`, REST fetches fail, or WebSocket disconnects without live confirmation, `MatchCentre` switches to `offline` / `Saved offline`, renders cached IndexedDB scorecard timestamps honestly, and disables Ask, Predict, Chat, and Auth submissions.
3. **Reconnect Sync:** Upon returning online, `useMatchFeed` checks authoritative server head via `GET /api/matches`:
   - **Invalid or ahead cursor (`localSeq > serverHead` or cycle/innings incompatible):** resets cleanly from REST snapshot (`RECENT_DISPLAY_WINDOW = 36`) and surfaces truthful `resyncedNotice` (*"Latest match score restored from server"*).
   - **Valid contiguous cursor (`0 <= localSeq <= serverHead`):** opens `/ws?matchId=demo&since=<localSeq>`. `RealtimeHub` registers the socket in `'catching_up'` mode **before** reading `H`, buffers any newly committed live balls during replay, streams `seq` in `(since, H]` via `ReplayPageSize = 200` SQL pages, filters overlapping arrivals `<= H`, repairs any gaps, switches to `'live'`, and sends buffered frames. Client displays a progress-aware sync state (`SYNC_STALL_MS = 8000` resets per applied ball) and flips to `Live` only after catching up, surfacing `"Caught up on N balls"` from actually processed deliveries.

---

## 5. Prediction Settlement Architecture

- **Eligibility Window (`computeNextPredictable` in `server/predictions/rules.ts`):** Derived exclusively from persisted DB state (`matches` + max `balls.over_no`). Open during over `N` for over `N + 1`; any delivery (even `wide` or `no_ball`) starting over `N + 1` immediately locks predictions (`409 OVER_LOCKED`) because `POST /api/matches/:id/predictions` locks the `matches` row `FOR UPDATE`.
- **Scoring Rules:** Sums `bat_runs + extras` per over and maps total to buckets `'0-5'` (index `0`), `'6-10'` (index `1`), `'11+'` (index `2`). Exact distance `0` earns **`+10`**, adjacent distance `1` earns **`+3`**, distance `2` earns **`+0`**.
- **Atomic Innings-End Voiding:** When a partial final over finishes or an innings ends early (`10` wickets or chase reached), started overs settle on actual runs and never-started overs in *only that completed innings* transition to `status = 'void'` — preserving valid cycle innings-2 predictions intact.
- **Public Leaderboard (`GET /api/matches/:id/leaderboard`):** Computes `SUM(points)` dynamically over `status = 'settled'` rows grouped by `user_id` for a cycle, using SQL competition ranking (`1, 1, 3`) and deterministic `user_id` tie-breaking with zero private emails or pending picks exposed.

---

## 6. Security & AI Failure Handling

| Threat / Failure Mode | Architectural Mitigation |
| --- | --- |
| Password & Session Theft | Argon2id password hashing + dummy hash verification on unknown email (`401` parity). Sessions use 256-bit random tokens hashed via SHA-256 in DB (`sessions.token_hash`); React keeps tokens strictly in memory (`localStorage`/`sessionStorage`/`cookies` untouched). |
| Rate-Limit & Proxy Spoofing | Fastify `trustProxy: false` ensures rolling IP limiters (`5/15m` signup, `10/15m` login, `10/60s` Ask) key off direct socket peer IPs. Chat rate limiter (`5/10s`) keys off authenticated `userId` across tabs/tokens. |
| Service Worker Cache Leaks | `vite-plugin-pwa` `runtimeCaching: []` + `navigateFallbackDenylist` strictly forbid caching `/api/*` or `/ws`; server sends `Cache-Control: no-store` on `/api/auth/*` and JSON `404` on unknown `/api/*` & `/ws` routes. |
| Prompt / SQL Injection on Ask | Deterministic `detectInjectionAttempt` filter blocks system-prompt & SQL keywords (`DROP TABLE`, `UNION SELECT`, `IGNORE PREVIOUS...`) before LLM calls; Groq intent classifier returns strict Zod JSON (`ALLOWED_ASK_INTENTS`); `resolveVerifiedPlayer` cross-checks player names against the roster AND question; SQL executes inside `REPEATABLE READ READ ONLY`; TypeScript formats all final numeric answers deterministically. |
| Groq Rate Limits (`429`) & Outage | **No AI call holds a DB connection or blocks ball ticks.** Commentary worker enforces `3000ms` min fresh interval + `60s`/`Retry-After` global cooldown without burning `attempts` on cache misses during cooldown, and falls back cleanly to validated generic lines in `commentary_variant_cache`. Ask routes 6 exact UI shortcuts + `"Who is top scorer?"` straight to SQL without touching Groq. Chat moderation **fails closed** (`HTTP 503 MODERATION_UNAVAILABLE`) so unmoderated abusive messages never enter PostgreSQL or broadcast. |

---

## 7. Deployment, Trade-Offs & Future Scaling

### 7.1 Railway Production Configuration (`railway.json`, `docs/DEPLOYMENT.md`)

- **Build:** `npm run build` (`vite build` -> `dist/client`, `tsc -p tsconfig.server.json` -> `dist-server`).
- **Start:** `node dist-server/server/db/migrate.js && exec npm start` (runs pending SQL migrations idempotently before booting Fastify on `0.0.0.0:$PORT`).
- **Healthcheck:** `GET /api/ready` (`healthcheckTimeout: 120`, `ON_FAILURE` restart policy up to 10 retries).

### 7.2 Intentional Trade-Offs & Scale-Out Plan

1. **Single-Process Simulator & In-Memory Rate Limiters:** Keeping `MatchScheduler`, `RealtimeHub`, and rolling rate limiters in one Node process minimizes operational complexity and works reliably for hundreds of concurrent fans on one always-on instance, **trade-off:** requires running `replicas = 1` until multi-node coordination is added.
2. **Bounded Client Window (`120` DOM / `36` IDB):** Keeps mobile memory and browser storage fast while PostgreSQL retains complete history for ordered WS/REST replay across arbitrarily long disconnects.
3. **Scaling to 100,000+ Concurrent Fans:** Separate into (a) one **fenced writer service** (PostgreSQL advisory lock) running `MatchScheduler` and `CommentaryWorker`, (b) horizontally scaled **stateless WebSocket gateways** (`serializeOnce` per tick, backpressure drops at `262 KB`), (c) **Redis Pub/Sub** for sub-10ms cross-gateway delivery nudges (with PostgreSQL remaining the durable replay log), (d) **Redis atomic rate limiters** replacing per-process maps, and (e) **PostgreSQL read replicas** for REST `/balls`, `/ask`, and `/leaderboard` fan-out.
