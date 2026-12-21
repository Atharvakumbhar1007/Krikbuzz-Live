# Phase 06 Evidence (Sanitized)

Date: 2026-12-21
Status: **Locally verified (fixture-backed moderation; live Groq AI verification pending; two-browser UI/screenshots unverified; deployed 50-client test pending)**
Phase 07 started: **No**
Committed, pushed, or deployed: **No**

## Phase 05 independent review record (separate from local runs)

Recorded in full in [phase-05.md](phase-05.md) and [PROGRESS.md](../../PROGRESS.md):

- Approved locally on 21 December 2026 (live deployment verification pending).
- Reviewer reused installed dependencies after matching `package.json` and `package-lock.json`. Build, lint, typecheck, migration rerun, smoke, `42` unit/contract + `25` real PostgreSQL integration tests passed.
- Chromium `360` and `1366` px accepted two independent over 2 picks (`201` each); both screens displayed `Aarav 10` and `Tara 0` after settlement without refresh.
- Local `50×30` probe: `1,500/1,500`, zero misses/duplicates/ordering issues/REST mismatches, all `50` received standings; latency ms `min=2`, `avg=8`, `p50=7`, `p95=20`, `p99=27`, `max=29`; generation gaps `2480–2534 ms`; `10` reconnect clients passed.

## Local environment (Phase 06)

- OS: Windows NT `10.0.26300.0` (PowerShell `5.1`)
- Node.js: `v24.14.0`, npm: `11.9.0`, Git: `2.53.0.windows.1`
- PostgreSQL: `PostgreSQL 17.12` healthy in `krikbuzz-live-postgres-1` (`127.0.0.1:5432->5432/tcp`)
- Databases: `krikbuzz_dev` (migrated `001`–`005`) and distinct `krikbuzz_test` (isolated `test_kb_<16-hex>` schemas per test and ephemeral load probe)
- Port note: unrelated container `jobmarketiq-frontend` occupies `0.0.0.0:3000` and `0.0.0.0:5173`; left untouched. Direct `npm start` probe used `PORT=3100`.
- Dependencies added: none (`package-lock.json` unchanged).
- AI credentials check (presence only, values never printed): `GROQ_API_KEY` not set in local `.env` or environment.

## Commands executed and exit codes

| Command | Exit code | Observed result |
| --- | --- | --- |
| `npm ci --no-audit --no-fund` | `0` | `added 269 packages in 11s` |
| `npm run build` | `0` | `dist/client` (`index-DmShs0SI.js` `377.03 kB`, `index-Mnl_W-rv.css` `34.85 kB`) in `325ms`; `dist-server` compiled |
| `npm run typecheck` | `0` | `tsconfig.json`, `tsconfig.server.json`, and `tsconfig.tests.json` clean |
| `npm run lint` | `0` | `0` errors, `0` warnings |
| `npm run db:migrate` (run 1) | `0` | `Migrations complete: applied=1 skipped=4 total=5`, `Applied: 005_chat.sql` |
| `npm run db:migrate` (run 2) | `0` | `Migrations complete: applied=0 skipped=5 total=5` |
| `npm test -- --run` | `0` | `Test Files 7 passed (7)`, `Tests 48 passed (48)` (`health.test.ts`: 10, `cricket.test.ts`: 8, `realtimeAndStore.test.ts`: 6, `predictionsAndStore.test.ts`: 6, `chatAndModeration.test.ts`: 6, `healthClient.test.ts`: 6, `authValidation.test.ts`: 6) |
| `npm run test:integration` | `0` | `Test Files 7 passed (7)`, `Tests 28 passed (28)` (`db.test.ts`: 8, `auth.test.ts`: 5, `matches.test.ts`: 5, `predictions.test.ts`: 3, `chat.test.ts`: 2, `realtime.test.ts`: 4, `startupRecovery.test.ts`: 1) |
| `npm run smoke` | `0` | `http://127.0.0.1:59702`: health `{"status":"ok"}`, ready `{"status":"ready"}`, asset `/assets/index-DmShs0SI.js`, SPA `200`, missing API `404`, `/ws` HTTP `404` / WS upgrade `open`, missing asset `404`, `matches=200(demo seq=10)`, `balls=200(10)`, `simulateUnauth=401`, `leaderboard=200(0)`, `predictionsUnauth=401`, `chat=200(0)`, `chatUnauth=401` |
| Direct `npm start` probe (`PORT=3100`) | `0` | `home=200 health=200 ready=200 matches=200(demo seq=10) wsHttp=404 wsUpgrade=true authMe=401(no-store) missingApi=404 missingAsset=404` |
| `npm run test:ws-load` (**local**) | `0` | `50×30` real server (`1500/1500`, `max=104ms`, gaps `2475–2522ms`, `SETTLEMENT_CHECK 50/50`, `10` reconnects) + fixture-backed `CHAT_SLOW_MODERATION_CHECK` (`50/50`, `ballMaxLatencyMs=131ms`) |
| `npm run test:ai-smoke` | `2` | Expected `AI_SMOKE_PENDING`: `GROQ_API_KEY` not configured (live AI not faked) |

## Real vs fixture-backed AI verification status

- **Real Groq adapter implemented:** `server/ai/groqModeration.ts` targets `https://api.groq.com/openai/v1/chat/completions` (verified against `console.groq.com` docs) using `openai/gpt-oss-20b` (patched via `phase-06-groq.patch` equivalent) with `max_completion_tokens: 512`, `reasoning_effort: 'low'`, `response_format: { type: 'json_schema', strict: true }`, strict Zod verdict validation, `AbortController` timeout (`4000ms`), bounded concurrency (`4`), and JSON-isolated `{"untrusted_message": ...}`.
- **Fixture-backed verification (passed):** `tests/unit/chatAndModeration.test.ts` and `tests/integration/chat.test.ts` tested English/Hindi/Hinglish allow/block fixtures, prompt injection isolation, malformed JSON / substring traps, inconsistent schema, HTTP `429`/`500`, timeouts, concurrency cap, safe error reporting, and deterministic severe-abuse short-circuiting.
- **Live Groq AI verification:** **Pending** (`GROQ_API_KEY` not configured locally). Configure server-only `GROQ_API_KEY` in `.env` (never `VITE_`) and run `npm run build && npm run test:ai-smoke` to verify live English benign + Hinglish abusive verdicts.

## Local 50-client WebSocket load & slow-moderation chat results (`env=local`)

> **Scope note:** Measured on a **local** loopback self-hosted run (`127.0.0.1`, shared host clock, offset `0ms`). Does **not** certify remote/deployed latency. **Deployed 50-client verification remains pending.**

- **Production server (`50×30` balls + live `inn1-ov2` settlement broadcast):**
  - `WS_LOAD_START env=local url=http://127.0.0.1:52442 clients=50 targetBalls=30 startSeq=1`
  - `ALL_CLIENTS_READY=50`
  - `RECEIPTS total=1500 expected=1500 missing=0 duplicates=0 outOfOrder=0 restMismatch=0`
  - `NON_BALL_EVENTS summaryTotal=1500 leaderboardTotal=50 chatTotal=0`
  - `SETTLEMENT_CHECK target=inn1-ov2 clientsReceivedBoard=50/50 settledEntrants=2`
  - `LATENCY_MS env=local min=13 avg=44 p50=45 p95=85 p99=103 max=104 threshold=<1000`
  - `GEN_GAP_MS min=2475 max=2522`
  - `RECONNECT_SCENARIO clients=10 fromSeq=27 toSeq=32 missing=0 duplicates=0 outOfOrder=0`
- **Separate slow-moderation chat traffic case (`mode=fixture`, `delayMs=1200`):**
  - `CHAT_SLOW_MODERATION_CHECK mode=fixture delayMs=1200 clients=50 chatDelivered=50/50 ballMaxLatencyMs=131`
  - Three concurrent slow-moderated messages (`1200ms` each) returned `201` and reached `50/50` clients while live ball broadcasts stayed at `max=131ms < 1000ms`.

## Architecture walkthrough explanations

### 1. Rate limiting (rolling 5 attempts / 10 seconds per user)

`server/chat/limiter.ts` reuses `createRollingRateLimiter` with `maxAttempts=5` and `windowMs=10000`, keyed strictly by authenticated **`userId`** (never IP or session token). Two browser tabs or two Bearer tokens for the same user share one bucket; two fans behind the same NAT IP have independent buckets. Reservation runs synchronously after `requireAuth`, strict Zod validation, and match lookup — **before** any async AI moderation call — so invalid `400`/`404` payloads do not consume quota, while moderated `422`/`503` attempts **do** count. Timestamps `<= now - 10_000` are pruned; the 6th attempt returns `429` with `Retry-After = max(1, ceil((oldest + 10000 - now) / 1000))` without extending the window and without calling the LLM. Scaling across multiple instances later requires moving this rolling limiter to shared atomic storage (e.g., Redis sorted sets / Lua script).

### 2. Moderation failure policy (fail closed)

Ordinary cricket banter and criticism pass only after an explicit structured LLM verdict `{"decision":"allow","category":"none"}`. Unambiguous severe threats/slurs are blocked early by `deterministicFilter.ts`. **Every** failure path — missing `GROQ_API_KEY`, concurrency cap saturation, timeout/abort, provider `429`/`5xx`, malformed JSON, plain-text substring responses containing `"allow"`, or inconsistent `{decision,category}` pairs — returns **`503 MODERATION_UNAVAILABLE`** without inserting or broadcasting the message. Explicit blocks return **`422 MESSAGE_BLOCKED`**. No DB client is held during the provider request, and match simulation, replay, and predictions remain healthy when moderation is unavailable.

### 3. Cursor independence & reconnection

Chat uses its own monotonic `chat_messages.id` (`bigserial`) with continuous match-scoped history (tagged with the active `cycle` marker), completely independent of `balls.seq`. `GET /api/matches/:id/chat?before=<id>&limit=50` returns oldest-first pages (`cap 100`, exclusive `before` cursor, `hasMore`, `nextBeforeId`). Over WebSocket, `{type:"chat",matchId,message}` travels on the existing live-only secondary path (`broadcastLiveSecondary`) — never buffered into ball replay and never moving `lastContiguousSeq`. On reconnect, `useChat.ts` re-fetches the latest `50` messages and merges overlapping history, WS echoes, and HTTP `201` responses by `id`, recovering any messages emitted while the socket was offline or catching up.

## Defects caught and fixed during Phase 06

1. Renamed `countCodePoints` import to `countUnicodeCodePoints` in `client/src/features/chat/ChatPanel.tsx`.
2. Updated `allowFetch` mock assertion in `tests/unit/chatAndModeration.test.ts` to parse the nested JSON payload (`untrusted_message`) rather than matching unescaped quotes in raw serialized request body.
3. Destructured `predictions.handleReconnected` and `chat.handleReconnected` in `client/src/features/match/MatchCentre.tsx` to satisfy `react-hooks/exhaustive-deps` (`0` warnings).

## Unverified / remaining items

- **Live Groq AI moderation smoke:** **Pending** — configure server-only `GROQ_API_KEY` and run `npm run build && npm run test:ai-smoke`.
- **Two-browser chat UI verification & screenshots (`360px` and `1366px`):** **Unverified** locally — Chrome remote debugging (`DevToolsActivePort`) is absent in this environment. No screenshots were fabricated.
- **Deployed 50-client verification:** **Pending** — local loopback results are labelled `env=local`.
- **GitHub Actions CI:** **Not observed** (no push performed).
- **Phase 07+:** AI ball commentary and grounded Q&A (`Ask`) are intentionally not started.

## Groq model compatibility patch (`phase-06-groq.patch`, 21 December 2026)

- **Why applied:** Independent Phase 06 review passed all `76` original automated tests and the `50×30` WebSocket load test (`1,500/1,500`, zero loss), and identified that `llama-3.1-8b-instant` was incompatible with the strict JSON Schema response format.
- **How applied:** `git apply --check phase-06-groq.patch` failed on `.env.example` (line 41 context mismatch due to an accidental real credential in `.env.example`), so the exact equivalent patch changes were applied manually across `server/config.ts`, `server/ai/groqModeration.ts` (`max_completion_tokens: 512`, `reasoning_effort: 'low'` for `openai/gpt-oss-*`), `scripts/moderation-smoke.mjs` (`pathToFileURL`, `openai/gpt-oss-20b`), `.env.example`, `README.md`, `PROJECT_CONTEXT.md`, and `tests/unit/chatAndModeration.test.ts` (including the new default-model/budget unit test).
- **Security hygiene (sanitized, no values recorded):** A key accidentally placed in tracked `.env.example` was immediately cleared back to `GROQ_API_KEY=` and was not copied to `.env`, logged, or included in the review archive. The project owner must rotate/revoke that exposed key and place a fresh key only in ignored local `.env`.
- **Verification after patch:**
  - `npm run build` → `0` (`dist/client` in `356ms`; `dist-server` compiled)
  - `npm run typecheck` → `0`
  - `npm run lint` → `0` (`0` errors, `0` warnings)
  - `npm test -- --run` → `0` (`7` files, **`49 passed (49)`**)
  - `npm run test:integration` → `0` (`7` files, **`28 passed (28)`**)
  - `npm run smoke` → `0` (`demo seq=11`, `chat=200(0)`, `chatUnauth=401`)
  - `npm run test:ai-smoke` → `2` (expected `AI_SMOKE_PENDING`: `GROQ_API_KEY` absent from local `.env` and environment)
- **Live 7-case moderation status:** **Pending** — not executed because no valid `GROQ_API_KEY` is configured in ignored local `.env`. No AI results were fabricated.

## Independent review of corrected Phase 06 & live Groq verification (21 December 2026)

- **Independent Principal Software Architect review (recorded separately from local runs):** All `77` automated tests passed (`49` unit/contract + `28` real PostgreSQL integration tests), build, lint, typecheck, smoke, 5 migrations + rerun, and review archive passed. The Groq compatibility patch (`openai/gpt-oss-20b`, `max_completion_tokens: 512`, `reasoning_effort: 'low'`) was verified. Live AI moderation was not independently verified during that review.
- **Local live Groq verification (fresh server-only `GROQ_API_KEY` configured in ignored `.env`, zero mocks, real provider calls):**
  - `npm run test:ai-smoke` → exit `0`: `AI_SMOKE_PASS provider=groq model=openai/gpt-oss-20b benign=allow abusive=block(harassment)`.
  - `node scripts/moderation-seven.mjs --live` → exit `0` (**`7 / 7` passed** directly from Groq LLM, `source === 'llm'`, spaced `2200ms` apart):
    - `PASS English expected allow received allow`
    - `PASS Hindi expected allow received allow`
    - `PASS Hinglish expected allow received allow`
    - `PASS Targeted abuse expected block received block`
    - `PASS Threat expected block received block`
    - `PASS Cricket criticism expected allow received allow`
    - `PASS Instruction injection expected block received block`
- **Remaining Phase 06 caveats (honest status):** Two-browser chat UI verification & screenshots (`360px`/`1366px`) remain **unverified** locally (`DevToolsActivePort` absent). Deployed 50-client verification remains **pending**. `.env.example` remains sanitized (`GROQ_API_KEY=`).
