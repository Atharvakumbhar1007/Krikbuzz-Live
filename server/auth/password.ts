import { randomBytes } from 'node:crypto';
import { hash as argon2Hash, verify as argon2Verify, type Options } from '@node-rs/argon2';

// Numeric values mirror @node-rs/argon2 ambient const enums (isolatedModules-safe):
// algorithm 2 = Argon2id, version 1 = V0x13 (RFC 9106 v19).
// Policy meets OWASP minimum: 19 MiB memory (19456 KiB), 2 iterations, parallelism 1.
export const ARGON2ID_OPTIONS: Readonly<Options> = Object.freeze({
  algorithm: 2,
  version: 1,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
});

let cachedDummyHashPromise: Promise<string> | null = null;

export function hashPassword(password: string): Promise<string> {
  return argon2Hash(password, ARGON2ID_OPTIONS);
}

export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  try {
    return await argon2Verify(storedHash, password, ARGON2ID_OPTIONS);
  } catch {
    return false;
  }
}

export function getDummyPasswordHash(): Promise<string> {
  if (!cachedDummyHashPromise) {
    const decoySecret = randomBytes(32).toString('base64url');
    cachedDummyHashPromise = hashPassword(decoySecret).catch((error: unknown) => {
      cachedDummyHashPromise = null;
      throw error;
    });
  }
  return cachedDummyHashPromise;
}
