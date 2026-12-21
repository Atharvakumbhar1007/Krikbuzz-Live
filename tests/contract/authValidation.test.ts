import { describe, expect, it } from 'vitest';
import { buildApp } from '../../server/app.js';
import { createRollingRateLimiter } from '../../server/auth/rateLimit.js';
import { createDefaultAuthRateLimiters } from '../../server/auth/routes.js';
import {
  generateSessionToken,
  hashSessionToken,
  isValidSessionTokenFormat,
  parseBearerToken,
} from '../../server/auth/session.js';
import {
  errorResponseSchema,
  loginRequestSchema,
  signupRequestSchema,
} from '../../shared/contracts.js';

describe('Auth validation, token format, and rate limit contracts', () => {
  it('normalizes email and name while preserving password whitespace on signup', () => {
    const parsed = signupRequestSchema.parse({
      email: '  Fan.One@Example.COM  ',
      password: '  spaced pass  ',
      name: '  Aarav Rao  ',
    });

    expect(parsed).toEqual({
      email: 'fan.one@example.com',
      password: '  spaced pass  ',
      name: 'Aarav Rao',
    });
  });

  it('rejects role injection, extra keys, blank name, bad email, and password length violations', () => {
    const valid = {
      email: 'fan@example.com',
      password: 'validpassword',
      name: 'Fan',
    };

    expect(signupRequestSchema.safeParse({ ...valid, role: 'admin' }).success).toBe(false);
    expect(signupRequestSchema.safeParse({ ...valid, extra: true }).success).toBe(false);
    expect(signupRequestSchema.safeParse({ ...valid, name: '   ' }).success).toBe(false);
    expect(signupRequestSchema.safeParse({ ...valid, email: 'not-an-email' }).success).toBe(false);
    expect(signupRequestSchema.safeParse({ ...valid, password: '1234567' }).success).toBe(false);
    expect(signupRequestSchema.safeParse({ ...valid, password: 'a'.repeat(129) }).success).toBe(false);

    expect(signupRequestSchema.safeParse({ ...valid, password: '12345678' }).success).toBe(true);
    expect(signupRequestSchema.safeParse({ ...valid, password: 'a'.repeat(128) }).success).toBe(true);
    expect(loginRequestSchema.safeParse({ email: 'fan@example.com', password: 'pw', role: 'admin' }).success).toBe(false);
    expect(loginRequestSchema.safeParse({ email: 'fan@example.com', password: '' }).success).toBe(false);
    expect(loginRequestSchema.safeParse({ email: 'fan@example.com', password: 'a'.repeat(129) }).success).toBe(false);
  });

  it('generates 32-byte opaque base64url tokens, hashes with SHA-256, and parses Bearer strictly', () => {
    const token = generateSessionToken();
    expect(token).toHaveLength(43);
    expect(isValidSessionTokenFormat(token)).toBe(true);

    const digest = hashSessionToken(token);
    expect(digest).toHaveLength(32);
    expect(digest.equals(hashSessionToken(token))).toBe(true);

    expect(parseBearerToken(`Bearer ${token}`)).toBe(token);
    expect(parseBearerToken(undefined)).toBeNull();
    expect(parseBearerToken([`Bearer ${token}`])).toBeNull();
    expect(parseBearerToken(`Basic ${token}`)).toBeNull();
    expect(parseBearerToken(`bearer ${token}`)).toBeNull();
    expect(parseBearerToken(`Bearer  ${token}`)).toBeNull();
    expect(parseBearerToken(`Bearer ${token} extra`)).toBeNull();
    expect(parseBearerToken('Bearer too-short')).toBeNull();
  });

  it('enforces rolling rate limits with Retry-After and bounded key eviction', () => {
    let clock = 1000;
    const limiter = createRollingRateLimiter({
      maxAttempts: 2,
      windowMs: 10000,
      maxKeys: 2,
      now: () => clock,
    });

    expect(limiter.consume('ip-a').allowed).toBe(true);
    clock = 2000;
    expect(limiter.consume('ip-a').allowed).toBe(true);
    const blocked = limiter.consume('ip-a');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(9);

    // Distinct key unaffected; inserting 3rd key evicts oldest without throwing.
    expect(limiter.consume('ip-b').allowed).toBe(true);
    expect(limiter.consume('ip-c').allowed).toBe(true);

    clock = 11001;
    expect(limiter.consume('ip-a').allowed).toBe(true);
  });

  it('returns sanitized 503 with Cache-Control no-store when authService is unavailable', async () => {
    const app = await buildApp({ logger: false });
    try {
      const signup = await app.inject({
        method: 'POST',
        url: '/api/auth/signup',
        payload: { email: 'a@example.com', password: 'password123', name: 'Alice' },
      });
      expect(signup.statusCode).toBe(503);
      expect(signup.headers['cache-control']).toBe('no-store');
      expect(errorResponseSchema.parse(JSON.parse(signup.body)).code).toBe('SERVICE_UNAVAILABLE');

      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'a@example.com', password: 'password123' },
      });
      expect(login.statusCode).toBe(503);
      expect(login.headers['cache-control']).toBe('no-store');

      const me = await app.inject({ method: 'GET', url: '/api/auth/me' });
      expect(me.statusCode).toBe(503);
      expect(me.headers['cache-control']).toBe('no-store');
    } finally {
      await app.close();
    }
  });

  it('ignores spoofed X-Forwarded-For headers when rate limiting', async () => {
    const rateLimiters = createDefaultAuthRateLimiters({
      signupMax: 1,
      loginMax: 1,
      windowMs: 60000,
    });
    const app = await buildApp({
      logger: false,
      authRateLimiters: rateLimiters,
    });
    try {
      const first = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'x-forwarded-for': '203.0.113.10' },
        payload: { email: 'a@example.com', password: 'password123' },
      });
      // First request consumes the single slot (then hits 503 because authService is absent).
      expect(first.statusCode).toBe(503);

      const second = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'x-forwarded-for': '198.51.100.77' },
        payload: { email: 'a@example.com', password: 'password123' },
      });
      expect(second.statusCode).toBe(429);
      expect(second.headers['cache-control']).toBe('no-store');
      expect(Number(second.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    } finally {
      await app.close();
    }
  });
});
