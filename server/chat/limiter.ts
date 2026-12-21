import { createRollingRateLimiter, type RateLimiter } from '../auth/rateLimit.js';

export const DEFAULT_CHAT_RATE_LIMIT_MAX = 5;
export const DEFAULT_CHAT_RATE_LIMIT_WINDOW_MS = 10000;

export interface ChatRateLimiterOptions {
  maxAttempts?: number;
  windowMs?: number;
  maxKeys?: number;
  now?: () => number;
}

/**
 * Rolling per-user limiter across tabs, tokens, and matches (never keyed by IP).
 * Rejects the 6th attempt inside 10,000 ms with retryAfterSeconds >= 1 without extending the window.
 */
export function createChatRateLimiter(options: ChatRateLimiterOptions = {}): RateLimiter {
  return createRollingRateLimiter({
    maxAttempts: options.maxAttempts ?? DEFAULT_CHAT_RATE_LIMIT_MAX,
    windowMs: options.windowMs ?? DEFAULT_CHAT_RATE_LIMIT_WINDOW_MS,
    ...(options.maxKeys !== undefined ? { maxKeys: options.maxKeys } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
}
