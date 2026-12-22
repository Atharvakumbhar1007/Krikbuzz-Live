import type pg from 'pg';
import type { CommentaryEventDto } from '../../shared/contracts.js';
import type { BallKind } from '../../shared/cricket.js';
import { toSafeNonNegativeInt } from '../matches/errors.js';
import type { CommentaryProvider } from './provider.js';
import {
  buildCommentaryFactKey,
  COMMENTARY_PROMPT_VERSION,
  validateCommentaryLine,
  type CommentaryFacts,
} from './validator.js';

export interface CommentaryWorkerOptions {
  pool: pg.Pool;
  provider: CommentaryProvider;
  maxCacheVariants?: number;
  pollIntervalMs?: number;
  leaseDurationMs?: number;
  backfillBatchSize?: number;
  onCommentaryReady?: (event: CommentaryEventDto) => void;
  onError?: (error: unknown) => void;
  now?: () => number;
}

export interface CommentaryWorker {
  start: () => void;
  stop: () => Promise<void>;
  wake: () => void;
  backfillMissingJobs: (batchSize?: number) => Promise<number>;
  processOneJob: () => Promise<'empty' | 'completed' | 'retried' | 'failed'>;
}

interface ClaimedJobRow {
  match_id: string;
  seq: string | number;
  attempts: number;
  max_attempts: number;
  kind: BallKind;
  bat_runs: number;
  extras: number;
  is_legal: boolean;
  is_wicket: boolean;
  free_hit: boolean;
}

interface CachedVariantRow {
  variant_index: number;
  line: string;
  provider: string;
  model: string;
  prompt_version: string;
}

function computeRetryBackoffMs(attempts: number, explicitRetryMs?: number): number {
  if (explicitRetryMs !== undefined && explicitRetryMs > 0) {
    return Math.min(180000, explicitRetryMs);
  }
  const base = Math.min(120000, 3000 * 2 ** Math.min(attempts, 5));
  return base;
}

export function createCommentaryWorker(options: CommentaryWorkerOptions): CommentaryWorker {
  const { pool, provider } = options;
  const maxCacheVariants = Math.max(1, Math.min(10, options.maxCacheVariants ?? 3));
  const pollIntervalMs = options.pollIntervalMs ?? 1500;
  const leaseDurationMs = options.leaseDurationMs ?? 30000;
  const defaultBackfillBatch = options.backfillBatchSize ?? 50;
  const now = options.now ?? (() => Date.now());

  // One serial worker per process. This budget only applies to fresh model calls.
  let nextGenerationAt = 0;
  const minGenerationGapMs = 3000;
  let running = false;
  let timer: NodeJS.Timeout | null = null;
  let activeRun: Promise<void> | null = null;
  let needsWake = false;
  let needsBackfill = true;

  async function backfillMissingJobs(batchSize = defaultBackfillBatch): Promise<number> {
    const result = await pool.query(
      `INSERT INTO commentary (match_id, seq, status, next_retry_at)
       SELECT b.match_id, b.seq, 'pending', now()
       FROM balls b
       LEFT JOIN commentary c ON c.match_id = b.match_id AND c.seq = b.seq
       WHERE c.seq IS NULL
       ORDER BY b.seq DESC
       LIMIT $1
       ON CONFLICT (match_id, seq) DO NOTHING`,
      [batchSize],
    );
    return result.rowCount ?? 0;
  }

  async function claimNextDueJob(): Promise<{
    matchId: string;
    seq: number;
    attempts: number;
    maxAttempts: number;
    facts: CommentaryFacts;
  } | null> {
    const nowIso = new Date(now()).toISOString();
    const leaseIso = new Date(now() + leaseDurationMs).toISOString();

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Prioritizes newly committed deliveries (seq DESC) and recovers expired processing leases.
      const claimed = await client.query<ClaimedJobRow>(
        `WITH candidate AS (
           SELECT c.match_id, c.seq
           FROM commentary c
           WHERE (
             (c.status = 'pending' AND c.next_retry_at <= $1::timestamptz)
             OR (c.status = 'processing' AND c.lease_expires_at <= $1::timestamptz)
           )
           ORDER BY c.seq DESC
           LIMIT 1
           FOR UPDATE OF c SKIP LOCKED
         ),
         updated AS (
           UPDATE commentary c
           SET status = 'processing',
               attempts = c.attempts + 1,
               lease_expires_at = $2::timestamptz,
               updated_at = $1::timestamptz
           FROM candidate
           WHERE c.match_id = candidate.match_id AND c.seq = candidate.seq
           RETURNING c.match_id, c.seq, c.attempts, c.max_attempts
         )
         SELECT
           u.match_id,
           u.seq,
           u.attempts,
           u.max_attempts,
           b.kind,
           b.bat_runs,
           b.extras,
           b.is_legal,
           b.is_wicket,
           b.free_hit
         FROM updated u
         INNER JOIN balls b ON b.match_id = u.match_id AND b.seq = u.seq`,
        [nowIso, leaseIso],
      );
      await client.query('COMMIT');

      const row = claimed.rows[0];
      if (!row) {
        return null;
      }
      return {
        matchId: row.match_id,
        seq: toSafeNonNegativeInt(row.seq, 'commentary.seq'),
        attempts: row.attempts,
        maxAttempts: row.max_attempts,
        facts: {
          kind: row.kind,
          batRuns: row.bat_runs,
          extras: row.extras,
          isLegal: row.is_legal,
          isWicket: row.is_wicket,
          freeHit: row.free_hit,
        },
      };
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw error;
    } finally {
      // Connection is ALWAYS released before any LLM network call.
      client.release();
    }
  }

  async function finalizeCompleted(params: {
    matchId: string;
    seq: number;
    line: string;
    providerName: string;
    modelName: string;
    promptVersion: string;
    provenance: 'fresh' | 'cache_reused';
  }): Promise<boolean> {
    const nowIso = new Date(now()).toISOString();
    const res = await pool.query(
      `UPDATE commentary
       SET status = 'completed',
           line = $3,
           provider = $4,
           model = $5,
           prompt_version = $6,
           provenance = $7,
           lease_expires_at = NULL,
           last_error_code = NULL,
           completed_at = $8::timestamptz,
           updated_at = $8::timestamptz
       WHERE match_id = $1 AND seq = $2 AND status = 'processing'`,
      [
        params.matchId,
        params.seq,
        params.line,
        params.providerName,
        params.modelName,
        params.promptVersion,
        params.provenance,
        nowIso,
      ],
    );
    const updated = (res.rowCount ?? 0) === 1;
    if (updated && options.onCommentaryReady) {
      try {
        options.onCommentaryReady({
          type: 'commentary',
          matchId: params.matchId,
          ballSeq: params.seq,
          line: params.line,
        });
      } catch (error) {
        options.onError?.(error);
      }
    }
    return updated;
  }

  async function processOneJob(): Promise<'empty' | 'completed' | 'retried' | 'failed'> {
    const job = await claimNextDueJob();
    if (!job) {
      return 'empty';
    }

    const factKey = buildCommentaryFactKey(job.facts, COMMENTARY_PROMPT_VERSION);
    const cachedResult = await pool.query<CachedVariantRow>(
      `SELECT variant_index, line, provider, model, prompt_version
       FROM commentary_variant_cache
       WHERE fact_key = $1
       ORDER BY variant_index ASC`,
      [factKey],
    );
    const cachedVariants = cachedResult.rows.filter((row) =>
      validateCommentaryLine(row.line, job.facts).ok,
    );

    // Finite cache reached -> reuse validated real model line (explicitly recorded as cache_reused).
    if (cachedVariants.length >= maxCacheVariants || (cachedVariants.length && now() < nextGenerationAt)) {
      const picked = cachedVariants[job.seq % cachedVariants.length];
      if (picked) {
        const revalidated = validateCommentaryLine(picked.line, job.facts);
        if (revalidated.ok) {
          await finalizeCompleted({
            matchId: job.matchId,
            seq: job.seq,
            line: revalidated.line,
            providerName: picked.provider,
            modelName: picked.model,
            promptVersion: picked.prompt_version,
            provenance: 'cache_reused',
          });
          return 'completed';
        }
      }
    }

    // A cache miss during cooldown must not consume a provider attempt or hold a DB lease.
    const requestTime = now();
    if (requestTime < nextGenerationAt) {
      await pool.query(
        `UPDATE commentary
         SET status = 'pending', attempts = attempts - 1, lease_expires_at = NULL,
             next_retry_at = $3::timestamptz, updated_at = $4::timestamptz
         WHERE match_id = $1 AND seq = $2 AND status = 'processing' AND attempts = $5`,
        [job.matchId, job.seq, new Date(nextGenerationAt).toISOString(),
          new Date(requestTime).toISOString(), job.attempts],
      );
      return 'retried';
    }
    nextGenerationAt = requestTime + minGenerationGapMs;
    // Attempt fresh LLM generation (no DB client held!).
    const gen = await provider.generateLine(job.facts);
    if (!gen.ok && gen.code === 'rate_limited') {
      const delay = Math.max(minGenerationGapMs, gen.retryAfterMs || 60000);
      nextGenerationAt = now() + delay;
    }
    if (gen.ok) {
      // Persist into finite generic cache if slots remain.
      if (cachedVariants.length < maxCacheVariants) {
        await pool.query(
          `INSERT INTO commentary_variant_cache (
             fact_key, variant_index, line, provider, model, prompt_version
           )
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (fact_key, variant_index) DO NOTHING`,
          [
            factKey,
            cachedVariants.length,
            gen.line,
            gen.provider,
            gen.model,
            gen.promptVersion,
          ],
        );
      }
      await finalizeCompleted({
        matchId: job.matchId,
        seq: job.seq,
        line: gen.line,
        providerName: gen.provider,
        modelName: gen.model,
        promptVersion: gen.promptVersion,
        provenance: 'fresh',
      });
      return 'completed';
    }

    // On rate limit/outage, if a real model-generated validated variant exists for identical facts, reuse it truthfully.
    if (cachedVariants.length > 0 && (gen.code === 'rate_limited' || gen.code === 'timeout')) {
      const picked = cachedVariants[job.seq % cachedVariants.length];
      if (picked && validateCommentaryLine(picked.line, job.facts).ok) {
        await finalizeCompleted({
          matchId: job.matchId,
          seq: job.seq,
          line: picked.line,
          providerName: picked.provider,
          modelName: picked.model,
          promptVersion: picked.prompt_version,
          provenance: 'cache_reused',
        });
        return 'completed';
      }
    }

    const nowMs = now();
    const shouldFailPermanently =
      job.attempts >= job.maxAttempts && gen.code !== 'missing_credentials';

    if (shouldFailPermanently) {
      await pool.query(
        `UPDATE commentary
         SET status = 'failed',
             lease_expires_at = NULL,
             last_error_code = $3,
             updated_at = $4::timestamptz
         WHERE match_id = $1 AND seq = $2 AND status = 'processing'`,
        [job.matchId, job.seq, gen.code, new Date(nowMs).toISOString()],
      );
      return 'failed';
    }

    const retryDelayMs =
      gen.code === 'missing_credentials'
        ? 30000
        : computeRetryBackoffMs(job.attempts, gen.retryAfterMs);

    await pool.query(
      `UPDATE commentary
       SET status = 'pending',
           lease_expires_at = NULL,
           last_error_code = $3,
           next_retry_at = $4::timestamptz,
           updated_at = $5::timestamptz
       WHERE match_id = $1 AND seq = $2 AND status = 'processing'`,
      [
        job.matchId,
        job.seq,
        gen.code,
        new Date(nowMs + retryDelayMs).toISOString(),
        new Date(nowMs).toISOString(),
      ],
    );
    return 'retried';
  }

  function scheduleNext(delayMs: number): void {
    if (!running || timer !== null) {
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      if (!running) {
        return;
      }
      activeRun = runCycle().finally(() => {
        activeRun = null;
      });
    }, delayMs);
    timer.unref();
  }

  async function runCycle(): Promise<void> {
    try {
      if (needsBackfill) {
        await backfillMissingJobs(defaultBackfillBatch);
        needsBackfill = false;
      }
      const outcome = await processOneJob();
      if (!running) {
        return;
      }
      if (outcome === 'completed' || needsWake) {
        needsWake = false;
        scheduleNext(50);
        return;
      }
      if (outcome === 'empty') {
        needsBackfill = true;
      }
      scheduleNext(pollIntervalMs);
    } catch (error) {
      needsBackfill = true;
      options.onError?.(error);
      scheduleNext(Math.max(pollIntervalMs, 2000));
    }
  }

  function start(): void {
    if (running) {
      return;
    }
    running = true;
    needsBackfill = true;
    scheduleNext(50);
  }

  function wake(): void {
    if (!running) {
      return;
    }
    if (activeRun !== null) {
      needsWake = true;
      return;
    }
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    scheduleNext(20);
  }

  async function stop(): Promise<void> {
    running = false;
    needsWake = false;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (activeRun !== null) {
      await activeRun;
    }
  }

  return {
    start,
    stop,
    wake,
    backfillMissingJobs,
    processOneJob,
  };
}
