import type pg from 'pg';
import type {
  BallEventDto,
  LeaderboardEventDto,
  MatchSummaryDto,
  PlayerRef,
} from '../../shared/contracts.js';
import { createScoreDto, type BallKind, type ScoreDto } from '../../shared/cricket.js';
import {
  applyDelivery,
  prepareNextDeliveryState,
  type MatchEngineState,
} from '../cricket/engine.js';
import { drawDeliveryOutcome } from '../cricket/rng.js';
import { DEMO_MATCH_ID, getPlayerById } from '../cricket/teams.js';
import { computeNextPredictable } from '../predictions/rules.js';
import {
  readLeaderboardWithQueryable,
  settlePredictionsInTx,
} from '../predictions/service.js';
import {
  FutureCursorError,
  MatchNotFoundError,
  toSafeNonNegativeInt,
} from './errors.js';

export { FutureCursorError, MatchNotFoundError, toSafeNonNegativeInt };

export const DEFAULT_TICK_INTERVAL_MS = 2500;
export const DEFAULT_BALL_PAGE_SIZE = 200;

interface MatchRow {
  id: string;
  title: string;
  home_team: string;
  away_team: string;
  cycle: number;
  innings: number;
  last_seq: string | number;
  current_state: MatchEngineState;
  next_ball_at: Date;
  updated_at: Date;
  latest_over?: number | null;
}

interface BallJoinRow {
  match_id: string;
  seq: string | number;
  cycle: number;
  innings: number;
  over_no: number;
  kind: BallKind;
  bat_runs: number;
  extras: number;
  is_legal: boolean;
  is_wicket: boolean;
  free_hit: boolean;
  striker_id: string;
  striker_name: string;
  non_striker_id: string;
  non_striker_name: string;
  bowler_id: string;
  bowler_name: string;
  dismissed_id: string | null;
  dismissed_name: string | null;
  score_after: ScoreDto;
  occurred_at: Date;
}

export type TickResult =
  | {
      status: 'committed';
      ball: BallEventDto;
      nextBallAt: Date;
      state: MatchEngineState;
    }
  | {
      status: 'not_due';
      nextBallAt: Date;
      lastSeq: number;
    };

export interface RunTickOptions {
  matchId?: string;
  forceDue?: boolean;
  outcomeOverride?: BallKind;
  afterBallInsertForTest?: (client: pg.PoolClient, ball: BallEventDto) => Promise<void>;
  afterSettlementForTest?: (client: pg.PoolClient, ball: BallEventDto) => Promise<void>;
}

export interface StreamBallsSession {
  highWaterMark: number;
  iteratePages: (onPage: (balls: BallEventDto[]) => Promise<boolean>) => Promise<void>;
  release: () => void;
}

export interface MatchService {
  listMatches: () => Promise<MatchSummaryDto[]>;
  matchExists: (matchId: string) => Promise<boolean>;
  getHeadSeq: (matchId: string) => Promise<number | null>;
  getNextBallAt: (matchId?: string) => Promise<Date | null>;
  runTick: (options?: RunTickOptions) => Promise<TickResult>;
  openBallsStream: (matchId: string, since: number, pageSize?: number) => Promise<StreamBallsSession>;
  readBallsSince: (matchId: string, since: number, pageSize?: number) => Promise<{
    highWaterMark: number;
    balls: BallEventDto[];
  }>;
}

export interface CreateMatchServiceOptions {
  pool: pg.Pool;
  tickIntervalMs?: number;
  ballPageSize?: number;
  now?: () => number;
  drawOutcome?: (rngState: number, freeHit: boolean) => { kind: BallKind; nextRngState: number };
  onCommitted?: (ball: BallEventDto) => void | Promise<void>;
  onSummaryCommitted?: (summary: MatchSummaryDto) => void | Promise<void>;
  onLeaderboardChanged?: (event: LeaderboardEventDto) => void | Promise<void>;
  onCommentaryQueued?: (matchId: string, seq: number) => void;
  onPostCommitError?: (error: unknown) => void;
}

function toPlayerRef(id: string): PlayerRef | null {
  try {
    const player = getPlayerById(id);
    return { id: player.id, name: player.name };
  } catch {
    return null;
  }
}

function toMatchSummary(row: MatchRow): MatchSummaryDto {
  const state = row.current_state;
  const lastSeq = toSafeNonNegativeInt(row.last_seq, 'last_seq');
  const innings = state.innings === 2 ? 2 : 1;
  const latestOver =
    row.latest_over !== undefined && row.latest_over !== null
      ? { over: row.latest_over }
      : null;
  return {
    id: row.id,
    title: row.title,
    cycle: state.cycle,
    innings,
    lastSeq,
    homeTeam: row.home_team,
    awayTeam: row.away_team,
    battingTeam: state.battingTeam,
    bowlingTeam: state.bowlingTeam,
    target: state.target,
    score: createScoreDto(state.runs, state.wickets, state.legalBalls),
    freeHit: state.freeHit,
    striker: state.inningsComplete ? null : toPlayerRef(state.strikerId),
    nonStriker: state.inningsComplete ? null : toPlayerRef(state.nonStrikerId),
    bowler: state.inningsComplete ? null : toPlayerRef(state.bowlerId),
    inningsComplete: state.inningsComplete,
    matchComplete: state.matchComplete,
    lastResult: state.lastResult,
    nextPredictable: computeNextPredictable(state, latestOver),
    nextBallAt: row.next_ball_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toBallEventDto(row: BallJoinRow): BallEventDto {
  const seq = toSafeNonNegativeInt(row.seq, 'seq');
  const innings = row.innings === 2 ? 2 : 1;
  return {
    type: 'ball',
    matchId: row.match_id,
    seq,
    cycle: row.cycle,
    innings,
    over: row.over_no,
    kind: row.kind,
    batRuns: row.bat_runs,
    extras: row.extras,
    isLegal: row.is_legal,
    isWicket: row.is_wicket,
    freeHit: row.free_hit,
    strikerId: row.striker_id,
    striker: row.striker_name,
    nonStrikerId: row.non_striker_id,
    nonStriker: row.non_striker_name,
    bowlerId: row.bowler_id,
    bowler: row.bowler_name,
    dismissedId: row.dismissed_id,
    dismissed: row.dismissed_name,
    score: {
      runs: row.score_after.runs,
      wickets: row.score_after.wickets,
      legalBalls: row.score_after.legalBalls,
      overs: row.score_after.overs,
      runRate: row.score_after.runRate,
    },
    occurredAt: row.occurred_at.toISOString(),
    commentary: null,
  };
}

export function createMatchService(options: CreateMatchServiceOptions): MatchService {
  const { pool } = options;
  const tickIntervalMs = options.tickIntervalMs ?? DEFAULT_TICK_INTERVAL_MS;
  const defaultPageSize = options.ballPageSize ?? DEFAULT_BALL_PAGE_SIZE;
  const now = options.now ?? (() => Date.now());
  const drawOutcome = options.drawOutcome ?? drawDeliveryOutcome;

  async function listMatches(): Promise<MatchSummaryDto[]> {
    const result = await pool.query<MatchRow>(
      `SELECT
         m.id, m.title, m.home_team, m.away_team, m.cycle, m.innings, m.last_seq,
         m.current_state, m.next_ball_at, m.updated_at,
         (
           SELECT b.over_no
           FROM balls b
           WHERE b.match_id = m.id AND b.cycle = m.cycle AND b.innings = m.innings
           ORDER BY b.seq DESC
           LIMIT 1
         ) AS latest_over
       FROM matches m
       ORDER BY m.id ASC`,
    );
    return result.rows.map(toMatchSummary);
  }

  async function matchExists(matchId: string): Promise<boolean> {
    const result = await pool.query<{ exists: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM matches WHERE id = $1) AS exists',
      [matchId],
    );
    return result.rows[0]?.exists === true;
  }

  async function getHeadSeq(matchId: string): Promise<number | null> {
    const result = await pool.query<{ last_seq: string | number }>(
      'SELECT last_seq FROM matches WHERE id = $1',
      [matchId],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return toSafeNonNegativeInt(row.last_seq, 'last_seq');
  }

  async function getNextBallAt(matchId = DEMO_MATCH_ID): Promise<Date | null> {
    const result = await pool.query<{ next_ball_at: Date }>(
      'SELECT next_ball_at FROM matches WHERE id = $1',
      [matchId],
    );
    return result.rows[0]?.next_ball_at ?? null;
  }

  async function runTick(tickOptions: RunTickOptions = {}): Promise<TickResult> {
    const matchId = tickOptions.matchId ?? DEMO_MATCH_ID;
    const client = await pool.connect();
    let destroyClient = false;
    let committed: {
      ball: BallEventDto;
      summary: MatchSummaryDto;
      leaderboardEvent: LeaderboardEventDto | null;
      nextBallAt: Date;
      state: MatchEngineState;
    };

    try {
      await client.query('BEGIN');

      const lockResult = await client.query<MatchRow>(
        `SELECT id, title, home_team, away_team, cycle, innings, last_seq, current_state, next_ball_at, updated_at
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

      const nowMs = now();
      const scheduledDueMs = matchRow.next_ball_at.getTime();
      const lastSeq = toSafeNonNegativeInt(matchRow.last_seq, 'last_seq');

      if (!tickOptions.forceDue && nowMs < scheduledDueMs) {
        await client.query('ROLLBACK');
        return {
          status: 'not_due',
          nextBallAt: matchRow.next_ball_at,
          lastSeq,
        };
      }

      const seq = lastSeq + 1;
      if (!Number.isSafeInteger(seq)) {
        throw new Error('Match sequence exceeded MAX_SAFE_INTEGER.');
      }

      const currentState = matchRow.current_state;
      const prepared = prepareNextDeliveryState(currentState);
      const outcomeStep = tickOptions.outcomeOverride
        ? { kind: tickOptions.outcomeOverride, nextRngState: prepared.workingState.rngState }
        : drawOutcome(prepared.workingState.rngState, prepared.workingState.freeHit);

      const occurredAtDate = new Date(nowMs);
      const occurredAt = occurredAtDate.toISOString();

      const applied = applyDelivery(currentState, outcomeStep.kind, {
        seq,
        occurredAt,
        nextRngState: outcomeStep.nextRngState,
      });

      const {
        ball,
        nextState,
        legalIndexBefore,
        startedNewInnings,
        startedNewCycle,
        completedInningsResult,
      } = applied;

      if (startedNewInnings) {
        await client.query(
          `INSERT INTO innings (
             match_id, cycle, innings, batting_team, bowling_team, target, runs, wickets, legal_balls, started_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, 0, 0, 0, $7::timestamptz)
           ON CONFLICT (match_id, cycle, innings) DO NOTHING`,
          [
            matchId,
            nextState.cycle,
            nextState.innings,
            nextState.battingTeam,
            nextState.bowlingTeam,
            nextState.target,
            occurredAt,
          ],
        );
      }

      await client.query(
        `INSERT INTO balls (
           match_id, seq, cycle, innings, over_no, legal_index_before,
           striker_id, non_striker_id, bowler_id,
           kind, bat_runs, extras, is_legal, is_wicket, free_hit, dismissed_id,
           score_after, occurred_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9,
           $10, $11, $12, $13, $14, $15, $16,
           $17::jsonb, $18::timestamptz
         )`,
        [
          ball.matchId,
          ball.seq,
          ball.cycle,
          ball.innings,
          ball.over,
          legalIndexBefore,
          ball.strikerId,
          ball.nonStrikerId,
          ball.bowlerId,
          ball.kind,
          ball.batRuns,
          ball.extras,
          ball.isLegal,
          ball.isWicket,
          ball.freeHit,
          ball.dismissedId,
          JSON.stringify(ball.score),
          ball.occurredAt,
        ],
      );

      if (tickOptions.afterBallInsertForTest) {
        await tickOptions.afterBallInsertForTest(client, ball);
      }

      await client.query(
        `UPDATE innings
         SET runs = $4,
             wickets = $5,
             legal_balls = $6,
             result = COALESCE($7, result),
             winner_team = COALESCE($8, winner_team),
             ended_at = CASE WHEN $9::boolean THEN $10::timestamptz ELSE ended_at END
         WHERE match_id = $1 AND cycle = $2 AND innings = $3`,
        [
          matchId,
          ball.cycle,
          ball.innings,
          ball.score.runs,
          ball.score.wickets,
          ball.score.legalBalls,
          completedInningsResult?.summary ?? null,
          completedInningsResult?.winnerTeam ?? null,
          nextState.inningsComplete,
          occurredAt,
        ],
      );

      // Drift-free schedule in steady state; jump forward to avoid catch-up bursts after downtime.
      const candidateNextMs = scheduledDueMs + tickIntervalMs;
      const nextBallAtMs =
        candidateNextMs <= nowMs ? nowMs + tickIntervalMs : candidateNextMs;
      const nextBallAt = new Date(nextBallAtMs);

      await client.query(
        `UPDATE matches
         SET cycle = $2,
             innings = $3,
             last_seq = $4,
             current_state = $5::jsonb,
             next_ball_at = $6::timestamptz,
             updated_at = $7::timestamptz
         WHERE id = $1`,
        [
          matchId,
          nextState.cycle,
          nextState.innings,
          seq,
          JSON.stringify(nextState),
          nextBallAt.toISOString(),
          occurredAt,
        ],
      );

      // Queue one durable pending commentary job in the ball transaction (local write only, never awaits AI).
      await client.query(
        `INSERT INTO commentary (match_id, seq, status, next_retry_at)
         VALUES ($1, $2, 'pending', now())
         ON CONFLICT (match_id, seq) DO NOTHING`,
        [matchId, seq],
      );

      // Settle completed/partial over and void never-started overs strictly inside the tick transaction.
      const settleCompletedOver = ball.isLegal && ball.score.legalBalls % 6 === 0;
      const settlement = await settlePredictionsInTx(client, {
        matchId,
        cycle: ball.cycle,
        innings: ball.innings,
        over: ball.over,
        settleCompletedOver,
        inningsEnded: nextState.inningsComplete,
      });

      if (tickOptions.afterSettlementForTest) {
        await tickOptions.afterSettlementForTest(client, ball);
      }

      let leaderboardEvent: LeaderboardEventDto | null = null;
      if (settlement.settledCount > 0 || settlement.voidedCount > 0 || startedNewCycle) {
        const board = await readLeaderboardWithQueryable(client, matchId);
        leaderboardEvent = {
          type: 'leaderboard',
          matchId: board.matchId,
          cycle: board.cycle,
          asOfSeq: board.asOfSeq,
          leaderboard: board.leaderboard,
        };
      }

      const summary = toMatchSummary({
        id: matchId,
        title: matchRow.title,
        home_team: matchRow.home_team,
        away_team: matchRow.away_team,
        cycle: nextState.cycle,
        innings: nextState.innings,
        last_seq: seq,
        current_state: nextState,
        next_ball_at: nextBallAt,
        updated_at: occurredAtDate,
        latest_over: ball.over,
      });

      await client.query('COMMIT');
      committed = { ball, summary, leaderboardEvent, nextBallAt, state: nextState };
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        destroyClient = true;
      }
      throw error;
    } finally {
      client.release(destroyClient);
    }

    // Always publish ball first, then non-ball summary/leaderboard updates outside the DB lock.
    if (options.onCommitted) {
      try {
        await options.onCommitted(committed.ball);
      } catch (callbackError) {
        options.onPostCommitError?.(callbackError);
      }
    }

    if (options.onSummaryCommitted) {
      try {
        await options.onSummaryCommitted(committed.summary);
      } catch (callbackError) {
        options.onPostCommitError?.(callbackError);
      }
    }

    if (committed.leaderboardEvent && options.onLeaderboardChanged) {
      try {
        await options.onLeaderboardChanged(committed.leaderboardEvent);
      } catch (callbackError) {
        options.onPostCommitError?.(callbackError);
      }
    }

    if (options.onCommentaryQueued) {
      try {
        options.onCommentaryQueued(committed.ball.matchId, committed.ball.seq);
      } catch (callbackError) {
        options.onPostCommitError?.(callbackError);
      }
    }

    return {
      status: 'committed',
      ball: committed.ball,
      nextBallAt: committed.nextBallAt,
      state: committed.state,
    };
  }

  // Uses brief per-query pool checkouts (never pins a DB connection across slow HTTP or WS drains).
  // Committed ball rows with seq <= highWaterMark are immutable, keeping keyset pages coherent.
  async function openBallsStream(
    matchId: string,
    since: number,
    pageSize = defaultPageSize,
  ): Promise<StreamBallsSession> {
    const highWaterMark = await getHeadSeq(matchId);
    if (highWaterMark === null) {
      throw new MatchNotFoundError(matchId);
    }
    if (since > highWaterMark) {
      throw new FutureCursorError(since, highWaterMark);
    }

    let released = false;
    const release = () => {
      released = true;
    };

    const iteratePages = async (
      onPage: (balls: BallEventDto[]) => Promise<boolean>,
    ): Promise<void> => {
      let cursor = since;
      while (!released && cursor < highWaterMark) {
        const pageResult = await pool.query<BallJoinRow>(
          `SELECT
             b.match_id,
             b.seq,
             b.cycle,
             b.innings,
             b.over_no,
             b.kind,
             b.bat_runs,
             b.extras,
             b.is_legal,
             b.is_wicket,
             b.free_hit,
             b.striker_id,
             s.name AS striker_name,
             b.non_striker_id,
             ns.name AS non_striker_name,
             b.bowler_id,
             bw.name AS bowler_name,
             b.dismissed_id,
             dm.name AS dismissed_name,
             b.score_after,
             b.occurred_at
           FROM balls b
           INNER JOIN players s ON s.id = b.striker_id
           INNER JOIN players ns ON ns.id = b.non_striker_id
           INNER JOIN players bw ON bw.id = b.bowler_id
           LEFT JOIN players dm ON dm.id = b.dismissed_id
           WHERE b.match_id = $1
             AND b.seq > $2
             AND b.seq <= $3
           ORDER BY b.seq ASC
           LIMIT $4`,
          [matchId, cursor, highWaterMark, pageSize],
        );

        if (released || pageResult.rows.length === 0) {
          break;
        }

        const balls = pageResult.rows.map(toBallEventDto);
        const lastBall = balls[balls.length - 1];
        if (!lastBall) {
          break;
        }
        cursor = lastBall.seq;

        const shouldContinue = await onPage(balls);
        if (!shouldContinue) {
          break;
        }
      }
    };

    return { highWaterMark, iteratePages, release };
  }

  async function readBallsSince(
    matchId: string,
    since: number,
    pageSize = defaultPageSize,
  ): Promise<{ highWaterMark: number; balls: BallEventDto[] }> {
    const stream = await openBallsStream(matchId, since, pageSize);
    const balls: BallEventDto[] = [];
    try {
      await stream.iteratePages(async (page) => {
        balls.push(...page);
        return true;
      });
      return { highWaterMark: stream.highWaterMark, balls };
    } finally {
      stream.release();
    }
  }

  return {
    listMatches,
    matchExists,
    getHeadSeq,
    getNextBallAt,
    runTick,
    openBallsStream,
    readBallsSince,
  };
}
