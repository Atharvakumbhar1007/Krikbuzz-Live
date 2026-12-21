import type {
  LeaderboardEntryDto,
  NextPredictable,
  PredictionBucket,
} from '../../shared/contracts.js';
import { MAX_OVERS_PER_INNINGS } from '../../shared/cricket.js';

export const PREDICTION_BUCKETS: readonly PredictionBucket[] = ['0-5', '6-10', '11+'];

const BUCKET_INDEX_MAP: Record<PredictionBucket, 0 | 1 | 2> = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
};

export function getBucketIndex(bucket: PredictionBucket): 0 | 1 | 2 {
  return BUCKET_INDEX_MAP[bucket];
}

export function classifyRunsBucket(totalRuns: number): PredictionBucket {
  if (!Number.isInteger(totalRuns) || totalRuns < 0) {
    throw new Error(`Invalid over run total: ${totalRuns}`);
  }
  if (totalRuns <= 5) {
    return '0-5';
  }
  if (totalRuns <= 10) {
    return '6-10';
  }
  return '11+';
}

export function scoreBucketDistance(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): 0 | 3 | 10 {
  const distance = Math.abs(getBucketIndex(predicted) - getBucketIndex(actual));
  if (distance === 0) {
    return 10;
  }
  if (distance === 1) {
    return 3;
  }
  return 0;
}

export function scorePrediction(
  predicted: PredictionBucket,
  totalRuns: number,
): {
  actualRuns: number;
  actualBucket: PredictionBucket;
  points: 0 | 3 | 10;
} {
  const actualBucket = classifyRunsBucket(totalRuns);
  return {
    actualRuns: totalRuns,
    actualBucket,
    points: scoreBucketDistance(predicted, actualBucket),
  };
}

export interface PredictableStateInput {
  readonly cycle: number;
  readonly innings: 1 | 2;
  readonly legalBalls: number;
  readonly inningsComplete: boolean;
  readonly matchComplete: boolean;
}

/**
 * Computes the single next eligible over strictly from persisted match state and
 * the highest over number recorded in `balls` for `(cycle, innings)`.
 * Never depends on browser or server wall clocks.
 */
export function computeNextPredictable(
  state: PredictableStateInput,
  latestBallInCurrentInnings: { readonly over: number } | null,
): NextPredictable | null {
  if (state.matchComplete) {
    return null;
  }

  if (state.inningsComplete) {
    if (state.innings === 1) {
      return { cycle: state.cycle, innings: 2, over: 1 };
    }
    return null;
  }

  // No delivery bowled yet in this innings -> over 1 is open (locked on first delivery even if wide/no-ball).
  if (latestBallInCurrentInnings === null) {
    return { cycle: state.cycle, innings: state.innings, over: 1 };
  }

  const currentStartedOver = latestBallInCurrentInnings.over;
  const candidateNextOver = currentStartedOver + 1;

  if (candidateNextOver <= MAX_OVERS_PER_INNINGS) {
    return {
      cycle: state.cycle,
      innings: state.innings,
      over: candidateNextOver,
    };
  }

  // During the final scheduled over (over 20) of innings 1, open innings 2 over 1 immediately.
  if (state.innings === 1) {
    return { cycle: state.cycle, innings: 2, over: 1 };
  }

  // During over 20 of innings 2, no eligible over remains until the next cycle begins.
  return null;
}

export interface RawLeaderboardRow {
  readonly userId: string;
  readonly name: string;
  readonly points: number;
}

/**
 * Sorts totals descending with deterministic tie order by userId (code-unit comparison),
 * and assigns standard competition ranks (1, 1, 3).
 */
export function assignCompetitionRanks(
  rows: readonly RawLeaderboardRow[],
): LeaderboardEntryDto[] {
  const sorted = [...rows].sort((a, b) => {
    if (b.points !== a.points) {
      return b.points - a.points;
    }
    if (a.userId < b.userId) return -1;
    if (a.userId > b.userId) return 1;
    return 0;
  });

  const ranked: LeaderboardEntryDto[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const row = sorted[i];
    if (!row) continue;
    const prev = ranked[i - 1];
    const rank = prev && prev.points === row.points ? prev.rank : i + 1;
    ranked.push({
      rank,
      userId: row.userId,
      name: row.name,
      points: row.points,
    });
  }
  return ranked;
}
