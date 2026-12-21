import type { BallKind } from '../../shared/cricket.js';

export const DEFAULT_RNG_SEED = 20261221;

export interface RngStep {
  readonly value: number;
  readonly nextState: number;
}

// Pure Mulberry32 PRNG step. Caller persists nextState in match snapshot for deterministic restarts.
export function nextRandomUnit(state: number): RngStep {
  let next = (state >>> 0) + 0x6d2b79f5;
  next = next >>> 0;
  let t = Math.imul(next ^ (next >>> 15), 1 | next);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, nextState: next };
}

interface OutcomeWeight {
  readonly kind: BallKind;
  readonly weight: number;
}

const STANDARD_OUTCOME_WEIGHTS: readonly OutcomeWeight[] = [
  { kind: 'dot', weight: 28 },
  { kind: '1', weight: 30 },
  { kind: '2', weight: 10 },
  { kind: '3', weight: 2 },
  { kind: '4', weight: 12 },
  { kind: '6', weight: 6 },
  { kind: 'bowled', weight: 4 },
  { kind: 'wide', weight: 4 },
  { kind: 'no_ball', weight: 4 },
];

export function pickOutcomeFromUnit(unitValue: number, freeHit: boolean): BallKind {
  const candidates = freeHit
    ? STANDARD_OUTCOME_WEIGHTS.filter((entry) => entry.kind !== 'bowled')
    : STANDARD_OUTCOME_WEIGHTS;
  const totalWeight = candidates.reduce((sum, entry) => sum + entry.weight, 0);
  const target = Math.max(0, Math.min(0.999999999999, unitValue)) * totalWeight;

  let cumulative = 0;
  for (const entry of candidates) {
    cumulative += entry.weight;
    if (target < cumulative) {
      return entry.kind;
    }
  }
  return 'dot';
}

export function drawDeliveryOutcome(
  rngState: number,
  freeHit: boolean,
): { kind: BallKind; nextRngState: number } {
  const step = nextRandomUnit(rngState);
  return {
    kind: pickOutcomeFromUnit(step.value, freeHit),
    nextRngState: step.nextState,
  };
}
