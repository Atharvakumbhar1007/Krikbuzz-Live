import { describe, expect, it } from 'vitest';
import {
  applyDelivery,
  createInitialInningsState,
  createInitialMatchState,
  foldBalls,
  InvalidDeliveryError,
  type MatchEngineState,
} from '../../server/cricket/engine.js';
import { drawDeliveryOutcome, pickOutcomeFromUnit } from '../../server/cricket/rng.js';
import {
  AWAY_TEAM_NAME,
  getTeamBowlers,
  getTeamPlayers,
  HOME_TEAM_NAME,
} from '../../server/cricket/teams.js';
import { parseSinceCursor } from '../../server/matches/routes.js';
import {
  computeOverNumber,
  formatOvers,
  MAX_OVERS_PER_BOWLER,
  roundRunRate,
  type BallKind,
} from '../../shared/cricket.js';

function playSequence(
  initial: MatchEngineState,
  kinds: readonly BallKind[],
  startSeq = 1,
) {
  let state = initial;
  const balls = [];
  for (let i = 0; i < kinds.length; i += 1) {
    const kind = kinds[i];
    if (!kind) {
      throw new Error(`Missing ball kind at index ${i}`);
    }
    const applied = applyDelivery(state, kind, {
      seq: startSeq + i,
      occurredAt: new Date(Date.UTC(2026, 11, 21, 9, 0, i)).toISOString(),
    });
    state = applied.nextState;
    balls.push(applied.ball);
  }
  return { state, balls };
}

describe('Pure cricket scoring engine', () => {
  it('reproduces the golden 8-event fixture exactly (9/1 after 1.0, RR 9.00)', () => {
    const initial = createInitialMatchState(1, 12345);
    const { state, balls } = playSequence(initial, [
      '1',
      'wide',
      '4',
      'no_ball',
      'dot',
      '2',
      'bowled',
      'dot',
    ]);

    expect(balls).toHaveLength(8);
    expect(balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(balls.every((b) => b.over === 1)).toBe(true);
    expect(balls.every((b) => b.cycle === 1 && b.innings === 1)).toBe(true);
    expect(balls.every((b) => b.commentary === null)).toBe(true);

    // Final score checks.
    expect(state.runs).toBe(9);
    expect(state.wickets).toBe(1);
    expect(state.legalBalls).toBe(6);
    expect(formatOvers(state.legalBalls)).toBe('1.0');
    expect(roundRunRate(state.runs, state.legalBalls)).toBe(9);
    expect(balls[7]?.score).toEqual({
      runs: 9,
      wickets: 1,
      legalBalls: 6,
      overs: '1.0',
      runRate: 9,
    });

    // Exact batting order, striker rotation, and extras attribution.
    const batters = getTeamPlayers(HOME_TEAM_NAME);
    const p1 = batters[0]?.id;
    const p2 = batters[1]?.id;
    const p3 = batters[2]?.id;
    if (!p1 || !p2 || !p3) {
      throw new Error('Expected at least 3 batters in fixture team.');
    }

    expect(balls[0]?.strikerId).toBe(p1); // 1 -> swap to p2
    expect(balls[1]?.strikerId).toBe(p2); // wide (extra, no swap)
    expect(balls[2]?.strikerId).toBe(p2); // 4
    expect(balls[3]?.strikerId).toBe(p2); // no_ball -> free hit
    expect(balls[4]?.freeHit).toBe(true); // dot consumes free hit
    expect(balls[4]?.strikerId).toBe(p2);
    expect(balls[5]?.freeHit).toBe(false);
    expect(balls[5]?.strikerId).toBe(p2); // 2
    expect(balls[6]?.isWicket).toBe(true);
    expect(balls[6]?.dismissedId).toBe(p2); // p2 out -> p3 in
    expect(balls[7]?.strikerId).toBe(p3); // legal ball 6 -> over-end swap to p1

    // After over 1: p1 on strike, p3 non-striker, bowler changed.
    expect(state.strikerId).toBe(p1);
    expect(state.nonStrikerId).toBe(p3);
    expect(state.bowlerId).not.toBe(initial.bowlerId);

    // Extras never credited to individual batter totals.
    const batTotals = new Map<string, number>();
    let totalExtras = 0;
    for (const ball of balls) {
      batTotals.set(ball.strikerId, (batTotals.get(ball.strikerId) ?? 0) + ball.batRuns);
      totalExtras += ball.extras;
    }
    expect(batTotals.get(p1)).toBe(1);
    expect(batTotals.get(p2)).toBe(6);
    expect(batTotals.get(p3)).toBe(0);
    expect(totalExtras).toBe(2);
    expect(roundRunRate(0, 0)).toBe(0);
  });

  it('handles illegal first ball, free-hit persistence across illegals, and blocks bowled on free hit', () => {
    const initial = createInitialMatchState(1, 7);
    const { state, balls } = playSequence(initial, ['wide', 'no_ball', 'wide', 'no_ball']);

    expect(balls[0]?.over).toBe(1);
    expect(computeOverNumber(0)).toBe(1);
    expect(balls[0]?.score.overs).toBe('0.0');
    expect(balls[0]?.isLegal).toBe(false);
    expect(balls[1]?.freeHit).toBe(false);
    expect(balls[2]?.freeHit).toBe(true); // wide preserves free hit
    expect(balls[3]?.freeHit).toBe(true); // no_ball preserves free hit
    expect(state.freeHit).toBe(true);
    expect(state.runs).toBe(4);
    expect(state.legalBalls).toBe(0);

    expect(() =>
      applyDelivery(state, 'bowled', { seq: 5, occurredAt: new Date().toISOString() }),
    ).toThrow(InvalidDeliveryError);

    // Sample PRNG across entire [0,1) range during free hit -> never returns bowled.
    for (let i = 0; i < 1000; i += 1) {
      expect(pickOutcomeFromUnit(i / 1000, true)).not.toBe('bowled');
    }

    // Legal delivery clears free hit.
    const cleared = applyDelivery(state, 'dot', { seq: 5, occurredAt: new Date().toISOString() });
    expect(cleared.ball.freeHit).toBe(true);
    expect(cleared.nextState.freeHit).toBe(false);
  });

  it('handles wicket on sixth legal ball by replacing batter before over-end swap', () => {
    const initial = createInitialMatchState(1, 9);
    const batters = getTeamPlayers(HOME_TEAM_NAME);
    const { state } = playSequence(initial, ['dot', 'dot', 'dot', 'dot', 'dot', 'bowled']);

    // Ball 6 dismisses p1 -> replaced by p3 -> over end swaps p3 and p2 -> p2 on strike, p3 non-striker.
    expect(state.wickets).toBe(1);
    expect(state.legalBalls).toBe(6);
    expect(state.strikerId).toBe(batters[1]?.id);
    expect(state.nonStrikerId).toBe(batters[2]?.id);
    expect(state.bowlerId).not.toBe(initial.bowlerId);
  });

  it('ends innings on 10th wicket without accessing a twelfth player, then starts innings 2 next tick', () => {
    const initial = createInitialMatchState(1, 11);
    const { state: afterAllOut, balls } = playSequence(initial, [
      '4',
      ...Array<BallKind>(10).fill('bowled'),
    ]);

    expect(balls).toHaveLength(11);
    expect(afterAllOut.innings).toBe(1);
    expect(afterAllOut.wickets).toBe(10);
    expect(afterAllOut.runs).toBe(4);
    expect(afterAllOut.inningsComplete).toBe(true);
    expect(afterAllOut.matchComplete).toBe(false);
    expect(afterAllOut.completedInnings1Runs).toBe(4);

    // Next tick immediately opens innings 2 with target = 5 and swapped teams, never resetting seq.
    const innings2Ball = applyDelivery(afterAllOut, '1', {
      seq: 12,
      occurredAt: '2026-12-21T09:05:00.000Z',
    });
    expect(innings2Ball.startedNewInnings).toBe(true);
    expect(innings2Ball.startedNewCycle).toBe(false);
    expect(innings2Ball.ball.seq).toBe(12);
    expect(innings2Ball.ball.cycle).toBe(1);
    expect(innings2Ball.ball.innings).toBe(2);
    expect(innings2Ball.ball.over).toBe(1);
    expect(innings2Ball.nextState.battingTeam).toBe(AWAY_TEAM_NAME);
    expect(innings2Ball.nextState.target).toBe(5);
    expect(innings2Ball.nextState.runs).toBe(1);
  });

  it('handles 119 to 120 legal balls, consecutive bowler restriction, and max 4 overs per bowler', () => {
    const initial = createInitialMatchState(1, 13);
    const kinds = Array<BallKind>(120).fill('1');
    const { state, balls } = playSequence(initial, kinds);

    expect(state.legalBalls).toBe(120);
    expect(formatOvers(state.legalBalls)).toBe('20.0');
    expect(state.runs).toBe(120);
    expect(state.inningsComplete).toBe(true);
    expect(balls[118]?.score.legalBalls).toBe(119);
    expect(balls[119]?.score.legalBalls).toBe(120);

    // Verify bowler rotation: never consecutive overs and <= 4 overs each.
    const bowlerByOver = new Map<number, string>();
    for (const ball of balls) {
      const existing = bowlerByOver.get(ball.over);
      if (existing) {
        expect(existing).toBe(ball.bowlerId);
      } else {
        bowlerByOver.set(ball.over, ball.bowlerId);
      }
    }
    const counts = new Map<string, number>();
    let prevBowler: string | null = null;
    for (let over = 1; over <= 20; over += 1) {
      const bowler = bowlerByOver.get(over);
      expect(bowler).toBeDefined();
      if (!bowler) continue;
      expect(bowler).not.toBe(prevBowler);
      prevBowler = bowler;
      counts.set(bowler, (counts.get(bowler) ?? 0) + 1);
    }
    for (const bowler of getTeamBowlers(AWAY_TEAM_NAME)) {
      expect(counts.get(bowler.id) ?? 0).toBeLessThanOrEqual(MAX_OVERS_PER_BOWLER);
    }
  });

  it('completes chase immediately via extra, detects tie, and rolls over cycle without resetting seq', () => {
    // Chase completed via wide extra.
    const chaseState = createInitialInningsState({
      cycle: 1,
      innings: 2,
      target: 2,
      completedInnings1Runs: 1,
      rngState: 99,
    });
    const afterOne = applyDelivery(chaseState, '1', { seq: 50, occurredAt: '2026-12-21T09:10:00.000Z' });
    expect(afterOne.nextState.matchComplete).toBe(false);
    const chaseWinByWide = applyDelivery(afterOne.nextState, 'wide', {
      seq: 51,
      occurredAt: '2026-12-21T09:10:03.000Z',
    });
    expect(chaseWinByWide.nextState.runs).toBe(2);
    expect(chaseWinByWide.nextState.inningsComplete).toBe(true);
    expect(chaseWinByWide.nextState.matchComplete).toBe(true);
    expect(chaseWinByWide.nextState.lastResult?.winnerTeam).toBe(AWAY_TEAM_NAME);

    // Cycle rollover preserves seq and rotates opening batting team.
    const cycle2Ball1 = applyDelivery(chaseWinByWide.nextState, 'dot', {
      seq: 52,
      occurredAt: '2026-12-21T09:10:06.000Z',
    });
    expect(cycle2Ball1.startedNewCycle).toBe(true);
    expect(cycle2Ball1.ball.seq).toBe(52);
    expect(cycle2Ball1.ball.cycle).toBe(2);
    expect(cycle2Ball1.ball.innings).toBe(1);
    expect(cycle2Ball1.nextState.battingTeam).toBe(AWAY_TEAM_NAME);
    expect(cycle2Ball1.nextState.target).toBeNull();
    expect(cycle2Ball1.nextState.lastResult).toBeNull();

    // Tie at innings 2 end (all out with runs === firstInningsRuns).
    const tieStart = createInitialInningsState({
      cycle: 1,
      innings: 2,
      target: 7,
      completedInnings1Runs: 6,
      rngState: 101,
    });
    const tieRun = playSequence(tieStart, ['6', ...Array<BallKind>(10).fill('bowled')], 100);
    expect(tieRun.state.runs).toBe(6);
    expect(tieRun.state.wickets).toBe(10);
    expect(tieRun.state.matchComplete).toBe(true);
    expect(tieRun.state.lastResult?.outcome).toBe('tie');
    expect(tieRun.state.lastResult?.winnerTeam).toBeNull();
  });

  it('replays deterministically with seeded PRNG and matches foldBalls across all deliveries', () => {
    const initial = createInitialMatchState(1, 20261221);
    let stateA = initial;
    const drawnBalls = [];
    for (let seq = 1; seq <= 350; seq += 1) {
      const draw = drawDeliveryOutcome(stateA.rngState, stateA.matchComplete || stateA.inningsComplete ? false : stateA.freeHit);
      const applied = applyDelivery(stateA, draw.kind, {
        seq,
        occurredAt: new Date(Date.UTC(2026, 11, 21, 10, 0, seq)).toISOString(),
        nextRngState: draw.nextRngState,
      });
      stateA = applied.nextState;
      drawnBalls.push(applied.ball);
    }

    const folded = foldBalls(initial, drawnBalls);
    expect({ ...folded, rngState: 0 }).toEqual({ ...stateA, rngState: 0 });
    expect(stateA.cycle).toBeGreaterThanOrEqual(2);
  });

  it('validates since cursor parsing strictly', () => {
    expect(parseSinceCursor('/api/matches/demo/balls')).toEqual({ ok: true, value: 0 });
    expect(parseSinceCursor('/api/matches/demo/balls?since=0')).toEqual({ ok: true, value: 0 });
    expect(parseSinceCursor('/api/matches/demo/balls?since=42')).toEqual({ ok: true, value: 42 });

    for (const bad of [
      '/api/matches/demo/balls?since=',
      '/api/matches/demo/balls?since=-1',
      '/api/matches/demo/balls?since=1.5',
      '/api/matches/demo/balls?since=abc',
      '/api/matches/demo/balls?since=01',
      '/api/matches/demo/balls?since=1e3',
      '/api/matches/demo/balls?since=9007199254740992',
      '/api/matches/demo/balls?since=1&since=2',
      '/api/matches/demo/balls?since=+5',
    ]) {
      expect(parseSinceCursor(bad).ok).toBe(false);
    }
  });
});
