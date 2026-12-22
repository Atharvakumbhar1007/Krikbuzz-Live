# Krikbuzz Live | Project blueprint

India AI Open 2026 · Full Stack Developer · Build · 21–27 December
Authoritative requirements come from the assigned brief. Decisions below fill gaps and can change when organizer examples arrive. This is a plan. Check PROGRESS.md for evidence.

## 1. What a fan should experience

Open / and see the current demo score without signing in. A sticky score header shows batting team, runs/wickets, legal overs, target, run rate and connection status. A six-legal-ball strip retains extra deliveries. Below it show the opening batters, recent deliveries with commentary, then tabs for Live, Predict, Chat and Ask. Put the leaderboard next to the over prediction. Give each action a plain explanation when locked. Public viewers can watch. Ask for login at the first protected action, preserving context.

Three useful details differentiate the product.

- On reconnect, show “Caught up on 7 balls” and mark missed wickets from replay. Never animate an old wicket as a new one.
- Explain a score change with the actual result, selected bucket and +10, +3 or +0. Show the exact next eligible over.
- Under each answer show the innings, last included sequence and evidence from the scorecard. Distinguish unknown, tied and zero.

Use original visual assets, fictional teams and a visible Simulated live label. At 360px prioritize readable tabular digits, contrast, touch targets, visible focus and no horizontal overflow. Never force-scroll a reader inspecting history. Provide skeleton, no balls yet, retry, reconnecting, stale and unavailable states. Announce meaningful score changes politely, combine replay announcements and respect reduced motion.

## 2. Design and cost

Use one npm project, Node.js 24 LTS, strict TypeScript, React + Vite, CSS modules, Fastify, ws (raw JSON), Zod, pg and numbered SQL migrations. Use Vitest, Fastify inject, real PostgreSQL integration tests, a Node ws probe and Playwright. No ORM, framework-specific socket protocol, separate frontend host, agent framework or vector store needed. Lock compatible versions. One production process serves the compiled SPA, /api and /ws on one port. Vite proxies both in development. Real PostgreSQL runs locally via Compose or a dedicated local database. Keep tests isolated.

Flow for each tick

1. Timer → short PostgreSQL transaction → delivery + match state + prediction settlement + queued commentary work.
2. Commit → publish one serialized ball to local sockets immediately. Chat, standings and commentary use separate message types. No network AI in a tick.
3. Async worker → model → validate → persist → broadcast commentary patch. The web client merges by match and seq.
4. REST reads use persisted state. The browser stores the last contiguous cursor alongside the corresponding score, never separately.

Use one always-on Node instance and nearby managed Postgres. Render Free can sleep after 15 minutes without inbound traffic, so do not promise an unattended demo there. First try available credits or an existing always-on host. Check pricing and ask before spending. Keep AI provider interchangeable. Start with Groq if account quotas fit, otherwise use another approved provider. Check daily tokens as well as requests. At 2.5s per ball the simulator emits 34,560 balls/day, 241,920/week. Never make a model call per viewer. Measure row and index growth daily. Do not silently purge history. See https://render.com/docs/free and https://console.groq.com/docs/rate-limits.

## 3. Repository layout at completion

    PROJECT_CONTEXT.md   PROGRESS.md   README.md   .env.example
    package.json   package-lock.json   tsconfig.json   compose.yaml
    client/   index.html   src/{main,App,features,components,styles,lib}
    server/   app.ts   main.ts   config.ts   db/   auth/   matches/
              cricket/   realtime/   predictions/   chat/   ai/
    shared/   contracts.ts   cricket.ts
    migrations/   scripts/   tests/{unit,integration,contract,e2e,load}
    docs/   deployment.md   walkthrough.md   evidence/

Create files only when they have a purpose. Keep cricket rules pure and independent of SQL, HTTP and timers. Separate app construction from listen/start for tests. Use explicit DTOs and a single transaction client per operation.

## 4. Persistence plan

Use UTC timestamptz, UUIDs for users and opaque ids, text match ids, integer runs and bounded safe numeric JSON cursors. Convert pg bigint strings deliberately. All child rows reference parents. Use checks for role, bucket, valid ball kinds, non-negative counts and wickets 0–10. Index references used for lookups. Numbered migrations and a migration ledger must survive restarts.

| Relation | Essential columns and constraints |
|---|---|
| users | id PK, normalized email UNIQUE, display_name, password_hash, role fan or admin default fan, created_at |
| sessions | token_hash PK, user_id FK, expires_at, revoked_at. Index expiry and user |
| matches | id PK, title, cycle, last_seq, innings, current_state JSONB, next_ball_at, updated_at. The demo row is the write lock |
| innings | PK (match_id,cycle,innings), batting_team, target, runs, wickets, legal_balls, ended_at |
| players | id PK, team, name, batting_position, unique team and position |
| balls | PK (match_id,seq), cycle, innings, over_no, legal_index_before, striker_id, non_striker_id, bowler_id, kind, bat_runs, extras, is_legal, is_wicket, dismissed_id, score_after JSONB, occurred_at. Index (match_id,cycle,innings,over_no,seq) |
| predictions | UNIQUE (match_id,cycle,innings,over_no,user_id), bucket, actual_bucket, points nullable, created_at, settled_at. Index by user |
| chat_messages | id PK, match_id, user_id, text, created_at. Index (match_id,created_at,id) |
| commentary | PK and FK (match_id,seq), status, attempts, retry_at, line, model, source. Index pending jobs |
| optional summaries | PK (match_id,cycle,innings), three validated highlights and source sequences |

Derive standings from settled predictions with SUM grouped by user. Start with current cycle totals and stable ties by user id. Snapshot completed cycles in history. Derive batting totals by striker from bat_runs, never credit extras. Rebuild current_state by folding balls in tests. Avoid competing writable score totals. Update denormalized views in the same transaction. No raw tokens, passwords, questions or private emails in broadcast messages or logs.

## 5. Contract and conventions

Keep the following paths literal. Only the bodies and shapes in the assignment are fixed. Additional fields below are proposed. Use JSON, 200 for normal reads/login, 201 for creates, 400 malformed, 401 missing or invalid credentials, 403 wrong role, 404 unknown match, 409 duplicate or locked, 422 abuse, 429 rate limit, 503 unavailable dependency. Keep error bodies consistent with code and message. Never let an SPA fallback mask API errors.

| Interface | Behavior |
|---|---|
| GET /api/health | 200 exactly {"status":"ok"} |
| POST /api/auth/signup | {email,password,name} → {token,user}. Only fans. Reject role injection |
| POST /api/auth/login | {email,password} → {token,user}. Generic failure. Public user has id,email,name,role only |
| GET /api/matches | Public. Proposed {matches:[{id,title,cycle,innings,lastSeq,score,...}]} including demo and consistent snapshot cursor |
| GET /api/matches/:id/balls?since=42 | Public {balls:[...]}. Strictly greater than 42, ascending, no silent limit. Default 0. Stream large arrays in internal pages to a fixed high-water mark |
| GET /ws?matchId=demo&since=42 | WebSocket upgrade, public read only. Replay then live. No JWT in URL |
| POST /api/matches/:id/predictions | Bearer. {innings,over,bucket} where bucket is "0-5", "6-10" or "11+". Return saved choice |
| GET /api/matches/:id/leaderboard | Public {leaderboard:[{rank,userId,name,points}]} |
| POST /api/matches/:id/chat | Bearer. {text}. Moderate before persistence and broadcast. Return accepted message |
| POST /api/matches/:id/ask | {question} → {"answer":"..."}. Permit public read-only questions with request limits unless organizer requires auth |
| POST /api/matches/:id/simulate | Bearer admin only. Ensure simulator running idempotently. Never spawn duplicate timers or reset history |

Optional GET chat history by cursor, GET own predictions, GET scorecard, GET commentary updates and POST logout. Never require optional fields for the official requests. Reject negative, fractional, nonnumeric and unsafe cursors. For future cursors return a clearly documented resync error. Use server-side sessions with cryptographically random 32-byte tokens, store SHA-256 digests only, expiry and revocation. Check current role from DB on every protected operation. Hash passwords with Argon2id. Keep browser token in memory. Rate-limit auth and AI requests. Provision admins out of band only. Enforce HTTPS/WSS, origin allowlist for browser clients, permit originless public test clients, cap payloads and reject unsolicited socket writes. Review https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html.

Example ball message, also the REST ball representation

    {"type":"ball","matchId":"demo","seq":315,"cycle":2,"innings":1,"over":3,"kind":"wide","batRuns":0,"extras":1,"isLegal":false,"isWicket":false,"striker":"A Rao","bowler":"V Shah","score":{"runs":24,"wickets":1,"legalBalls":14,"overs":"2.2","runRate":10.29},"commentary":null}

Add occurredAt and stable player ids. Commentary patches carry type commentary, ballSeq and line. Other event types chat and leaderboard never move the ball cursor. Re-fetch chat, leaderboard and recent commentary after reconnect.

## 6. Cricket and predictions

Proposed format is two 20-over innings with 11 players per side. End on 120 legal balls, ten wickets or a successful chase. A tie ends the match. Increment cycle and reset cricket state on the next tick, never reset seq. Simulate a documented subset of legal outcomes, dot, 1, 2, 3, 4, 6, bowled, single wide and single no-ball. Wides and no-balls add one extra and consume no legal ball. Track free hit after a no-ball through further illegal balls and exclude bowled on free hits. Rotate strike on odd bat runs and after six legal deliveries. Replace a dismissed batter before swapping at over end. Select a different bowler at over changes. Exclude unsupported dismissal combinations from generation.

Overs display is floor(legalBalls/6) followed by a dot and the remainder. Run rate is 6 × runs / legalBalls, rounded only for display, zero before a legal ball. Example 1, wide, 4, no-ball, 0, 2, wicket, 0 gives 9/1 after 1.0, rate 9.00. All eight events have distinct seq.

Use a due-time check with a row lock on demo, a 2.5s target and non-overlapping ticks. Allocate last_seq + 1 in the transaction. Persist PRNG state or use seeded fixtures for deterministic tests. Start automatically after migrations, even with zero sockets. On restart resume the last state immediately if overdue. Record actual gaps, late ticks and failures. Never fabricate deliveries during downtime.

Prediction over numbers are one-based. Expose nextPredictable alongside the snapshot. During over 3 fans predict over 4. Between overs accept the upcoming unstarted over until its first delivery, even if that delivery is a wide. Open over 1 of the next innings as early as practical. Resolve current cycle on the server and allow an optional expectedCycle to reject stale UI writes. Predictions and ticks lock the same match row and check the first delivery inside that lock. One unique constraint is the last line of defense. Sum bat runs plus extras. Bucket indexes 0,1,2 yield 10 points for distance 0, 3 for distance 1 and 0 otherwise. Settle once with a conditional update on unset points. Publish standings after commit. Proposed rule for innings ending mid-over is to score a started final over on actual runs and void never-started overs. Confirm if the portal specifies other conventions.

## 7. Replay and latency

Register each socket as catching up BEFORE reading committed head H. Buffer broadcasts for that socket. Read since < seq ≤ H in order via indexed keyset pages. Discard duplicate buffered ids ≤ H, drain the rest in order and switch to live synchronously with no await between final drain and mode change. An ordered dispatcher compares its own cursor to the committed head periodically and fills missed post-commit publications from SQL. Do not let a new live ball bypass a missing seq. If the queue or ws.bufferedAmount exceeds budget, disconnect that slow consumer with retry guidance. Use heartbeat and cleanup. Never block other viewers on one socket.

Client boot reads a snapshot and its cursor atomically, then subscribes from that cursor. A fresh scoreboard already includes the earlier deliveries. Fetch recent history separately for the feed without scoring it twice. Ignore duplicates, advance only for contiguous seq and reopen from the last contiguous value on a gap. Use exponential backoff with jitter and an upper bound. No fabricated score when offline.

Probe 50 simultaneous raw sockets on the deployed URL for at least 30 live balls after all readers are ready. Compare all sequences with independent REST truth, including missing tails. Measure each arrival against server occurrence time using clock offset estimates with uncertainty, or a synchronized host. Record max as well as p50/p95/p99, zero gaps and duplicates, intervals and client count. A passing average cannot hide one late client. Mark uncertain timings inconclusive. Test reconnect separately after missing deliveries, with a forced tick mid-replay, slow readers and restart. Retain sanitized evidence and commit SHA.

At 100,000 viewers, socket memory, TLS, egress, slow clients and reconnect storms likely dominate one SQL write every 2.5 seconds. A 500-byte ball alone is 50 MB per tick before framing, chat or AI. Serialize once, shard gateways, cap queues and stagger retries. Optional G1 uses one fenced writer, two gateways, Redis Pub/Sub after commit, per-match dedupe and SQL gap repair even when the last message is lost. Move rate limits to shared atomic storage. Test killing one gateway and dropping a publication. Redis is not the replay log. Never claim this capacity without measurement.

## 8. AI and chat

Commentary uses an actual model on every uncached supported outcome. For economy, pre-generate and validate one-line variants with the model for the finite simulator delivery types, keyed by all supplied fact fields and prompt version. Use ball-only facts, no player names unless supplied, no unrelated scores or speculation. Select an appropriate line for each seq, store provenance and associate it with that ball. Prefer fresh async generation per ball when quotas allow, with cached model lines for outages. Disclose reuse and check if fresh generation is required. Avoid passing a whole match or chat to the model. Reject unsupported numbers, invented names, wrong outcomes or multi-line responses. Use constrained phrase choices and verify against the event. Persist pending jobs with bounded retries and timeouts. Pending or failed commentary must be visible and counted. Handwritten text must never masquerade as AI output. Verify 100% coverage on the live run.

Ask uses a model to select a strict allowlisted intent and parameters. No model SQL, tools or arbitrary code. Validate intent against the question and match scope. Run parameterized queries in one read snapshot, then construct the final answer in code from returned rows. Support top scorer including ties, current score, target, wickets, run rate, last over and batter runs. Example “Who is top scorer?” sums bat runs grouped by player through snapshot seq and returns all tied leaders. If no batting data or the user asks about tomorrow, weather, other matches or unsupported predictions, refuse plainly. Never use model-generated statistics. Test prompt injection, wrong names, ambiguous questions, ties and unsupported future results.

For chat, validate trimmed length and plain text, check a rolling per-user limit across matches before any paid operation, reserve each attempt synchronously and reject the sixth in 10 seconds with 429 and Retry-After. Use an injectable clock. Apply local abuse checks plus a structured LLM moderation verdict for candidates, including Hindi and Hinglish. Known abuse or model rejection → 422, no insert or broadcast. Timeout or invalid verdict → 503, fail closed. Store accepted messages before broadcast. Render as text. Limit concurrent work independently of balls. Test allowed and abusive examples, burst concurrency and provider errors with fixtures, then record a real provider smoke result separately.

## 9. Delivery and review gates

| Phase | Date | Scope and evidence | Suggested commit |
|---|---|---|---|
| 01 | Dec 21 | Typed app, health, Postgres migration runner, CI and real smoke tests | chore: establish tested match centre foundation |
| 02 | Dec 21 | Auth, sessions, fan/admin, protected simulator control, 401/403 and persistence | feat: enforce fan and admin permissions |
| 03 | Dec 22 | Pure scoring, continuous demo, snapshots, since API, restart and boundary tests | feat: persist sequenced demo deliveries |
| 04 | Dec 23 | Raw sockets, replay barrier, mobile live feed and first deployed 50-reader test | feat: replay missed balls before live updates |
| 05 | Dec 24 | Predictions, lock races, all nine payout pairs, live standings and UI | feat: settle over predictions exactly once |
| 06 | Dec 24 | Chat, rolling limits and AI moderation with real smoke check | feat: moderate and broadcast fan chat |
| 07 | Dec 25 | Commentary, grounded Q&A, coverage and adversarial questions | feat: ground match answers and ball commentary |
| 08 | Dec 26 | Mobile accessibility, all contract tests, deployment rehearsal, docs and load evidence | test: verify deployed match centre and recovery |
| 09 | Dec 26–27 | Only if core passes, offline PWA scorecard, final retest and walkthrough | feat: show a timestamped offline scorecard |

Phase 02 tests admin route middleware with an injected control in tests only. Register the production simulate endpoint when the actual simulator exists in 03. Check provider access and hosting feasibility on day one. Phase 04 preview is for early latency measurements. Complete the mandatory build even if bonuses are dropped. G2 can select three verifiable highlight seqs at innings end and render validated summaries. G1 only after a single instance passes. Push and voice are last. For PWA, cache static shell and public score snapshot only, label stale time, disable writes while offline and replay when online. Test offline reload and recovery. Do not cache tokens or authenticated responses.

Judging coverage totals 100. Auth 10 → 02. Feed 12 → 03. Realtime 20 → 04. Predictions 15 → 05. Chat 10 → 06. AI 18 → 06/07. Engineering 15 → all phases. Bonus up to 30 depends on the evaluator.

## 10. Release and defense

Build via npm ci and npm run build. Apply migrations once before release. Start via npm start listening on the host PORT. Configure DATABASE_URL, trusted origin and server-only model credentials via host secrets. Keep a separate test database. Enable verified DB TLS where required. Check connection pool limits, logs, backups and forward-compatible rollback to the previous image. Test HTTPS, WSS upgrade, SPA refresh, two accounts, interrupted mobile network, model outages, persistence after restart, empty match, public demo and fresh clone setup. Watch simulator gaps, replay duration, socket count, delivery lag, moderation errors, AI coverage, quotas and storage. Avoid destructive rollback. README must include architecture, setup, env names only, curl and WS examples, scoring rules, evidence, known limits, AI use and live link. No published admin password.

Target submission by 27 Dec noon IST to leave time for the walkthrough before the email deadline of 11:59 PM. Confirm time zone and portal cutoff. Proposed 20 minutes: 2 problem, 5 live demo including reconnect, 4 sequencing and scoring, 4 AI evidence and abuse, 3 scale and tradeoffs, 2 questions. Explain why persisted seq outlives a socket, why the model cannot author numerical answers and why fan-out becomes the first scaling concern.

At every review provide changed files/diff, commands with exit codes, sanitized test output, manual observations and unresolved risks. A reviewer inspects actual code, checks negative cases, reproduces tests where possible and returns approval or a focused corrective prompt. Keep local evidence distinct from independent review and production results. Update both root documents without erasing decisions.

## 11. Phase 01 implementation notes (21 December 2026)

Actual runtime and locked package versions (root single-package npm project, `"type": "module"`):

- Runtime/tooling: Node.js `v24.14.0` (`engines: ">=24.0.0"`), npm `11.9.0`, TypeScript `5.9.3` (kept `<6.1.0` for `typescript-eslint@8.76.0` peer compatibility), Vite `8.4.4`, `@vitejs/plugin-react` `6.3.1`, Vitest `5.1.2`, ESLint `10.17.0`, `@eslint/js` `10.0.1`, `typescript-eslint` `8.76.0`, `globals` `17.15.0`, `eslint-plugin-react-hooks` `7.1.1`, `eslint-plugin-react-refresh` `0.5.8`, `tsx` `4.23.16`, `@types/node` `24.19.5`, `@types/pg` `8.23.1`, `@types/react` `19.3.4`, `@types/react-dom` `19.3.0`.
- Production dependencies: `react` `19.3.1`, `react-dom` `19.3.1`, `fastify` `5.12.10`, `@fastify/static` `11.0.0`, `pg` `8.23.1`, `zod` `4.6.7`.
- Container database target: `postgres:17-alpine` in `compose.yaml` with named volume `pgdata`, loopback-only port `127.0.0.1:${POSTGRES_PORT:-5432}:5432`, and `pg_isready` healthcheck.

Phase 01 layout and tooling adjustments:

- Added `scripts/dev.mjs` (cross-platform Node launcher starting `tsx watch server/main.ts` and Vite, terminating both cleanly on exit/signal without Bash-only scripts or extra dependencies).
- Added `vitest.config.ts` (contract tests in `tests/contract/**/*.test.ts`, excluding `tests/integration/**`) and `vitest.integration.config.ts` (real PostgreSQL tests in `tests/integration/**/*.test.ts`, `fileParallelism: false`).
- Added `tsconfig.tests.json` (extends `tsconfig.server.json` with `noEmit: true`) so `npm run typecheck` checks client, server, and test files without emitting tests into `dist-server/`.
- Client builds to `dist/client` (`emptyOutDir: true`) and server compiles to `dist-server/` so Vite never erases the compiled Node server.
- No extra `.env` parser dependency: uses Node 24 built-in `process.loadEnvFile` only when `.env` exists, without overriding explicit environment variables.
- Scripts: `dev`, `typecheck`, `lint`, `test`, `test:integration`, `db:migrate`, `build`, `build:client`, `build:server`, `start`, `smoke`, `review:zip`. Compiled migration command without `tsx`: `node dist-server/server/db/migrate.js`.

Key Phase 01 decisions:

- `GET /api/health` is strictly liveness (`200`, exact `{"status":"ok"}`, independent of DB).
- `GET /api/ready` runs a bounded `SELECT 1 AS ok` (`200` `{"status":"ready"}` or sanitized `503` `{"code":"SERVICE_UNAVAILABLE","message":"Database is unavailable."}`).
- `npm start` executes `node scripts/start.mjs` (cross-platform on Windows and Linux), forcing `NODE_ENV=production`, verifying built `dist/client/index.html` and `dist-server/server/main.js`, and importing `dist-server/server/main.js` in the same process. Explicit hosting-provider `PORT` overrides `.env`; `HOST` is optional in `.env.example` and defaults to `127.0.0.1` in development/test and `0.0.0.0` in production.
- `@fastify/static` runs with `wildcard: false`; unknown `/api/*`, `/ws`, and missing assets return non-HTML JSON `404` responses, while valid GET/HEAD SPA routes fall back to `index.html`.
- Migrations use a single `pg.PoolClient` with schema-scoped `pg_advisory_lock`, LF-normalized SHA-256 checksums, `schema_migrations` ledger, per-migration `BEGIN`/`COMMIT`/`ROLLBACK`, and dual path resolution for dev (`server/db/migrate.ts`) and compiled (`dist-server/server/db/migrate.js`).
- `migrations/001_foundation.sql` creates only `users` with `gen_random_uuid()` UUID PK, unique normalized lowercase/trimmed `email` check, `display_name` check, non-empty `password_hash`, `role` defaulting to `'fan'` constrained to `('fan','admin')`, and UTC `timestamptz` `created_at`.
- Integration tests read only `TEST_DATABASE_URL` (never falling back to `DATABASE_URL`), enforce loopback host and `"test"` in DB name (blocking `prod`/`production`/`staging`), create isolated `test_kb_<16-hex>` schemas, verify rollback using syntactically valid SQL triggering unique violation `23505` (leaving no table, no ledger entry, prior migration intact, and a usable connection), and drop only the validated schema created by that run.
- Browser health-check lifecycle is encapsulated in `client/src/healthClient.ts` (`createHealthChecker`) with monotonic request sequencing, timeout classification, abort on dispose/unmount (covering initial and manual retry requests), and stale-response suppression; covered by 6 regression tests in `tests/contract/healthClient.test.ts`.
- `npm run review:zip` (`scripts/review-zip.mjs`) builds and verifies `Krikbuzz-Live-Phase-01-Review.zip` from an explicit allowlist, validates `.env.example` placeholders, scans against local `.env` secrets and secret patterns without printing values, and verifies the resulting archive entries strictly match the allowlist.
- Status after Phase 01 corrections (21 Dec 2026): **locally verified** on PostgreSQL `17.12` (Docker Desktop Linux engine running). Independent Principal Architect review results are recorded separately in `PROGRESS.md` and `docs/evidence/phase-01.md`.

## 12. Phase 02 implementation notes (21 December 2026)

Added dependency:

- `@node-rs/argon2` `2.2.2` (prebuilt N-API binaries for Windows x64 and Linux x64/arm64; zero `node-gyp` C++ toolchain required). Configured with `algorithm: 2` (`Argon2id`), `version: 1` (`v19`), `memoryCost: 19456` (19 MiB), `timeCost: 2`, `parallelism: 1`, `outputLen: 32`, random salt per password. Uses numeric literals for `isolatedModules` compatibility.

Schema and layout additions (preserving `migrations/001_foundation.sql` untouched):

- `migrations/002_sessions.sql`: `sessions` table with `token_hash bytea PRIMARY KEY` (32-byte SHA-256 check), `user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE`, `created_at timestamptz`, `expires_at timestamptz` (`expires_at > created_at`), nullable `revoked_at timestamptz` (`revoked_at >= created_at`), indexed on `user_id` and `expires_at`.
- `shared/contracts.ts`: strict Zod DTOs for `signupRequestSchema`, `loginRequestSchema`, `publicUserSchema`, `authSuccessResponseSchema`, `meResponseSchema`, and `userRoleSchema`. Email is trimmed and lowercased; name is trimmed `1..100`; password whitespace is preserved (`8..128` signup, `1..128` login); unexpected fields including `role` are rejected.
- `server/auth/`: `password.ts`, `session.ts`, `rateLimit.ts`, `service.ts`, `guards.ts`, `routes.ts`.
- `client/src/features/auth/`: `authClient.ts`, `AuthPanel.tsx`, `AuthPanel.module.css` (in-memory token only; zero `localStorage`, `sessionStorage`, cookies, or URLs; refresh signs out).
- Tests: `tests/contract/authValidation.test.ts` (6 tests), `tests/integration/auth.test.ts` (5 real PostgreSQL + Argon2id tests), updated `tests/integration/db.test.ts` (5 tests incl. `001` → `002` user upgrade and cascading delete).
- `scripts/review-zip.mjs`: updated explicit allowlist (52 files) and output archive name `Krikbuzz-Live-Phase-02-Review.zip`.

Key Phase 02 decisions:

- Session lifetime defaults to `24` hours (`SESSION_TTL_SECONDS=86400`); opaque bearer tokens are 32 random bytes encoded as 43-char unpadded base64url, stored strictly as 32-byte SHA-256 `bytea` digests.
- Signup hashes with Argon2id before opening a transaction, inserts `users` (default `'fan'`) and `sessions` atomically on one client, rolls back on failure, and maps `users_email_key` (`23505`) to `409 EMAIL_EXISTS`.
- Login verifies against a cached valid Argon2id dummy hash when the email is absent and returns identical generic `401 INVALID_CREDENTIALS`.
- Rolling in-memory rate limits run before hashing on direct socket IP (`trustProxy: false`): defaults `5` signups and `10` logins per `15` minutes (`900000` ms), returning `429` with `Retry-After` and bounded map eviction (`10000` keys).
- `requireAuth` and `requireAdmin` always parse `Authorization: Bearer <token>` only and join `users` to enforce the current DB role immediately. Test-only protected routes are mounted in integration tests via `buildApp`'s `extendRoutes` hook; no fake simulate endpoint exists in production.
- All `/api/auth/*` responses include `Cache-Control: no-store` (via route responses and `server/app.ts` `onSend` hook). Logger redacts `req.body`, `body`, `passwordHash`, `password_hash`, `tokenHash`, `token_hash`, `authorization`, `cookie`, `token`, and DB URLs.
- Local admin provisioning is out-of-band SQL only (documented in `README.md`); no hardcoded admin, public promotion endpoint, or automatic promotion.

## 13. Phase 03 implementation notes (21 December 2026)

Schema and module additions (preserving `migrations/001_foundation.sql` and `migrations/002_sessions.sql` untouched; zero new npm dependencies):

- `shared/cricket.ts`: pure `BALL_KINDS`, `scoreSchema`, `formatOvers`, `computeRunRateRaw`, `roundRunRate`, `computeOverNumber`, `createScoreDto`, and T20 constants (`120` legal balls, `10` wickets, `20` overs, `4` overs/bowler).
- `shared/contracts.ts`: extended with `playerRefSchema`, `matchResultSchema`, `ballEventSchema`, `matchSummarySchema`, `matchesResponseSchema`, `ballsResponseSchema`, `simulateResponseSchema` (preserving all existing exports).
- `server/cricket/`: `teams.ts` (`Deccan Comets` `dc-01..dc-11` vs `Coastal Strikers` `cs-01..cs-11`, 5 bowlers each at positions 7–11), `rng.ts` (pure Mulberry32 `uint32` PRNG with persisted state and free-hit `bowled` exclusion), `engine.ts` (pure deterministic reducer `applyDelivery`, `prepareNextDeliveryState`, `foldBalls`, golden fixture verified).
- `migrations/003_match_engine.sql`: `players`, `matches` (text PK `demo`, `bigint last_seq` with no global sequence), `innings` (`PK (match_id, cycle, innings)`), and `balls` (`PK (match_id, seq)`, strict outcome/free-hit/dismissal CHECK constraints, `balls_over_history_idx` on `(match_id, cycle, innings, over_no, seq)`). Seeds 22 players, `demo`, and `(demo, 1, 1)` idempotently via `ON CONFLICT DO NOTHING`.
- `server/matches/`: `service.ts` (one client per tick with `BEGIN` → `SELECT ... FOR UPDATE` → due check → `last_seq + 1` → insert ball / update innings & snapshot → `COMMIT` → isolated post-commit callback; deliberate bigint-to-safe-int conversion; fixed-`H` keyset pagination), `scheduler.ts` (non-overlapping `setTimeout` loop, drift-free steady-state scheduling, single overdue delivery after downtime without bursts, bounded retry backoff `500ms..5s`, graceful `stop()` awaiting active tick), `routes.ts` (`GET /api/matches`, streaming `GET /api/matches/:id/balls?since=...` with backpressure and disconnect cleanup via `reply.raw.on('close')`, `POST /api/matches/:id/simulate` guarded by real `requireAdmin`).
- `server/main.ts`: starts the scheduler automatically after DB readiness check succeeds (even with zero viewers); `onClose` stops the scheduler before ending the pool.
- `vitest.config.ts`: includes `tests/unit/**/*.test.ts` alongside `tests/contract/**/*.test.ts`.
- `scripts/smoke.mjs`: extended to verify `/api/matches`, `/api/matches/demo/balls?since=0`, invalid cursor `400`, unknown match `404`, and unauthenticated `POST /api/matches/demo/simulate` `401`.
- `scripts/review-zip.mjs`: updated explicit allowlist (64 files) and output archive name `Krikbuzz-Live-Phase-03-Review.zip`.
- Status: **locally verified** (awaiting review). Real zero-viewer 2.5s cadence measured (`14` balls, `0` gaps/duplicates, steady-state intervals `2446..2513ms`, max `2513ms`), restart continuity verified across `5051ms` downtime, live RBAC `401/403/200` verified. Does not certify Phase 04 WebSocket latency.
- Startup recovery correction (21 Dec 2026): independent review found `server/main.ts` gated `matchScheduler.start()` on a one-time DB probe, leaving `lastSeq=0` if PostgreSQL started after the server. Applied `phase-03-startup.patch` (`matchScheduler.start()` runs unconditionally once after `app.listen`) and added `tests/integration/startupRecovery.test.ts` (toggleable local TCP proxy).

## 14. Phase 04 implementation notes (21 December 2026)

Added dependencies:

- `ws` `8.23.4` (runtime raw WebSocket server, `perMessageDeflate: false`) and `@types/ws` `8.18.2` (devDependency).

New and modified modules (preserving `migrations/001_foundation.sql`, `002_sessions.sql`, and `003_match_engine.sql` untouched):

- `server/realtime/protocol.ts`: upgrade query validation (`matchId`, optional `since` defaulting to `0`, rejecting invalid/repeated/negative/fractional/unsafe cursors and query tokens), pathname extraction, origin allowlist (`WS_ALLOWED_ORIGINS`, same-host dev/prod checks, permitting originless test clients), and HTTP rejection helper.
- `server/realtime/hub.ts`: `createRealtimeHub` attached directly to Fastify's HTTP server via `server/app.ts` (preserving non-upgrade HTTP JSON `404` on `/ws`). Implements:
  - Non-blocking `enqueueCommittedBall(ball)` returning immediately (never awaiting sends, replay, or slow clients), serializing each committed ball once (`JSON.stringify` with identical `createScoreDto` key order on live and REST paths).
  - Bounded `dispatchQueue`, ordered `lastDispatchedSeqByMatch` tracking, immediate SQL gap repair on out-of-order enqueue, and periodic `runRepairCheckOnce()` head comparison to recover missed post-commit callbacks.
  - Replay barrier registering each socket as `catching_up` before reading head `H`, paging `since < seq <= H` via brief pool queries, buffering live events, discarding duplicates `<= H`, repairing gaps, and draining synchronously to `live` with zero `await` between final drain and mode change.
  - Slow-consumer isolation (`1013` close when output `bufferedAmount + byteLength > maxBufferedBytes` or buffer hits `maxQueueLength`), unsolicited write rejection (`1008`), ping/pong heartbeat termination, and graceful shutdown (`1001`).
- `server/matches/service.ts`: added `getHeadSeq(matchId)`; refactored `openBallsStream` to acquire brief `pool.query` calls for the fixed head `H` and each immutable keyset page (never holding a DB client across slow HTTP/WS drains); rebuilt `score` in `toBallEventDto` in canonical `createScoreDto` key order so live WS and REST/JSONB payloads match byte-for-byte.
- `server/matches/routes.ts`: exported `writeWithBackpressure` and explicitly removed losing `'drain'`/`'close'` listeners after each backpressure wait.
- `server/config.ts` and `.env.example`: optional validated `WS_ALLOWED_ORIGINS`, `WS_MAX_BUFFERED_BYTES`, `WS_MAX_QUEUE_LENGTH`, `WS_HEARTBEAT_INTERVAL_MS`, `WS_REPAIR_INTERVAL_MS`, `WS_MAX_PAYLOAD_BYTES`.
- `client/src/features/match/`: `matchStore.ts` (pure state machine, factual delivery descriptions, current over strip retaining extras, stale snapshot rejection, coalesced caught-up announcements), `useMatchFeed.ts` (StrictMode-safe WS + REST bootstrap/display window `max(0, lastSeq - 36)`, snapshot refresh on live deliveries for active crease/innings/cycle transitions, gap recovery, bounded exponential backoff + jitter, `online`/`offline` listeners, 10s stale timer), `MatchCentre.tsx`, and `MatchCentre.module.css` (dark stadium mobile-first theme, sticky scoreboard, `Simulated live` label, reduced motion, polite screen-reader announcements).
- `client/src/App.tsx` and `App.module.css`: `MatchCentre` as default view with `Live Match`, `Account`, and `Diagnostics` tabs kept mounted (`hidden`) so tab switches never drop the WebSocket or in-memory auth session.
- Tests & tooling: `tests/unit/realtimeAndStore.test.ts` (6 tests), `tests/integration/realtime.test.ts` (4 real PG tests incl. small-pool concurrency), `scripts/ws-load-probe.mjs` (`npm run test:ws-load`), updated `scripts/smoke.mjs` (non-upgrade `GET /ws` JSON `404` + real WS upgrade check), updated `.github/workflows/ci.yml` (`build` before `test:integration`), and updated `scripts/review-zip.mjs` (76-file allowlist, `Krikbuzz-Live-Phase-04-Review.zip`).

## 15. Phase 05 implementation notes (21 December 2026)

Zero new npm dependencies. Preserves `migrations/001_foundation.sql`, `002_sessions.sql`, and `003_match_engine.sql` untouched.

- `migrations/004_predictions.sql`: `predictions` table (`id` UUID PK, `match_id` FK → `matches`, `user_id` FK → `users`, `cycle`, `innings`, `over_no`, `bucket`, `status` `'pending'|'settled'|'void'`, `actual_runs`, `actual_bucket`, `points`, `created_at`, `settled_at`; intentionally NO FK to `innings` so innings 2 over 1 picks can be saved during innings 1). Unique `(match_id, cycle, innings, over_no, user_id)`, strict pending/settled/void coherence CHECK (`settled_at >= created_at`), and partial/lookup indexes for settlement, user history, and leaderboard aggregation.
- `server/predictions/rules.ts`: pure `getBucketIndex` (`'0-5'→0`, `'6-10'→1`, `'11+'→2`; never string order), `classifyRunsBucket`, `scoreBucketDistance` / `scorePrediction` (distance `0→10`, `1→3`, `2→0`), `computeNextPredictable` (server-authoritative using persisted `latestOver` to distinguish between overs from an over started by wide/no-ball; opens innings 2 over 1 during over 20 or early all-out of innings 1; closes after over 20 of innings 2 or match completion until next cycle), and `assignCompetitionRanks` (shared `1, 1, 3` ranks, deterministic code-unit `userId` tie order, retaining `0`-point settled entrants).
- `server/matches/errors.ts`: acyclic shared errors (`MatchNotFoundError`, `FutureCursorError`, `toSafeNonNegativeInt`), re-exported from `server/matches/service.ts`.
- `server/predictions/service.ts` & `routes.ts`:
  - `POST /api/matches/:id/predictions`: Bearer `requireAuth`, `Cache-Control: no-store`, strict Zod schema (`{innings, over, bucket, expectedCycle?}`, rejecting injected `userId`/`points`/`role`), `FOR UPDATE` match row lock, distinct `409` codes (`STALE_CYCLE`, `OVER_LOCKED`, `PREDICTIONS_CLOSED`, `INVALID_WINDOW`, `DUPLICATE_PREDICTION`), mapping PG `23505` on `predictions_unique_pick` cleanly.
  - `settlePredictionsInTx`: called inside `runTick` on the same `pg.PoolClient` after inserting the ball and before `COMMIT`. Settles completed/partial overs via one set-based `UPDATE ... WHERE status = 'pending'` summing `bat_runs + extras`. Voids never-started pending picks strictly in the finished innings (`innings = $3 AND over_no > $4`), preserving valid innings 2 picks.
  - `GET /api/matches/:id/leaderboard`: public `{matchId, cycle, asOfSeq, leaderboard:[{rank, userId, name, points}]}` with optional `?cycle=` history lookup (no emails, no pending/void picks, includes settled `0`-point entrants).
  - `GET /api/matches/:id/predictions/me`: private `no-store` user pick history + authoritative `nextPredictable`.
- `server/matches/service.ts` & `server/realtime/hub.ts`: `listMatches` computes `nextPredictable` atomically via `latest_over` subquery. `runTick` publishes `ball` first after `COMMIT`, then broadcasts non-ball `type: "match_summary"` (eliminating per-viewer REST polling on every ball) and `type: "leaderboard"` on settlement/void/cycle rollover. Secondary events go strictly to `live` sockets without buffering during replay or moving `lastContiguousSeq`.
- Frontend (`client/src/features/auth/{authContextValue.ts,AuthContext.tsx}`, `client/src/features/predictions/{predictionsClient.ts,usePredictions.ts,PredictionsPanel.tsx,LeaderboardPanel.tsx,Predictions.module.css}`, `matchStore.ts`, `useMatchFeed.ts`, `MatchCentre.tsx`, `App.tsx`):
  - Shared in-memory auth session via React Context (no `localStorage`/`sessionStorage`/cookies/URLs), preserving sign-in context from match → account → match.
  - Fixed mixed-snapshot regression in `matchStore.ts` by deferring ahead snapshots (`lastSeq > lastContiguousSeq`) in `pendingAheadSnapshot` until contiguous replay catches up.
  - Two-column desktop layout (`>= 960px`) and mobile-first ordering (predictions below current over on phones), moving internal sequence/snapshot counters out of the main fan UI into **Diagnostics**.
  - Scoped private prediction state by `ownerUserId` to prevent single-frame stale pick flashes across account switches; cancels outdated requests on logout/switch/`401`; queries `/predictions/me` after ambiguous network failures before suggesting retry; reloads eligibility on `409`.
- `scripts/smoke.mjs`, `scripts/ws-load-probe.mjs` (routes WS frames by `type`, logs non-ball counts, runs live 2-fan settlement broadcast check across 50 sockets, enforces `GEN_GAP_MS <= 3000ms`), and `scripts/review-zip.mjs` (92-file allowlist, `Krikbuzz-Live-Phase-05-Review.zip`).

## 16. Phase 06 implementation notes (21 December 2026)

Zero new npm dependencies. Preserves `migrations/001_foundation.sql` through `004_predictions.sql` untouched.

- `migrations/005_chat.sql`: `chat_messages` (`id bigserial PRIMARY KEY`, `match_id` FK → `matches`, `user_id` FK → `users`, `cycle` marker `>= 1`, `text` checked `char_length BETWEEN 1 AND 500 AND text = btrim(text)`, UTC `created_at`). Continuous match-scoped history across demo cycles with an explicit `cycle` marker and descending index `(match_id, id DESC)`. Never locks the `matches` row.
- `shared/contracts.ts`: `MAX_CHAT_CODE_POINTS = 500`, `countUnicodeCodePoints`, `normalizeChatText` (preserves Unicode, emoji, Devanagari/Hindi, and `\n` for Shift+Enter while rejecting other C0/C1 control chars), strict `chatPostRequestSchema`, `chatMessageDtoSchema`, `chatCreatedResponseSchema`, `chatHistoryResponseSchema`, and `chatEventSchema`.
- `server/chat/`: `limiter.ts` (rolling per-authenticated-`userId` limiter across tabs, tokens, and matches: `5` attempts per `10,000 ms`, reuses `createRollingRateLimiter`, synchronous reservation after auth/validation/match lookup and before moderation, rejected `429`s never extend the window, `Retry-After >= 1s`), `service.ts` (non-locking MVCC match lookup, parameterized inserts, exclusive `before` cursor pagination with default `50` / cap `100`, oldest-first page order, `hasMore` + `nextBeforeId`), and `routes.ts` (`POST /api/matches/:id/chat`, `GET /api/matches/:id/chat`).
- `server/ai/`: `types.ts`, `deterministicFilter.ts` (narrow unambiguous threats/slurs only — never blocks ordinary cricket criticism or idioms), `groqModeration.ts` (verified Groq REST endpoint `https://api.groq.com/openai/v1/chat/completions`, default model `openai/gpt-oss-20b`, strict `json_schema` response format + Zod `moderationVerdictSchema`, timeout + `AbortController`, bounded concurrency semaphore, untrusted JSON message isolation, fails closed `503` on missing key / timeout / `429` / `5xx` / malformed output / inconsistent schema), and `moderationService.ts`.
- `server/config.ts` & `.env.example`: server-only `CHAT_RATE_LIMIT_MAX`, `CHAT_RATE_LIMIT_WINDOW_MS`, `AI_PROVIDER`, `AI_MODERATION_MODEL`, `GROQ_API_KEY` (empty placeholder), `AI_MODERATION_TIMEOUT_MS`, `AI_MODERATION_MAX_CONCURRENCY`.
- `server/realtime/hub.ts`, `server/app.ts`, `server/main.ts`: added `enqueueChat(message)` using the existing secondary live-only broadcast path (`{type:"chat",matchId,message}` published strictly after DB commit; never buffered into replay, never moves `lastContiguousSeq`).
- Frontend (`client/src/features/chat/{chatStore.ts,chatClient.ts,useChat.ts,ChatPanel.tsx,ChatPanel.module.css}`, `useMatchFeed.ts`, `MatchCentre.tsx`, `MatchCentre.module.css`, `App.tsx`): single-WS message routing by `type`, ID-based deduplication across WS echo/HTTP `201`/reconnect overlap, `ownerUserId`-scoped drafts, `429` server-driven countdown, `422` blocked / `503` unavailable / offline states, plain-text rendering only, character counter, Enter/Shift+Enter with IME composition guard, smart non-forcing scroll with `Jump to latest`, polite live announcements, and mobile jump bar for 1-tap access to Fan Chat.
- Scripts & tests: `scripts/moderation-smoke.mjs` (`npm run test:ai-smoke`, explicitly invoked when `GROQ_API_KEY` is configured), extended `scripts/smoke.mjs`, `scripts/ws-load-probe.mjs` (adds fixture-backed slow-moderation 50-client chat traffic check alongside unmodified production 50×30 probe), `scripts/review-zip.mjs` (validates empty/placeholder `GROQ_API_KEY` in `.env.example`, outputs `Krikbuzz-Live-Phase-06-Review.zip`), `tests/unit/chatAndModeration.test.ts`, `tests/integration/chat.test.ts`, and `tests/integration/db.test.ts` (`005` ledger + `004→005` upgrade).

## 17. Phase 07 implementation notes (21 December 2026)

Zero new npm dependencies. Preserves `migrations/001_foundation.sql` through `005_chat.sql` untouched.

- `migrations/006_commentary.sql`: `commentary` (`PK (match_id, seq)`, FK → `balls`, `status`, `attempts`, `max_attempts`, `next_retry_at`, `lease_expires_at`, `line`, `provider`, `model`, `prompt_version`, `provenance` `'fresh'|'cache_reused'`, `last_error_code`, `created_at`, `updated_at`, `completed_at`) and `commentary_variant_cache` (`PK (fact_key, variant_index)` storing finite generic delivery-only validated model lines, zero player/team/chat data).
- `server/commentary/`: `validator.ts` (strict single-sentence delivery-only validation rejecting hallucinated names/numbers/pitch/weather/shot-direction/trajectory/HTML/multiline/extras-to-batter, splitting `too_short`/`too_long`), `provider.ts` (`createGroqCommentaryProvider`, `openai/gpt-oss-20b`, strict `json_schema` `{line}`, `reasoning_effort: 'low'`), `worker.ts` (`FOR UPDATE SKIP LOCKED` prioritizing `seq DESC`, DB client released before LLM call, stale lease recovery, `429` retry backoff, startup + idle backfill, finite cache reuse flagged `cache_reused`), `routes.ts` (`GET /api/matches/:id/commentary?from=...&to=...`, default latest `36`, max span `100`).
- `server/ask/`: `intents.ts` (allowlisted intents, roster verification against question text, deterministic prompt/SQL injection rejection, explicit innings scope check), `groqIntent.ts` (`createGroqIntentClassifier`, strict `json_schema`), `service.ts` (`REPEATABLE READ READ ONLY` snapshot, strictly parameterized SQL, deterministic TypeScript templates, `bat_runs` excl. extras for batters, completed 6-legal-ball overs only, ties, partial overs, zero vs no evidence, pluralized boundary units), `routes.ts` (`POST /api/matches/:id/ask`, rolling rate limit with `429` + `Retry-After`, exact `{"answer":"..."}` on `200`, `400`/`404`/`503`).
- Realtime & UI: secondary `{type:"commentary",matchId,ballSeq,line}` broadcasts via `broadcastLiveSecondary` (never moves ball cursor); `client/src/features/commentary/{commentaryStore.ts,useCommentary.ts}`, `client/src/features/ask/{askClient.ts,useAsk.ts,AskPanel.tsx,AskPanel.module.css}`, wired into `useMatchFeed.ts`, `MatchCentre.tsx` (commentary under matching ball + truthful pending label + 4-pill mobile jump bar), and `App.tsx` (Phase 07 Diagnostics scope).
- Verification & scripts: `scripts/moderation-seven.mjs`, `scripts/phase07-ai-smoke.mjs` (`--live` opt-in; skips cleanly by default), `scripts/ws-load-probe.mjs` (adds `5000ms` commentary delay + `1200ms` slow moderation 50-client isolation check; clears `GROQ_API_KEY` in ephemeral child load/smoke processes to preserve free-tier quota), `tests/unit/commentaryAndAsk.test.ts` (8 tests), `tests/integration/commentaryAndAsk.test.ts` (3 tests), `tests/integration/db.test.ts` (`006` ledger + `005→006` upgrade), `scripts/review-zip.mjs` (`Krikbuzz-Live-Phase-07-Review.zip`).

## 18. Phase 08 release rehearsal notes (21 December 2026)

- Merged `phase-07-review.patch` code hunks into `server/commentary/validator.ts` (rejects conflicting secondary outcomes alongside the required outcome, unsupported `free-hit` mentions, and unsupported match/victory/century/target claims) and `tests/unit/commentaryAndAsk.test.ts` (7 regression cases; `64` unit/contract tests total).
- Verified both commentary cache reuse paths (`commentary_variant_cache` hit and `rate_limited`/`timeout` fallback) revalidate lines against the current delivery facts before use.
- Updated `client/src/features/commentary/{commentaryStore.ts,useCommentary.ts}` and `client/src/features/match/MatchCentre.tsx` to display `AI commentary unavailable` honestly when a commentary job reaches `status === 'failed'`.
- Added `docs/DEPLOYMENT.md` (single-instance deployment runbook, env var names only, additive migrations, backup/rollback, TLS/WSS proxy, AI quota controls, public verification checklist, and 100k-fan scale-out plan) and `docs/walkthrough.md` (timed 20-minute competition defense script).
- Updated `scripts/review-zip.mjs` to produce `Krikbuzz-Live-Phase-08-Review.zip` (explicitly excluding `phase-07-review.patch`, `.env`, builds, `.git`, and nested archives).

## Independent review | 21 December 2026

Keep completed commentary when a stale REST response arrives. Only verified lines prove completion. The live channel sends success events, so show neutral wording when no line is available. Failure status is refreshed on initial load or reconnect.

## Phase 08C status distinction (21 December 2026)

All core application features, `98/98` automated tests (`66` unit/contract + `32` PostgreSQL `17.12` integration), local `50×30` WebSocket load probes, `5s` AI delay isolation, restart continuity, and two-session local Chromium verification (simulated AI) have passed locally. **Outstanding before public sign-off:** select and authorize an always-on Node 24 + PostgreSQL host, deploy with rotated secret-managed `DATABASE_URL` and `GROQ_API_KEY`, run the remote `50×30` probe + browser origin WSS check, and measure sustained live Groq commentary coverage across 30 consecutive demo deliveries. Keep Phase 09 offline PWA separate until public core acceptance.

## Railway deployment prep & independent Phase 08C review (21 December 2026)

- Independent Phase 08C review verified `134` matching files (only three documentation changes), reused previous lockfile-matched dependencies, built the app, applied six migrations and skipped all six on rerun. `npm start` served `/`, `/api/health`, `/api/ready`, `/api/matches`, and demo balls with HTTP `200` and delivered sequences `1` to `3` over a local socket. The `98`-test and `50`-client results belong to the unchanged Phase 08B build; no public or live-provider results were measured in that review.
- Added `railway.json` at repository root (`buildCommand: "npm ci --include=dev && npm run build"`, `preDeployCommand: "node dist-server/server/db/migrate.js"`, `startCommand: "npm start"`, `healthcheckPath: "/api/ready"`). Included `railway.json` in `scripts/review-zip.mjs`.
- **Security blocker before GitHub push:** Local Git history scan flagged commits `e59df89` and `96e3fa7` as containing a `gsk_` key pattern (from the earlier `.env.example` incident). Working tree `.env.example` is clean (`GROQ_API_KEY=`), and `.env` is ignored/untracked. Revoke that key in Groq before pushing or deploying; never commit or push an active key.
- **Clean release branch prepared (21 December 2026):** Created separate worktree `c:\SPRK TECT\Krikbuzz-Live-release` on branch `release/phase-08-clean` rooted at `origin/main` (`e766e74`), confirmed `96e3fa7` and `e59df89` are not ancestors, staged all `135` sanitized project files (including `railway.json`, excluding `.env`, builds, dependencies, archives, and patches), confirmed `0` secret hits in staged files and branch history, and passed `npm ci --include=dev`, `typecheck`, `lint`, `66/66` unit/contract tests, `build`, and `32/32` isolated PostgreSQL `17.12` integration tests without copying `.env` into the worktree. Staged changes await manual commit and push authorization.

## Public release and Ask resilience

Production runs migrations before server startup. The six exact Ask shortcuts and the variant “Who is the top scorer?” route directly to the existing database answer logic. Matching ignores case, spacing and an optional final question mark. Other questions still use Groq for intent detection. The same injection checks, rate limits, read-only transaction and numeric grounding apply.

The serial commentary worker spaces fresh requests by at least three seconds. After a provider 429, the worker honors a positive numeric retry delay with a three-second minimum, defaulting to 60 seconds. Validated cache hits can still complete. Deferred misses release the lease without using a provider attempt. This limit is per process and resets on restart. It does not reserve a guaranteed quota for other services.

## 19. Phase 09 implementation notes (22 December 2026)

Added devDependencies: `vite-plugin-pwa@2.0.0` (Vite 8 compatible Workbox generator), `fake-indexeddb@6.2.9` (Node IDB test harness), and `playwright-core@1.66.1` (real-browser offline PWA smoke). Zero runtime dependencies added.

- **Manifest & original icons:** `client/public/manifest.webmanifest` (`name: "Krikbuzz Live"`, `short_name: "Krikbuzz"`, `display: "standalone"`, `start_url: "/"`, `scope: "/"`, `#0b1f18` / `#081812`) and original cricket-themed PNG icons in `client/public/icons/` (`icon-192.png`, `icon-512.png`, `maskable-512.png` with safe margins, `apple-touch-icon.png`). `client/index.html` updated with production title/description, Apple mobile web app metadata, and single manifest link.
- **Service worker & cache boundaries:** `vite.config.ts` configures `VitePWA` (`strategies: 'generateSW'`, `registerType: 'prompt'`, `injectRegister: false`, `manifest: false`, `devOptions.enabled: false`, `clientsClaim: true`, `skipWaiting: false`, `cleanupOutdatedCaches: true`, `runtimeCaching: []`, `navigateFallback: '/index.html'`, `navigateFallbackDenylist: [/^\/api(?:\/|$)/, /^\/ws(?:\/|$)/, /\/[^/?]+\.[^/]+$/]`). `server/app.ts` sets `Cache-Control: no-cache` on `/`, `/index.html`, `/sw.js`, `/manifest.webmanifest` and `public, max-age=31536000, immutable` on `/assets/*`, while preserving `no-store` on `/api/auth/*` and JSON `404` on `/api/*` and `/ws`.
- **Offline scorecard store (`client/src/features/offline/`):** `offlineTypes.ts` and `scorecardStorage.ts` (`krikbuzz-offline-db` v1, store `scorecards`, `schemaVersion: 1`, `MAX_OFFLINE_RECENT_BALLS = 36`). Validates writes and reads with strict Zod schemas, blocks stale delayed async writes via serialized per-match chains + generation nonces + IDB transaction checks, compacts on `QuotaExceededError`, and safely discards corrupted or incompatible schema records.
- **Offline UX & ordered recovery:** `matchStore.ts` (`restoreFromOfflineSnapshot`, `extractPersistableScorecard`, non-overwriting `hasAuthoritativeSync` guard) and `useMatchFeed.ts` (async `setTimeout` persistence outside `ws.onmessage`, network-failure offline fallback even when `navigator.onLine` is true, REST head reconciliation before WS replay, deferred `live` status until synchronization completes). `OfflineBanner.tsx` surfaces `"You're offline. Showing the last saved score."` + `"Last updated at <time>"` or genuine empty state `"No saved match is available yet. Connect to the internet to load the latest score."`. `MatchCentre.tsx` replaces `"Simulated live"` with truthful `"Saved offline"` / `"Syncing score"` / `"Stale snapshot"` labels and disables Ask/Predict/Chat/Auth writes offline.
- **Install & updates (`client/src/features/pwa/`):** `registerPwa.ts`, `useInstallPrompt.ts`, `InstallAppButton.tsx`, `UpdateAvailable.tsx`, `Pwa.module.css`.
- **Tests & scripts:** `tests/unit/offlineScorecard.test.ts` (14 tests), `tests/unit/pwa.test.ts` (7 tests), `scripts/phase09-pwa-smoke.mjs` (`npm run test:pwa`, Scenarios A–F in real Chromium incl. 130+ ball long-disconnection replay and 1-navigation first-visit verification), `tsconfig.tests.json` (DOM lib for client-importing unit tests), `scripts/review-zip.mjs` (`Krikbuzz-Live-Phase09.1.zip`). See `docs/PHASE_09.md` and `docs/evidence/phase-09.md`.

## 20. Phase 09.1 reliability corrections (22 December 2026)

An independent review and real Chromium verification surfaced three issues resolved in Phase 09.1:

1. **Long-disconnection replay (`useMatchFeed.ts`, `matchStore.ts`):** Removed the `MAX_RETAINED_BALLS` (`120`) cap from `canAttemptReplay`, allowing any valid contiguous cursor `0 <= localSeq <= demo.lastSeq` to replay every missed delivery sequentially over `/ws?matchId=demo&since=<localSeq>` while `matchStore` keeps UI history bounded to `120` items (`O(1)` fast append path) and IndexedDB bounded to `36` items. Replaced the fixed 5-second sync timeout with a progress-aware inactivity watchdog (`SYNC_STALL_MS = 8000`) that resets on every applied ball, fixed `commitState` to update `stateRef.current` synchronously before `setState` (preventing false `gap` reconnect storms during rapid 130+ ball replay bursts), and introduced `resyncedNotice` so full REST resets never fabricate a `"Caught up on N balls"` count.
2. **First-visit service worker reload (`registerPwa.ts`):** Fixed `controllerchange` triggering `window.location.reload()` during initial `clientsClaim()` activation; reload now runs at most once and strictly after `applyUpdate()` is invoked by an explicit user refresh action.
3. **Snapshot persistence hardening (`scorecardStorage.ts`, `useMatchFeed.ts`):** Replaced the volatile `useEffect` `setTimeout` + pre-save `lastPersistedKeyRef` with `createScorecardPersistenceQueue`, marking `lastPersistedKey` strictly upon `{ ok: true }` (or superseded `'stale'`), preserving `authoritativeReplace` across transient failures, and ensuring rapid React state updates never starve persistence.

## 21. Phase 09.2 final offline storage reliability fix (22 December 2026)

1. **Failed write bookkeeping (`scorecardStorage.ts`):** Separated `latestPersistedByMatch` (updated strictly after `{ ok: true }`) from `latestSubmittedByMatch` (in-flight generation tracker rolled back on failure if no newer generation superseded it), eliminating the bug where retrying an identical snapshot after a transient open/write failure returned `'stale'`.
2. **Bounded backoff (`createScorecardPersistenceQueue`):** Added `[500, 1000, 2000]` ms exponential backoff with max `3` automatic retries for transient errors, `500ms` single confirmation retry before halting on persistent `'unavailable'`/`'denied'` storage, non-bypassable backoff timers across incoming ball updates, and counter reset on success.
3. **Browser smoke determinism (`phase09-pwa-smoke.mjs`):** Disconnects (`setOffline(true)`), waits for `Saved offline` + IDB flush, and captures `beforeOfflineSnapshot` before offline reload to eliminate the transition-window simulator race.
4. **Tests & archive:** Added 9 fake-indexeddb + fake-timer regression tests in `tests/unit/offlineScorecard.test.ts` (`96` unit/contract tests total), verified `npm run test:pwa` twice consecutively, and packaged `Krikbuzz-Live-Phase09.2.zip`.

## 22. Phase 10 UI/UX refinement & design system (22 December 2026)

1. **Design system & local typography (`client/src/styles/`):** Added `tokens.css` (midnight stadium navy surfaces `#080F1C`/`#0D1728`/`#111E31`/`#17263B`, semantic cricket/AI/prediction accents `#36E39A`, `#A78BFA`, `#38BDF8`, `#C084FC`, `#FB7185`, `#FBBF24`), `globals.css` (`[hidden] { display: none !important; }`, tabular numerals, focus rings), and `motion.css` (live-only <=380ms transform/opacity delivery animations honoring `prefers-reduced-motion`). Zero external font, image, or script dependencies.
2. **UI primitives (`client/src/components/ui/`):** Added cohesive `Button`, `StatusBadge`, `Avatar`, `Skeleton`, `EmptyState`, and `Icon` (inline original SVG emblems & UI icons).
3. **Sports match centre (`teamIdentity.ts`, `TeamEmblem.tsx`, `matchViewHelpers.ts`, `MatchCentre.tsx`):** Added original Deccan Comets amber comet monogram & Coastal Strikers cyan wave monogram (with deterministic fallback initials), chasing `Target` / `Runs needed` / `RRR` & remaining balls display, live-only ball event highlight cues, stack-aligned At the Crease player cards, granular over strip tones, frontend `All | Boundaries | Wickets` loaded-window filters, commentary provenance distinction (`AI` vs `Cached commentary` / `Match note`), and mobile-prioritized layout with safe-area bottom nav (`Live | Predict | Ask AI | Chat | Ranks`) keeping one mounted WebSocket.
4. **Interactive panels:** Upgraded `AskPanel.tsx` / `useAsk.ts` (violet AI identity + 4-turn in-memory Q&A session history), `PredictionsPanel.tsx` (tactile bucket cards), `LeaderboardPanel.tsx` (Top-3 podium handling 1/2/3+ users cleanly), `ChatPanel.tsx` (avatars, smart scroll preservation), `AuthPanel.tsx` (password visibility toggle + return-to-match copy), and harmonized PWA manifest/HTML theme-color + regenerated PNG icons (`192`, `512`, `maskable-512`, `apple-touch-icon`).
5. **Verification & packaging:** Added `tests/unit/uiPhase10.test.ts` (`101` unit/contract tests total), `scripts/phase10-ui-smoke.mjs` (`npm run test:ui`), `docs/PHASE_10.md`, `docs/evidence/phase-10.md`, and updated `scripts/review-zip.mjs` for `Krikbuzz-Live-Phase10.1.zip`.

## 23. Phase 10.1 mobile navigation positioning fix (22 December 2026)

1. **Root cause:** Hardcoded `scroll-margin-top: 84px` missed `#ask-panel` / `#chat-panel` (whose `<section id>` elements lived inside `.sideAnchor`) and fell short of wrapped sticky `<header>` heights (~127px at `320px` width), while `scroll-behavior: smooth` risked anchor offset drift during live delivery layout updates.
2. **Dynamic header offset & anchor precision (`App.tsx`, `globals.css`, `MatchCentre.module.css`):** Added `ResizeObserver` + `resize` measurement on `<header ref={headerRef}>` publishing `--kb-header-height` (cleaned up on unmount), replaced hardcoded `84px` scroll margins with `html { scroll-behavior: auto; scroll-padding-top: calc(var(--kb-header-height, 128px) + 12px); }`, and extended `scripts/phase10-ui-smoke.mjs` to click all five bottom navigation links (`Predict`, `Ask AI`, `Chat`, `Ranks`, `Live`) across `320×640`, `360×800`, `390×844`, `430×932`, and `768×1024` during live ticks with strict bounding-rectangle clearance assertions.

## 24. Phase 12 final submission documentation (`docs/final-submission`, 22 December 2026)

1. **Root architecture & verification:** Added `ARCHITECTURE.md` verified directly against `server/`, `client/`, `shared/`, `migrations/001`–`006`, `vite.config.ts`, and `railway.json`.
2. **README consolidation:** Added live Railway link (`https://krikbuzz-live-production-1c822e07.up.railway.app`), Phase 01–12 feature matrix, safe fan reviewer signup instructions, consolidated local vs. Railway automated/manual verification evidence, and an honest AI usage log (Antigravity + ChatGPT).
3. **Final status & remaining gaps:** Documentation, routes, intents, secret hygiene (`HEAD` clean; historical `96e3fa7:.env.example` flagged without history rewrite), and `git diff --check` verified cleanly; live deployed `test:ws-load` + Chromium offline PWA pass against the merged PR #4 Railway build (incorporating PR #2 Groq pacing, PR #3 offline PWA, and PR #4 UI polish) and confirming key rotation for historical `96e3fa7` remain operational items prior to submission.
