import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFileIfPresent, validatePostgresUrl } from '../../server/config.js';
import { runMigrations } from '../../server/db/migrate.js';
import { createPool } from '../../server/db/pool.js';
import { ballsResponseSchema, matchesResponseSchema } from '../../shared/contracts.js';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const SAFE_SCHEMA_NAME = /^test_kb_[0-9a-f]{16}$/;

function assertSafeDistinctTestDatabaseUrl(raw: string | undefined): string {
  if (!raw || raw.trim().length === 0) {
    throw new Error(
      'TEST_DATABASE_URL is required for startup recovery integration tests. Refusing to fall back to DATABASE_URL.',
    );
  }
  const validated = validatePostgresUrl(raw, 'TEST_DATABASE_URL');
  const parsed = new URL(validated);
  const hostname = parsed.hostname.toLowerCase();
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, '')).toLowerCase();

  if (!LOOPBACK_HOSTS.has(hostname)) {
    throw new Error(`Refusing non-loopback host "${hostname}".`);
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

function getAvailablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not resolve ephemeral port.')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function stopChild(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null || !child.pid) {
    return;
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.pid) {
        if (process.platform === 'win32') {
          const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
            stdio: 'ignore',
            windowsHide: true,
          });
          killer.once('exit', () => resolve());
          killer.once('error', () => resolve());
        } else {
          child.kill('SIGKILL');
          resolve();
        }
      } else {
        resolve();
      }
    }, 3000);

    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });

    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

interface ToggleTcpProxy {
  port: number;
  setOpen: (open: boolean) => void;
  close: () => Promise<void>;
}

async function createToggleTcpProxy(targetHost: string, targetPort: number): Promise<ToggleTcpProxy> {
  let open = false;
  const activeSockets = new Set<net.Socket>();

  const server = net.createServer((clientSocket) => {
    if (!open) {
      clientSocket.destroy();
      return;
    }
    const upstream = net.connect(targetPort, targetHost);
    activeSockets.add(clientSocket);
    activeSockets.add(upstream);

    const cleanup = () => {
      activeSockets.delete(clientSocket);
      activeSockets.delete(upstream);
      clientSocket.destroy();
      upstream.destroy();
    };

    clientSocket.on('error', cleanup);
    upstream.on('error', cleanup);
    clientSocket.on('close', cleanup);
    upstream.on('close', cleanup);

    clientSocket.pipe(upstream);
    upstream.pipe(clientSocket);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Could not determine TCP proxy port.');
  }

  return {
    port: addr.port,
    setOpen(next: boolean) {
      open = next;
    },
    async close() {
      for (const socket of activeSockets) {
        socket.destroy();
      }
      activeSockets.clear();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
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

describe('Phase 03 regression: startup DB recovery', () => {
  it('resumes demo deliveries automatically when PostgreSQL becomes reachable after server startup', async () => {
    const serverEntry = path.resolve(process.cwd(), 'dist-server/server/main.js');
    if (!existsSync(serverEntry)) {
      throw new Error('dist-server/server/main.js missing — run npm run build before test:integration.');
    }

    const schemaName = `test_kb_${randomBytes(8).toString('hex')}`;
    if (!SAFE_SCHEMA_NAME.test(schemaName)) {
      throw new Error('Unsafe schema name.');
    }

    const parsedTarget = new URL(testDatabaseUrl);
    const targetPort = Number(parsedTarget.port || '5432');
    const proxy = await createToggleTcpProxy(parsedTarget.hostname, targetPort);

    const proxiedUrl = new URL(testDatabaseUrl);
    proxiedUrl.hostname = '127.0.0.1';
    proxiedUrl.port = String(proxy.port);
    proxiedUrl.searchParams.set('options', `-c search_path=${schemaName}`);

    const directScopedUrl = new URL(testDatabaseUrl);
    directScopedUrl.searchParams.set('options', `-c search_path=${schemaName}`);
    const migrationPool = createPool({
      connectionString: directScopedUrl.toString(),
      max: 2,
      connectionTimeoutMillis: 5000,
    });

    const appPort = await getAvailablePort();
    const baseUrl = `http://127.0.0.1:${appPort}`;
    let child: ChildProcess | null = null;

    try {
      await adminPool.query(`CREATE SCHEMA "${schemaName}"`);
      await runMigrations({ pool: migrationPool });

      // Start the compiled server while the DB TCP proxy rejects all connections.
      proxy.setOpen(false);
      child = spawn(process.execPath, [serverEntry], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          NODE_ENV: 'production',
          HOST: '127.0.0.1',
          PORT: String(appPort),
          DATABASE_URL: proxiedUrl.toString(),
          DB_CONNECT_TIMEOUT_MS: '1000',
          READY_TIMEOUT_MS: '1000',
          LOG_LEVEL: 'error',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });

      // Wait for liveness 200.
      const healthDeadline = Date.now() + 10000;
      let alive = false;
      while (Date.now() < healthDeadline) {
        if (child.exitCode !== null) {
          throw new Error(`Compiled server exited early with code ${child.exitCode}`);
        }
        try {
          const res = await fetch(`${baseUrl}/api/health`);
          if (res.status === 200 && (await res.text()) === '{"status":"ok"}') {
            alive = true;
            break;
          }
        } catch {
          // Retry until listening.
        }
        await sleep(100);
      }
      expect(alive).toBe(true);

      // Confirm readiness is truthfully 503 while DB is unreachable.
      const readyDown = await fetch(`${baseUrl}/api/ready`);
      expect(readyDown.status).toBe(503);

      // Give scheduler time to attempt startup tick(s) and enter retry backoff.
      await sleep(800);

      // Restore database reachability with ZERO admin POST, browser, or restart.
      proxy.setOpen(true);

      const recoveryDeadline = Date.now() + 15000;
      let recoveredReady = false;
      let lastSeq = 0;

      while (Date.now() < recoveryDeadline) {
        const readyRes = await fetch(`${baseUrl}/api/ready`);
        if (readyRes.status === 200) {
          recoveredReady = true;
          const matchesRes = await fetch(`${baseUrl}/api/matches`);
          if (matchesRes.status === 200) {
            const parsedMatches = matchesResponseSchema.parse(await matchesRes.json());
            const demo = parsedMatches.matches.find((m) => m.id === 'demo');
            if (demo) {
              lastSeq = demo.lastSeq;
            }
          }
        }
        if (recoveredReady && lastSeq >= 2) {
          break;
        }
        await sleep(300);
      }

      expect(recoveredReady).toBe(true);
      expect(lastSeq).toBeGreaterThanOrEqual(2);

      const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=0`);
      expect(ballsRes.status).toBe(200);
      const parsedBalls = ballsResponseSchema.parse(await ballsRes.json());
      expect(parsedBalls.balls.length).toBeGreaterThanOrEqual(2);
      expect(parsedBalls.balls[0]?.seq).toBe(1);
      expect(parsedBalls.balls[1]?.seq).toBe(2);
    } finally {
      await stopChild(child);
      await proxy.close();
      await migrationPool.end();
      if (SAFE_SCHEMA_NAME.test(schemaName)) {
        await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      }
    }
  });
});
