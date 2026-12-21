import type { FastifyInstance, FastifyReply } from 'fastify';
import type {
  ErrorResponse,
  MatchesResponse,
  SimulateResponse,
} from '../../shared/contracts.js';
import type { AuthGuards } from '../auth/guards.js';
import type { MatchScheduler } from './scheduler.js';
import {
  DEFAULT_BALL_PAGE_SIZE,
  FutureCursorError,
  MatchNotFoundError,
  type MatchService,
} from './service.js';

export interface RegisterMatchRoutesOptions {
  matchService: MatchService | undefined;
  scheduler: MatchScheduler | undefined;
  guards: AuthGuards;
  ballPageSize?: number;
}

export type ParsedSinceResult =
  | { ok: true; value: number }
  | { ok: false; message: string };

const NON_NEGATIVE_CANONICAL_INT = /^(?:0|[1-9]\d*)$/;

export function parseSinceCursor(rawUrl: string | undefined): ParsedSinceResult {
  if (!rawUrl) {
    return { ok: true, value: 0 };
  }
  const queryIndex = rawUrl.indexOf('?');
  if (queryIndex === -1) {
    return { ok: true, value: 0 };
  }

  const rawQuery = rawUrl.slice(queryIndex + 1);
  const params = new URLSearchParams(rawQuery);
  const values = params.getAll('since');

  if (values.length === 0) {
    return { ok: true, value: 0 };
  }
  if (values.length > 1) {
    return { ok: false, message: 'The since query parameter must not be repeated.' };
  }

  const raw = values[0] ?? '';
  if (!NON_NEGATIVE_CANONICAL_INT.test(raw)) {
    return { ok: false, message: 'The since cursor must be a non-negative integer.' };
  }

  const big = BigInt(raw);
  if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { ok: false, message: 'The since cursor exceeds safe integer bounds.' };
  }

  return { ok: true, value: Number(big) };
}

function sendError(reply: FastifyReply, statusCode: number, code: string, message: string) {
  const body: ErrorResponse = { code, message };
  return reply.code(statusCode).type('application/json; charset=utf-8').send(body);
}

export interface WritableBackpressureTarget {
  readonly destroyed: boolean;
  write(chunk: string): boolean;
  once(event: 'drain' | 'close', listener: () => void): unknown;
  removeListener(event: 'drain' | 'close', listener: () => void): unknown;
}

export async function writeWithBackpressure(
  stream: WritableBackpressureTarget,
  chunk: string,
  isDisconnected: () => boolean,
): Promise<boolean> {
  if (isDisconnected() || stream.destroyed) {
    return false;
  }
  if (stream.write(chunk)) {
    return true;
  }
  await new Promise<void>((resolve) => {
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onClose = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      stream.removeListener('drain', onDrain);
      stream.removeListener('close', onClose);
    };
    stream.once('drain', onDrain);
    stream.once('close', onClose);
  });
  return !isDisconnected() && !stream.destroyed;
}

export function registerMatchRoutes(
  app: FastifyInstance,
  options: RegisterMatchRoutesOptions,
): void {
  const { matchService, scheduler, guards } = options;
  const ballPageSize = options.ballPageSize ?? DEFAULT_BALL_PAGE_SIZE;

  app.get('/api/matches', async (_request, reply) => {
    if (!matchService) {
      return sendError(reply, 503, 'SERVICE_UNAVAILABLE', 'Match service is unavailable.');
    }
    const matches = await matchService.listMatches();
    const body: MatchesResponse = { matches };
    return reply.code(200).type('application/json; charset=utf-8').send(body);
  });

  app.get<{ Params: { id: string } }>('/api/matches/:id/balls', async (request, reply) => {
    if (!matchService) {
      return sendError(reply, 503, 'SERVICE_UNAVAILABLE', 'Match service is unavailable.');
    }

    const parsedSince = parseSinceCursor(request.raw.url);
    if (!parsedSince.ok) {
      return sendError(reply, 400, 'INVALID_CURSOR', parsedSince.message);
    }

    const matchId = request.params.id;
    let stream;
    try {
      stream = await matchService.openBallsStream(matchId, parsedSince.value, ballPageSize);
    } catch (error) {
      if (error instanceof MatchNotFoundError) {
        return sendError(reply, 404, 'NOT_FOUND', 'Match not found.');
      }
      if (error instanceof FutureCursorError) {
        return sendError(
          reply,
          400,
          'FUTURE_CURSOR',
          'Requested cursor is ahead of the match sequence head.',
        );
      }
      throw error;
    }

    if (parsedSince.value === stream.highWaterMark) {
      stream.release();
      return reply.code(200).type('application/json; charset=utf-8').send({ balls: [] });
    }

    let disconnected = false;
    const onClose = () => {
      if (!reply.raw.writableEnded) {
        disconnected = true;
      }
    };
    reply.raw.once('close', onClose);

    try {
      reply.hijack();
      reply.raw.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Frame-Options': 'DENY',
      });

      const opened = await writeWithBackpressure(reply.raw, '{"balls":[', () => disconnected);
      if (!opened) {
        return;
      }

      let wroteAny = false;
      await stream.iteratePages(async (page) => {
        if (disconnected || reply.raw.destroyed) {
          return false;
        }
        let chunk = '';
        for (const ball of page) {
          chunk += (wroteAny ? ',' : '') + JSON.stringify(ball);
          wroteAny = true;
        }
        return writeWithBackpressure(reply.raw, chunk, () => disconnected);
      });

      if (!disconnected && !reply.raw.destroyed) {
        reply.raw.end(']}');
      }
    } catch (error) {
      if (!disconnected && !reply.raw.destroyed) {
        reply.raw.destroy(error instanceof Error ? error : undefined);
      }
    } finally {
      reply.raw.removeListener('close', onClose);
      stream.release();
    }
  });

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/simulate',
    { preHandler: guards.requireAdmin },
    async (request, reply) => {
      if (!matchService || !scheduler) {
        return sendError(reply, 503, 'SERVICE_UNAVAILABLE', 'Match simulator is unavailable.');
      }

      const matchId = request.params.id;
      const exists = await matchService.matchExists(matchId);
      if (!exists) {
        return sendError(reply, 404, 'NOT_FOUND', 'Match not found.');
      }

      if (matchId !== 'demo') {
        return sendError(reply, 404, 'NOT_FOUND', 'Simulator is only available for match demo.');
      }

      const startResult = scheduler.start();
      const body: SimulateResponse = {
        matchId,
        status: 'running',
        alreadyRunning: startResult.alreadyRunning,
      };
      return reply.code(200).type('application/json; charset=utf-8').send(body);
    },
  );
}
