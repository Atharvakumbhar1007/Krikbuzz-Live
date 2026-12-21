import { z } from 'zod';

export const BALL_KINDS = [
  'dot',
  '1',
  '2',
  '3',
  '4',
  '6',
  'bowled',
  'wide',
  'no_ball',
] as const;

export const ballKindSchema = z.enum(BALL_KINDS);
export type BallKind = z.infer<typeof ballKindSchema>;

export const MAX_LEGAL_BALLS_PER_INNINGS = 120;
export const MAX_WICKETS_PER_INNINGS = 10;
export const MAX_OVERS_PER_INNINGS = 20;
export const MAX_OVERS_PER_BOWLER = 4;

export const scoreSchema = z
  .object({
    runs: z.number().int().min(0),
    wickets: z.number().int().min(0).max(MAX_WICKETS_PER_INNINGS),
    legalBalls: z.number().int().min(0).max(MAX_LEGAL_BALLS_PER_INNINGS),
    overs: z.string().regex(/^\d+\.[0-5]$/),
    runRate: z.number().min(0),
  })
  .strict();

export type ScoreDto = z.infer<typeof scoreSchema>;

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const remainingBalls = legalBalls % 6;
  return `${completedOvers}.${remainingBalls}`;
}

export function computeRunRateRaw(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return (runs * 6) / legalBalls;
}

export function roundRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Math.round(((runs * 6) / legalBalls) * 100) / 100;
}

export function computeOverNumber(legalBallsBefore: number): number {
  return Math.floor(legalBallsBefore / 6) + 1;
}

export function createScoreDto(runs: number, wickets: number, legalBalls: number): ScoreDto {
  return {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: roundRunRate(runs, legalBalls),
  };
}
