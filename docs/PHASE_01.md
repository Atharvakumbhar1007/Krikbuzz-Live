# Phase 01 | Paste this entire file into Google Antigravity

Act as the local implementation engineer for Krikbuzz Live, India AI Open, Full Stack Developer · Build. Execute Phase 01 only in the currently opened project root. Read PROJECT_CONTEXT.md and PROGRESS.md first. If missing, ask for the supplied planning files. The official contract wins over suggestions. Do the work, run real tests, fix failures within scope and return evidence. Do not proceed to Phase 02.

## Objective

Establish a small production-buildable TypeScript application. Prove that a mobile browser can reach the exact health endpoint in development and production, and that migrations and a real PostgreSQL connection work. No auth, simulation, match data, WebSocket events, AI, chat, prediction features, mock scorecards or inactive buttons in this phase.

## Inspect before editing

1. Identify the project root, OS and shell. Check existing README, instructions, manifests, lockfiles, Git status, tracked changes, node --version, npm --version, docker --version and docker compose version. Do not print env contents, Git remote credentials or secrets. On Windows use compatible commands and Node scripts, not Bash-only npm scripts.
2. If this is an empty dedicated directory apart from the planning files, initialize the project here without nesting another krikbuzz-live folder. Initialize local Git only if no parent repo exists. If existing work exists, preserve it and adapt with minimal changes. Never reset, delete volumes, overwrite unrelated files, force push, create remote resources, deploy or spend money.
3. Give a brief implementation plan and then implement it. Use Node 24 LTS, npm and strict TypeScript, compatible stable dependencies, package-lock.json and one root package. Use the matching package manager if an existing repo requires it and document the difference. If a dependency is missing, continue independent work and report the exact blocker. Do not install global tools or alter system settings.

## Target structure

    PROJECT_CONTEXT.md   PROGRESS.md   README.md   .gitignore   .env.example
    package.json   package-lock.json   tsconfig.json   tsconfig.server.json
    vite.config.ts   eslint.config.js   compose.yaml   .github/workflows/ci.yml
    client/index.html   client/src/main.tsx   client/src/App.tsx   client/src/App.module.css
    server/app.ts   server/main.ts   server/config.ts   server/db/pool.ts
    server/db/migrate.ts   migrations/001_foundation.sql   shared/contracts.ts
    scripts/smoke.mjs   tests/contract/health.test.ts   tests/integration/db.test.ts
    docs/PHASE_01.md   docs/evidence/phase-01.md

Adjust paths for working tooling, explain changes, avoid unused files and mass scaffolding.

## Build

- Use React + Vite, Fastify, pg, Zod, Vitest, TypeScript and ESLint. Use one package.json with scripts dev, typecheck, lint, test, test:integration, db:migrate, build, start and smoke. Make dev start both processes and stop both cleanly. Vite proxies /api to Fastify and reserves /ws with ws:true for later. Avoid a premature socket server. Share a typed health response. Configure ESM imports, output paths and static assets so compiled Node runs without tsx. Ensure Vite does not erase the server build.
- Export a buildApp factory without side effects. GET /api/health must return HTTP 200 JSON exactly {"status":"ok"} with no extra fields. It is liveness, independent of the database. GET /api/ready separately performs a bounded SELECT 1, returning 200 when ready or sanitized 503 if unavailable. Use an injectable DB check for negative unit tests. Validate PORT and configuration at startup. Keep safe defaults for development and listen on 0.0.0.0 in production. Gracefully close HTTP and the pool on SIGTERM/SIGINT. Never log connection strings, authorization headers, tokens, passwords or full env objects.
- In production serve the built client and API on one port using @fastify/static or equivalent. Unknown /api/* must return a JSON 404. Never serve index.html for /api, /ws or a missing asset. A browser refresh of a valid client route must work. Use same-origin requests and no unnecessary CORS.
- Build a real minimal mobile-first home page with the Krikbuzz Live wordmark, cricket-inspired original styling and an accessible API connection indicator driven by the real health request. Display checking, connected and unavailable, with a working retry button on failure. No invented scores or misleading “Live match” label. Support 360px and desktop, high contrast, keyboard focus, accessible status announcements and reduced motion. Keep the page useful as a development diagnostic and document that the actual match interface arrives later.
- Provide Compose PostgreSQL with a named volume, loopback-only published port and healthcheck. Use a dedicated test DB or isolated randomly named test schema in a dedicated local test database. Document how to create the test DB on Windows and in CI. Read credentials from ignored local env. If needed generate random local-only credentials in a new ignored .env without displaying values or changing an existing file. Keep .env.example as variable names and safe placeholders only. Never expose DB variables via VITE_ or create fake real-looking keys. Ignore .env variants except .env.example, logs, coverage, dependencies and build output.
- Write a small migration runner for numbered SQL files, transaction per migration, ledger, deterministic ordering and safe rerun. Use a single client for transaction and migration locking. First migration creates only the users table needed next, UUID primary key, unique normalized email, display name, password_hash, role default fan constrained to fan/admin and UTC-aware created_at. No seeded user, raw password or admin API. Resolve migration paths in dev and compiled execution. No automatic destructive reset. Reject unsafe test targets, never fall back from TEST_DATABASE_URL to DATABASE_URL and never clean a shared schema. Use a fresh test schema, set the search path on the same connection and remove only the schema created by this run after a verified safety check.
- Add CI for clean npm ci, typecheck, lint, contract and PostgreSQL integration tests, build and production smoke using a disposable PostgreSQL service. No real secrets. Add README instructions for prerequisites, setup, scripts, troubleshooting and how to check health and readiness. State which capabilities actually exist.

## Execute and verify

Run from the project root. Adapt if required by the existing repository. Do not silently skip checks.

1. Run npm ci from the generated lockfile. Start local PostgreSQL via docker compose up -d if available, wait for health and prepare a separate safe test database. If Docker is absent, use an available dedicated local PostgreSQL instance. Never point tests at a remote or production DB.
2. Run npm run db:migrate twice on the dedicated development database. Confirm the second run applies zero additional migrations. Verify persistence after a harmless reconnect. Use integration tests to verify fresh migrations, rerun, valid default role, duplicate normalized email rejection, invalid role rejection and rollback on a deliberately failing test-only migration.
3. Run npm run typecheck, npm run lint, npm test -- --run, npm run test:integration and npm run build. Ensure the contract suite checks strict health body equality, JSON content type, ready success, sanitized failure, unknown API route, invalid configuration and application shutdown. Keep tests deterministic, with local integration separate. Never substitute a mock for the real DB suite.
4. Run npm run smoke. The script should launch the compiled production server on an available local port, poll for startup with a deadline, fetch /, a referenced built JS asset, /api/health, /api/ready, a missing API route and a missing asset. Check status, content types and bodies. Always terminate its own child and fail with nonzero exit on any mismatch. Never kill unrelated processes.
5. Start npm run dev, probe health through Vite, and check 360px and desktop in a browser if available. Confirm no horizontal overflow and test unavailable → Retry → connected by controlling the local API. Record observed results, or mark this unverified if browser tooling is unavailable. Stop only the processes you started. Check git diff --check, Git status and that .env is ignored. Inspect changed files for secrets, including untracked ones, without printing secret values. Do not claim GitHub Actions ran unless you actually observed it.
6. Fix phase-specific failures and rerun affected checks. Update PROJECT_CONTEXT.md with actual versions, layout, scripts and decisions. Append results to PROGRESS.md and docs/evidence/phase-01.md. Preserve the roadmap and earlier history. Redact all secrets and personal machine details.

## Acceptance and handoff

Only mark locally verified if clean install, lint, typecheck, contract tests, a real database migration and rerun, integration suite, build, production smoke and development proxy check all pass. Track unverified browser checks separately. A blocked check stays blocked. No invented test counts, empty passing test suites, TODO endpoints or disabled checks.

Return a concise report with the changed tree, exact commands and exit codes, test counts, health response, DB rerun result, evidence paths, screenshots if available, remaining issues and two simple interview explanations covering liveness versus readiness and why the final app uses a single origin. Include the actual reviewable source diff and new file contents or prepare a local review ZIP containing only reviewed source/configuration, lockfile, migrations, tests, planning docs and sanitized evidence. Exclude .git, .env and variants except .env.example, dependencies, local DB files, build output and the archive itself. Do not upload externally. Recommend meaningful commits without pushing or committing on my behalf.

Suggested commits

- chore: configure typed React and Fastify builds
- feat: add health checks and PostgreSQL migration runner
- test: verify contracts, database migrations and production startup
- docs: record local setup and phase 01 evidence

Stop after the report. Wait for code review before starting any later phase.
