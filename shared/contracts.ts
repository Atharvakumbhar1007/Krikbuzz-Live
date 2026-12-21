import { z } from 'zod';
import { ballKindSchema, scoreSchema } from './cricket.js';

export const healthResponseSchema = z
  .object({
    status: z.literal('ok'),
  })
  .strict();

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const readyResponseSchema = z
  .object({
    status: z.literal('ready'),
  })
  .strict();

export type ReadyResponse = z.infer<typeof readyResponseSchema>;

export const errorResponseSchema = z
  .object({
    code: z.string().min(1),
    message: z.string().min(1),
  })
  .strict();

export type ErrorResponse = z.infer<typeof errorResponseSchema>;

export const userRoleSchema = z.enum(['fan', 'admin']);
export type UserRole = z.infer<typeof userRoleSchema>;

export const publicUserSchema = z
  .object({
    id: z.string().uuid(),
    email: z.string().min(3).max(320),
    name: z.string().min(1).max(100),
    role: userRoleSchema,
  })
  .strict();

export type PublicUser = z.infer<typeof publicUserSchema>;

const normalizedEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(320)
  .pipe(z.email());

export const signupRequestSchema = z
  .object({
    email: normalizedEmailSchema,
    password: z.string().min(8).max(128),
    name: z.string().trim().min(1).max(100),
  })
  .strict();

export type SignupRequest = z.infer<typeof signupRequestSchema>;

export const loginRequestSchema = z
  .object({
    email: normalizedEmailSchema,
    password: z.string().min(1).max(128),
  })
  .strict();

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const authSuccessResponseSchema = z
  .object({
    token: z.string().min(1),
    user: publicUserSchema,
  })
  .strict();

export type AuthSuccessResponse = z.infer<typeof authSuccessResponseSchema>;

export const meResponseSchema = z
  .object({
    user: publicUserSchema,
  })
  .strict();

export type MeResponse = z.infer<typeof meResponseSchema>;

export const playerRefSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
  })
  .strict();

export type PlayerRef = z.infer<typeof playerRefSchema>;

export const matchResultSchema = z
  .object({
    outcome: z.enum(['home_win', 'away_win', 'tie']),
    winnerTeam: z.string().min(1).nullable(),
    summary: z.string().min(1),
  })
  .strict();

export type MatchResult = z.infer<typeof matchResultSchema>;

export const ballEventSchema = z
  .object({
    type: z.literal('ball'),
    matchId: z.string().min(1),
    seq: z.number().int().positive(),
    cycle: z.number().int().positive(),
    innings: z.union([z.literal(1), z.literal(2)]),
    over: z.number().int().min(1).max(20),
    kind: ballKindSchema,
    batRuns: z.number().int().min(0).max(6),
    extras: z.number().int().min(0).max(1),
    isLegal: z.boolean(),
    isWicket: z.boolean(),
    freeHit: z.boolean(),
    strikerId: z.string().min(1),
    striker: z.string().min(1),
    nonStrikerId: z.string().min(1),
    nonStriker: z.string().min(1),
    bowlerId: z.string().min(1),
    bowler: z.string().min(1),
    dismissedId: z.string().min(1).nullable(),
    dismissed: z.string().min(1).nullable(),
    score: scoreSchema,
    occurredAt: z.string().datetime(),
    commentary: z.null(),
  })
  .strict();

export type BallEventDto = z.infer<typeof ballEventSchema>;

export const matchSummarySchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    cycle: z.number().int().positive(),
    innings: z.union([z.literal(1), z.literal(2)]),
    lastSeq: z.number().int().min(0),
    homeTeam: z.string().min(1),
    awayTeam: z.string().min(1),
    battingTeam: z.string().min(1),
    bowlingTeam: z.string().min(1),
    target: z.number().int().positive().nullable(),
    score: scoreSchema,
    freeHit: z.boolean(),
    striker: playerRefSchema.nullable(),
    nonStriker: playerRefSchema.nullable(),
    bowler: playerRefSchema.nullable(),
    inningsComplete: z.boolean(),
    matchComplete: z.boolean(),
    lastResult: matchResultSchema.nullable(),
    nextBallAt: z.string().datetime().nullable(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export type MatchSummaryDto = z.infer<typeof matchSummarySchema>;

export const matchesResponseSchema = z
  .object({
    matches: z.array(matchSummarySchema),
  })
  .strict();

export type MatchesResponse = z.infer<typeof matchesResponseSchema>;

export const ballsResponseSchema = z
  .object({
    balls: z.array(ballEventSchema),
  })
  .strict();

export type BallsResponse = z.infer<typeof ballsResponseSchema>;

export const simulateResponseSchema = z
  .object({
    matchId: z.string().min(1),
    status: z.literal('running'),
    alreadyRunning: z.boolean(),
  })
  .strict();

export type SimulateResponse = z.infer<typeof simulateResponseSchema>;
