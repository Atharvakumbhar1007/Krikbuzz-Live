import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { createGroqModerationProvider } from './ai/groqModeration.js';
import { createChatModerator } from './ai/moderationService.js';
import { createGroqIntentClassifier } from './ask/groqIntent.js';
import { createAskService } from './ask/service.js';
import { createRollingRateLimiter } from './auth/rateLimit.js';
import { createDefaultAuthRateLimiters } from './auth/routes.js';
import { createAuthService } from './auth/service.js';
import { createChatRateLimiter } from './chat/limiter.js';
import { createChatService } from './chat/service.js';
import { createGroqCommentaryProvider } from './commentary/provider.js';
import { createCommentaryWorker } from './commentary/worker.js';
import { ConfigError, loadConfig, loadEnvFileIfPresent } from './config.js';
import { checkDatabaseReady, createPool } from './db/pool.js';
import { createMatchScheduler } from './matches/scheduler.js';
import { createMatchService } from './matches/service.js';
import { createPredictionService } from './predictions/service.js';
import { createRealtimeHub } from './realtime/hub.js';

function resolveClientDistDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, '../../dist/client'),
    path.resolve(currentDir, '../dist/client'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0] ?? path.resolve(currentDir, '../../dist/client');
}

async function main(): Promise<void> {
  loadEnvFileIfPresent();
  const config = loadConfig();

  const pool = config.DATABASE_URL
    ? createPool({
        connectionString: config.DATABASE_URL,
        max: config.DB_POOL_MAX,
        connectionTimeoutMillis: config.DB_CONNECT_TIMEOUT_MS,
        onError: (code) => {
          process.stderr.write(`Database pool error (${code})\n`);
        },
      })
    : undefined;

  const authService = pool
    ? createAuthService({
        pool,
        sessionTtlMs: config.SESSION_TTL_SECONDS * 1000,
      })
    : undefined;

  const authRateLimiters = createDefaultAuthRateLimiters({
    signupMax: config.AUTH_SIGNUP_RATE_LIMIT_MAX,
    loginMax: config.AUTH_LOGIN_RATE_LIMIT_MAX,
    windowMs: config.AUTH_RATE_LIMIT_WINDOW_MS,
  });

  const realtimeHubRef: { current?: ReturnType<typeof createRealtimeHub> } = {};
  const commentaryWorkerRef: { current?: ReturnType<typeof createCommentaryWorker> } = {};

  const predictionService = pool ? createPredictionService(pool) : undefined;
  const chatService = pool ? createChatService(pool) : undefined;
  const chatRateLimiter = createChatRateLimiter({
    maxAttempts: config.CHAT_RATE_LIMIT_MAX,
    windowMs: config.CHAT_RATE_LIMIT_WINDOW_MS,
  });
  const moderationProvider = createGroqModerationProvider({
    apiKey: config.GROQ_API_KEY,
    model: config.AI_MODERATION_MODEL,
    timeoutMs: config.AI_MODERATION_TIMEOUT_MS,
    maxConcurrency: config.AI_MODERATION_MAX_CONCURRENCY,
    onError: (reason) => {
      // Never log message content, API keys, or raw provider responses.
      process.stderr.write(`Moderation provider unavailable (${reason})\n`);
    },
  });
  const chatModerator = createChatModerator(moderationProvider);
  const commentaryProvider = createGroqCommentaryProvider({
    apiKey: config.GROQ_API_KEY,
    model: config.AI_COMMENTARY_MODEL,
    timeoutMs: config.AI_COMMENTARY_TIMEOUT_MS,
    maxConcurrency: 2,
    onError: (code) => {
      process.stderr.write(`Commentary generation unavailable (${code})\n`);
    },
  });
  const commentaryWorker = pool
    ? createCommentaryWorker({
        pool,
        provider: commentaryProvider,
        maxCacheVariants: config.AI_COMMENTARY_CACHE_VARIANTS,
        onCommentaryReady: (event) => {
          realtimeHubRef.current?.enqueueCommentary(event);
        },
        onError: (error) => {
          const name = error instanceof Error ? error.name : 'UnknownError';
          process.stderr.write(`Commentary worker error (${name})\n`);
        },
      })
    : undefined;
  if (commentaryWorker) {
    commentaryWorkerRef.current = commentaryWorker;
  }

  const askClassifier = createGroqIntentClassifier({
    apiKey: config.GROQ_API_KEY,
    model: config.AI_ASK_MODEL,
    timeoutMs: config.AI_ASK_TIMEOUT_MS,
    maxConcurrency: 4,
    onError: (reason) => {
      process.stderr.write(`Ask intent classifier unavailable (${reason})\n`);
    },
  });
  const askService = pool ? createAskService({ pool, classifier: askClassifier }) : undefined;
  const askRateLimiter = createRollingRateLimiter({
    maxAttempts: config.ASK_RATE_LIMIT_MAX,
    windowMs: config.ASK_RATE_LIMIT_WINDOW_MS,
  });

  const matchService = pool
    ? createMatchService({
        pool,
        onCommitted: (ball) => {
          // Non-blocking enqueue returns immediately; never waits on sends or replay.
          realtimeHubRef.current?.enqueueCommittedBall(ball);
        },
        onSummaryCommitted: (summary) => {
          realtimeHubRef.current?.enqueueMatchSummary(summary);
        },
        onLeaderboardChanged: (event) => {
          realtimeHubRef.current?.enqueueLeaderboardUpdate(event);
        },
        onCommentaryQueued: () => {
          commentaryWorkerRef.current?.wake();
        },
        onPostCommitError: (error) => {
          const name = error instanceof Error ? error.name : 'UnknownError';
          process.stderr.write(`Post-commit delivery callback failed (${name})\n`);
        },
      })
    : undefined;

  const realtimeHub = matchService
    ? createRealtimeHub({
        matchService,
        allowedOrigins: config.WS_ALLOWED_ORIGINS,
        isProduction: config.NODE_ENV === 'production',
        maxBufferedBytes: config.WS_MAX_BUFFERED_BYTES,
        maxQueueLength: config.WS_MAX_QUEUE_LENGTH,
        heartbeatIntervalMs: config.WS_HEARTBEAT_INTERVAL_MS,
        repairIntervalMs: config.WS_REPAIR_INTERVAL_MS,
        maxPayloadBytes: config.WS_MAX_PAYLOAD_BYTES,
        onError: (error) => {
          const name = error instanceof Error ? error.name : 'UnknownError';
          process.stderr.write(`Realtime hub error (${name})\n`);
        },
      })
    : undefined;
  if (realtimeHub) {
    realtimeHubRef.current = realtimeHub;
  }

  const matchScheduler = matchService
    ? createMatchScheduler({
        matchService,
        onError: (error, retryDelayMs) => {
          const name = error instanceof Error ? error.name : 'UnknownError';
          const code =
            typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
              ? error.code
              : undefined;
          const suffix = code ? ` code=${code}` : '';
          process.stderr.write(`Simulator tick failed (${name}${suffix}); retrying in ${retryDelayMs}ms\n`);
        },
      })
    : undefined;

  const app = await buildApp({
    logger: { level: config.LOG_LEVEL },
    readyTimeoutMs: config.READY_TIMEOUT_MS,
    serveClient: config.NODE_ENV === 'production',
    clientDistDir: resolveClientDistDir(),
    ...(authService ? { authService } : {}),
    authRateLimiters,
    ...(matchService ? { matchService } : {}),
    ...(matchScheduler ? { matchScheduler } : {}),
    ...(predictionService ? { predictionService } : {}),
    ...(chatService ? { chatService } : {}),
    chatRateLimiter,
    chatModerator,
    ...(pool ? { commentaryPool: pool } : {}),
    ...(askService ? { askService } : {}),
    askRateLimiter,
    ...(realtimeHub ? { realtimeHub } : {}),
    checkReady: pool
      ? async () => checkDatabaseReady(pool, config.READY_TIMEOUT_MS)
      : async () => false,
    onClose: async () => {
      if (matchScheduler) {
        await matchScheduler.stop();
      }
      if (commentaryWorker) {
        await commentaryWorker.stop();
      }
      if (realtimeHub) {
        await realtimeHub.close();
      }
      if (pool) {
        await pool.end();
      }
    },
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    app.log.info({ signal }, 'Shutting down server');

    const forceExitTimer = setTimeout(() => {
      app.log.error('Forced shutdown after timeout');
      process.exit(1);
    }, 10000);
    forceExitTimer.unref();

    app
      .close()
      .then(() => {
        clearTimeout(forceExitTimer);
        process.exit(0);
      })
      .catch(() => {
        clearTimeout(forceExitTimer);
        process.exit(1);
      });
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  await app.listen({
    host: config.HOST,
    port: config.PORT,
  });

  if (realtimeHub) {
    realtimeHub.start();
  }

  if (commentaryWorker) {
    commentaryWorker.start();
  }

  if (matchScheduler) {
    // The scheduler retries failed ticks with bounded backoff, including at startup.
    matchScheduler.start();
    app.log.info('Match simulator scheduler started');
  }
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    process.stderr.write(`${error.message}\n`);
  } else if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    const suffix = typeof code === 'string' ? ` (code: ${code})` : '';
    process.stderr.write(`Failed to start server: ${error.name}${suffix}\n`);
  } else {
    process.stderr.write('Failed to start server.\n');
  }
  process.exitCode = 1;
});
