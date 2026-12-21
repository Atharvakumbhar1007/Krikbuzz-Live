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

export const predictionBucketSchema = z.enum(['0-5', '6-10', '11+']);
export type PredictionBucket = z.infer<typeof predictionBucketSchema>;

export const predictionStatusSchema = z.enum(['pending', 'settled', 'void']);
export type PredictionStatus = z.infer<typeof predictionStatusSchema>;

export const nextPredictableSchema = z
  .object({
    cycle: z.number().int().positive(),
    innings: z.union([z.literal(1), z.literal(2)]),
    over: z.number().int().min(1).max(20),
  })
  .strict();

export type NextPredictable = z.infer<typeof nextPredictableSchema>;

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
    nextPredictable: nextPredictableSchema.nullable(),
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

export const createPredictionRequestSchema = z
  .object({
    innings: z.union([z.literal(1), z.literal(2)]),
    over: z.number().int().min(1).max(20),
    bucket: predictionBucketSchema,
    expectedCycle: z.number().int().positive().optional(),
  })
  .strict();

export type CreatePredictionRequest = z.infer<typeof createPredictionRequestSchema>;

export const predictionDtoSchema = z
  .object({
    id: z.string().uuid(),
    matchId: z.string().min(1),
    cycle: z.number().int().positive(),
    innings: z.union([z.literal(1), z.literal(2)]),
    over: z.number().int().min(1).max(20),
    bucket: predictionBucketSchema,
    status: predictionStatusSchema,
    actualRuns: z.number().int().min(0).nullable(),
    actualBucket: predictionBucketSchema.nullable(),
    points: z.union([z.literal(0), z.literal(3), z.literal(10)]).nullable(),
    createdAt: z.string().datetime(),
    settledAt: z.string().datetime().nullable(),
  })
  .strict();

export type PredictionDto = z.infer<typeof predictionDtoSchema>;

export const predictionCreatedResponseSchema = z
  .object({
    prediction: predictionDtoSchema,
  })
  .strict();

export type PredictionCreatedResponse = z.infer<typeof predictionCreatedResponseSchema>;

export const myPredictionsResponseSchema = z
  .object({
    matchId: z.string().min(1),
    cycle: z.number().int().positive(),
    nextPredictable: nextPredictableSchema.nullable(),
    predictions: z.array(predictionDtoSchema),
  })
  .strict();

export type MyPredictionsResponse = z.infer<typeof myPredictionsResponseSchema>;

export const leaderboardEntrySchema = z
  .object({
    rank: z.number().int().positive(),
    userId: z.string().uuid(),
    name: z.string().min(1).max(100),
    points: z.number().int().min(0),
  })
  .strict();

export type LeaderboardEntryDto = z.infer<typeof leaderboardEntrySchema>;

export const leaderboardResponseSchema = z
  .object({
    matchId: z.string().min(1),
    cycle: z.number().int().positive(),
    asOfSeq: z.number().int().min(0),
    leaderboard: z.array(leaderboardEntrySchema),
  })
  .strict();

export type LeaderboardResponse = z.infer<typeof leaderboardResponseSchema>;

export const leaderboardEventSchema = z
  .object({
    type: z.literal('leaderboard'),
    matchId: z.string().min(1),
    cycle: z.number().int().positive(),
    asOfSeq: z.number().int().min(0),
    leaderboard: z.array(leaderboardEntrySchema),
  })
  .strict();

export type LeaderboardEventDto = z.infer<typeof leaderboardEventSchema>;

export const matchSummaryEventSchema = z
  .object({
    type: z.literal('match_summary'),
    match: matchSummarySchema,
  })
  .strict();

export type MatchSummaryEventDto = z.infer<typeof matchSummaryEventSchema>;
