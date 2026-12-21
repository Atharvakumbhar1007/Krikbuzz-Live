import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

export class ConfigError extends Error {
  public readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid configuration: ${issues.join('; ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

const nodeEnvSchema = z.enum(['development', 'test', 'production']);
const logLevelSchema = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);

export interface AppConfig {
  readonly NODE_ENV: z.infer<typeof nodeEnvSchema>;
  readonly HOST: string;
  readonly PORT: number;
  readonly LOG_LEVEL: z.infer<typeof logLevelSchema>;
  readonly DATABASE_URL?: string;
  readonly DB_POOL_MAX: number;
  readonly DB_CONNECT_TIMEOUT_MS: number;
  readonly READY_TIMEOUT_MS: number;
  readonly SESSION_TTL_SECONDS: number;
  readonly AUTH_SIGNUP_RATE_LIMIT_MAX: number;
  readonly AUTH_LOGIN_RATE_LIMIT_MAX: number;
  readonly AUTH_RATE_LIMIT_WINDOW_MS: number;
  readonly WS_ALLOWED_ORIGINS: readonly string[];
  readonly WS_MAX_BUFFERED_BYTES: number;
  readonly WS_MAX_QUEUE_LENGTH: number;
  readonly WS_HEARTBEAT_INTERVAL_MS: number;
  readonly WS_REPAIR_INTERVAL_MS: number;
  readonly WS_MAX_PAYLOAD_BYTES: number;
  readonly CHAT_RATE_LIMIT_MAX: number;
  readonly CHAT_RATE_LIMIT_WINDOW_MS: number;
  readonly AI_PROVIDER: 'groq';
  readonly AI_MODERATION_MODEL: string;
  readonly GROQ_API_KEY?: string;
  readonly AI_MODERATION_TIMEOUT_MS: number;
  readonly AI_MODERATION_MAX_CONCURRENCY: number;
  readonly AI_COMMENTARY_MODEL: string;
  readonly AI_COMMENTARY_TIMEOUT_MS: number;
  readonly AI_COMMENTARY_CACHE_VARIANTS: number;
  readonly AI_ASK_MODEL: string;
  readonly AI_ASK_TIMEOUT_MS: number;
  readonly ASK_RATE_LIMIT_MAX: number;
  readonly ASK_RATE_LIMIT_WINDOW_MS: number;
}

export function loadEnvFileIfPresent(envPath = path.resolve(process.cwd(), '.env')): void {
  if (existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
}

function parseStrictInt(
  raw: string | undefined,
  field: string,
  defaultValue: number,
  min: number,
  max: number,
  issues: string[],
): number {
  if (raw === undefined) {
    return defaultValue;
  }
  if (!/^\d+$/.test(raw)) {
    issues.push(`${field} must be an integer between ${min} and ${max}`);
    return defaultValue;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    issues.push(`${field} must be an integer between ${min} and ${max}`);
    return defaultValue;
  }
  return parsed;
}

export function validatePostgresUrl(raw: string, field: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ConfigError([`${field} must be a valid URL`]);
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new ConfigError([`${field} must use postgres:// or postgresql:// scheme`]);
  }
  if (!parsed.hostname) {
    throw new ConfigError([`${field} must include a hostname`]);
  }
  const dbName = parsed.pathname.replace(/^\/+/, '');
  if (!dbName) {
    throw new ConfigError([`${field} must include a database name`]);
  }
  return raw;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const issues: string[] = [];

  const envResult = nodeEnvSchema.safeParse(env.NODE_ENV ?? 'development');
  if (!envResult.success) {
    issues.push('NODE_ENV must be one of development, test, production');
  }
  const nodeEnv = envResult.success ? envResult.data : 'development';

  const logLevelResult = logLevelSchema.safeParse(env.LOG_LEVEL ?? 'info');
  if (!logLevelResult.success) {
    issues.push('LOG_LEVEL must be a valid Pino log level');
  }
  const logLevel = logLevelResult.success ? logLevelResult.data : 'info';

  const port = parseStrictInt(env.PORT, 'PORT', 3000, 1, 65535, issues);
  const dbPoolMax = parseStrictInt(env.DB_POOL_MAX, 'DB_POOL_MAX', 10, 1, 50, issues);
  const dbConnectTimeoutMs = parseStrictInt(
    env.DB_CONNECT_TIMEOUT_MS,
    'DB_CONNECT_TIMEOUT_MS',
    5000,
    500,
    30000,
    issues,
  );
  const readyTimeoutMs = parseStrictInt(
    env.READY_TIMEOUT_MS,
    'READY_TIMEOUT_MS',
    2000,
    200,
    10000,
    issues,
  );
  const sessionTtlSeconds = parseStrictInt(
    env.SESSION_TTL_SECONDS,
    'SESSION_TTL_SECONDS',
    86400,
    60,
    2592000,
    issues,
  );
  const authSignupRateLimitMax = parseStrictInt(
    env.AUTH_SIGNUP_RATE_LIMIT_MAX,
    'AUTH_SIGNUP_RATE_LIMIT_MAX',
    5,
    1,
    1000,
    issues,
  );
  const authLoginRateLimitMax = parseStrictInt(
    env.AUTH_LOGIN_RATE_LIMIT_MAX,
    'AUTH_LOGIN_RATE_LIMIT_MAX',
    10,
    1,
    1000,
    issues,
  );
  const authRateLimitWindowMs = parseStrictInt(
    env.AUTH_RATE_LIMIT_WINDOW_MS,
    'AUTH_RATE_LIMIT_WINDOW_MS',
    900000,
    1000,
    3600000,
    issues,
  );
  const wsMaxBufferedBytes = parseStrictInt(
    env.WS_MAX_BUFFERED_BYTES,
    'WS_MAX_BUFFERED_BYTES',
    262144,
    1024,
    16777216,
    issues,
  );
  const wsMaxQueueLength = parseStrictInt(
    env.WS_MAX_QUEUE_LENGTH,
    'WS_MAX_QUEUE_LENGTH',
    200,
    1,
    10000,
    issues,
  );
  const wsHeartbeatIntervalMs = parseStrictInt(
    env.WS_HEARTBEAT_INTERVAL_MS,
    'WS_HEARTBEAT_INTERVAL_MS',
    25000,
    50,
    120000,
    issues,
  );
  const wsRepairIntervalMs = parseStrictInt(
    env.WS_REPAIR_INTERVAL_MS,
    'WS_REPAIR_INTERVAL_MS',
    2000,
    50,
    60000,
    issues,
  );
  const wsMaxPayloadBytes = parseStrictInt(
    env.WS_MAX_PAYLOAD_BYTES,
    'WS_MAX_PAYLOAD_BYTES',
    1024,
    64,
    65536,
    issues,
  );
  const chatRateLimitMax = parseStrictInt(
    env.CHAT_RATE_LIMIT_MAX,
    'CHAT_RATE_LIMIT_MAX',
    5,
    1,
    100,
    issues,
  );
  const chatRateLimitWindowMs = parseStrictInt(
    env.CHAT_RATE_LIMIT_WINDOW_MS,
    'CHAT_RATE_LIMIT_WINDOW_MS',
    10000,
    1000,
    300000,
    issues,
  );
  const aiProviderResult = z.enum(['groq']).safeParse(env.AI_PROVIDER?.trim() || 'groq');
  if (!aiProviderResult.success) {
    issues.push('AI_PROVIDER must be groq');
  }
  const aiProvider = aiProviderResult.success ? aiProviderResult.data : 'groq';
  const aiModerationModel = env.AI_MODERATION_MODEL?.trim() || 'openai/gpt-oss-20b';
  const aiModerationTimeoutMs = parseStrictInt(
    env.AI_MODERATION_TIMEOUT_MS,
    'AI_MODERATION_TIMEOUT_MS',
    4000,
    250,
    30000,
    issues,
  );
  const aiModerationMaxConcurrency = parseStrictInt(
    env.AI_MODERATION_MAX_CONCURRENCY,
    'AI_MODERATION_MAX_CONCURRENCY',
    4,
    1,
    32,
    issues,
  );
  const aiCommentaryModel = env.AI_COMMENTARY_MODEL?.trim() || aiModerationModel;
  const aiCommentaryTimeoutMs = parseStrictInt(
    env.AI_COMMENTARY_TIMEOUT_MS,
    'AI_COMMENTARY_TIMEOUT_MS',
    5000,
    250,
    30000,
    issues,
  );
  const aiCommentaryCacheVariants = parseStrictInt(
    env.AI_COMMENTARY_CACHE_VARIANTS,
    'AI_COMMENTARY_CACHE_VARIANTS',
    3,
    1,
    10,
    issues,
  );
  const aiAskModel = env.AI_ASK_MODEL?.trim() || aiModerationModel;
  const aiAskTimeoutMs = parseStrictInt(
    env.AI_ASK_TIMEOUT_MS,
    'AI_ASK_TIMEOUT_MS',
    5000,
    250,
    30000,
    issues,
  );
  const askRateLimitMax = parseStrictInt(
    env.ASK_RATE_LIMIT_MAX,
    'ASK_RATE_LIMIT_MAX',
    10,
    1,
    120,
    issues,
  );
  const askRateLimitWindowMs = parseStrictInt(
    env.ASK_RATE_LIMIT_WINDOW_MS,
    'ASK_RATE_LIMIT_WINDOW_MS',
    60000,
    1000,
    3600000,
    issues,
  );
  const groqApiKeyRaw = env.GROQ_API_KEY?.trim();
  const groqApiKey = groqApiKeyRaw && groqApiKeyRaw.length > 0 ? groqApiKeyRaw : undefined;

  const wsAllowedOrigins: string[] = [];
  if (env.WS_ALLOWED_ORIGINS !== undefined && env.WS_ALLOWED_ORIGINS.trim().length > 0) {
    for (const part of env.WS_ALLOWED_ORIGINS.split(',')) {
      const candidate = part.trim();
      if (!candidate) continue;
      try {
        const parsed = new URL(candidate);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          issues.push('WS_ALLOWED_ORIGINS entries must use http:// or https://');
          break;
        }
        wsAllowedOrigins.push(parsed.origin);
      } catch {
        issues.push('WS_ALLOWED_ORIGINS contains an invalid origin URL');
        break;
      }
    }
  }

  const rawHost = env.HOST;
  const host =
    rawHost !== undefined && rawHost.trim().length > 0
      ? rawHost.trim()
      : nodeEnv === 'production'
        ? '0.0.0.0'
        : '127.0.0.1';

  if (rawHost !== undefined && rawHost.trim().length === 0) {
    issues.push('HOST must not be empty');
  }

  let databaseUrl: string | undefined;
  if (env.DATABASE_URL !== undefined) {
    if (env.DATABASE_URL.length === 0) {
      issues.push('DATABASE_URL must not be empty when set');
    } else {
      try {
        databaseUrl = validatePostgresUrl(env.DATABASE_URL, 'DATABASE_URL');
      } catch (error) {
        if (error instanceof ConfigError) {
          issues.push(...error.issues);
        } else {
          issues.push('DATABASE_URL is invalid');
        }
      }
    }
  }

  if (issues.length > 0) {
    throw new ConfigError(issues);
  }

  const baseConfig: AppConfig = {
    NODE_ENV: nodeEnv,
    HOST: host,
    PORT: port,
    LOG_LEVEL: logLevel,
    DB_POOL_MAX: dbPoolMax,
    DB_CONNECT_TIMEOUT_MS: dbConnectTimeoutMs,
    READY_TIMEOUT_MS: readyTimeoutMs,
    SESSION_TTL_SECONDS: sessionTtlSeconds,
    AUTH_SIGNUP_RATE_LIMIT_MAX: authSignupRateLimitMax,
    AUTH_LOGIN_RATE_LIMIT_MAX: authLoginRateLimitMax,
    AUTH_RATE_LIMIT_WINDOW_MS: authRateLimitWindowMs,
    WS_ALLOWED_ORIGINS: wsAllowedOrigins,
    WS_MAX_BUFFERED_BYTES: wsMaxBufferedBytes,
    WS_MAX_QUEUE_LENGTH: wsMaxQueueLength,
    WS_HEARTBEAT_INTERVAL_MS: wsHeartbeatIntervalMs,
    WS_REPAIR_INTERVAL_MS: wsRepairIntervalMs,
    WS_MAX_PAYLOAD_BYTES: wsMaxPayloadBytes,
    CHAT_RATE_LIMIT_MAX: chatRateLimitMax,
    CHAT_RATE_LIMIT_WINDOW_MS: chatRateLimitWindowMs,
    AI_PROVIDER: aiProvider,
    AI_MODERATION_MODEL: aiModerationModel,
    AI_MODERATION_TIMEOUT_MS: aiModerationTimeoutMs,
    AI_MODERATION_MAX_CONCURRENCY: aiModerationMaxConcurrency,
    AI_COMMENTARY_MODEL: aiCommentaryModel,
    AI_COMMENTARY_TIMEOUT_MS: aiCommentaryTimeoutMs,
    AI_COMMENTARY_CACHE_VARIANTS: aiCommentaryCacheVariants,
    AI_ASK_MODEL: aiAskModel,
    AI_ASK_TIMEOUT_MS: aiAskTimeoutMs,
    ASK_RATE_LIMIT_MAX: askRateLimitMax,
    ASK_RATE_LIMIT_WINDOW_MS: askRateLimitWindowMs,
  };

  const withDb = databaseUrl !== undefined ? { ...baseConfig, DATABASE_URL: databaseUrl } : baseConfig;
  if (groqApiKey !== undefined) {
    return { ...withDb, GROQ_API_KEY: groqApiKey };
  }

  return withDb;
}

export function requireDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.DATABASE_URL;
  if (!raw) {
    throw new ConfigError(['DATABASE_URL is required']);
  }
  return validatePostgresUrl(raw, 'DATABASE_URL');
}
