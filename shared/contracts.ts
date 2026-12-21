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

export const MAX_CHAT_CODE_POINTS = 500;

export function countUnicodeCodePoints(value: string): number {
  let count = 0;
  for (const _char of value) {
    void _char;
    count += 1;
  }
  return count;
}

// Reject C0/C1 control characters except newline (\n, U+000A) so Shift+Enter works safely.
// eslint-disable-next-line no-control-regex
const FORBIDDEN_CHAT_CONTROL_CHARS = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;

export function normalizeChatText(raw: string): string {
  return raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
}

export const chatPostRequestSchema = z
  .object({
    text: z
      .string()
      .transform((raw) => normalizeChatText(raw))
      .refine((text) => text.length > 0, { message: 'Message cannot be empty.' })
      .refine((text) => countUnicodeCodePoints(text) <= MAX_CHAT_CODE_POINTS, {
        message: `Message cannot exceed ${MAX_CHAT_CODE_POINTS} characters.`,
      })
      .refine((text) => !FORBIDDEN_CHAT_CONTROL_CHARS.test(text), {
        message: 'Message contains unsupported control characters.',
      }),
  })
  .strict();

export type ChatPostRequest = z.infer<typeof chatPostRequestSchema>;

export const chatMessageDtoSchema = z
  .object({
    id: z.number().int().positive(),
    matchId: z.string().min(1),
    cycle: z.number().int().positive(),
    userId: z.string().uuid(),
    name: z.string().min(1).max(100),
    text: z.string().min(1),
    createdAt: z.string().datetime(),
  })
  .strict();

export type ChatMessageDto = z.infer<typeof chatMessageDtoSchema>;

export const chatCreatedResponseSchema = z
  .object({
    message: chatMessageDtoSchema,
  })
  .strict();

export type ChatCreatedResponse = z.infer<typeof chatCreatedResponseSchema>;

export const chatHistoryResponseSchema = z
  .object({
    matchId: z.string().min(1),
    messages: z.array(chatMessageDtoSchema),
    hasMore: z.boolean(),
    nextBeforeId: z.number().int().positive().nullable(),
  })
  .strict();

export type ChatHistoryResponse = z.infer<typeof chatHistoryResponseSchema>;

export const chatEventSchema = z
  .object({
    type: z.literal('chat'),
    matchId: z.string().min(1),
    message: chatMessageDtoSchema,
  })
  .strict();

export type ChatEventDto = z.infer<typeof chatEventSchema>;

export const commentaryStatusSchema = z.enum(['pending', 'processing', 'completed', 'failed']);
export type CommentaryStatus = z.infer<typeof commentaryStatusSchema>;

export const commentaryProvenanceSchema = z.enum(['fresh', 'cache_reused']);
export type CommentaryProvenance = z.infer<typeof commentaryProvenanceSchema>;

export const commentaryEventSchema = z
  .object({
    type: z.literal('commentary'),
    matchId: z.string().min(1),
    ballSeq: z.number().int().positive(),
    line: z.string().min(1).max(180),
  })
  .strict();

export type CommentaryEventDto = z.infer<typeof commentaryEventSchema>;

export const commentaryEntrySchema = z
  .object({
    ballSeq: z.number().int().positive(),
    status: commentaryStatusSchema,
    line: z.string().min(1).max(180).nullable(),
    provenance: commentaryProvenanceSchema.nullable(),
    provider: z.string().min(1).nullable(),
    model: z.string().min(1).nullable(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export type CommentaryEntryDto = z.infer<typeof commentaryEntrySchema>;

export const commentaryRangeResponseSchema = z
  .object({
    matchId: z.string().min(1),
    entries: z.array(commentaryEntrySchema),
  })
  .strict();

export type CommentaryRangeResponse = z.infer<typeof commentaryRangeResponseSchema>;

export const MAX_ASK_CODE_POINTS = 300;

export const askRequestSchema = z
  .object({
    question: z
      .string()
      .transform((raw) => raw.replace(/\r\n/g, ' ').replace(/\r|\n/g, ' ').trim())
      .refine((text) => text.length > 0, { message: 'Question cannot be empty.' })
      .refine((text) => countUnicodeCodePoints(text) <= MAX_ASK_CODE_POINTS, {
        message: `Question cannot exceed ${MAX_ASK_CODE_POINTS} characters.`,
      })
      .refine((text) => !FORBIDDEN_CHAT_CONTROL_CHARS.test(text), {
        message: 'Question contains unsupported control characters.',
      }),
  })
  .strict();

export type AskRequest = z.infer<typeof askRequestSchema>;

export const askResponseSchema = z
  .object({
    answer: z.string().min(1),
  })
  .strict();

export type AskResponse = z.infer<typeof askResponseSchema>;
