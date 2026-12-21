export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  consume: (key: string) => RateLimitDecision;
  reset: () => void;
}

export interface RateLimiterOptions {
  maxAttempts: number;
  windowMs: number;
  maxKeys?: number;
  now?: () => number;
}

export function createRollingRateLimiter(options: RateLimiterOptions): RateLimiter {
  const { maxAttempts, windowMs } = options;
  const maxKeys = options.maxKeys ?? 10000;
  const now = options.now ?? (() => Date.now());
  const buckets = new Map<string, number[]>();

  function pruneExpired(cutoff: number): void {
    for (const [key, timestamps] of buckets) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        buckets.delete(key);
      } else if (active.length !== timestamps.length) {
        buckets.set(key, active);
      }
    }
  }

  function evictOldestIfNeeded(): void {
    while (buckets.size >= maxKeys) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      buckets.delete(oldestKey);
    }
  }

  function consume(key: string): RateLimitDecision {
    const currentTime = now();
    const cutoff = currentTime - windowMs;
    const existing = buckets.get(key);
    const active = existing ? existing.filter((ts) => ts > cutoff) : [];

    if (active.length >= maxAttempts) {
      buckets.set(key, active);
      const oldest = active[0] ?? currentTime;
      const retryMs = Math.max(1, oldest + windowMs - currentTime);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryMs / 1000),
      };
    }

    if (!existing && buckets.size >= maxKeys) {
      pruneExpired(cutoff);
      evictOldestIfNeeded();
    }

    active.push(currentTime);
    // Refresh insertion order for predictable oldest-key eviction.
    buckets.delete(key);
    buckets.set(key, active);

    return {
      allowed: true,
      retryAfterSeconds: 0,
    };
  }

  function reset(): void {
    buckets.clear();
  }

  return { consume, reset };
}
