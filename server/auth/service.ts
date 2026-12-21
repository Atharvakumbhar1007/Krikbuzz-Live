import type pg from 'pg';
import type { PublicUser, UserRole } from '../../shared/contracts.js';
import { getDummyPasswordHash, hashPassword, verifyPassword } from './password.js';
import {
  DEFAULT_SESSION_TTL_MS,
  generateSessionToken,
  hashSessionToken,
  isValidSessionTokenFormat,
} from './session.js';

export class EmailAlreadyExistsError extends Error {
  constructor() {
    super('An account with this email already exists.');
    this.name = 'EmailAlreadyExistsError';
  }
}

export class InvalidCredentialsError extends Error {
  constructor() {
    super('Invalid email or password.');
    this.name = 'InvalidCredentialsError';
  }
}

export interface AuthSessionResult {
  token: string;
  user: PublicUser;
}

export interface AuthenticatedContext {
  user: PublicUser;
  tokenHash: Buffer;
}

export interface AuthService {
  signup: (input: { email: string; password: string; name: string }) => Promise<AuthSessionResult>;
  login: (input: { email: string; password: string }) => Promise<AuthSessionResult>;
  authenticateToken: (rawToken: string) => Promise<AuthenticatedContext | null>;
  revokeSession: (tokenHash: Buffer) => Promise<void>;
}

export interface CreateAuthServiceOptions {
  pool: pg.Pool;
  sessionTtlMs?: number;
  now?: () => number;
  hashPasswordFn?: (password: string) => Promise<string>;
  verifyPasswordFn?: (storedHash: string, password: string) => Promise<boolean>;
  getDummyHashFn?: () => Promise<string>;
}

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: UserRole;
}

interface SessionUserRow {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
  token_hash: Buffer;
}

function toPublicUser(row: {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
}): PublicUser {
  return {
    id: row.id,
    email: row.email,
    name: row.display_name,
    role: row.role,
  };
}

function isEmailUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505' &&
    'constraint' in error &&
    (error as { constraint?: unknown }).constraint === 'users_email_key'
  );
}

export function createAuthService(options: CreateAuthServiceOptions): AuthService {
  const { pool } = options;
  const sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
  const now = options.now ?? (() => Date.now());
  const hashFn = options.hashPasswordFn ?? hashPassword;
  const verifyFn = options.verifyPasswordFn ?? verifyPassword;
  const dummyHashFn = options.getDummyHashFn ?? getDummyPasswordHash;

  async function signup(input: {
    email: string;
    password: string;
    name: string;
  }): Promise<AuthSessionResult> {
    // Hash before acquiring a DB connection/transaction to avoid holding locks during Argon2id work.
    const passwordHash = await hashFn(input.password);
    const token = generateSessionToken();
    const tokenHash = hashSessionToken(token);
    const createdAt = new Date(now());
    const expiresAt = new Date(createdAt.getTime() + sessionTtlMs);

    const client = await pool.connect();
    let destroyClient = false;
    try {
      await client.query('BEGIN');
      const userResult = await client.query<{
        id: string;
        email: string;
        display_name: string;
        role: UserRole;
      }>(
        `INSERT INTO users (email, display_name, password_hash)
         VALUES ($1, $2, $3)
         RETURNING id, email, display_name, role`,
        [input.email, input.name, passwordHash],
      );

      const userRow = userResult.rows[0];
      if (!userRow) {
        throw new Error('User insertion returned no row.');
      }

      await client.query(
        `INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [tokenHash, userRow.id, createdAt.toISOString(), expiresAt.toISOString()],
      );

      await client.query('COMMIT');
      return {
        token,
        user: toPublicUser(userRow),
      };
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        destroyClient = true;
      }
      if (isEmailUniqueViolation(error)) {
        throw new EmailAlreadyExistsError();
      }
      throw error;
    } finally {
      client.release(destroyClient);
    }
  }

  async function login(input: { email: string; password: string }): Promise<AuthSessionResult> {
    const userResult = await pool.query<UserRow>(
      `SELECT id, email, display_name, password_hash, role
       FROM users
       WHERE email = $1`,
      [input.email],
    );

    const userRow = userResult.rows[0];
    if (!userRow) {
      const dummyHash = await dummyHashFn();
      await verifyFn(dummyHash, input.password);
      throw new InvalidCredentialsError();
    }

    const valid = await verifyFn(userRow.password_hash, input.password);
    if (!valid) {
      throw new InvalidCredentialsError();
    }

    const token = generateSessionToken();
    const tokenHash = hashSessionToken(token);
    const createdAt = new Date(now());
    const expiresAt = new Date(createdAt.getTime() + sessionTtlMs);

    await pool.query(
      `INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [tokenHash, userRow.id, createdAt.toISOString(), expiresAt.toISOString()],
    );

    return {
      token,
      user: toPublicUser(userRow),
    };
  }

  async function authenticateToken(rawToken: string): Promise<AuthenticatedContext | null> {
    if (!isValidSessionTokenFormat(rawToken)) {
      return null;
    }

    const tokenHash = hashSessionToken(rawToken);
    const currentIso = new Date(now()).toISOString();

    const result = await pool.query<SessionUserRow>(
      `SELECT u.id, u.email, u.display_name, u.role, s.token_hash
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > $2::timestamptz`,
      [tokenHash, currentIso],
    );

    const row = result.rows[0];
    if (!row) {
      return null;
    }

    return {
      user: toPublicUser(row),
      tokenHash: row.token_hash,
    };
  }

  async function revokeSession(tokenHash: Buffer): Promise<void> {
    const revokedIso = new Date(now()).toISOString();
    await pool.query(
      `UPDATE sessions
       SET revoked_at = GREATEST($2::timestamptz, created_at)
       WHERE token_hash = $1
         AND revoked_at IS NULL`,
      [tokenHash, revokedIso],
    );
  }

  return {
    signup,
    login,
    authenticateToken,
    revokeSession,
  };
}
