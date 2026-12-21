import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  createPredictionRequestSchema,
  type ErrorResponse,
  type PredictionCreatedResponse,
} from '../../shared/contracts.js';
import type { AuthGuards } from '../auth/guards.js';
import { MatchNotFoundError } from '../matches/service.js';
import {
  InvalidCycleQueryError,
  PredictionConflictError,
  type PredictionService,
} from './service.js';

export interface RegisterPredictionRoutesOptions {
  predictionService: PredictionService | undefined;
  guards: AuthGuards;
}

const POSITIVE_CANONICAL_INT = /^[1-9]\d*$/;

function parseCycleQuery(rawUrl: string | undefined): {
  ok: true;
  value: number | undefined;
} | {
  ok: false;
  message: string;
} {
  if (!rawUrl) {
    return { ok: true, value: undefined };
  }
  const queryIndex = rawUrl.indexOf('?');
  if (queryIndex === -1) {
    return { ok: true, value: undefined };
  }
  const params = new URLSearchParams(rawUrl.slice(queryIndex + 1));
  const values = params.getAll('cycle');
  if (values.length === 0) {
    return { ok: true, value: undefined };
  }
  if (values.length > 1) {
    return { ok: false, message: 'The cycle query parameter must not be repeated.' };
  }
  const raw = values[0] ?? '';
  if (!POSITIVE_CANONICAL_INT.test(raw)) {
    return { ok: false, message: 'The cycle parameter must be a positive integer.' };
  }
  const big = BigInt(raw);
  if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { ok: false, message: 'The cycle parameter exceeds safe integer bounds.' };
  }
  return { ok: true, value: Number(big) };
}

function sendError(
  reply: FastifyReply,
  statusCode: number,
  code: string,
  message: string,
  noStore = false,
) {
  if (noStore) {
    reply.header('Cache-Control', 'no-store');
  }
  const body: ErrorResponse = { code, message };
  return reply.code(statusCode).type('application/json; charset=utf-8').send(body);
}

export function registerPredictionRoutes(
  app: FastifyInstance,
  options: RegisterPredictionRoutesOptions,
): void {
  const { predictionService, guards } = options;

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/predictions',
    { preHandler: guards.requireAuth },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');

      if (!predictionService) {
        return sendError(
          reply,
          503,
          'SERVICE_UNAVAILABLE',
          'Prediction service is unavailable.',
          true,
        );
      }

      const auth = request.auth;
      if (!auth) {
        return sendError(reply, 401, 'UNAUTHORIZED', 'Authentication required.', true);
      }

      const parsed = createPredictionRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return sendError(
          reply,
          400,
          'INVALID_PREDICTION',
          'Provide innings (1 or 2), over (1–20), and bucket ("0-5", "6-10", or "11+") with no extra fields.',
          true,
        );
      }

      try {
        const prediction = await predictionService.submitPrediction(
          request.params.id,
          auth.user.id,
          parsed.data,
        );
        const body: PredictionCreatedResponse = { prediction };
        return reply.code(201).type('application/json; charset=utf-8').send(body);
      } catch (error) {
        if (error instanceof MatchNotFoundError) {
          return sendError(reply, 404, 'NOT_FOUND', 'Match not found.', true);
        }
        if (error instanceof PredictionConflictError) {
          return sendError(reply, 409, error.code, error.message, true);
        }
        throw error;
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/predictions/me',
    { preHandler: guards.requireAuth },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');

      if (!predictionService) {
        return sendError(
          reply,
          503,
          'SERVICE_UNAVAILABLE',
          'Prediction service is unavailable.',
          true,
        );
      }

      const auth = request.auth;
      if (!auth) {
        return sendError(reply, 401, 'UNAUTHORIZED', 'Authentication required.', true);
      }

      try {
        const response = await predictionService.getMyPredictions(
          request.params.id,
          auth.user.id,
        );
        return reply.code(200).type('application/json; charset=utf-8').send(response);
      } catch (error) {
        if (error instanceof MatchNotFoundError) {
          return sendError(reply, 404, 'NOT_FOUND', 'Match not found.', true);
        }
        throw error;
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/leaderboard',
    async (request, reply) => {
      if (!predictionService) {
        return sendError(
          reply,
          503,
          'SERVICE_UNAVAILABLE',
          'Leaderboard service is unavailable.',
        );
      }

      const parsedCycle = parseCycleQuery(request.raw.url);
      if (!parsedCycle.ok) {
        return sendError(reply, 400, 'INVALID_CYCLE', parsedCycle.message);
      }

      try {
        const response = await predictionService.getLeaderboard(
          request.params.id,
          parsedCycle.value,
        );
        return reply.code(200).type('application/json; charset=utf-8').send(response);
      } catch (error) {
        if (error instanceof MatchNotFoundError) {
          return sendError(reply, 404, 'NOT_FOUND', 'Match not found.');
        }
        if (error instanceof InvalidCycleQueryError) {
          return sendError(reply, 400, 'INVALID_CYCLE', error.message);
        }
        throw error;
      }
    },
  );
}
