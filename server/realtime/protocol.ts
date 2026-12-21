import type { Duplex } from 'node:stream';
import { parseSinceCursor } from '../matches/routes.js';

const FORBIDDEN_QUERY_PARAMS = new Set([
  'token',
  'jwt',
  'auth',
  'authorization',
  'access_token',
]);

const VALID_MATCH_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

export type ParsedWsQuery =
  | { ok: true; matchId: string; since: number }
  | { ok: false; statusCode: 400; code: string; message: string };

export function parseWsUpgradeQuery(rawUrl: string | undefined): ParsedWsQuery {
  if (!rawUrl) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_REQUEST',
      message: 'WebSocket URL is missing.',
    };
  }

  const queryIndex = rawUrl.indexOf('?');
  const rawQuery = queryIndex === -1 ? '' : rawUrl.slice(queryIndex + 1);
  const params = new URLSearchParams(rawQuery);

  for (const key of params.keys()) {
    if (FORBIDDEN_QUERY_PARAMS.has(key.toLowerCase())) {
      return {
        ok: false,
        statusCode: 400,
        code: 'FORBIDDEN_QUERY_PARAM',
        message: 'Authentication tokens must not be passed in WebSocket URLs.',
      };
    }
  }

  const matchIds = params.getAll('matchId');
  if (matchIds.length !== 1) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_MATCH_ID',
      message: 'Exactly one matchId query parameter is required.',
    };
  }
  const matchId = matchIds[0] ?? '';
  if (!VALID_MATCH_ID.test(matchId)) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_MATCH_ID',
      message: 'The matchId query parameter is invalid.',
    };
  }

  const sinceResult = parseSinceCursor(rawUrl);
  if (!sinceResult.ok) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_CURSOR',
      message: sinceResult.message,
    };
  }

  return {
    ok: true,
    matchId,
    since: sinceResult.value,
  };
}

export function extractPathname(rawUrl: string | undefined): string {
  if (!rawUrl) {
    return '';
  }
  const queryIndex = rawUrl.indexOf('?');
  return queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
}

export function isAllowedWsOrigin(options: {
  originHeader: string | undefined;
  hostHeader: string | undefined;
  allowedOrigins: readonly string[];
  isProduction: boolean;
}): boolean {
  const { originHeader, hostHeader, allowedOrigins, isProduction } = options;

  // Originless clients (Node ws probes, CLI clients) are permitted on public read-only stream.
  if (originHeader === undefined) {
    return true;
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }

  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }

  if (allowedOrigins.includes(parsedOrigin.origin)) {
    return true;
  }

  if (hostHeader && parsedOrigin.host.toLowerCase() === hostHeader.toLowerCase()) {
    return true;
  }

  if (!isProduction) {
    const host = parsedOrigin.hostname.toLowerCase();
    if (host === '127.0.0.1' || host === 'localhost' || host === '[::1]') {
      return true;
    }
  }

  return false;
}

const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  503: 'Service Unavailable',
};

export function rejectUpgrade(
  socket: Duplex,
  statusCode: 400 | 403 | 404 | 405 | 503,
  code: string,
  message: string,
): void {
  if (socket.destroyed) {
    return;
  }
  const body = JSON.stringify({ code, message });
  const statusText = STATUS_TEXT[statusCode] ?? 'Error';
  socket.write(
    `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
      'Content-Type: application/json; charset=utf-8\r\n' +
      `Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n` +
      'Connection: close\r\n' +
      'X-Content-Type-Options: nosniff\r\n' +
      '\r\n' +
      body,
  );
  socket.destroy();
}
