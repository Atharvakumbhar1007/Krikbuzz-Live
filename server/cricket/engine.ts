import type { BallEventDto, MatchResult } from '../../shared/contracts.js';
import {
  computeOverNumber,
  createScoreDto,
  MAX_LEGAL_BALLS_PER_INNINGS,
  MAX_OVERS_PER_BOWLER,
  MAX_WICKETS_PER_INNINGS,
  type BallKind,
} from '../../shared/cricket.js';
import { DEFAULT_RNG_SEED } from './rng.js';
import {
  AWAY_TEAM_NAME,
  DEMO_MATCH_ID,
  DEMO_MATCH_TITLE,
  getPlayerById,
  getTeamBowlers,
  getTeamPlayers,
  HOME_TEAM_NAME,
} from './teams.js';

export class InvalidDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidDeliveryError';
  }
}

export interface MatchEngineState {
  readonly matchId: string;
  readonly title: string;
  readonly homeTeam: string;
  readonly awayTeam: string;
  readonly cycle: number;
  readonly innings: 1 | 2;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly target: number | null;
  readonly completedInnings1Runs: number | null;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly freeHit: boolean;
  readonly strikerId: string;
  readonly nonStrikerId: string;
  readonly nextBatterIndex: number;
  readonly bowlerId: string;
  readonly lastBowlerId: string | null;
  readonly bowlerOversCompleted: Readonly<Record<string, number>>;
  readonly inningsComplete: boolean;
  readonly matchComplete: boolean;
  readonly lastResult: MatchResult | null;
  readonly rngState: number;
}

export interface DeliveryOutcomeMeta {
  readonly batRuns: number;
  readonly extras: number;
  readonly isLegal: boolean;
  readonly isWicket: boolean;
}

export interface AppliedDelivery {
  readonly nextState: MatchEngineState;
  readonly ball: BallEventDto;
  readonly legalIndexBefore: number;
  readonly startedNewInnings: boolean;
  readonly startedNewCycle: boolean;
  readonly completedInningsResult: MatchResult | null;
}

export function describeBallKind(kind: BallKind): DeliveryOutcomeMeta {
  switch (kind) {
    case 'dot':
      return { batRuns: 0, extras: 0, isLegal: true, isWicket: false };
    case '1':
      return { batRuns: 1, extras: 0, isLegal: true, isWicket: false };
    case '2':
      return { batRuns: 2, extras: 0, isLegal: true, isWicket: false };
    case '3':
      return { batRuns: 3, extras: 0, isLegal: true, isWicket: false };
    case '4':
      return { batRuns: 4, extras: 0, isLegal: true, isWicket: false };
    case '6':
      return { batRuns: 6, extras: 0, isLegal: true, isWicket: false };
    case 'bowled':
      return { batRuns: 0, extras: 0, isLegal: true, isWicket: true };
    case 'wide':
      return { batRuns: 0, extras: 1, isLegal: false, isWicket: false };
    case 'no_ball':
      return { batRuns: 0, extras: 1, isLegal: false, isWicket: false };
  }
}

export function selectNextBowler(
  bowlingTeam: string,
  previousBowlerId: string | null,
  oversCompleted: Readonly<Record<string, number>>,
): string {
  const bowlers = getTeamBowlers(bowlingTeam);
  const eligible = bowlers.filter(
    (bowler) =>
      bowler.id !== previousBowlerId &&
      (oversCompleted[bowler.id] ?? 0) < MAX_OVERS_PER_BOWLER,
  );
  if (eligible.length === 0) {
    throw new InvalidDeliveryError(`No eligible bowler remaining for ${bowlingTeam}.`);
  }

  // Pick eligible bowler with fewest completed overs (ties broken by deterministic roster order).
  let chosen = eligible[0];
  if (!chosen) {
    throw new InvalidDeliveryError(`Bowler roster empty for ${bowlingTeam}.`);
  }
  let minOvers = oversCompleted[chosen.id] ?? 0;

  for (let i = 1; i < eligible.length; i += 1) {
    const candidate = eligible[i];
    if (!candidate) continue;
    const candidateOvers = oversCompleted[candidate.id] ?? 0;
    if (candidateOvers < minOvers) {
      chosen = candidate;
      minOvers = candidateOvers;
    }
  }

  return chosen.id;
}

function getTeamsForCycleInnings(
  homeTeam: string,
  awayTeam: string,
  cycle: number,
  innings: 1 | 2,
): { battingTeam: string; bowlingTeam: string } {
  const firstInningsBatting = cycle % 2 === 1 ? homeTeam : awayTeam;
  const firstInningsBowling = cycle % 2 === 1 ? awayTeam : homeTeam;
  if (innings === 1) {
    return { battingTeam: firstInningsBatting, bowlingTeam: firstInningsBowling };
  }
  return { battingTeam: firstInningsBowling, bowlingTeam: firstInningsBatting };
}

export function createInitialInningsState(options: {
  matchId?: string;
  title?: string;
  homeTeam?: string;
  awayTeam?: string;
  cycle: number;
  innings: 1 | 2;
  target: number | null;
  completedInnings1Runs: number | null;
  rngState: number;
}): MatchEngineState {
  const homeTeam = options.homeTeam ?? HOME_TEAM_NAME;
  const awayTeam = options.awayTeam ?? AWAY_TEAM_NAME;
  const { battingTeam, bowlingTeam } = getTeamsForCycleInnings(
    homeTeam,
    awayTeam,
    options.cycle,
    options.innings,
  );
  const batters = getTeamPlayers(battingTeam);
  const opener1 = batters[0];
  const opener2 = batters[1];
  if (!opener1 || !opener2) {
    throw new Error(`Insufficient players for ${battingTeam}.`);
  }
  const bowlerOversCompleted: Record<string, number> = {};
  const openingBowlerId = selectNextBowler(bowlingTeam, null, bowlerOversCompleted);

  return {
    matchId: options.matchId ?? DEMO_MATCH_ID,
    title: options.title ?? DEMO_MATCH_TITLE,
    homeTeam,
    awayTeam,
    cycle: options.cycle,
    innings: options.innings,
    battingTeam,
    bowlingTeam,
    target: options.target,
    completedInnings1Runs: options.completedInnings1Runs,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    freeHit: false,
    strikerId: opener1.id,
    nonStrikerId: opener2.id,
    nextBatterIndex: 2,
    bowlerId: openingBowlerId,
    lastBowlerId: null,
    bowlerOversCompleted,
    inningsComplete: false,
    matchComplete: false,
    lastResult: null,
    rngState: options.rngState >>> 0,
  };
}

export function createInitialMatchState(
  cycle = 1,
  rngState: number = DEFAULT_RNG_SEED,
): MatchEngineState {
  return createInitialInningsState({
    cycle,
    innings: 1,
    target: null,
    completedInnings1Runs: null,
    rngState,
  });
}

export function prepareNextDeliveryState(state: MatchEngineState): {
  workingState: MatchEngineState;
  startedNewInnings: boolean;
  startedNewCycle: boolean;
} {
  if (state.matchComplete) {
    return {
      workingState: createInitialInningsState({
        matchId: state.matchId,
        title: state.title,
        homeTeam: state.homeTeam,
        awayTeam: state.awayTeam,
        cycle: state.cycle + 1,
        innings: 1,
        target: null,
        completedInnings1Runs: null,
        rngState: state.rngState,
      }),
      startedNewInnings: true,
      startedNewCycle: true,
    };
  }

  if (state.inningsComplete && state.innings === 1) {
    const firstInningsRuns = state.completedInnings1Runs ?? state.runs;
    return {
      workingState: createInitialInningsState({
        matchId: state.matchId,
        title: state.title,
        homeTeam: state.homeTeam,
        awayTeam: state.awayTeam,
        cycle: state.cycle,
        innings: 2,
        target: firstInningsRuns + 1,
        completedInnings1Runs: firstInningsRuns,
        rngState: state.rngState,
      }),
      startedNewInnings: true,
      startedNewCycle: false,
    };
  }

  return {
    workingState: state,
    startedNewInnings: false,
    startedNewCycle: false,
  };
}

function resolveMatchResult(state: {
  homeTeam: string;
  awayTeam: string;
  battingTeam: string;
  bowlingTeam: string;
  target: number;
  runs: number;
  wickets: number;
}): MatchResult {
  const firstInningsScore = state.target - 1;
  if (state.runs >= state.target) {
    const wicketsRemaining = MAX_WICKETS_PER_INNINGS - state.wickets;
    return {
      outcome: state.battingTeam === state.homeTeam ? 'home_win' : 'away_win',
      winnerTeam: state.battingTeam,
      summary: `${state.battingTeam} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}.`,
    };
  }
  if (state.runs === firstInningsScore) {
    return {
      outcome: 'tie',
      winnerTeam: null,
      summary: `Match tied at ${state.runs}.`,
    };
  }
  const margin = firstInningsScore - state.runs;
  return {
    outcome: state.bowlingTeam === state.homeTeam ? 'home_win' : 'away_win',
    winnerTeam: state.bowlingTeam,
    summary: `${state.bowlingTeam} won by ${margin} run${margin === 1 ? '' : 's'}.`,
  };
}

export function applyDelivery(
  currentState: MatchEngineState,
  kind: BallKind,
  context: {
    seq: number;
    occurredAt: string;
    nextRngState?: number;
  },
): AppliedDelivery {
  const { workingState, startedNewInnings, startedNewCycle } =
    prepareNextDeliveryState(currentState);

  if (workingState.freeHit && kind === 'bowled') {
    throw new InvalidDeliveryError('Bowled dismissal is not allowed on a free hit.');
  }

  const meta = describeBallKind(kind);
  const legalBallsBefore = workingState.legalBalls;
  const over = computeOverNumber(legalBallsBefore);
  const legalIndexBefore = legalBallsBefore % 6;

  const strikerBeforeId = workingState.strikerId;
  const nonStrikerBeforeId = workingState.nonStrikerId;
  const bowlerBeforeId = workingState.bowlerId;

  const strikerBefore = getPlayerById(strikerBeforeId);
  const nonStrikerBefore = getPlayerById(nonStrikerBeforeId);
  const bowlerBefore = getPlayerById(bowlerBeforeId);

  const runs = workingState.runs + meta.batRuns + meta.extras;
  const wickets = workingState.wickets + (meta.isWicket ? 1 : 0);
  const legalBalls = workingState.legalBalls + (meta.isLegal ? 1 : 0);
  const dismissedId = meta.isWicket ? strikerBeforeId : null;
  const dismissedName = meta.isWicket ? strikerBefore.name : null;

  let nextFreeHit: boolean;
  if (kind === 'no_ball') {
    nextFreeHit = true;
  } else if (!meta.isLegal) {
    // Subsequent illegal deliveries (e.g. wide) preserve an active free hit.
    nextFreeHit = workingState.freeHit;
  } else {
    nextFreeHit = false;
  }

  const scoreAfter = createScoreDto(runs, wickets, legalBalls);

  const chaseCompleted =
    workingState.innings === 2 &&
    workingState.target !== null &&
    runs >= workingState.target;
  const allOut = wickets >= MAX_WICKETS_PER_INNINGS;
  const oversCompleted = legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS;
  const inningsEnded = chaseCompleted || allOut || oversCompleted;

  let nextStrikerId = strikerBeforeId;
  let nextNonStrikerId = nonStrikerBeforeId;
  let nextBatterIndex = workingState.nextBatterIndex;
  let nextBowlerId = bowlerBeforeId;
  let nextLastBowlerId = workingState.lastBowlerId;
  const nextBowlerOversCompleted: Record<string, number> = {
    ...workingState.bowlerOversCompleted,
  };

  if (!inningsEnded) {
    if (meta.isWicket) {
      const batters = getTeamPlayers(workingState.battingTeam);
      const incoming = batters[nextBatterIndex];
      if (!incoming) {
        throw new InvalidDeliveryError(
          `No incoming batter available at index ${nextBatterIndex} for ${workingState.battingTeam}.`,
        );
      }
      nextStrikerId = incoming.id;
      nextBatterIndex += 1;
    } else if (meta.batRuns % 2 === 1) {
      nextStrikerId = nonStrikerBeforeId;
      nextNonStrikerId = strikerBeforeId;
    }

    if (meta.isLegal && legalBalls % 6 === 0) {
      // Over-end rotation happens after any wicket replacement on ball 6.
      const swapTemp = nextStrikerId;
      nextStrikerId = nextNonStrikerId;
      nextNonStrikerId = swapTemp;

      nextBowlerOversCompleted[bowlerBeforeId] =
        (nextBowlerOversCompleted[bowlerBeforeId] ?? 0) + 1;
      nextLastBowlerId = bowlerBeforeId;
      nextBowlerId = selectNextBowler(
        workingState.bowlingTeam,
        bowlerBeforeId,
        nextBowlerOversCompleted,
      );
    }
  } else if (meta.isLegal && legalBalls % 6 === 0) {
    nextBowlerOversCompleted[bowlerBeforeId] =
      (nextBowlerOversCompleted[bowlerBeforeId] ?? 0) + 1;
    nextLastBowlerId = bowlerBeforeId;
  }

  const completedInningsResult =
    inningsEnded && workingState.innings === 2 && workingState.target !== null
      ? resolveMatchResult({
          homeTeam: workingState.homeTeam,
          awayTeam: workingState.awayTeam,
          battingTeam: workingState.battingTeam,
          bowlingTeam: workingState.bowlingTeam,
          target: workingState.target,
          runs,
          wickets,
        })
      : null;

  const nextState: MatchEngineState = {
    ...workingState,
    completedInnings1Runs:
      workingState.innings === 1 && inningsEnded ? runs : workingState.completedInnings1Runs,
    runs,
    wickets,
    legalBalls,
    freeHit: inningsEnded ? false : nextFreeHit,
    strikerId: nextStrikerId,
    nonStrikerId: nextNonStrikerId,
    nextBatterIndex,
    bowlerId: nextBowlerId,
    lastBowlerId: nextLastBowlerId,
    bowlerOversCompleted: nextBowlerOversCompleted,
    inningsComplete: inningsEnded,
    matchComplete: inningsEnded && workingState.innings === 2,
    lastResult: completedInningsResult ?? workingState.lastResult,
    rngState:
      context.nextRngState !== undefined ? context.nextRngState >>> 0 : workingState.rngState,
  };

  const ball: BallEventDto = {
    type: 'ball',
    matchId: workingState.matchId,
    seq: context.seq,
    cycle: workingState.cycle,
    innings: workingState.innings,
    over,
    kind,
    batRuns: meta.batRuns,
    extras: meta.extras,
    isLegal: meta.isLegal,
    isWicket: meta.isWicket,
    freeHit: workingState.freeHit,
    strikerId: strikerBeforeId,
    striker: strikerBefore.name,
    nonStrikerId: nonStrikerBeforeId,
    nonStriker: nonStrikerBefore.name,
    bowlerId: bowlerBeforeId,
    bowler: bowlerBefore.name,
    dismissedId,
    dismissed: dismissedName,
    score: scoreAfter,
    occurredAt: context.occurredAt,
    commentary: null,
  };

  return {
    nextState,
    ball,
    legalIndexBefore,
    startedNewInnings,
    startedNewCycle,
    completedInningsResult,
  };
}

export function foldBalls(
  initialState: MatchEngineState,
  balls: readonly Pick<BallEventDto, 'seq' | 'kind' | 'occurredAt'>[],
): MatchEngineState {
  let state = initialState;
  for (const ball of balls) {
    state = applyDelivery(state, ball.kind, {
      seq: ball.seq,
      occurredAt: ball.occurredAt,
    }).nextState;
  }
  return state;
}
