import type { FastifyInstance, FastifyReply } from 'fastify';
import type { z } from 'zod';
import {
  loginRequestSchema,
  signupRequestSchema,
  type AuthSuccessResponse,
  type ErrorResponse,
  type MeResponse,
} from '../../shared/contracts.js';
import type { AuthGuards } from './guards.js';
import { createRollingRateLimiter, type RateLimiter } from './rateLimit.js';
import {
  EmailAlreadyExistsError,
  InvalidCredentialsError,
  type AuthService,
} from './service.js';

export const DEFAULT_SIGNUP_RATE_LIMIT_MAX = 5;
export const DEFAULT_LOGIN_RATE_LIMIT_MAX = 10;
export const DEFAULT_AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export interface AuthRateLimiters {
  signup: RateLimiter;
  login: RateLimiter;
}

export interface RegisterAuthRoutesOptions {
  authService: AuthService | undefined;
  guards: AuthGuards;
  rateLimiters?: AuthRateLimiters;
}

function sendJson<T>(reply: FastifyReply, statusCode: number, body: T) {
  return reply
    .header('Cache-Control', 'no-store')
    .code(statusCode)
    .type('application/json; charset=utf-8')
    .send(body);
}

function formatValidationMessage(error: z.ZodError): string {
  const first = error.issues[0];
  if (!first) {
    return 'Request payload is invalid.';
  }
  if (first.code === 'unrecognized_keys') {
    return 'Request contains unexpected fields.';
  }
  const field = first.path[0];
  if (field === 'email') {
    return 'Enter a valid email address (3 to 320 characters).';
  }
  if (field === 'password') {
    return 'Password length is invalid.';
  }
  if (field === 'name') {
    return 'Display name must be between 1 and 100 characters.';
  }
  return 'Request payload is invalid.';
}

export function createDefaultAuthRateLimiters(config?: {
  signupMax?: number;
  loginMax?: number;
  windowMs?: number;
}): AuthRateLimiters {
  const windowMs = config?.windowMs ?? DEFAULT_AUTH_RATE_LIMIT_WINDOW_MS;
  return {
    signup: createRollingRateLimiter({
      maxAttempts: config?.signupMax ?? DEFAULT_SIGNUP_RATE_LIMIT_MAX,
      windowMs,
    }),
    login: createRollingRateLimiter({
      maxAttempts: config?.loginMax ?? DEFAULT_LOGIN_RATE_LIMIT_MAX,
      windowMs,
    }),
  };
}

export function registerAuthRoutes(
  app: FastifyInstance,
  options: RegisterAuthRoutesOptions,
): void {
  const { authService, guards } = options;
  const limiters = options.rateLimiters ?? createDefaultAuthRateLimiters();

  app.post('/api/auth/signup', async (request, reply) => {
    const decision = limiters.signup.consume(request.ip);
    if (!decision.allowed) {
      const body: ErrorResponse = {
        code: 'RATE_LIMITED',
        message: 'Too many signup attempts. Please try again later.',
      };
      return reply
        .header('Cache-Control', 'no-store')
        .header('Retry-After', String(decision.retryAfterSeconds))
        .code(429)
        .type('application/json; charset=utf-8')
        .send(body);
    }

    if (!authService) {
      const body: ErrorResponse = {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Authentication service is unavailable.',
      };
      return sendJson(reply, 503, body);
    }

    const parsed = signupRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      const body: ErrorResponse = {
        code: 'VALIDATION_ERROR',
        message: formatValidationMessage(parsed.error),
      };
      return sendJson(reply, 400, body);
    }

    try {
      const result = await authService.signup(parsed.data);
      const body: AuthSuccessResponse = {
        token: result.token,
        user: result.user,
      };
      return sendJson(reply, 201, body);
    } catch (error) {
      if (error instanceof EmailAlreadyExistsError) {
        const body: ErrorResponse = {
          code: 'EMAIL_EXISTS',
          message: 'An account with this email already exists.',
        };
        return sendJson(reply, 409, body);
      }
      throw error;
    }
  });

  app.post('/api/auth/login', async (request, reply) => {
    const decision = limiters.login.consume(request.ip);
    if (!decision.allowed) {
      const body: ErrorResponse = {
        code: 'RATE_LIMITED',
        message: 'Too many login attempts. Please try again later.',
      };
      return reply
        .header('Cache-Control', 'no-store')
        .header('Retry-After', String(decision.retryAfterSeconds))
        .code(429)
        .type('application/json; charset=utf-8')
        .send(body);
    }

    if (!authService) {
      const body: ErrorResponse = {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Authentication service is unavailable.',
      };
      return sendJson(reply, 503, body);
    }

    const parsed = loginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      const body: ErrorResponse = {
        code: 'VALIDATION_ERROR',
        message: formatValidationMessage(parsed.error),
      };
      return sendJson(reply, 400, body);
    }

    try {
      const result = await authService.login(parsed.data);
      const body: AuthSuccessResponse = {
        token: result.token,
        user: result.user,
      };
      return sendJson(reply, 200, body);
    } catch (error) {
      if (error instanceof InvalidCredentialsError) {
        const body: ErrorResponse = {
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password.',
        };
        return sendJson(reply, 401, body);
      }
      throw error;
    }
  });

  app.get('/api/auth/me', { preHandler: guards.requireAuth }, async (request, reply) => {
    const user = request.auth?.user;
    if (!user) {
      const body: ErrorResponse = {
        code: 'UNAUTHORIZED',
        message: 'Authentication required.',
      };
      return sendJson(reply, 401, body);
    }
    const body: MeResponse = { user };
    return sendJson(reply, 200, body);
  });

  app.post('/api/auth/logout', { preHandler: guards.requireAuth }, async (request, reply) => {
    const context = request.auth;
    if (!authService || !context) {
      const body: ErrorResponse = {
        code: 'UNAUTHORIZED',
        message: 'Authentication required.',
      };
      return sendJson(reply, 401, body);
    }

    await authService.revokeSession(context.tokenHash);
    return reply.header('Cache-Control', 'no-store').code(204).send();
  });
}
