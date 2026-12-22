import type {
  BallEventDto,
  CommentaryProvenance,
  LeaderboardEntryDto,
  MatchSummaryDto,
} from '../../../../shared/contracts.js';
import { MAX_LEGAL_BALLS_PER_INNINGS } from '../../../../shared/cricket.js';

export interface ChasingMetrics {
  target: number;
  runsNeeded: number;
  ballsRemaining: number;
  requiredRunRate: string | null;
}

export function computeChasingMetrics(match: MatchSummaryDto): ChasingMetrics | null {
  if (match.innings !== 2 || match.target === null) {
    return null;
  }

  const runsNeeded = Math.max(0, match.target - match.score.runs);
  const ballsRemaining = Math.max(0, MAX_LEGAL_BALLS_PER_INNINGS - match.score.legalBalls);
  const requiredRunRate =
    !match.inningsComplete && !match.matchComplete && ballsRemaining > 0 && runsNeeded > 0
      ? ((runsNeeded * 6) / ballsRemaining).toFixed(2)
      : null;

  return {
    target: match.target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
  };
}

export type GranularDeliveryTone = 'dot' | 'run' | 'four' | 'six' | 'wicket' | 'extra';

export function getGranularDeliveryTone(ball: BallEventDto): GranularDeliveryTone {
  if (ball.isWicket || ball.kind === 'bowled') return 'wicket';
  if (ball.kind === '4' || ball.batRuns === 4) return 'four';
  if (ball.kind === '6' || ball.batRuns === 6) return 'six';
  if (ball.kind === 'wide' || ball.kind === 'no_ball' || !ball.isLegal) return 'extra';
  if (ball.batRuns > 0 || ball.extras > 0) return 'run';
  return 'dot';
}

export type DeliveryFilter = 'all' | 'boundaries' | 'wickets';

export function filterDeliveries(
  balls: readonly BallEventDto[],
  filter: DeliveryFilter,
): readonly BallEventDto[] {
  if (filter === 'boundaries') {
    return balls.filter((ball) => ball.batRuns === 4 || ball.batRuns === 6);
  }
  if (filter === 'wickets') {
    return balls.filter((ball) => ball.isWicket);
  }
  return balls;
}

export interface LeaderboardLayoutSplit {
  podium: readonly LeaderboardEntryDto[];
  rest: readonly LeaderboardEntryDto[];
}

export function splitLeaderboardPodium(
  entries: readonly LeaderboardEntryDto[],
): LeaderboardLayoutSplit {
  if (entries.length < 3) {
    return { podium: [], rest: entries };
  }
  return {
    podium: entries.slice(0, 3),
    rest: entries.slice(3),
  };
}

export interface CommentaryLabelMeta {
  label: string;
  isAiFresh: boolean;
}

export function resolveCommentaryBadge(meta: {
  provenance: CommentaryProvenance | null;
  provider: string | null;
} | undefined): CommentaryLabelMeta {
  if (!meta) {
    // Live WebSocket event without explicit provider/provenance field yet: neutral concise AI/Commentary badge.
    return { label: 'Commentary', isAiFresh: false };
  }
  const provider = meta.provider?.toLowerCase() ?? '';
  if (provider === 'fallback' || provider === 'deterministic' || provider === 'template') {
    return { label: 'Match note', isAiFresh: false };
  }
  if (meta.provenance === 'cache_reused') {
    return { label: 'Cached commentary', isAiFresh: false };
  }
  if (provider === 'groq' || meta.provenance === 'fresh') {
    return { label: 'AI', isAiFresh: true };
  }
  return { label: 'Commentary', isAiFresh: false };
}
