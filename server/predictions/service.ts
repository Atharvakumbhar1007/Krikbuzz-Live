import type pg from 'pg';
import type {
  CreatePredictionRequest,
  LeaderboardResponse,
  MyPredictionsResponse,
  NextPredictable,
  PredictionBucket,
  PredictionDto,
  PredictionStatus,
} from '../../shared/contracts.js';
import type { MatchEngineState } from '../cricket/engine.js';
import { MatchNotFoundError, toSafeNonNegativeInt } from '../matches/errors.js';
import {
  assignCompetitionRanks,
  classifyRunsBucket,
  computeNextPredictable,
} from './rules.js';

export type PredictionConflictCode =
  | 'STALE_CYCLE'
  | 'OVER_LOCKED'
  | 'PREDICTIONS_CLOSED'
  | 'INVALID_WINDOW'
  | 'DUPLICATE_PREDICTION';

export class PredictionConflictError extends Error {
  readonly code: PredictionConflictCode;

  constructor(code: PredictionConflictCode, message: string) {
    super(message);
    this.name = 'PredictionConflictError';
    this.code = code;
  }
}

export class InvalidCycleQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidCycleQueryError';
  }
}

interface PredictionRow {
  id: string;
  match_id: string;
  cycle: number;
  innings: number;
  over_no: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  actual_runs: number | null;
  actual_bucket: PredictionBucket | null;
  points: number | null;
  created_at: Date;
  settled_at: Date | null;
}

interface MatchLockRow {
  id: string;
  cycle: number;
  innings: number;
  last_seq: string | number;
  current_state: MatchEngineState;
}

interface LeaderboardQueryRow {
  user_id: string;
  name: string;
  points: number | string;
}

function toPredictionDto(row: PredictionRow): PredictionDto {
  const innings = row.innings === 2 ? 2 : 1;
  const points =
    row.points === 0 || row.points === 3 || row.points === 10 ? row.points : null;
  return {
    id: row.id,
    matchId: row.match_id,
    cycle: row.cycle,
    innings,
    over: row.over_no,
    bucket: row.bucket,
    status: row.status,
    actualRuns: row.actual_runs,
    actualBucket: row.actual_bucket,
    points,
    createdAt: row.created_at.toISOString(),
    settledAt: row.settled_at ? row.settled_at.toISOString() : null,
  };
}

export interface SettlePredictionsResult {
  settledCount: number;
  voidedCount: number;
}

/**
 * Settles a completed (or partial terminal) over and, when an innings ends, voids
 * never-started pending picks strictly in that finished innings.
 * Always runs inside the simulator tick transaction on the same `pg.PoolClient`.
 */
export async function settlePredictionsInTx(
  client: pg.PoolClient,
  params: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    over: number;
    settleCompletedOver: boolean;
    inningsEnded: boolean;
  },
): Promise<SettlePredictionsResult> {
  let settledCount = 0;
  let voidedCount = 0;

  if (params.settleCompletedOver || params.inningsEnded) {
    const sumResult = await client.query<{ total_runs: number }>(
      `SELECT COALESCE(SUM(bat_runs + extras), 0)::int AS total_runs
       FROM balls
       WHERE match_id = $1
         AND cycle = $2
         AND innings = $3
         AND over_no = $4`,
      [params.matchId, params.cycle, params.innings, params.over],
    );
    const totalRuns = sumResult.rows[0]?.total_runs ?? 0;
    const actualBucket = classifyRunsBucket(totalRuns);

    const settleUpdate = await client.query(
      `UPDATE predictions
       SET status = 'settled',
           actual_runs = $5::int,
           actual_bucket = $6::text,
           points = CASE
             WHEN bucket = $6::text THEN 10
             WHEN (bucket = '0-5' AND $6::text = '6-10')
               OR (bucket = '6-10' AND $6::text IN ('0-5', '11+'))
               OR (bucket = '11+' AND $6::text = '6-10') THEN 3
             ELSE 0
           END,
           settled_at = GREATEST(now(), created_at)
       WHERE match_id = $1
         AND cycle = $2
         AND innings = $3
         AND over_no = $4
         AND status = 'pending'`,
      [params.matchId, params.cycle, params.innings, params.over, totalRuns, actualBucket],
    );
    settledCount = settleUpdate.rowCount ?? 0;
  }

  if (params.inningsEnded) {
    const voidUpdate = await client.query(
      `UPDATE predictions
       SET status = 'void',
           settled_at = GREATEST(now(), created_at)
       WHERE match_id = $1
         AND cycle = $2
         AND innings = $3
         AND over_no > $4
         AND status = 'pending'`,
      [params.matchId, params.cycle, params.innings, params.over],
    );
    voidedCount = voidUpdate.rowCount ?? 0;
  }

  return { settledCount, voidedCount };
}

export async function readLeaderboardWithQueryable(
  queryable: Pick<pg.Pool, 'query'>,
  matchId: string,
  requestedCycle?: number,
): Promise<LeaderboardResponse> {
  const matchResult = await queryable.query<{ cycle: number; last_seq: string | number }>(
    'SELECT cycle, last_seq FROM matches WHERE id = $1',
    [matchId],
  );
  const matchRow = matchResult.rows[0];
  if (!matchRow) {
    throw new MatchNotFoundError(matchId);
  }

  const currentCycle = matchRow.cycle;
  let targetCycle = currentCycle;
  let asOfSeq = toSafeNonNegativeInt(matchRow.last_seq, 'last_seq');

  if (requestedCycle !== undefined) {
    if (!Number.isSafeInteger(requestedCycle) || requestedCycle < 1) {
      throw new InvalidCycleQueryError('Cycle must be a positive integer.');
    }
    if (requestedCycle > currentCycle) {
      throw new InvalidCycleQueryError(
        `Cycle ${requestedCycle} has not started yet (current cycle is ${currentCycle}).`,
      );
    }
    targetCycle = requestedCycle;
    if (targetCycle < currentCycle) {
      const cycleHead = await queryable.query<{ max_seq: string | number }>(
        'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = $1 AND cycle = $2',
        [matchId, targetCycle],
      );
      asOfSeq = toSafeNonNegativeInt(cycleHead.rows[0]?.max_seq ?? 0, 'max_seq');
    }
  }

  const rows = await queryable.query<LeaderboardQueryRow>(
    `SELECT p.user_id, u.display_name AS name, SUM(p.points)::int AS points
     FROM predictions p
     INNER JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
       AND p.cycle = $2
       AND p.status = 'settled'
     GROUP BY p.user_id, u.display_name
     ORDER BY points DESC, p.user_id ASC`,
    [matchId, targetCycle],
  );

  const leaderboard = assignCompetitionRanks(
    rows.rows.map((row) => ({
      userId: row.user_id,
      name: row.name,
      points: toSafeNonNegativeInt(row.points, 'points'),
    })),
  );

  return {
    matchId,
    cycle: targetCycle,
    asOfSeq,
    leaderboard,
  };
}

export interface PredictionService {
  submitPrediction: (
    matchId: string,
    userId: string,
    input: CreatePredictionRequest,
    hooks?: { afterLockForTest?: () => Promise<void> },
  ) => Promise<PredictionDto>;
  getLeaderboard: (matchId: string, requestedCycle?: number) => Promise<LeaderboardResponse>;
  getMyPredictions: (matchId: string, userId: string) => Promise<MyPredictionsResponse>;
}

export function createPredictionService(pool: pg.Pool): PredictionService {
  async function submitPrediction(
    matchId: string,
    userId: string,
    input: CreatePredictionRequest,
    hooks?: { afterLockForTest?: () => Promise<void> },
  ): Promise<PredictionDto> {
    const client = await pool.connect();
    let destroyClient = false;

    try {
      await client.query('BEGIN');

      const lockResult = await client.query<MatchLockRow>(
        `SELECT id, cycle, innings, last_seq, current_state
         FROM matches
         WHERE id = $1
         FOR UPDATE`,
        [matchId],
      );
      const matchRow = lockResult.rows[0];
      if (!matchRow) {
        await client.query('ROLLBACK');
        throw new MatchNotFoundError(matchId);
      }

      if (hooks?.afterLockForTest) {
        await hooks.afterLockForTest();
      }

      const state = matchRow.current_state;
      if (input.expectedCycle !== undefined && input.expectedCycle !== state.cycle) {
        await client.query('ROLLBACK');
        throw new PredictionConflictError(
          'STALE_CYCLE',
          `Match moved to cycle ${state.cycle}. Refresh and predict the current eligible over.`,
        );
      }

      const latestResult = await client.query<{ over_no: number }>(
        `SELECT over_no
         FROM balls
         WHERE match_id = $1 AND cycle = $2 AND innings = $3
         ORDER BY seq DESC
         LIMIT 1`,
        [matchId, state.cycle, state.innings],
      );
      const latestOver = latestResult.rows[0]?.over_no ?? null;

      const nextPredictable: NextPredictable | null = computeNextPredictable(
        state,
        latestOver !== null ? { over: latestOver } : null,
      );

      // Explicit check: has any delivery (including wide or no-ball) already started this over?
      const startedCheck = await client.query<{ exists: boolean }>(
        `SELECT EXISTS (
           SELECT 1
           FROM balls
           WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_no = $4
         ) AS exists`,
        [matchId, state.cycle, input.innings, input.over],
      );
      if (startedCheck.rows[0]?.exists === true) {
        await client.query('ROLLBACK');
        throw new PredictionConflictError(
          'OVER_LOCKED',
          `Innings ${input.innings} over ${input.over} has already started and is locked.`,
        );
      }

      if (nextPredictable === null) {
        await client.query('ROLLBACK');
        throw new PredictionConflictError(
          'PREDICTIONS_CLOSED',
          'No over is open for predictions until the next cycle begins.',
        );
      }

      if (
        input.innings !== nextPredictable.innings ||
        input.over !== nextPredictable.over
      ) {
        await client.query('ROLLBACK');
        throw new PredictionConflictError(
          'INVALID_WINDOW',
          `Only innings ${nextPredictable.innings} over ${nextPredictable.over} is eligible right now.`,
        );
      }

      let inserted: pg.QueryResult<PredictionRow>;
      try {
        inserted = await client.query<PredictionRow>(
          `INSERT INTO predictions (match_id, user_id, cycle, innings, over_no, bucket, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'pending')
           RETURNING
             id, match_id, cycle, innings, over_no, bucket, status,
             actual_runs, actual_bucket, points, created_at, settled_at`,
          [matchId, userId, state.cycle, input.innings, input.over, input.bucket],
        );
      } catch (insertError) {
        const pgError = insertError as { code?: string; constraint?: string };
        if (pgError.code === '23505' && pgError.constraint === 'predictions_unique_pick') {
          await client.query('ROLLBACK');
          throw new PredictionConflictError(
            'DUPLICATE_PREDICTION',
            `You already submitted a prediction for innings ${input.innings} over ${input.over}.`,
          );
        }
        throw insertError;
      }

      const row = inserted.rows[0];
      if (!row) {
        throw new Error('Prediction insert returned no row.');
      }

      await client.query('COMMIT');
      return toPredictionDto(row);
    } catch (error) {
      if (error instanceof MatchNotFoundError || error instanceof PredictionConflictError) {
        throw error;
      }
      try {
        await client.query('ROLLBACK');
      } catch {
        destroyClient = true;
      }
      throw error;
    } finally {
      client.release(destroyClient);
    }
  }

  async function getLeaderboard(
    matchId: string,
    requestedCycle?: number,
  ): Promise<LeaderboardResponse> {
    return readLeaderboardWithQueryable(pool, matchId, requestedCycle);
  }

  async function getMyPredictions(
    matchId: string,
    userId: string,
  ): Promise<MyPredictionsResponse> {
    const matchResult = await pool.query<{
      cycle: number;
      current_state: MatchEngineState;
      latest_over: number | null;
    }>(
      `SELECT
         m.cycle,
         m.current_state,
         (
           SELECT b.over_no
           FROM balls b
           WHERE b.match_id = m.id AND b.cycle = m.cycle AND b.innings = m.innings
           ORDER BY b.seq DESC
           LIMIT 1
         ) AS latest_over
       FROM matches m
       WHERE m.id = $1`,
      [matchId],
    );
    const matchRow = matchResult.rows[0];
    if (!matchRow) {
      throw new MatchNotFoundError(matchId);
    }

    const nextPredictable = computeNextPredictable(
      matchRow.current_state,
      matchRow.latest_over !== null ? { over: matchRow.latest_over } : null,
    );

    const rows = await pool.query<PredictionRow>(
      `SELECT
         id, match_id, cycle, innings, over_no, bucket, status,
         actual_runs, actual_bucket, points, created_at, settled_at
       FROM predictions
       WHERE match_id = $1 AND user_id = $2
       ORDER BY cycle DESC, innings DESC, over_no DESC
       LIMIT 60`,
      [matchId, userId],
    );

    return {
      matchId,
      cycle: matchRow.current_state.cycle,
      nextPredictable,
      predictions: rows.rows.map(toPredictionDto),
    };
  }

  return {
    submitPrediction,
    getLeaderboard,
    getMyPredictions,
  };
}
