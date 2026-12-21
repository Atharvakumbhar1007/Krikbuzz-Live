# Phase 07 Evidence (Sanitized)

Date: 2026-12-21
Status: **Locally verified (89/89 automated tests, 50×30 WS load + 5s AI delay isolation, live Groq 6/6 smoke; browser UI/screenshots at 360px/desktop unverified; deployed 50-client test pending)**
Phase 08 started: **No**
Committed, pushed, or deployed: **No**

## Phase 06 independent review & live Groq verification (separate from Phase 07)

- **Independent Principal Software Architect review of corrected Phase 06:** All `77` automated tests passed (`49` unit/contract + `28` real PostgreSQL integration), build, lint, typecheck, smoke, 5 migrations + rerun, and archive passed. The Groq compatibility patch (`openai/gpt-oss-20b`, `max_completion_tokens: 512`, `reasoning_effort: 'low'`) was verified. Live AI moderation was not independently verified during that review.
- **Local live Groq verification (Phase 06, zero mocks, fresh `GROQ_API_KEY` in ignored `.env`):**
  - `npm run test:ai-smoke` → exit `0`: `AI_SMOKE_PASS provider=groq model=openai/gpt-oss-20b benign=allow abusive=block(harassment)`.
  - `node scripts/moderation-seven.mjs --live` → exit `0`: **`7 / 7` passed** directly from Groq LLM (`source === 'llm'`, spaced `2200ms`).

## Local environment (Phase 07)

- OS: Windows NT `10.0.26300.0` (PowerShell `5.1`)
- Node.js: `v24.14.0`, npm: `11.9.0`, Git: `2.53.0.windows.1`
- PostgreSQL: `PostgreSQL 17.12` healthy in `krikbuzz-live-postgres-1` (`127.0.0.1:5432->5432/tcp`)
- Databases: `krikbuzz_dev` (migrated `001`–`006`) and distinct `krikbuzz_test` (isolated `test_kb_<16-hex>` schemas per test and ephemeral load probe)
- Port note: unrelated container `jobmarketiq-frontend` occupies `0.0.0.0:3000` and `0.0.0.0:5173`; left untouched. Direct `npm start` probe used `PORT=3100`.
- Dependencies added: none (`package-lock.json` unchanged).
- Migrations `001_foundation.sql` through `005_chat.sql`: untouched.
- `.env.example` hygiene: `GROQ_API_KEY=` confirmed empty (`ENV_EXAMPLE_HAS_GROQ_VALUE=False`).

## Commands executed and exit codes

| Command | Exit code | Observed result |
| --- | --- | --- |
| `npm ci --no-audit --no-fund` | `0` | `added 269 packages in 12s` |
| `npm run db:migrate` (run 1) | `0` | `Migrations complete: applied=1 skipped=5 total=6`, `Applied: 006_commentary.sql` |
| `npm run db:migrate` (run 2) | `0` | `Migrations complete: applied=0 skipped=6 total=6` |
| `npm run build` | `0` | `dist/client` (`index-Dt4piXzo.js` `385.48 kB`, `index-Ce3Rl1Q7.css` `38.33 kB`) in `406ms`; `dist-server` compiled |
| `npm run typecheck` | `0` | `tsconfig.json`, `tsconfig.server.json`, and `tsconfig.tests.json` clean |
| `npm run lint` | `0` | `0` errors, `0` warnings |
| `npm test -- --run` | `0` | `Test Files 8 passed (8)`, `Tests 57 passed (57)` (`health.test.ts`: 10, `cricket.test.ts`: 8, `commentaryAndAsk.test.ts`: 8, `chatAndModeration.test.ts`: 7, `realtimeAndStore.test.ts`: 6, `predictionsAndStore.test.ts`: 6, `healthClient.test.ts`: 6, `authValidation.test.ts`: 6) |
| `npm run test:integration` | `0` | `Test Files 8 passed (8)`, `Tests 32 passed (32)` (`db.test.ts`: 9, `auth.test.ts`: 5, `matches.test.ts`: 5, `realtime.test.ts`: 4, `predictions.test.ts`: 3, `commentaryAndAsk.test.ts`: 3, `chat.test.ts`: 2, `startupRecovery.test.ts`: 1) |
| `npm run smoke` | `0` | `http://127.0.0.1:51275`: health/ready/asset/SPA/404s, `ws=404(http)/open(upgrade)`, `matches=200(demo seq=13)`, `balls=200(13)`, `commentary=200(13)`, `askBad=400`, `askUnknown=404` (`GROQ_API_KEY=''` in child env to avoid burning free-tier quota) |
| Direct `npm start` probe (`PORT=3100`) | `0` | `START_PROBE home=200 health=200 ready=200 matches=200(seq=13) commentary=200 badAsk=400 wsHttp=404 wsUpgrade=true missApi=404 missAsset=404` |
| `npm run test:p7-ai-smoke` (no `--live`) | `0` | `PHASE07_AI_SMOKE_SKIPPED` cleanly by default |
| `node scripts/phase07-ai-smoke.mjs --live` (run 1) | `1` | `commentary=1/3` (`wide`/`bowled` hit `validation_length_out_of_bounds`), `ask=3/3` (6 real Groq calls) |
| `node scripts/phase07-ai-smoke.mjs --live` (run 2, after prompt refinement) | `0` | `PHASE07_AI_SMOKE_SUMMARY commentary=3/3 ask=3/3 totalFailed=0` (6 real Groq calls) |
| `npm run test:ws-load` (**local**) | `0` | `50×30` (`1500/1500`, `max=145ms`, `SETTLEMENT_CHECK 50/50`, `10` reconnects) + fixture `AI_DELAY_ISOLATION_CHECK` (`5000ms` commentary + `1200ms` moderation, `50/50`, `ballMaxLatencyMs=82ms`, `maxBallGapMs=2506ms`) |

## Real vs fixture-backed AI verification (Phase 07)

- **Real Groq `openai/gpt-oss-20b` calls (`scripts/phase07-ai-smoke.mjs --live`, total 12 calls across 2 runs, zero mocks):**
  - Run 1 (`commentary=1/3`, `ask=3/3`): `four` passed (`"A clean four, the ball sails over the boundary for four runs."`); `wide` and `bowled` returned valid JSON rejected by `validation_length_out_of_bounds`; all 3 Ask intents (`score`, `batter_runs` → `Aarav Rao`, `unsupported_weather`) passed.
  - Prompt refinement (`server/commentary/provider.ts`): requested 20–95 character single sentences with neutral outcome examples and prohibited trajectory exaggerations (`sails over`), while keeping every safety check in `validator.ts` strict (and splitting `too_short` vs `too_long`).
  - Run 2 (**`commentary=3/3`, `ask=3/3`, `totalFailed=0`**):
    - `PASS commentary[four] provider=groq model=openai/gpt-oss-20b provenance=fresh line="Four ball, 4 runs recorded."`
    - `PASS commentary[wide] provider=groq model=openai/gpt-oss-20b provenance=fresh line="Wide ball, 1 extra run added."`
    - `PASS commentary[bowled] provider=groq model=openai/gpt-oss-20b provenance=fresh line="Wicket falls, bowled on that delivery."`
    - `PASS ask[score] intent=score innings=null player=null`
    - `PASS ask[batter_runs] intent=batter_runs innings=null player=Aarav Rao`
    - `PASS ask[unsupported_weather] intent=unsupported innings=null player=null`
  - *Transparency note:* Because the refined prompt includes neutral outcome examples, Groq closely mirrored those concise phrasings for `wide` and `bowled`. Real model responses passed all delivery-only, numeric, markup, name, and single-sentence validator checks.
- **Fixture-backed verification (passed):**
  - `tests/unit/commentaryAndAsk.test.ts` (8 tests): validator across all 9 outcomes + invalid/hallucinated/HTML/multiline/names/numbers/extras-to-batter, fact keys, store merge/dedup/retention, Groq provider/classifier fake-fetch error paths (`429`, timeout, malformed JSON, missing key, validation failure), prompt/SQL injection filter, roster/question verification.
  - `tests/integration/commentaryAndAsk.test.ts` (3 tests, real PG `17.12`): atomic job enqueue, stale lease recovery, `429` retry backoff, backfill idempotency, finite cache `fresh` vs `cache_reused`, REST range bounds/404, non-blocking `5s` delayed AI commentary, and grounded Ask answers matched directly against independent SQL (ties, extras excluded from batters, partial over, completed over, blank history, `400`/`404`/`429`+`Retry-After`/`503`).

## Local 50-client WebSocket load & 5s AI delay isolation (`env=local`)

> **Scope note:** Local loopback run (`127.0.0.1`, shared host clock, offset `0ms`). Does **not** certify remote/deployed latency. **Deployed 50-client verification remains pending.**

- **Production `50×30` run (`GROQ_API_KEY=''` in ephemeral child env to keep free-tier quota intact and prove uninterrupted simulation without AI credentials):**
  - `WS_LOAD_START env=local url=http://127.0.0.1:49997 clients=50 targetBalls=30 startSeq=0`
  - `ALL_CLIENTS_READY=50`
  - `RECEIPTS total=1500 expected=1500 missing=0 duplicates=0 outOfOrder=0 restMismatch=0`
  - `NON_BALL_EVENTS summaryTotal=1450 leaderboardTotal=50 chatTotal=0 commentaryTotal=0`
  - `SETTLEMENT_CHECK target=inn1-ov2 clientsReceivedBoard=50/50 settledEntrants=2`
  - `LATENCY_MS env=local min=16 avg=58 p50=52 p95=137 p99=142 max=145 threshold=<1000`
  - `GEN_GAP_MS min=1667 max=2704` (note: `min=1667` is the initial overdue catch-up tick on a fresh `startSeq=0` schema)
  - `RECONNECT_SCENARIO clients=10 fromSeq=26 toSeq=31 missing=0 duplicates=0 outOfOrder=0`
- **Concurrent `5000ms` commentary delay + `1200ms` moderation delay check (`mode=fixture`):**
  - `AI_DELAY_ISOLATION_CHECK mode=fixture commentaryDelayMs=5000 moderationDelayMs=1200 clients=50 chatDelivered=50/50 commentaryDelivered=50/50 ballMaxLatencyMs=82 maxBallGapMs=2506`

## Defects caught and fixed during Phase 07

1. `server/commentary/worker.ts`: moved `backfillMissingJobs` to startup and idle `'empty'` poll cycles so hot live delivery wakes skip full table scans.
2. `server/ask/service.ts`: pluralized `four`/`fours` and `six`/`sixes` cleanly for single boundary counts.
3. `server/commentary/provider.ts` & `validator.ts`: tightened neutral single-sentence length guidance (`20–95` chars) after live run 1 returned `validation_length_out_of_bounds` on `wide`/`bowled`, and split `too_short`/`too_long` diagnostics.
4. `scripts/smoke.mjs` & `scripts/ws-load-probe.mjs`: cleared `GROQ_API_KEY` inside ephemeral test child servers so routine local verification never consumes free-tier Groq quota; replaced `file://` dynamic imports in `ws-load-probe.mjs` with `pathToFileURL`.
5. `tests/unit/commentaryAndAsk.test.ts` & `tests/integration/commentaryAndAsk.test.ts`: fixed strict TypeScript `noUncheckedIndexedAccess` / non-null assertions, HTML/number-word validator expectations, test clock alignment with PG `now()`, and `dismissed_id` on the bowled fixture row.

## Unverified / remaining items

- **Browser UI & screenshots (`360px` and `1366px`):** **Unverified** locally — Chrome remote debugging (`DevToolsActivePort`) is absent. No screenshots were fabricated.
- **Deployed 50-client verification:** **Pending** — local loopback results are labelled `env=local`.
- **GitHub Actions CI:** **Not observed** (no push performed).
- **Security reminder:** Rotate/revoke the Groq key previously exposed in tracked `.env.example` (now cleared to `GROQ_API_KEY=`) if not already done, and ensure any open editor tab for `.env.example` is reloaded/closed.
- **Phase 08:** Not started.

## Independent review patch merged (21 December 2026, `phase-07-review.patch`)

- **Independent local review findings (separate from local runs):** Submitted snapshot passed `57` unit/contract + `32` PostgreSQL tests; Chromium `360`/`1366` showed stored top scorer `Aarav Rao` (`5` bat runs through seq `3`) without horizontal overflow; local `50×30` probe recorded `1,500/1,500`, `p95=22ms`, `max=28ms`, gap `2,518ms`, `10` reconnects clean, and `5s` delayed AI fixture `max=94ms`. Direct probes caught contradictory scoring claims and unsupported free-hit/victory claims.
- **Corrections merged into source (preserving newer local live Groq evidence):**
  - Merged `server/commentary/validator.ts` contradictory-outcome and unsupported-claim (`free-hit`, `win`/`won`/`victory`/`match-winning`/`century`/`target`) checks and `no runs` pluralization.
  - Merged 7 regression tests into `tests/unit/commentaryAndAsk.test.ts` (bringing unit/contract tests to `64/64` and total tests to `96/96`).
  - Updated `client/src/features/commentary/{commentaryStore.ts,useCommentary.ts}` and `client/src/features/match/MatchCentre.tsx` to display `AI commentary unavailable` honestly for exhausted (`status === 'failed'`) jobs rather than `AI commentary pending` forever.
  - Kept `phase-07-review.patch` outside the review archive.
