import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../server/app.js';
import { ConfigError, loadConfig } from '../../server/config.js';
import { errorResponseSchema, healthResponseSchema, readyResponseSchema } from '../../shared/contracts.js';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('HTTP health, readiness, and routing contracts', () => {
  it('returns strictly {"status":"ok"} with JSON content type even when DB is down', async () => {
    const app = await buildApp({
      logger: false,
      checkReady: async () => {
        throw new Error('database offline');
      },
    });

    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/^application\/json\b/);
      expect(response.body).toBe('{"status":"ok"}');

      const parsed = healthResponseSchema.parse(JSON.parse(response.body));
      expect(parsed).toEqual({ status: 'ok' });
      expect(Object.keys(JSON.parse(response.body))).toEqual(['status']);
    } finally {
      await app.close();
    }
  });

  it('returns 200 {"status":"ready"} when injected DB check succeeds', async () => {
    const app = await buildApp({
      logger: false,
      checkReady: async () => true,
    });

    try {
      const response = await app.inject({ method: 'GET', url: '/api/ready' });
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/^application\/json\b/);
      expect(response.body).toBe('{"status":"ready"}');
      expect(readyResponseSchema.parse(JSON.parse(response.body))).toEqual({ status: 'ready' });
    } finally {
      await app.close();
    }
  });

  it('returns sanitized 503 when injected DB check throws sensitive details', async () => {
    const sensitiveToken = 'super-secret-db-password-placeholder';
    const app = await buildApp({
      logger: false,
      checkReady: async () => {
        throw new Error(`postgres://user:${sensitiveToken}@internal-db:5432/prod refused`);
      },
    });

    try {
      const response = await app.inject({ method: 'GET', url: '/api/ready' });
      expect(response.statusCode).toBe(503);
      expect(response.headers['content-type']).toMatch(/^application\/json\b/);
      expect(response.body).not.toContain(sensitiveToken);
      expect(response.body).not.toContain('internal-db');
      expect(response.body).not.toContain('postgres://');

      const parsed = errorResponseSchema.parse(JSON.parse(response.body));
      expect(parsed.code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      await app.close();
    }
  });

  it('returns sanitized 503 when readiness check exceeds timeout', async () => {
    const app = await buildApp({
      logger: false,
      readyTimeoutMs: 40,
      checkReady: () => new Promise<boolean>(() => {
        // Intentionally hang past timeout.
      }),
    });

    try {
      const response = await app.inject({ method: 'GET', url: '/api/ready' });
      expect(response.statusCode).toBe(503);
      expect(response.headers['content-type']).toMatch(/^application\/json\b/);
      expect(errorResponseSchema.parse(JSON.parse(response.body)).code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      await app.close();
    }
  });

  it('returns JSON 404 for unknown API routes and /ws instead of HTML', async () => {
    const clientDir = await mkdtemp(path.join(os.tmpdir(), 'krikbuzz-client-'));
    tempDirs.push(clientDir);
    await mkdir(path.join(clientDir, 'assets'), { recursive: true });
    await writeFile(
      path.join(clientDir, 'index.html'),
      '<!doctype html><html><body><div id="root"></div></body></html>',
      'utf8',
    );
    await writeFile(path.join(clientDir, 'assets', 'app.js'), 'console.log("ok");', 'utf8');

    const app = await buildApp({
      logger: false,
      serveClient: true,
      clientDistDir: clientDir,
      checkReady: async () => true,
    });

    try {
      const missingApi = await app.inject({ method: 'GET', url: '/api/unknown' });
      expect(missingApi.statusCode).toBe(404);
      expect(missingApi.headers['content-type']).toMatch(/^application\/json\b/);
      expect(errorResponseSchema.parse(JSON.parse(missingApi.body)).code).toBe('NOT_FOUND');

      const wsRes = await app.inject({ method: 'GET', url: '/ws' });
      expect(wsRes.statusCode).toBe(404);
      expect(wsRes.headers['content-type']).toMatch(/^application\/json\b/);
      expect(errorResponseSchema.parse(JSON.parse(wsRes.body)).code).toBe('NOT_FOUND');

      const missingAsset = await app.inject({ method: 'GET', url: '/assets/missing.js' });
      expect(missingAsset.statusCode).toBe(404);
      expect(missingAsset.headers['content-type']).not.toContain('text/html');

      const spaRoute = await app.inject({ method: 'GET', url: '/matches/demo' });
      expect(spaRoute.statusCode).toBe(200);
      expect(spaRoute.headers['content-type']).toMatch(/^text\/html\b/);
      expect(spaRoute.body).toContain('<div id="root"></div>');

      const rootRes = await app.inject({ method: 'GET', url: '/' });
      expect(rootRes.statusCode).toBe(200);
      expect(rootRes.headers['content-type']).toMatch(/^text\/html\b/);
      expect(rootRes.body).toContain('<div id="root"></div>');

      const realAsset = await app.inject({ method: 'GET', url: '/assets/app.js' });
      expect(realAsset.statusCode).toBe(200);
      expect(realAsset.headers['content-type']).toMatch(/(?:application|text)\/javascript\b/);
    } finally {
      await app.close();
    }
  });

  it('invokes cleanup hook during graceful shutdown', async () => {
    const onClose = vi.fn(async () => {});
    const app = await buildApp({
      logger: false,
      onClose,
    });

    await app.ready();
    await app.close();

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Configuration validation', () => {
  it('uses safe defaults for development and binds 0.0.0.0 in production', () => {
    const devConfig = loadConfig({});
    expect(devConfig.NODE_ENV).toBe('development');
    expect(devConfig.HOST).toBe('127.0.0.1');
    expect(devConfig.PORT).toBe(3000);

    const prodConfig = loadConfig({ NODE_ENV: 'production', PORT: '8080' });
    expect(prodConfig.NODE_ENV).toBe('production');
    expect(prodConfig.HOST).toBe('0.0.0.0');
    expect(prodConfig.PORT).toBe(8080);
  });

  it('rejects invalid PORT values cleanly', () => {
    for (const badPort of ['', '0', '-1', '70000', '3.14', '3000abc']) {
      expect(() => loadConfig({ PORT: badPort })).toThrow(ConfigError);
    }
  });

  it('rejects invalid DATABASE_URL without echoing its raw value', () => {
    const badSecret = 'leaked-password-check-value';
    const badUrl = `http://admin:${badSecret}@example.com/db`;
    let caught: unknown;
    try {
      loadConfig({ DATABASE_URL: badUrl });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    expect((caught as Error).message).not.toContain(badSecret);
    expect((caught as Error).message).not.toContain('http://');
  });

  it('rejects empty HOST and invalid NODE_ENV', () => {
    expect(() => loadConfig({ HOST: '   ' })).toThrow(ConfigError);
    expect(() => loadConfig({ NODE_ENV: 'invalid' })).toThrow(ConfigError);
  });
});
