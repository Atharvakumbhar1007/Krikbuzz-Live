import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  chatPostRequestSchema,
  type ChatCreatedResponse,
  type ChatMessageDto,
  type ErrorResponse,
} from '../../shared/contracts.js';
import type { ChatModerator } from '../ai/types.js';
import type { AuthGuards } from '../auth/guards.js';
import type { RateLimiter } from '../auth/rateLimit.js';
import { MatchNotFoundError } from '../matches/errors.js';
import {
  DEFAULT_CHAT_PAGE_LIMIT,
  MAX_CHAT_PAGE_LIMIT,
  type ChatService,
} from './service.js';

export interface RegisterChatRoutesOptions {
  chatService: ChatService | undefined;
  chatRateLimiter: RateLimiter | undefined;
  chatModerator: ChatModerator | undefined;
  guards: AuthGuards;
  onChatCommitted?: (message: ChatMessageDto) => void;
}

const POSITIVE_CANONICAL_INT = /^[1-9]\d*$/;

function parseChatHistoryQuery(rawUrl: string | undefined):
  | { ok: true; beforeId?: number; limit: number }
  | { ok: false; code: 'INVALID_CHAT_CURSOR' | 'INVALID_CHAT_LIMIT'; message: string } {
  if (!rawUrl) {
    return { ok: true, limit: DEFAULT_CHAT_PAGE_LIMIT };
  }
  const queryIndex = rawUrl.indexOf('?');
  if (queryIndex === -1) {
    return { ok: true, limit: DEFAULT_CHAT_PAGE_LIMIT };
  }

  const params = new URLSearchParams(rawUrl.slice(queryIndex + 1));

  const limitValues = params.getAll('limit');
  let limit = DEFAULT_CHAT_PAGE_LIMIT;
  if (limitValues.length > 1) {
    return {
      ok: false,
      code: 'INVALID_CHAT_LIMIT',
      message: 'The limit query parameter must not be repeated.',
    };
  }
  if (limitValues.length === 1) {
    const rawLimit = limitValues[0] ?? '';
    if (!POSITIVE_CANONICAL_INT.test(rawLimit)) {
      return {
        ok: false,
        code: 'INVALID_CHAT_LIMIT',
        message: `The limit parameter must be an integer between 1 and ${MAX_CHAT_PAGE_LIMIT}.`,
      };
    }
    const parsedLimit = Number(rawLimit);
    if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > MAX_CHAT_PAGE_LIMIT) {
      return {
        ok: false,
        code: 'INVALID_CHAT_LIMIT',
        message: `The limit parameter must be an integer between 1 and ${MAX_CHAT_PAGE_LIMIT}.`,
      };
    }
    limit = parsedLimit;
  }

  const beforeValues = params.getAll('before');
  if (beforeValues.length > 1) {
    return {
      ok: false,
      code: 'INVALID_CHAT_CURSOR',
      message: 'The before query parameter must not be repeated.',
    };
  }
  if (beforeValues.length === 0) {
    return { ok: true, limit };
  }

  const rawBefore = beforeValues[0] ?? '';
  if (!POSITIVE_CANONICAL_INT.test(rawBefore)) {
    return {
      ok: false,
      code: 'INVALID_CHAT_CURSOR',
      message: 'The before cursor must be a positive integer.',
    };
  }
  const big = BigInt(rawBefore);
  if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
    return {
      ok: false,
      code: 'INVALID_CHAT_CURSOR',
      message: 'The before cursor exceeds safe integer bounds.',
    };
  }

  return { ok: true, beforeId: Number(big), limit };
}

function sendError(
  reply: FastifyReply,
  statusCode: number,
  code: string,
  message: string,
  options: { noStore?: boolean; retryAfterSeconds?: number } = {},
) {
  if (options.noStore) {
    reply.header('Cache-Control', 'no-store');
  }
  if (options.retryAfterSeconds !== undefined) {
    reply.header('Retry-After', String(options.retryAfterSeconds));
  }
  const body: ErrorResponse = { code, message };
  return reply.code(statusCode).type('application/json; charset=utf-8').send(body);
}

export function registerChatRoutes(
  app: FastifyInstance,
  options: RegisterChatRoutesOptions,
): void {
  const { chatService, chatRateLimiter, chatModerator, guards, onChatCommitted } = options;

  app.get<{ Params: { id: string } }>('/api/matches/:id/chat', async (request, reply) => {
    if (!chatService) {
      return sendError(reply, 503, 'SERVICE_UNAVAILABLE', 'Chat service is unavailable.');
    }

    const parsedQuery = parseChatHistoryQuery(request.raw.url);
    if (!parsedQuery.ok) {
      return sendError(reply, 400, parsedQuery.code, parsedQuery.message);
    }

    try {
      const history = await chatService.listMessages(request.params.id, {
        ...(parsedQuery.beforeId !== undefined ? { beforeId: parsedQuery.beforeId } : {}),
        limit: parsedQuery.limit,
      });
      return reply.code(200).type('application/json; charset=utf-8').send(history);
    } catch (error) {
      if (error instanceof MatchNotFoundError) {
        return sendError(reply, 404, 'NOT_FOUND', 'Match not found.');
      }
      throw error;
    }
  });

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/chat',
    { preHandler: guards.requireAuth },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');

      if (!chatService || !chatRateLimiter || !chatModerator) {
        return sendError(
          reply,
          503,
          'SERVICE_UNAVAILABLE',
          'Chat service is unavailable.',
          { noStore: true },
        );
      }

      const auth = request.auth;
      if (!auth) {
        return sendError(reply, 401, 'UNAUTHORIZED', 'Authentication required.', {
          noStore: true,
        });
      }

      const parsedBody = chatPostRequestSchema.safeParse(request.body);
      if (!parsedBody.success) {
        const message = parsedBody.error.issues[0]?.message ?? 'Enter a valid chat message (1–500 characters).';
        return sendError(reply, 400, 'INVALID_CHAT_MESSAGE', message, { noStore: true });
      }

      const matchId = request.params.id;
      const cycle = await chatService.getMatchCycle(matchId);
      if (cycle === null) {
        return sendError(reply, 404, 'NOT_FOUND', 'Match not found.', { noStore: true });
      }

      // Synchronous rolling limit keyed by authenticated userId across tabs/tokens/matches,
      // reserved BEFORE any async moderation call.
      const limitDecision = chatRateLimiter.consume(auth.user.id);
      if (!limitDecision.allowed) {
        return sendError(
          reply,
          429,
          'RATE_LIMITED',
          `Slow down — you can send up to 5 messages every 10 seconds. Try again in ${limitDecision.retryAfterSeconds}s.`,
          {
            noStore: true,
            retryAfterSeconds: limitDecision.retryAfterSeconds,
          },
        );
      }

      // No DB client is held across the external moderation call.
      const verdict = await chatModerator.moderate(parsedBody.data.text);
      if (verdict.decision === 'block') {
        return sendError(
          reply,
          422,
          'MESSAGE_BLOCKED',
          'Message blocked by moderation policy. Please keep chat respectful.',
          { noStore: true },
        );
      }
      if (verdict.decision === 'unavailable') {
        return sendError(
          reply,
          503,
          'MODERATION_UNAVAILABLE',
          'Chat moderation is temporarily unavailable. Message was not sent.',
          { noStore: true },
        );
      }

      const message = await chatService.insertAcceptedMessage({
        matchId,
        cycle,
        userId: auth.user.id,
        displayName: auth.user.name,
        text: parsedBody.data.text,
      });

      // Broadcast strictly AFTER DB commit; a failed broadcast must never roll back persistence.
      if (onChatCommitted) {
        try {
          onChatCommitted(message);
        } catch {
          // Recoverable via GET /api/matches/:id/chat.
        }
      }

      const body: ChatCreatedResponse = { message };
      return reply.code(201).type('application/json; charset=utf-8').send(body);
    },
  );
}
