import { existsSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type pg from 'pg';
import type { ErrorResponse, HealthResponse, ReadyResponse } from '../shared/contracts.js';
import type { ChatModerator } from './ai/types.js';
import { registerAskRoutes } from './ask/routes.js';
import type { AskService } from './ask/service.js';
import { createAuthGuards, type AuthGuards } from './auth/guards.js';
import type { RateLimiter } from './auth/rateLimit.js';
import { registerAuthRoutes, type AuthRateLimiters } from './auth/routes.js';
import type { AuthService } from './auth/service.js';
import { registerChatRoutes } from './chat/routes.js';
import type { ChatService } from './chat/service.js';
import { registerCommentaryRoutes } from './commentary/routes.js';
import { registerMatchRoutes } from './matches/routes.js';
import type { MatchScheduler } from './matches/scheduler.js';
import type { MatchService } from './matches/service.js';
import { registerPredictionRoutes } from './predictions/routes.js';
import type { PredictionService } from './predictions/service.js';
import type { RealtimeHub } from './realtime/hub.js';

export type DbReadinessCheck = () => Promise<boolean>;

export interface BuildAppOptions {
  logger?: FastifyServerOptions['logger'];
  checkReady?: DbReadinessCheck;
  readyTimeoutMs?: number;
  serveClient?: boolean;
  clientDistDir?: string;
  authService?: AuthService;
  authRateLimiters?: AuthRateLimiters;
  matchService?: MatchService;
  matchScheduler?: MatchScheduler;
  predictionService?: PredictionService;
  chatService?: ChatService;
  chatRateLimiter?: RateLimiter;
  chatModerator?: ChatModerator;
  commentaryPool?: pg.Pool;
  askService?: AskService;
  askRateLimiter?: RateLimiter;
  realtimeHub?: RealtimeHub;
  ballPageSize?: number;
  extendRoutes?: (app: FastifyInstance, guards: AuthGuards) => void | Promise<void>;
  onClose?: () => Promise<void>;
}

const DEFAULT_READY_TIMEOUT_MS = 2000;

const LOGGER_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'req.body',
  'body',
  '*.password',
  '*.passwordHash',
  '*.password_hash',
  '*.token',
  '*.tokenHash',
  '*.token_hash',
  '*.authorization',
  '*.connectionString',
  '*.DATABASE_URL',
  '*.TEST_DATABASE_URL',
];

function extractPathname(url: string): string {
  const queryIndex = url.indexOf('?');
  return queryIndex === -1 ? url : url.slice(0, queryIndex);
}

function isAssetPath(pathname: string): boolean {
  if (pathname.startsWith('/assets/')) {
    return true;
  }
  const lastSlash = pathname.lastIndexOf('/');
  const lastSegment = lastSlash === -1 ? pathname : pathname.slice(lastSlash + 1);
  return lastSegment.includes('.');
}

function isAuthPath(pathname: string): boolean {
  return pathname === '/api/auth' || pathname.startsWith('/api/auth/');
}

async function runBoundedReadyCheck(
  checkReady: DbReadinessCheck,
  timeoutMs: number,
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });

  const checkPromise = (async (): Promise<boolean> => {
    try {
      return await checkReady();
    } catch {
      return false;
    }
  })();

  try {
    return await Promise.race([checkPromise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const loggerConfig: FastifyServerOptions['logger'] =
    options.logger === false
      ? false
      : {
          level:
            typeof options.logger === 'object' && options.logger !== null && 'level' in options.logger
              ? options.logger.level
              : 'info',
          ...(typeof options.logger === 'object' && options.logger !== null && 'stream' in options.logger
            ? { stream: options.logger.stream }
            : {}),
          redact: {
            paths: LOGGER_REDACT_PATHS,
            censor: '[REDACTED]',
          },
        };

  const app = Fastify({
    logger: loggerConfig,
    // Do not trust arbitrary forwarding headers (e.g. X-Forwarded-For) for rate limiting.
    trustProxy: false,
    bodyLimit: 1024 * 64,
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('X-Frame-Options', 'DENY');
    const pathname = extractPathname(request.url);
    if (isAuthPath(pathname)) {
      reply.header('Cache-Control', 'no-store');
    } else if (
      pathname === '/sw.js' ||
      pathname === '/manifest.webmanifest' ||
      pathname === '/' ||
      pathname === '/index.html'
    ) {
      reply.header('Cache-Control', 'no-cache');
    } else if (pathname.startsWith('/assets/') && reply.statusCode === 200) {
      reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    }
    return payload;
  });

  if (options.onClose) {
    const onClose = options.onClose;
    app.addHook('onClose', async () => {
      await onClose();
    });
  }

  app.get('/api/health', async (_request, reply) => {
    const body: HealthResponse = { status: 'ok' };
    return reply.code(200).type('application/json; charset=utf-8').send(body);
  });

  const checkReady = options.checkReady ?? (async () => false);
  const readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;

  app.get('/api/ready', async (_request, reply) => {
    const ready = await runBoundedReadyCheck(checkReady, readyTimeoutMs);
    if (!ready) {
      const body: ErrorResponse = {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Database is unavailable.',
      };
      return reply.code(503).type('application/json; charset=utf-8').send(body);
    }
    const body: ReadyResponse = { status: 'ready' };
    return reply.code(200).type('application/json; charset=utf-8').send(body);
  });

  const authGuards = createAuthGuards(options.authService);
  registerAuthRoutes(app, {
    authService: options.authService,
    guards: authGuards,
    ...(options.authRateLimiters ? { rateLimiters: options.authRateLimiters } : {}),
  });

  registerMatchRoutes(app, {
    matchService: options.matchService,
    scheduler: options.matchScheduler,
    guards: authGuards,
    ...(options.ballPageSize !== undefined ? { ballPageSize: options.ballPageSize } : {}),
  });

  registerPredictionRoutes(app, {
    predictionService: options.predictionService,
    guards: authGuards,
  });

  registerChatRoutes(app, {
    chatService: options.chatService,
    chatRateLimiter: options.chatRateLimiter,
    chatModerator: options.chatModerator,
    guards: authGuards,
    ...(options.realtimeHub
      ? {
          onChatCommitted: (message) => {
            options.realtimeHub?.enqueueChat(message);
          },
        }
      : {}),
  });

  registerCommentaryRoutes(app, {
    pool: options.commentaryPool,
  });

  registerAskRoutes(app, {
    askService: options.askService,
    askRateLimiter: options.askRateLimiter,
  });

  if (options.realtimeHub) {
    options.realtimeHub.attach(app.server);
  }

  if (options.extendRoutes) {
    await options.extendRoutes(app, authGuards);
  }

  const serveClient = options.serveClient === true;
  const clientDistDir = options.clientDistDir
    ? path.resolve(options.clientDistDir)
    : undefined;

  if (serveClient && clientDistDir && existsSync(clientDistDir)) {
    await app.register(fastifyStatic, {
      root: clientDistDir,
      wildcard: false,
      index: ['index.html'],
    });
  }

  app.setNotFoundHandler(async (request, reply) => {
    const pathname = extractPathname(request.url);

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      const body: ErrorResponse = {
        code: 'NOT_FOUND',
        message: 'API route not found.',
      };
      return reply.code(404).type('application/json; charset=utf-8').send(body);
    }

    if (pathname === '/ws' || pathname.startsWith('/ws/')) {
      const body: ErrorResponse = {
        code: 'NOT_FOUND',
        message: 'WebSocket endpoint is not available.',
      };
      return reply.code(404).type('application/json; charset=utf-8').send(body);
    }

    if (
      serveClient &&
      clientDistDir &&
      existsSync(path.join(clientDistDir, 'index.html')) &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      !isAssetPath(pathname)
    ) {
      return reply.code(200).type('text/html; charset=utf-8').sendFile('index.html');
    }

    const body: ErrorResponse = {
      code: 'NOT_FOUND',
      message: isAssetPath(pathname) ? 'Asset not found.' : 'Resource not found.',
    };
    return reply.code(404).type('application/json; charset=utf-8').send(body);
  });

  app.setErrorHandler(async (error: Error & { statusCode?: number; code?: string }, request, reply) => {
    const statusCode =
      typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600
        ? error.statusCode
        : 500;

    request.log.error(
      {
        errName: error.name,
        errCode: typeof error.code === 'string' ? error.code : undefined,
        statusCode,
      },
      'Request failed',
    );

    const body: ErrorResponse =
      statusCode >= 500
        ? {
            code: 'INTERNAL_SERVER_ERROR',
            message: 'An unexpected error occurred.',
          }
        : {
            code: 'BAD_REQUEST',
            message: 'Request could not be processed.',
          };

    return reply.code(statusCode).type('application/json; charset=utf-8').send(body);
  });

  return app;
}
