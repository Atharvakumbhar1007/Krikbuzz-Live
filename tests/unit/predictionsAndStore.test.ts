import { describe, expect, it } from 'vitest';
import {
  applyIncomingBall,
  applySnapshotRefresh,
  bootstrapFromSnapshot,
  createInitialMatchFeedState,
} from '../../client/src/features/match/matchStore.js';
import {
  assignCompetitionRanks,
  classifyRunsBucket,
  computeNextPredictable,
  getBucketIndex,
  PREDICTION_BUCKETS,
  scoreBucketDistance,
  scorePrediction,
} from '../../server/predictions/rules.js';
import {
  createPredictionRequestSchema,
  leaderboardEventSchema,
  matchSummaryEventSchema,
  type BallEventDto,
  type MatchSummaryDto,
  type PredictionBucket,
} from '../../shared/contracts.js';

function makeBall(seq: number, runs = seq, legalBalls = seq): BallEventDto {
  return {
    type: 'ball',
    matchId: 'demo',
    seq,
    cycle: 1,
    innings: 1,
    over: 1,
    kind: '1',
    batRuns: 1,
    extras: 0,
    isLegal: true,
    isWicket: false,
    freeHit: false,
    strikerId: 'dc-01',
    striker: 'Aarav Rao',
    nonStrikerId: 'dc-02',
    nonStriker: 'Kabir Menon',
    bowlerId: 'cs-07',
    bowler: 'Omkar Sawant',
    dismissedId: null,
    dismissed: null,
    score: {
      runs,
      wickets: 0,
      legalBalls,
      overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
      runRate: legalBalls > 0 ? Math.round(((runs * 6) / legalBalls) * 100) / 100 : 0,
    },
    occurredAt: new Date(Date.UTC(2026, 11, 21, 10, 0, seq)).toISOString(),
    commentary: null,
  };
}

function makeSummary(lastSeq: number, overrides: Partial<MatchSummaryDto> = {}): MatchSummaryDto {
  return {
    id: 'demo',
    title: 'Deccan Comets vs Coastal Strikers',
    cycle: 1,
    innings: 1,
    lastSeq,
    homeTeam: 'Deccan Comets',
    awayTeam: 'Coastal Strikers',
    battingTeam: 'Deccan Comets',
    bowlingTeam: 'Coastal Strikers',
    target: null,
    score: {
      runs: lastSeq,
      wickets: 0,
      legalBalls: lastSeq,
      overs: `${Math.floor(lastSeq / 6)}.${lastSeq % 6}`,
      runRate: lastSeq > 0 ? 6 : 0,
    },
    freeHit: false,
    striker: { id: 'dc-01', name: 'Aarav Rao' },
    nonStriker: { id: 'dc-02', name: 'Kabir Menon' },
    bowler: { id: 'cs-07', name: 'Omkar Sawant' },
    inningsComplete: false,
    matchComplete: false,
    lastResult: null,
    nextPredictable: { cycle: 1, innings: 1, over: 2 },
    nextBallAt: new Date(Date.UTC(2026, 11, 21, 10, 0, lastSeq + 3)).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 11, 21, 10, 0, lastSeq)).toISOString(),
    ...overrides,
  };
}

describe('Prediction buckets, scoring matrix, and boundaries', () => {
  it('classifies run boundaries 0, 5, 6, 10, 11 accurately and rejects invalid totals', () => {
    expect(classifyRunsBucket(0)).toBe('0-5');
    expect(classifyRunsBucket(5)).toBe('0-5');
    expect(classifyRunsBucket(6)).toBe('6-10');
    expect(classifyRunsBucket(10)).toBe('6-10');
    expect(classifyRunsBucket(11)).toBe('11+');
    expect(classifyRunsBucket(36)).toBe('11+');

    expect(() => classifyRunsBucket(-1)).toThrow();
    expect(() => classifyRunsBucket(5.5)).toThrow();
  });

  it('uses numeric bucket indexes (not string order) and matches all 9 payout pairs', () => {
    expect(getBucketIndex('0-5')).toBe(0);
    expect(getBucketIndex('6-10')).toBe(1);
    expect(getBucketIndex('11+')).toBe(2);

    const expected: Record<PredictionBucket, Record<PredictionBucket, 0 | 3 | 10>> = {
      '0-5': { '0-5': 10, '6-10': 3, '11+': 0 },
      '6-10': { '0-5': 3, '6-10': 10, '11+': 3 },
      '11+': { '0-5': 0, '6-10': 3, '11+': 10 },
    };

    for (const predicted of PREDICTION_BUCKETS) {
      for (const actual of PREDICTION_BUCKETS) {
        expect(scoreBucketDistance(predicted, actual)).toBe(expected[predicted][actual]);
      }
    }

    expect(scorePrediction('6-10', 11)).toEqual({
      actualRuns: 11,
      actualBucket: '11+',
      points: 3,
    });
    expect(scorePrediction('0-5', 11)).toEqual({
      actualRuns: 11,
      actualBucket: '11+',
      points: 0,
    });
  });

  it('computes exact next eligible over across extras, over boundaries, innings breaks, and cycles', () => {
    // Before ball 1 of innings 1 -> innings 1 over 1.
    expect(
      computeNextPredictable(
        { cycle: 1, innings: 1, legalBalls: 0, inningsComplete: false, matchComplete: false },
        null,
      ),
    ).toEqual({ cycle: 1, innings: 1, over: 1 });

    // Ball 1 was a wide or no-ball -> legalBalls is still 0, latest over is 1 -> over 1 locked, offer over 2.
    expect(
      computeNextPredictable(
        { cycle: 1, innings: 1, legalBalls: 0, inningsComplete: false, matchComplete: false },
        { over: 1 },
      ),
    ).toEqual({ cycle: 1, innings: 1, over: 2 });

    // During over 3 -> offer over 4.
    expect(
      computeNextPredictable(
        { cycle: 1, innings: 1, legalBalls: 14, inningsComplete: false, matchComplete: false },
        { over: 3 },
      ),
    ).toEqual({ cycle: 1, innings: 1, over: 4 });

    // Between over 1 and over 2 (6 legal balls completed, latest persisted over is 1) -> keep over 2 open.
    expect(
      computeNextPredictable(
        { cycle: 1, innings: 1, legalBalls: 6, inningsComplete: false, matchComplete: false },
        { over: 1 },
      ),
    ).toEqual({ cycle: 1, innings: 1, over: 2 });

    // Over 2 started with a wide/no-ball (6 legal balls, latest persisted over is 2) -> over 2 locked, offer over 3.
    expect(
      computeNextPredictable(
        { cycle: 1, innings: 1, legalBalls: 6, inningsComplete: false, matchComplete: false },
        { over: 2 },
      ),
    ).toEqual({ cycle: 1, innings: 1, over: 3 });

    // Final scheduled over (20) of innings 1 -> open innings 2 over 1 immediately.
    expect(
      computeNextPredictable(
        { cycle: 1, innings: 1, legalBalls: 115, inningsComplete: false, matchComplete: false },
        { over: 20 },
      ),
    ).toEqual({ cycle: 1, innings: 2, over: 1 });

    // Early all-out in innings 1 -> open innings 2 over 1 immediately.
    expect(
      computeNextPredictable(
        { cycle: 1, innings: 1, legalBalls: 25, inningsComplete: true, matchComplete: false },
        { over: 5 },
      ),
    ).toEqual({ cycle: 1, innings: 2, over: 1 });

    // Final over (20) of innings 2 -> closed until next cycle.
    expect(
      computeNextPredictable(
        { cycle: 1, innings: 2, legalBalls: 115, inningsComplete: false, matchComplete: false },
        { over: 20 },
      ),
    ).toBeNull();

    // Match complete -> closed until next cycle.
    expect(
      computeNextPredictable(
        { cycle: 1, innings: 2, legalBalls: 50, inningsComplete: true, matchComplete: true },
        { over: 9 },
      ),
    ).toBeNull();

    // Cycle rollover (cycle 2 innings 1 ball 1) -> cycle 2 innings 1 over 2.
    expect(
      computeNextPredictable(
        { cycle: 2, innings: 1, legalBalls: 1, inningsComplete: false, matchComplete: false },
        { over: 1 },
      ),
    ).toEqual({ cycle: 2, innings: 1, over: 2 });
  });

  it('assigns shared competition ranks (1, 1, 3) with deterministic userId ordering and retains zero scores', () => {
    const ranked = assignCompetitionRanks([
      { userId: '00000000-0000-0000-0000-000000000003', name: 'Zero Fan', points: 0 },
      { userId: '00000000-0000-0000-0000-000000000002', name: 'Beta', points: 13 },
      { userId: '00000000-0000-0000-0000-000000000001', name: 'Alpha', points: 13 },
      { userId: '00000000-0000-0000-0000-000000000004', name: 'Gamma', points: 10 },
    ]);

    expect(ranked).toEqual([
      { rank: 1, userId: '00000000-0000-0000-0000-000000000001', name: 'Alpha', points: 13 },
      { rank: 1, userId: '00000000-0000-0000-0000-000000000002', name: 'Beta', points: 13 },
      { rank: 3, userId: '00000000-0000-0000-0000-000000000004', name: 'Gamma', points: 10 },
      { rank: 4, userId: '00000000-0000-0000-0000-000000000003', name: 'Zero Fan', points: 0 },
    ]);
  });

  it('validates prediction payloads strictly and validates non-ball WS event schemas', () => {
    expect(
      createPredictionRequestSchema.safeParse({ innings: 1, over: 4, bucket: '6-10' }).success,
    ).toBe(true);
    expect(
      createPredictionRequestSchema.safeParse({
        innings: 2,
        over: 1,
        bucket: '11+',
        expectedCycle: 2,
      }).success,
    ).toBe(true);

    for (const bad of [
      { innings: 1, over: 4, bucket: '6-10', userId: 'spoof' },
      { innings: 1, over: 4, bucket: '6-10', points: 10 },
      { innings: 1, over: 4, bucket: '6-10', role: 'admin' },
      { innings: 3, over: 4, bucket: '6-10' },
      { innings: 1, over: 0, bucket: '6-10' },
      { innings: 1, over: 21, bucket: '6-10' },
      { innings: 1, over: 4, bucket: '0–5' },
      { innings: 1, over: 4, bucket: '10+' },
      { innings: 1, over: 4.5, bucket: '6-10' },
      { innings: 1, over: 4, bucket: '6-10', expectedCycle: 0 },
    ]) {
      expect(createPredictionRequestSchema.safeParse(bad).success).toBe(false);
    }

    expect(
      leaderboardEventSchema.safeParse({
        type: 'leaderboard',
        matchId: 'demo',
        cycle: 1,
        asOfSeq: 6,
        leaderboard: [
          { rank: 1, userId: '11111111-1111-4111-8111-111111111111', name: 'Alpha', points: 10 },
        ],
      }).success,
    ).toBe(true);

    expect(
      matchSummaryEventSchema.safeParse({
        type: 'match_summary',
        match: makeSummary(6),
      }).success,
    ).toBe(true);
  });
});

describe('Mixed-snapshot deferral guard in matchStore', () => {
  it('defers an ahead snapshot until contiguous replay catches up so scores never regress', () => {
    const boot = bootstrapFromSnapshot(createInitialMatchFeedState('demo'), makeSummary(4), [
      makeBall(1, 1, 1),
      makeBall(2, 2, 2),
      makeBall(3, 3, 3),
      makeBall(4, 4, 4),
    ]);
    expect(boot.displayScore?.runs).toBe(4);
    expect(boot.lastContiguousSeq).toBe(4);

    // Ahead snapshot at seq 6 arrives BEFORE replayed balls 5 and 6!
    const aheadSummary = makeSummary(6, {
      score: { runs: 10, wickets: 0, legalBalls: 6, overs: '1.0', runRate: 10 },
      striker: { id: 'dc-02', name: 'Kabir Menon' },
      nextPredictable: { cycle: 1, innings: 1, over: 2 },
    });
    const afterAhead = applySnapshotRefresh(boot, aheadSummary);

    // Must NOT advance displayScore or match ahead of lastContiguousSeq=4.
    expect(afterAhead.lastContiguousSeq).toBe(4);
    expect(afterAhead.displayScore?.runs).toBe(4);
    expect(afterAhead.match?.lastSeq).toBe(4);
    expect(afterAhead.pendingAheadSnapshot?.lastSeq).toBe(6);

    // Replayed ball 5 arrives with 5 runs -> monotonic advance (4 -> 5, zero regression!).
    const step5 = applyIncomingBall(afterAhead, makeBall(5, 5, 5), {
      isReplayed: true,
      nowMs: 2000,
    });
    expect(step5.action).toBe('applied');
    expect(step5.state.displayScore?.runs).toBe(5);
    expect(step5.state.lastContiguousSeq).toBe(5);
    expect(step5.state.pendingAheadSnapshot?.lastSeq).toBe(6);

    // Replayed ball 6 catches up -> deferred snapshot 6 promotes atomically (no extra REST refresh needed!).
    const step6 = applyIncomingBall(step5.state, makeBall(6, 10, 6), {
      isReplayed: true,
      nowMs: 2100,
    });
    expect(step6.action).toBe('applied');
    if (step6.action === 'applied') {
      expect(step6.shouldRefreshSnapshot).toBe(false);
    }
    expect(step6.state.lastContiguousSeq).toBe(6);
    expect(step6.state.displayScore?.runs).toBe(10);
    expect(step6.state.match?.lastSeq).toBe(6);
    expect(step6.state.match?.striker?.name).toBe('Kabir Menon');
    expect(step6.state.pendingAheadSnapshot).toBeNull();
  });
});
