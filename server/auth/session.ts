import { createHash, randomBytes } from 'node:crypto';

export const SESSION_TOKEN_BYTES = 32;
// 32 random bytes encoded as unpadded base64url is always 43 URL-safe characters.
export const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
}

export function isValidSessionTokenFormat(token: string): boolean {
  return SESSION_TOKEN_PATTERN.test(token);
}

export function hashSessionToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

export function parseBearerToken(authorizationHeader: string | string[] | undefined): string | null {
  if (typeof authorizationHeader !== 'string') {
    return null;
  }
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorizationHeader);
  if (!match || !match[1]) {
    return null;
  }
  return match[1];
}
