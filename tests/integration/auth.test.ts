import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { parseOptions } from '@node-rs/argon2';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../server/app.js';
import { hashPassword } from '../../server/auth/password.js';
import { createDefaultAuthRateLimiters } from '../../server/auth/routes.js';
import { createAuthService } from '../../server/auth/service.js';
import { hashSessionToken } from '../../server/auth/session.js';
import { loadEnvFileIfPresent, validatePostgresUrl } from '../../server/config.js';
import { runMigrations } from '../../server/db/migrate.js';
import { createPool } from '../../server/db/pool.js';
import {
  authSuccessResponseSchema,
  errorResponseSchema,
  meResponseSchema,
} from '../../shared/contracts.js';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const SAFE_SCHEMA_NAME = /^test_kb_[0-9a-f]{16}$/;

function assertSafeDistinctTestDatabaseUrl(raw: string | undefined): string {
  if (!raw || raw.trim().length === 0) {
    throw new Error(
      'TEST_DATABASE_URL is required for auth integration tests. Refusing to fall back to DATABASE_URL.',
    );
  }
  const validated = validatePostgresUrl(raw, 'TEST_DATABASE_URL');
  const parsed = new URL(validated);
  const hostname = parsed.hostname.toLowerCase();
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, '')).toLowerCase();

  if (!LOOPBACK_HOSTS.has(hostname)) {
    throw new Error(`Refusing non-loopback host "${hostname}" for integration tests.`);
  }
  if (/prod|production|staging/.test(dbName)) {
    throw new Error(`Refusing unsafe database "${dbName}".`);
  }
  if (!dbName.includes('test')) {
    throw new Error(`Database name "${dbName}" must include "test".`);
  }
  if (process.env.DATABASE_URL) {
    const devParsed = new URL(process.env.DATABASE_URL);
    const devKey = `${devParsed.hostname.toLowerCase()}:${devParsed.port || '5432'}/${decodeURIComponent(devParsed.pathname.replace(/^\/+/, '')).toLowerCase()}`;
    const testKey = `${hostname}:${parsed.port || '5432'}/${dbName}`;
    if (devKey === testKey) {
      throw new Error('TEST_DATABASE_URL must be distinct from DATABASE_URL.');
    }
  }
  return validated;
}

function createSchemaName(): string {
  const name = `test_kb_${randomBytes(8).toString('hex')}`;
  if (!SAFE_SCHEMA_NAME.test(name)) {
    throw new Error('Generated schema name failed safety validation.');
  }
  return name;
}

async function withSchemaScopedPool<T>(
  adminPool: pg.Pool,
  connectionString: string,
  fn: (schemaPool: pg.Pool, schemaName: string) => Promise<T>,
): Promise<T> {
  const schemaName = createSchemaName();
  await adminPool.query(`CREATE SCHEMA "${schemaName}"`);

  // Every connection opened by this pool sets search_path to the isolated test schema at startup,
  // ensuring concurrent requests and session JOIN queries stay strictly isolated.
  const scopedUrl = new URL(connectionString);
  scopedUrl.searchParams.set('options', `-c search_path=${schemaName}`);
  const isolatedPool = createPool({
    connectionString: scopedUrl.toString(),
    max: 6,
    connectionTimeoutMillis: 5000,
  });

  try {
    await runMigrations({ pool: isolatedPool });
    return await fn(isolatedPool, schemaName);
  } finally {
    await isolatedPool.end();
    if (SAFE_SCHEMA_NAME.test(schemaName)) {
      await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    }
  }
}

let testDatabaseUrl: string;
let adminPool: pg.Pool;

beforeAll(() => {
  loadEnvFileIfPresent();
  testDatabaseUrl = assertSafeDistinctTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  adminPool = createPool({
    connectionString: testDatabaseUrl,
    max: 2,
    connectionTimeoutMillis: 5000,
  });
});

afterAll(async () => {
  if (adminPool) {
    await adminPool.end();
  }
});

describe('Auth, sessions, and RBAC integration tests (real PostgreSQL + Argon2id)', () => {
  it('signs up with Argon2id hashing, hashed session digest, strict DTOs, and handles concurrent duplicates', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      const authService = createAuthService({ pool: schemaPool });
      const app = await buildApp({
        logger: false,
        authService,
        authRateLimiters: createDefaultAuthRateLimiters({ signupMax: 20, loginMax: 20 }),
      });

      try {
        // Concurrent duplicate signups differing only in email case and surrounding whitespace.
        const [resA, resB] = await Promise.all([
          app.inject({
            method: 'POST',
            url: '/api/auth/signup',
            payload: {
              email: '  Race.Fan@Example.COM ',
              password: '  keep spaces 123  ',
              name: '  Aarav Rao  ',
            },
          }),
          app.inject({
            method: 'POST',
            url: '/api/auth/signup',
            payload: {
              email: 'race.fan@example.com',
              password: 'another password 456',
              name: 'Duplicate Fan',
            },
          }),
        ]);

        const statuses = [resA.statusCode, resB.statusCode].sort((a, b) => a - b);
        expect(statuses).toEqual([201, 409]);

        const createdRes = resA.statusCode === 201 ? resA : resB;
        const conflictRes = resA.statusCode === 409 ? resA : resB;
        expect(createdRes.headers['cache-control']).toBe('no-store');
        expect(conflictRes.headers['cache-control']).toBe('no-store');
        expect(errorResponseSchema.parse(JSON.parse(conflictRes.body)).code).toBe('EMAIL_EXISTS');

        const parsed = authSuccessResponseSchema.parse(JSON.parse(createdRes.body));
        expect(Object.keys(JSON.parse(createdRes.body)).sort()).toEqual(['token', 'user']);
        expect(Object.keys(parsed.user).sort()).toEqual(['email', 'id', 'name', 'role']);
        expect(parsed.user.email).toBe('race.fan@example.com');
        expect(parsed.user.role).toBe('fan');

        // Confirm exactly one row exists, password is Argon2id with policy >= 19 MiB / t=2 / p=1.
        const userRows = await schemaPool.query<{ password_hash: string; display_name: string }>(
          'SELECT password_hash, display_name FROM users',
        );
        expect(userRows.rows).toHaveLength(1);
        const storedHash = userRows.rows[0]?.password_hash ?? '';
        expect(storedHash).toContain('$argon2id$');
        expect(storedHash).not.toContain('keep spaces 123');
        const hashOptions = parseOptions(storedHash);
        expect(hashOptions.algorithm).toBe(2); // Argon2id
        expect(hashOptions.memoryCost).toBeGreaterThanOrEqual(19456);
        expect(hashOptions.timeCost).toBeGreaterThanOrEqual(2);
        expect(hashOptions.parallelism).toBe(1);
        expect(hashOptions.saltLen).toBeGreaterThanOrEqual(16);

        // Confirm raw token is NEVER stored; only its 32-byte SHA-256 digest is in sessions.
        const sessionRows = await schemaPool.query<{
          token_hash: Buffer;
          revoked_at: Date | null;
        }>('SELECT token_hash, revoked_at FROM sessions');
        expect(sessionRows.rows).toHaveLength(1);
        const storedDigest = sessionRows.rows[0]?.token_hash;
        expect(storedDigest).toBeInstanceOf(Buffer);
        expect(storedDigest?.equals(hashSessionToken(parsed.token))).toBe(true);
        expect(storedDigest?.toString('utf8')).not.toBe(parsed.token);
        expect(sessionRows.rows[0]?.revoked_at).toBeNull();

        // Confirm role injection and invalid inputs return 400.
        const injected = await app.inject({
          method: 'POST',
          url: '/api/auth/signup',
          payload: {
            email: 'attacker@example.com',
            password: 'password123',
            name: 'Attacker',
            role: 'admin',
          },
        });
        expect(injected.statusCode).toBe(400);
        expect(injected.headers['cache-control']).toBe('no-store');
      } finally {
        await app.close();
      }
    });
  });

  it('rolls back user creation atomically when session insertion fails', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      await schemaPool.query(`
        CREATE FUNCTION fail_session_insert() RETURNS trigger AS $$
        BEGIN
          RAISE EXCEPTION 'simulated session failure';
        END;
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER trg_fail_session_insert
        BEFORE INSERT ON sessions
        FOR EACH ROW EXECUTE FUNCTION fail_session_insert();
      `);

      const authService = createAuthService({ pool: schemaPool });
      await expect(
        authService.signup({
          email: 'orphan@example.com',
          password: 'password123',
          name: 'Orphan Check',
        }),
      ).rejects.toThrow('simulated session failure');

      const usersCount = await schemaPool.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM users',
      );
      expect(usersCount.rows[0]?.count).toBe('0');
    });
  });

  it('enforces login failure parity (with dummy hash), independent sessions, logout, expiry, and malformed tokens', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      let dummyVerifyCalls = 0;
      const baseService = createAuthService({
        pool: schemaPool,
        getDummyHashFn: async () => {
          dummyVerifyCalls += 1;
          return hashPassword('decoy-secret-for-parity-check');
        },
      });
      const app = await buildApp({
        logger: false,
        authService: baseService,
        authRateLimiters: createDefaultAuthRateLimiters({ signupMax: 10, loginMax: 20 }),
      });

      try {
        const signupRes = await app.inject({
          method: 'POST',
          url: '/api/auth/signup',
          payload: {
            email: 'player@example.com',
            password: '  spaced secret  ',
            name: 'Player One',
          },
        });
        expect(signupRes.statusCode).toBe(201);
        const signupData = authSuccessResponseSchema.parse(JSON.parse(signupRes.body));

        // Unknown email and wrong password return identical generic 401 and both verify Argon2id.
        const unknownEmail = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'nobody@example.com', password: 'wrongpassword' },
        });
        const wrongPassword = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'player@example.com', password: 'wrongpassword' },
        });
        expect(unknownEmail.statusCode).toBe(401);
        expect(wrongPassword.statusCode).toBe(401);
        expect(unknownEmail.body).toBe(wrongPassword.body);
        expect(dummyVerifyCalls).toBe(1);

        // Correct password (preserving spaces) creates a second independent session.
        const loginRes = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: '  PLAYER@EXAMPLE.COM ', password: '  spaced secret  ' },
        });
        expect(loginRes.statusCode).toBe(200);
        expect(loginRes.headers['cache-control']).toBe('no-store');
        const loginData = authSuccessResponseSchema.parse(JSON.parse(loginRes.body));
        expect(loginData.token).not.toBe(signupData.token);

        // Logout revokes only the presented session.
        const logoutRes = await app.inject({
          method: 'POST',
          url: '/api/auth/logout',
          headers: { authorization: `Bearer ${signupData.token}` },
        });
        expect(logoutRes.statusCode).toBe(204);
        expect(logoutRes.headers['cache-control']).toBe('no-store');

        const revokedMe = await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { authorization: `Bearer ${signupData.token}` },
        });
        expect(revokedMe.statusCode).toBe(401);

        const activeSecondMe = await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { authorization: `Bearer ${loginData.token}` },
        });
        expect(activeSecondMe.statusCode).toBe(200);
        expect(activeSecondMe.headers['cache-control']).toBe('no-store');
        expect(meResponseSchema.parse(JSON.parse(activeSecondMe.body)).user).toEqual(signupData.user);

        // Missing, malformed, Basic, and unknown Bearer tokens all fail with 401.
        for (const header of [
          undefined,
          `Basic ${loginData.token}`,
          'Bearer bad-token',
          `Bearer ${'A'.repeat(43)}`,
        ]) {
          const res = await app.inject({
            method: 'GET',
            url: '/api/auth/me',
            ...(header ? { headers: { authorization: header } } : {}),
          });
          expect(res.statusCode).toBe(401);
          expect(res.headers['cache-control']).toBe('no-store');
        }

        // Expired session rejected (keeping created_at < expires_at check satisfied).
        await schemaPool.query(
          `UPDATE sessions
           SET created_at = now() - interval '26 hours',
               expires_at = now() - interval '1 hour'
           WHERE token_hash = $1`,
          [hashSessionToken(loginData.token)],
        );
        const expiredMe = await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { authorization: `Bearer ${loginData.token}` },
        });
        expect(expiredMe.statusCode).toBe(401);
      } finally {
        await app.close();
      }
    });
  });

  it('enforces requireAuth, requireAdmin, immediate DB role change, and session persistence across app rebuild', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      const adminPassword = 'admin-fixture-password-123';
      const adminHash = await hashPassword(adminPassword);
      await schemaPool.query(
        `INSERT INTO users (email, display_name, password_hash, role)
         VALUES ($1, $2, $3, 'admin')`,
        ['admin@example.com', 'Fixture Admin', adminHash],
      );

      const authService1 = createAuthService({ pool: schemaPool });
      const app1 = await buildApp({
        logger: false,
        authService: authService1,
        authRateLimiters: createDefaultAuthRateLimiters({ signupMax: 10, loginMax: 10 }),
        extendRoutes: (app, guards) => {
          app.get('/api/test/protected', { preHandler: guards.requireAuth }, async (request) => ({
            role: request.auth?.user.role,
          }));
          app.post('/api/test/admin-only', { preHandler: guards.requireAdmin }, async () => ({
            ok: true,
          }));
        },
      });

      let fanToken: string;
      let fanId: string;
      let adminToken: string;

      try {
        // Unauthenticated requests fail with 401.
        expect((await app1.inject({ method: 'GET', url: '/api/test/protected' })).statusCode).toBe(401);
        expect((await app1.inject({ method: 'POST', url: '/api/test/admin-only' })).statusCode).toBe(401);

        const fanSignup = await app1.inject({
          method: 'POST',
          url: '/api/auth/signup',
          payload: { email: 'fan@example.com', password: 'fan-password-123', name: 'Fan User' },
        });
        const fanAuth = authSuccessResponseSchema.parse(JSON.parse(fanSignup.body));
        fanToken = fanAuth.token;
        fanId = fanAuth.user.id;

        expect(
          (
            await app1.inject({
              method: 'GET',
              url: '/api/test/protected',
              headers: { authorization: `Bearer ${fanToken}` },
            })
          ).statusCode,
        ).toBe(200);

        expect(
          (
            await app1.inject({
              method: 'POST',
              url: '/api/test/admin-only',
              headers: { authorization: `Bearer ${fanToken}` },
            })
          ).statusCode,
        ).toBe(403);

        // Out-of-band DB promotion immediately grants admin access on the same session token.
        await schemaPool.query("UPDATE users SET role = 'admin' WHERE id = $1", [fanId]);
        expect(
          (
            await app1.inject({
              method: 'POST',
              url: '/api/test/admin-only',
              headers: { authorization: `Bearer ${fanToken}` },
            })
          ).statusCode,
        ).toBe(200);

        // Immediate DB demotion immediately revokes admin access.
        await schemaPool.query("UPDATE users SET role = 'fan' WHERE id = $1", [fanId]);
        expect(
          (
            await app1.inject({
              method: 'POST',
              url: '/api/test/admin-only',
              headers: { authorization: `Bearer ${fanToken}` },
            })
          ).statusCode,
        ).toBe(403);

        // Provisioned admin fixture succeeds.
        const adminLogin = await app1.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'admin@example.com', password: adminPassword },
        });
        expect(adminLogin.statusCode).toBe(200);
        adminToken = authSuccessResponseSchema.parse(JSON.parse(adminLogin.body)).token;
        expect(
          (
            await app1.inject({
              method: 'POST',
              url: '/api/test/admin-only',
              headers: { authorization: `Bearer ${adminToken}` },
            })
          ).statusCode,
        ).toBe(200);
      } finally {
        await app1.close();
      }

      // Rebuild a completely fresh app instance against the same DB schema: sessions persist.
      const authService2 = createAuthService({ pool: schemaPool });
      const app2 = await buildApp({
        logger: false,
        authService: authService2,
        extendRoutes: (app, guards) => {
          app.post('/api/test/admin-only', { preHandler: guards.requireAdmin }, async () => ({
            ok: true,
          }));
        },
      });
      try {
        const persistedFanMe = await app2.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { authorization: `Bearer ${fanToken}` },
        });
        expect(persistedFanMe.statusCode).toBe(200);
        expect(meResponseSchema.parse(JSON.parse(persistedFanMe.body)).user.role).toBe('fan');

        const persistedAdmin = await app2.inject({
          method: 'POST',
          url: '/api/test/admin-only',
          headers: { authorization: `Bearer ${adminToken}` },
        });
        expect(persistedAdmin.statusCode).toBe(200);
      } finally {
        await app2.close();
      }
    });
  });

  it('rate limits signup/login before hashing and leaks no sensitive data in captured logs', async () => {
    await withSchemaScopedPool(adminPool, testDatabaseUrl, async (schemaPool) => {
      const hashSpy = vi.fn(hashPassword);
      const authService = createAuthService({ pool: schemaPool, hashPasswordFn: hashSpy });
      const logChunks: string[] = [];
      const logStream = new Writable({
        write(chunk, _encoding, callback) {
          logChunks.push(chunk.toString('utf8'));
          callback();
        },
      });

      const app = await buildApp({
        logger: { level: 'info', stream: logStream },
        authService,
        authRateLimiters: createDefaultAuthRateLimiters({ signupMax: 1, loginMax: 1, windowMs: 60000 }),
      });

      const rawPassword = 'ultra-secret-test-password-999';
      try {
        const signup1 = await app.inject({
          method: 'POST',
          url: '/api/auth/signup',
          payload: { email: 'logcheck@example.com', password: rawPassword, name: 'Log Check' },
        });
        expect(signup1.statusCode).toBe(201);
        const { token } = authSuccessResponseSchema.parse(JSON.parse(signup1.body));
        const tokenHashHex = hashSessionToken(token).toString('hex');
        expect(hashSpy).toHaveBeenCalledTimes(1);

        // Second signup rejected BEFORE hashing.
        const signup2 = await app.inject({
          method: 'POST',
          url: '/api/auth/signup',
          payload: { email: 'second@example.com', password: rawPassword, name: 'Blocked' },
        });
        expect(signup2.statusCode).toBe(429);
        expect(Number(signup2.headers['retry-after'])).toBeGreaterThanOrEqual(1);
        expect(hashSpy).toHaveBeenCalledTimes(1);

        const login1 = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'logcheck@example.com', password: rawPassword },
        });
        expect(login1.statusCode).toBe(200);

        const login2 = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'logcheck@example.com', password: rawPassword },
        });
        expect(login2.statusCode).toBe(429);
        expect(Number(login2.headers['retry-after'])).toBeGreaterThanOrEqual(1);

        await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { authorization: `Bearer ${token}` },
        });
        await app.inject({
          method: 'POST',
          url: '/api/auth/logout',
          headers: { authorization: `Bearer ${token}` },
        });

        const logs = logChunks.join('');
        expect(logs.length).toBeGreaterThan(0);
        expect(logs).not.toContain(rawPassword);
        expect(logs).not.toContain(token);
        expect(logs).not.toContain(tokenHashHex);
        expect(logs).not.toContain('$argon2id$');
        expect(logs).not.toContain(testDatabaseUrl);
      } finally {
        await app.close();
      }
    });
  });
});
