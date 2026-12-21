import pg from 'pg';

const { Pool } = pg;

export interface PoolOptions {
  connectionString: string;
  max?: number;
  connectionTimeoutMillis?: number;
  idleTimeoutMillis?: number;
  onError?: (code: string) => void;
}

export function createPool(options: PoolOptions): pg.Pool {
  const pool = new Pool({
    connectionString: options.connectionString,
    max: options.max ?? 10,
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 5000,
    idleTimeoutMillis: options.idleTimeoutMillis ?? 30000,
  });

  pool.on('error', (err: Error & { code?: unknown }) => {
    const code = typeof err.code === 'string' ? err.code : 'UNKNOWN_POOL_ERROR';
    options.onError?.(code);
  });

  return pool;
}

export async function checkDatabaseReady(pool: pg.Pool, timeoutMs = 2000): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  let timedOut = false;

  const queryTask = (async (): Promise<boolean> => {
    const client = await pool.connect();
    let destroy = false;
    try {
      if (timedOut) {
        destroy = true;
        return false;
      }
      const result = await client.query<{ ok: number }>('SELECT 1 AS ok');
      return result.rows[0]?.ok === 1;
    } catch {
      destroy = timedOut;
      return false;
    } finally {
      client.release(destroy || timedOut);
    }
  })();

  const timeoutTask = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve(false);
    }, timeoutMs);
  });

  try {
    return await Promise.race([queryTask, timeoutTask]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
