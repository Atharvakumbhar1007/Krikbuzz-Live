# Phase 10 — UI/UX Polish, Design System & Sports Experience

## Objective

Transform Krikbuzz Live from a functional Phase 09 offline PWA into a cohesive, mobile-first, competition-grade sports application built around high-contrast stadium midnight navy surfaces, tabular statistics, accessible controls, and authentic AI/cricket UX — without altering database schemas, API contracts, WebSocket replay guarantees, or backend architecture.

## Design System (`client/src/styles/`)

- **`tokens.css`:** Defines the Krikbuzz Live CSS custom property palette:
  - Surfaces: `#080F1C` (`--bg-page`), `#0D1728` (`--bg-secondary`), `#111E31` (`--bg-card`), `#17263B` (`--bg-elevated`), `#0A1424` (`--bg-input`)
  - Accents: `#36E39A` live/emerald, `#A78BFA` AI/violet, `#38BDF8` boundary four/Coastal Strikers cyan, `#C084FC` boundary six, `#FB7185` wicket coral, `#FBBF24` prediction amber, `#F59E0B` Deccan Comets amber
  - Typography: Local system sans & monospace stacks (`--font-sans`, `--font-mono`) so zero network font requests block offline startup
  - Spacing & structure: 8px spacing tokens, consistent radii (`--radius-sm`/`md`/`lg`/`pill`), and high-contrast focus rings (`--focus-ring`)
- **`globals.css`:** Resets `box-sizing`, enforces `overflow-x: clip`, restores `[hidden] { display: none !important; }` over CSS grid/flex display utilities, provides `.tabularNums` & `.srOnly`, and respects reduced-motion scroll behavior.
- **`motion.css`:** Defines GPU-friendly `transform`/`opacity` keyframes (`kbScorePop`, `kbLivePulse`, `kbCardEventFour`, `kbCardEventSix`, `kbCardEventWicket`, `kbBallPop`, `kbSkeletonPulse`) capped under `380ms` and disabled globally under `@media (prefers-reduced-motion: reduce)`.

## Component Architecture

### Reusable UI Primitives (`client/src/components/ui/`)

All created primitives are actively used across features:

- `Button.tsx` — uniform primary/secondary/AI/ghost button variants with `40px+` touch targets
- `StatusBadge.tsx` — accessible live, syncing, offline, AI, and warning status pills
- `Avatar.tsx` — deterministic initial-based avatars for players, chat participants, and leaderboard entrants
- `Skeleton.tsx` — subtle loading placeholders for async score/chat/leaderboard states
- `EmptyState.tsx` — cohesive dashed-surface empty states with icons and explanations
- `Icon.tsx` — crisp inline SVG sports & navigation icons (original Krikbuzz Live crest, comet/wave/target/trophy/chat/sparkle/eye icons; zero external assets)

### Match Centre & Team Identity (`client/src/features/match/`)

- **`teamIdentity.ts` & `TeamEmblem.tsx`:** Original amber comet emblem for **Deccan Comets**, cyan wave emblem for **Coastal Strikers**, and deterministic initial crest fallback for unknown teams.
- **Scoreboard & Chasing Metrics (`matchViewHelpers.ts`):** Highlights batting vs bowling team, innings tag, tabular runs/wickets/overs, CRR, balls left, and — during active 2nd innings chases — `Target`, `Runs needed`, and `RRR`. Keeps honest `Simulated live` / `Saved offline` / `Syncing score` labeling.
- **Live Delivery Event Animations:** Scoreboard pop and boundary/wicket card accents animate strictly when `entry.animateLive && connectionStatus === 'live' && !isOfflineSnapshot`, never firing on historical scroll, replay bursts, or restored offline data.
- **At the Crease:** Stack-aligned striker/non-striker/bowler cards preventing name truncation while avoiding invented player batting/bowling statistics.
- **Current Over & Recent Deliveries:** Granular tone coding (`dot`, `run`, `four`, `six`, `wicket`, `extra`) preserving wides/no-balls separately from legal slots; frontend-only `All | Boundaries | Wickets` filters annotated with the loaded ball window count; honest commentary provenance (`AI` for Groq/fresh vs `Cached commentary` / `Match note` for cached/deterministic entries).

### Interactive Feature Upgrades

- **Ask the Match (`AskPanel.tsx`, `useAsk.ts`):** Violet AI styling, all 6 existing DB-grounded shortcuts preserved, single-turn clarification, bounded in-memory session history (`MAX_IN_MEMORY_ASK_HISTORY = 4`), loading skeleton, and offline/429 feedback.
- **Predictions & Leaderboard (`PredictionsPanel.tsx`, `LeaderboardPanel.tsx`):** Large radio bucket cards (`0–5`, `6–10`, `11+`), clear `+10 / +3 / 0` rules, Top-3 podium when 3+ entrants exist (graceful list rendering for 1–2 users, empty state for 0), tied rank handling, and `You` highlight.
- **Fan Chat (`ChatPanel.tsx`):** Initial avatars, self-message distinction, real timestamps, smart auto-scroll preservation + unread jump button, Enter/Shift+Enter keyboard behavior, and honest 422/429/503/offline banners.
- **Authentication (`AuthPanel.tsx`):** Branded Sign in / Create account switcher with ArrowLeft/ArrowRight tab keyboard navigation, visible labels, `autocomplete`, password visibility toggle (`Show password` / `Hide password`), field-level validation, and preserved return-to-match CTA flow.

## Responsive Layout & Accessibility

- **Desktop (`>= 960px`):** Two-column broadcast layout placing Crease, Over Strip, and Ball-by-Ball Commentary in the main column and Ask, Predictions, Leaderboard, and Fan Chat in the secondary column.
- **Mobile (`< 960px`):** Prioritizes Scoreboard -> Current Over -> At the Crease -> Live Commentary -> Secondary panels via responsive CSS grid areas, paired with a fixed bottom navigation bar (`Live | Predict | Ask AI | Chat | Ranks`) using `env(safe-area-inset-bottom)` clearance. Sticky `<header>` height is measured via `ResizeObserver` (`--kb-header-height`, cleaned up on unmount) and applied globally via `html { scroll-behavior: auto; scroll-padding-top: calc(var(--kb-header-height, 128px) + 12px); }` so wrapped narrow-screen headers (`~127px` at `320px`) never cover anchor destinations or headings even during live updates.
- **PWA Icon Consistency:** Updated `client/index.html` (`#080f1c`), `client/public/manifest.webmanifest` (`#0d1728` / `#080f1c`), and regenerated original `icon-192.png`, `icon-512.png`, `maskable-512.png`, and `apple-touch-icon.png` in midnight stadium navy & emerald.

## Verification Commands

- `npm run typecheck`
- `npm run lint`
- `npm test -- --run` (includes `tests/unit/uiPhase10.test.ts`)
- `npm run test:integration`
- `npm run build`
- `npm run smoke`
- `npm run test:pwa` (run twice consecutively)
- `npm run test:ui` (`scripts/phase10-ui-smoke.mjs`, verifying all 8 viewports & capturing `test-results/phase10/`)
- `npm run test:ws-load -- --clients 50 --balls 30`
