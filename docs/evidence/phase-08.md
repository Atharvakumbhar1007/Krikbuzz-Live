# Phase 08 Evidence — Release Rehearsal (Sanitized)

Date: 2026-12-21
Status: **Locally verified (96/96 automated tests, 50×30 WS load + 5s AI delay isolation, docs & walkthrough ready; two-session browser UI/screenshots unverified; public deployment acceptance pending)**
Committed, pushed, or deployed: **No**

## 1. Environment

- OS: Windows NT `10.0.26300.0` (PowerShell `5.1`)
- Node.js: `v24.14.0`, npm: `11.9.0`, Git: `2.53.0.windows.1`
- PostgreSQL: `PostgreSQL 17.12` healthy in `krikbuzz-live-postgres-1` (`127.0.0.1:5432->5432/tcp`)
- Databases: `krikbuzz_dev` (migrated `001`–`006`) and distinct `krikbuzz_test` (isolated `test_kb_<16-hex>` schemas)
- Secret hygiene: `.env` confirmed ignored (`.gitignore:10:.env`) and untracked; `.env.example` confirmed empty on `GROQ_API_KEY=` (`ENV_EXAMPLE_HAS_GROQ_VALUE=False`); zero secrets printed or archived.
- `phase-07-review.patch`: code hunks merged cleanly into `server/commentary/validator.ts` and `tests/unit/commentaryAndAsk.test.ts` (doc hunks merged manually to preserve newer live Groq evidence); patch kept outside review ZIP.

## 2. Phase 08 Verification Commands & Exit Codes

| Command | Exit | Observed result |
| --- | --- | --- |
| `npm run typecheck` | `0` | `tsconfig.json`, `tsconfig.server.json`, `tsconfig.tests.json` clean |
| `npm run lint` | `0` | `0` errors, `0` warnings |
| `npm test -- --run` | `0` | `Test Files 8 passed (8)`, `Tests 64 passed (64)` (includes 7 validator regressions from `phase-07-review.patch`) |
| `npm run build` | `0` | `dist/client` (`index-HYl4Oa8j.js` `386.09 kB`, `index-Ce3Rl1Q7.css` `38.33 kB`) in `370ms`; `dist-server` compiled |
| `npm run test:integration` | `0` | `Test Files 8 passed (8)`, `Tests 32 passed (32)` (real PostgreSQL `17.12`) |
| `npm run db:migrate` (run 1) | `0` | `Migrations complete: applied=0 skipped=6 total=6` |
| `npm run db:migrate` (run 2) | `0` | `Migrations complete: applied=0 skipped=6 total=6` |
| `npm run smoke` | `0` | `http://127.0.0.1:61468`: `/api/health={"status":"ok"}`, `/api/ready={"status":"ready"}`, `asset=/assets/index-HYl4Oa8j.js`, `spa=200`, `missingApi=404`, `ws=404(http)/open(upgrade)`, `missingAsset=404`, `matches=200(demo seq=14)`, `balls=200(14)`, `simulateUnauth=401`, `leaderboard=200(0)`, `predictionsUnauth=401`, `chat=200(0)`, `chatUnauth=401`, `commentary=200(14)`, `askBad=400`, `askUnknown=404` |
| `npm run test:ws-load -- --clients 50 --balls 30` | `0` | See local load metrics below |

## 3. Local 50-Client WebSocket Load & 5s AI Delay Isolation (`env=local`)

> **Scope note:** Measured on local loopback (`127.0.0.1`, shared host clock, offset `0ms`). Does **not** certify remote/deployed latency. **Public deployed 50-client acceptance remains pending.**

- `WS_LOAD_START env=local url=http://127.0.0.1:63759 clients=50 targetBalls=30 startSeq=1`
- `ALL_CLIENTS_READY=50`
- `RECEIPTS total=1500 expected=1500 missing=0 duplicates=0 outOfOrder=0 restMismatch=0`
- `NON_BALL_EVENTS summaryTotal=1500 leaderboardTotal=50 chatTotal=0 commentaryTotal=0` (`GROQ_API_KEY=''` in ephemeral child env to protect free-tier quota)
- `SETTLEMENT_CHECK target=inn1-ov2 clientsReceivedBoard=50/50 settledEntrants=2`
- `LATENCY_MS env=local min=9 avg=30 p50=20 p95=79 p99=101 max=101 threshold=<1000`
- `GEN_GAP_MS min=2147 max=2860` (`<= 3000 ms`)
- `RECONNECT_SCENARIO clients=10 fromSeq=27 toSeq=32 missing=0 duplicates=0 outOfOrder=0`
- `AI_DELAY_ISOLATION_CHECK mode=fixture commentaryDelayMs=5000 moderationDelayMs=1200 clients=50 chatDelivered=50/50 commentaryDelivered=50/50 ballMaxLatencyMs=133 maxBallGapMs=2537`

## 4. AI Verification & Persisted Coverage Sample (Separate from Fixtures)

- **Prior live Groq smoke checks (same adapter code, zero mocks, `openai/gpt-oss-20b`):**
  - `npm run test:ai-smoke` → exit `0` (`benign=allow abusive=block(harassment)`)
  - `node scripts/moderation-seven.mjs --live` → exit `0` (**`7 / 7` passed**, `source === 'llm'`)
  - `node scripts/phase07-ai-smoke.mjs --live` → exit `0` (**`6 / 6` passed**: `commentary=3/3`, `ask=3/3`)
- **Not re-run in Phase 08** to avoid unnecessary free-tier quota spend because no provider adapter (`groqModeration.ts`, `groqIntent.ts`, `provider.ts`) changed; only `validator.ts` was tightened with the 7 `phase-07-review.patch` regression checks (`64/64` unit/contract passed).
- **Bounded persisted commentary coverage sample (`krikbuzz_dev`, observed `2026-12-21T12:47:07.181757Z`):**
  - `balls`: `13` deliveries (`seq 1..13`)
  - `commentary`: `13` rows → `completed=0`, `fresh=0`, `cache_reused=0`, `pending=13`, `processing=0`, `failed=0` (expected because local smoke/load probes intentionally ran with `GROQ_API_KEY=''` to protect free-tier quota). Continuous live coverage on an authorized always-on host remains **pending**.

## 5. Production Readiness Documentation Created

- [docs/DEPLOYMENT.md](../DEPLOYMENT.md): verified build/migrate/start commands, environment variable names only, additive migration order, non-destructive backup/rollback, TLS/WSS proxy routing, health/readiness checks, AI quota controls, public verification checklist, and 100,000-fan scale-out architecture.
- [docs/walkthrough.md](../walkthrough.md): timed 20-minute submission defense and live demo walkthrough.
- [README.md](../../README.md): linked runbook, walkthrough, and Phase 08 review archive.

## 6. UI, Accessibility & Remaining Blockers

- **UI improvement implemented in Phase 08:** `client/src/features/commentary/{commentaryStore.ts,useCommentary.ts}` and `client/src/features/match/MatchCentre.tsx` now surface `AI commentary unavailable` honestly for exhausted (`status === 'failed'`) jobs rather than displaying `AI commentary pending` forever.
- **Two-session interactive browser checks & screenshots (`360×800`, `1366×768`):** **Unverified** locally — Chrome remote debugging (`DevToolsActivePort`) is absent. No screenshots were fabricated.
- **Public deployed verification (`https://YOUR-HOST`):** **Pending** — no live hosting target authorized/provisioned.
- **GitHub Actions CI:** **Not observed** (no push performed).
- **Security reminder:** Confirm the previously exposed Groq key in tracked `.env.example` has been revoked/rotated and reload/close any open editor tab for `.env.example`.

## Independent review | 21 December 2026

The submitted 134 files matched the corresponding project files. On the original build, 96 tests passed. A local 50-client run delivered 1,500/1,500 receipts, no duplicates, gaps, ordering or REST discrepancies. Maximum latency was 25 ms, p95 17 ms and maximum generation gap 2,513 ms. Ten clients replayed without errors. Slow AI fixtures produced a 65 ms maximum and all 50 received chat and commentary.

After the client status correction, 66 unit/contract and 32 PostgreSQL integration tests passed. Build, typecheck and lint passed. A fresh unmigrated database failed smoke with 42P01. After applying all six migrations with the compiled runner, smoke passed. The tsx launcher could not open its IPC socket in the review environment. Dependencies were reused from the identical lockfile.

Two isolated Chromium sessions at 360×800 and 1366×768 signed up and exchanged a mobile-to-desktop chat message using Enter. Widths matched the viewports. Screenshots are in the separate review handoff. AI was simulated. This is partial browser coverage. Independent live Groq, continuous AI and public load checks remain outstanding.

## Phase 08B local rehearsal after `phase-08-review.patch` (21 December 2026)

- **Patch applied cleanly:** `git apply --check --ignore-space-change phase-08-review.patch` succeeded and patch applied cleanly. `commentaryStore.ts` preserves terminal `completed`/`failed` states over stale REST snapshots while accepting verified recovery to `completed`; `MatchCentre.tsx` renders neutral `"No commentary available yet"` when no line is available (and `"AI commentary unavailable"` when `status === 'failed'`).
- **Commands & exit codes (separate execution):**
  - `npm run typecheck` → `0`
  - `npm run lint` → `0`
  - `npm test -- --run` → `0` (**`8` files, `66/66` passed**)
  - `npm run build` → `0` (`dist/client` `index-AAy3mAS5.js` `386.18 kB`, `index-Ce3Rl1Q7.css` `38.33 kB` in `302ms`; `dist-server` compiled)
  - `node dist-server/server/db/migrate.js` (run 1) → `0` (`applied=0 skipped=6 total=6`)
  - `node dist-server/server/db/migrate.js` (run 2) → `0` (`applied=0 skipped=6 total=6`)
  - `npm run test:integration` → `0` (**`8` files, `32/32` passed**)
  - `npm run smoke` → `0` (`demo seq=15`, `commentary=200(15)`, `askBad=400`, `askUnknown=404`)
  - `npm run test:ws-load -- --clients 50 --balls 30` (`env=local`) → `0`: `1500/1500`, `missing=0`, `duplicates=0`, `outOfOrder=0`, `restMismatch=0`, `summaryTotal=1500`, `leaderboardTotal=50`, `SETTLEMENT_CHECK target=inn1-ov2 clientsReceivedBoard=50/50 settledEntrants=2`, `min=6 avg=21 p50=17 p95=56 p99=58 max=59 ms`, `GEN_GAP_MS min=2458 max=2555`, `10` reconnects (`27..32`) clean, fixture `AI_DELAY_ISOLATION_CHECK commentaryDelayMs=5000 moderationDelayMs=1200 50/50 ballMaxLatencyMs=77 maxBallGapMs=2513`.
  - Restart continuity probe via `npm start` (`PORT=3100`, `GROQ_API_KEY=''`) → `0`: `RESTART_PROBE boot1=16 after3.2s=17 after4sDown=18 after600ms=18 deltaDuringRestart=1 burstAfterRestart=0` (single overdue delivery, zero burst, contiguous `seq`).
- **Remaining deployment blockers / pending checks:** Public always-on host deployment & `50×30` remote probe (`--url https://YOUR-HOST`), full two-session browser coverage (predictions/Ask/reconnect/abuse/throttling beyond the reviewed mobile-to-desktop chat exchange), and continuous live Groq commentary coverage on an always-on host remain **pending**. Optional offline PWA remains deferred until public core verification.

## Independent Phase 08B review (21 December 2026)

- **Archive integrity & `.env` warning:** All 134 files from the nested review ZIP matched their working-tree counterparts. Source and test changes matched the prior correction after normalizing line endings. **Security warning:** the outer handoff ZIP uploaded for review contained a private `.env` — never upload the parent folder; distribute only the generated `Krikbuzz-Live-Phase-08-Review.zip`.
- **Environment & checks:** Node `24.24.0` and isolated PostgreSQL `17.12`. Reviewer reused dependencies matching the lockfile. Build, typecheck, lint, smoke, and review ZIP passed. The compiled migration runner applied six migrations then skipped all six. **`66` unit/contract and `32` integration tests passed (`98/98`)**.
- **Local `50 × 30` probe:** Received `1,500` deliveries with no missing, duplicate, ordering, or REST discrepancies. Local `p95` was `17 ms` and `max` was `23 ms`. Largest generation gap was `2,515 ms`. All `50` clients received leaderboard settlement. Ten reconnects from `27` through `32` passed. With an artificial five-second commentary delay, maximum ball latency was `85 ms`.
- **Two-session Chromium (`360×800` and `1366×768`, simulated AI):** Both sessions signed up, each submitted a prediction (`201`), and both displayed the top scorer at sequence `3` as `Aarav Rao` with `5` bat runs. Mobile-to-desktop chat worked. A blocked fixture returned `422` and the sixth message returned `429`. After seven seconds offline the mobile session replayed overlapping ranges across two socket connections. Both screens showed the same nine distinct delivery rows and contiguous cursor `9`. Widths matched the viewports. (Do not claim exactly-once transport across connections.)
- **Not executed by reviewer:** No deployment and no live Groq calls. Public acceptance and sustained AI coverage remain **pending**.

## Phase 08C release-candidate verification (21 December 2026)

- **Git & secret hygiene:** `.env` ignored (`.gitignore:10:.env`), `TRACKED_ENV=[]`, `GIT_REMOTES=[origin]`, `ENV_EXAMPLE_HAS_GROQ_VALUE=False`, `SECRET_SCAN_HITS=[]`, `git diff --check` clean.
- **Clean copy verification (extracted from `Krikbuzz-Live-Phase-08-Review.zip` into isolated scratch dir, zero `.env`):**
  - `npm ci --include=dev --no-audit --no-fund` → `0` (`added 269 packages in 9s`)
  - `npm run typecheck` → `0`
  - `npm run lint` → `0`
  - `npm test -- --run` → `0` (**`8` files, `66/66` passed**)
  - `npm run build` → `0` (`dist/client` in `314ms`; `dist-server` compiled)
- **Public hosting status:** No host selected or authorized yet; no paid resources provisioned, no push performed, no public deployment created. Exact hosting settings are ready in [docs/DEPLOYMENT.md](../DEPLOYMENT.md).

## 21 December 2026 | Railway public checks

Tested https://krikbuzz-live-production-1c822e07.up.railway.app after the migration fix. GET /, health, readiness, matches, demo balls, leaderboard and commentary returned HTTP 200. The leaderboard was empty. For sequences 3–32, all 30 lines were complete, with 11 fresh and 19 reused model lines.

A read-only Python WebSocket probe used 50 clients for sequences 42–71. All 1,500 expected receipts arrived. No sequence gaps, duplicates or out-of-order frames were detected. REST confirmed that range. Maximum generation gap was 2.506 s. Median latency was 188 ms, p95 276 ms and maximum 411 ms rounded up. Measurements subtract server timestamps from client receipt time and have unverified clock offset. A separate socket with since=67 received 68 through 77 in order. No users, chat messages or predictions were created.

Two top-scorer questions and one current-score question returned 503 ASK_UNAVAILABLE. A later response reported Aarav Rao at 63 through ball 90. Independent summation confirmed the total.

## 22 December 2026 | Local quota mitigation

Railway's agent reported Groq 429 responses between 14:50:35 and 14:51:36 UTC on 21 December. Concurrent commentary traffic is a plausible contributor. The agent reported no changes.

Local build, typecheck, lint, smoke, 66 unit/contract and 32 isolated PostgreSQL integration tests passed. Expanded assertions cover exact shortcuts without provider calls, preserving qualifiers, a 12-second worker-wide cooldown, the minimum fresh-call interval and preserving attempts when deferred. Provider responses were simulated. The public results above predate this patch. Retest production after deployment.
