import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  askRequestSchema,
  type AskResponse,
  type ErrorResponse,
} from '../../shared/contracts.js';
import type { RateLimiter } from '../auth/rateLimit.js';
import { MatchNotFoundError } from '../matches/errors.js';
import { AskUnavailableError, type AskService } from './service.js';

export interface RegisterAskRoutesOptions {
  askService: AskService | undefined;
  askRateLimiter: RateLimiter | undefined;
}

function sendError(
  reply: FastifyReply,
  statusCode: number,
  code: string,
  message: string,
  retryAfterSeconds?: number,
) {
  if (retryAfterSeconds !== undefined) {
    reply.header('Retry-After', String(retryAfterSeconds));
  }
  const body: ErrorResponse = { code, message };
  return reply.code(statusCode).type('application/json; charset=utf-8').send(body);
}

export function registerAskRoutes(
  app: FastifyInstance,
  options: RegisterAskRoutesOptions,
): void {
  const { askService, askRateLimiter } = options;

  app.post<{ Params: { id: string } }>('/api/matches/:id/ask', async (request, reply) => {
    if (!askService || !askRateLimiter) {
      return sendError(reply, 503, 'SERVICE_UNAVAILABLE', 'Match Q&A assistant is unavailable.');
    }

    const parsed = askRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      const msg =
        parsed.error.issues[0]?.message ?? 'Provide a valid question (1–300 characters).';
      return sendError(reply, 400, 'INVALID_QUESTION', msg);
    }

    const limitKey = request.ip || 'unknown';
    const decision = askRateLimiter.consume(limitKey);
    if (!decision.allowed) {
      return sendError(
        reply,
        429,
        'RATE_LIMITED',
        `Too many questions. Try again in ${decision.retryAfterSeconds}s.`,
        decision.retryAfterSeconds,
      );
    }

    try {
      const answer = await askService.askQuestion(request.params.id, parsed.data.question);
      // Exact official response shape: { "answer": "..." }
      const body: AskResponse = { answer };
      return reply.code(200).type('application/json; charset=utf-8').send(body);
    } catch (error) {
      if (error instanceof MatchNotFoundError) {
        return sendError(reply, 404, 'NOT_FOUND', 'Match not found.');
      }
      if (error instanceof AskUnavailableError) {
        return sendError(
          reply,
          503,
          'ASK_UNAVAILABLE',
          'Match Q&A assistant is temporarily unavailable. Please try again shortly.',
        );
      }
      throw error;
    }
  });
}
