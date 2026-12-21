import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { ErrorResponse } from '../../shared/contracts.js';
import type { AuthenticatedContext, AuthService } from './service.js';
import { parseBearerToken } from './session.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthenticatedContext;
  }
}

export interface AuthGuards {
  requireAuth: preHandlerHookHandler;
  requireAdmin: preHandlerHookHandler;
}

function sendAuthError(
  reply: FastifyReply,
  statusCode: 401 | 403 | 503,
  code: string,
  message: string,
) {
  const body: ErrorResponse = { code, message };
  return reply
    .header('Cache-Control', 'no-store')
    .code(statusCode)
    .type('application/json; charset=utf-8')
    .send(body);
}

export function createAuthGuards(authService: AuthService | undefined): AuthGuards {
  async function authenticateRequest(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
    if (!authService) {
      await sendAuthError(reply, 503, 'SERVICE_UNAVAILABLE', 'Authentication service is unavailable.');
      return false;
    }

    const token = parseBearerToken(request.headers.authorization);
    if (!token) {
      await sendAuthError(reply, 401, 'UNAUTHORIZED', 'Authentication required.');
      return false;
    }

    const context = await authService.authenticateToken(token);
    if (!context) {
      await sendAuthError(reply, 401, 'UNAUTHORIZED', 'Authentication required.');
      return false;
    }

    request.auth = context;
    return true;
  }

  const requireAuth: preHandlerHookHandler = async (request, reply) => {
    const ok = await authenticateRequest(request, reply);
    if (!ok) {
      return reply;
    }
  };

  const requireAdmin: preHandlerHookHandler = async (request, reply) => {
    if (!request.auth) {
      const ok = await authenticateRequest(request, reply);
      if (!ok) {
        return reply;
      }
    }

    if (request.auth?.user.role !== 'admin') {
      return sendAuthError(reply, 403, 'FORBIDDEN', 'Administrator access required.');
    }
  };

  return { requireAuth, requireAdmin };
}
