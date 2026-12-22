import type { BallEventDto } from '../../../../shared/contracts.js';
import {
  MAX_OFFLINE_RECENT_BALLS,
  OFFLINE_SCORECARD_DB_NAME,
  OFFLINE_SCORECARD_DB_VERSION,
  OFFLINE_SCORECARD_SCHEMA_VERSION,
  OFFLINE_SCORECARD_STORE_NAME,
  offlineScorecardSnapshotSchema,
  type OfflineLoadResult,
  type OfflineSaveResult,
  type OfflineScorecardInput,
  type OfflineScorecardSnapshot,
} from './offlineTypes.js';

export interface ScorecardStorage {
  loadScorecard: (matchId: string) => Promise<OfflineLoadResult>;
  saveScorecard: (input: OfflineScorecardInput) => Promise<OfflineSaveResult>;
  clearScorecard: (matchId: string) => Promise<boolean>;
}

export interface ScorecardPersistenceQueue {
  enqueue: (input: OfflineScorecardInput) => void;
  getLastPersistedKey: () => string | null;
  dispose: () => void;
}

export interface ScorecardStorageOptions {
  indexedDB?: IDBFactory | null;
  dbName?: string;
}

const TRANSIENT_RETRY_DELAYS_MS = [500, 1000, 2000] as const;
const MAX_TRANSIENT_RETRIES = TRANSIENT_RETRY_DELAYS_MS.length;
const PERSISTENT_BLOCK_CONFIRM_DELAY_MS = 500;
const MAX_PERSISTENT_BLOCK_RETRIES = 1;

function getDefaultIndexedDb(): IDBFactory | null {
  try {
    return typeof globalThis !== 'undefined' && 'indexedDB' in globalThis
      ? (globalThis.indexedDB ?? null)
      : null;
  } catch {
    return null;
  }
}

function isErrorNamed(err: unknown, name: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name: unknown }).name === name
  );
}

function isValidSafeNonNegativeInt(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function sanitizeAndBoundBalls(
  matchId: string,
  maxSeq: number,
  balls: readonly BallEventDto[],
  maxCount: number,
): BallEventDto[] | null {
  const seenSeq = new Set<number>();
  const filtered: BallEventDto[] = [];
  for (const ball of balls) {
    if (ball.matchId !== matchId) {
      return null;
    }
    if (!Number.isSafeInteger(ball.seq) || ball.seq <= 0 || ball.seq > maxSeq) {
      return null;
    }
    if (seenSeq.has(ball.seq)) {
      return null;
    }
    seenSeq.add(ball.seq);
    filtered.push(ball);
  }
  filtered.sort((a, b) => a.seq - b.seq);
  if (filtered.length <= maxCount) {
    return filtered;
  }
  return filtered.slice(filtered.length - maxCount);
}

export function validateOfflineSnapshotCandidate(
  input: OfflineScorecardInput,
  maxRecentBalls = MAX_OFFLINE_RECENT_BALLS,
): OfflineScorecardSnapshot | null {
  if (!input || typeof input !== 'object') {
    return null;
  }
  if (!isValidSafeNonNegativeInt(input.lastContiguousSeq) || !isValidSafeNonNegativeInt(input.savedAtMs)) {
    return null;
  }
  if (input.match.id !== input.matchId) {
    return null;
  }
  if (input.match.lastSeq !== input.lastContiguousSeq) {
    return null;
  }
  const boundedBalls = sanitizeAndBoundBalls(
    input.matchId,
    input.lastContiguousSeq,
    input.recentBalls,
    maxRecentBalls,
  );
  if (!boundedBalls) {
    return null;
  }
  const parsed = offlineScorecardSnapshotSchema.safeParse({
    schemaVersion: OFFLINE_SCORECARD_SCHEMA_VERSION,
    matchId: input.matchId,
    match: input.match,
    recentBalls: boundedBalls,
    lastContiguousSeq: input.lastContiguousSeq,
    savedAtMs: input.savedAtMs,
  });
  return parsed.success ? parsed.data : null;
}

export function parseStoredOfflineRecord(raw: unknown): OfflineLoadResult {
  if (raw === undefined || raw === null) {
    return { status: 'empty' };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { status: 'corrupted', reason: 'Stored record is not an object.' };
  }
  const record = raw as Record<string, unknown>;
  if (record.schemaVersion !== OFFLINE_SCORECARD_SCHEMA_VERSION) {
    return { status: 'incompatible', foundVersion: record.schemaVersion };
  }

  const parsed = offlineScorecardSnapshotSchema.safeParse(raw);
  if (!parsed.success) {
    return { status: 'corrupted', reason: 'Stored scorecard failed schema validation.' };
  }

  const snap = parsed.data;
  if (snap.match.id !== snap.matchId || snap.match.lastSeq !== snap.lastContiguousSeq) {
    return { status: 'corrupted', reason: 'Stored match snapshot cursor is inconsistent.' };
  }

  let prevSeq = 0;
  for (const ball of snap.recentBalls) {
    if (ball.matchId !== snap.matchId || ball.seq <= prevSeq || ball.seq > snap.lastContiguousSeq) {
      return { status: 'corrupted', reason: 'Stored ball history is out of order or inconsistent.' };
    }
    prevSeq = ball.seq;
  }

  return { status: 'ok', snapshot: snap };
}

function isNewerOrSameCursor(
  existing: { cycle: number; seq: number; savedAtMs: number },
  incoming: { cycle: number; seq: number; savedAtMs: number },
): boolean {
  if (existing.cycle > incoming.cycle) {
    return true;
  }
  if (existing.cycle < incoming.cycle) {
    return false;
  }
  if (existing.seq > incoming.seq) {
    return true;
  }
  if (existing.seq === incoming.seq && existing.savedAtMs >= incoming.savedAtMs) {
    return true;
  }
  return false;
}

function isNewerOrSameRecord(
  existing: OfflineScorecardSnapshot,
  incoming: OfflineScorecardSnapshot,
): boolean {
  return isNewerOrSameCursor(
    { cycle: existing.match.cycle, seq: existing.lastContiguousSeq, savedAtMs: existing.savedAtMs },
    { cycle: incoming.match.cycle, seq: incoming.lastContiguousSeq, savedAtMs: incoming.savedAtMs },
  );
}

function openScorecardDb(idb: IDBFactory, dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = idb.open(dbName, OFFLINE_SCORECARD_DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(OFFLINE_SCORECARD_STORE_NAME)) {
        db.createObjectStore(OFFLINE_SCORECARD_STORE_NAME, { keyPath: 'matchId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB.'));
    request.onblocked = () => reject(new Error('IndexedDB open blocked.'));
  });
}

function deleteCorruptedRecordBestEffort(db: IDBDatabase, matchId: string): void {
  try {
    const tx = db.transaction(OFFLINE_SCORECARD_STORE_NAME, 'readwrite');
    tx.objectStore(OFFLINE_SCORECARD_STORE_NAME).delete(matchId);
  } catch {
    // Ignore cleanup errors.
  }
}

export function createScorecardStorage(options: ScorecardStorageOptions = {}): ScorecardStorage {
  const dbName = options.dbName ?? OFFLINE_SCORECARD_DB_NAME;
  const resolveIdb = (): IDBFactory | null =>
    options.indexedDB !== undefined ? options.indexedDB : getDefaultIndexedDb();

  // Separate active submitted generations from successfully persisted cursors so failed
  // writes never block identical retries while newer generations still supersede stale ones.
  const writeChains = new Map<string, Promise<unknown>>();
  const latestSubmittedByMatch = new Map<
    string,
    { cycle: number; seq: number; savedAtMs: number; generation: number }
  >();
  const latestPersistedByMatch = new Map<
    string,
    { cycle: number; seq: number; savedAtMs: number }
  >();
  let nextGeneration = 0;

  async function loadScorecard(matchId: string): Promise<OfflineLoadResult> {
    if (!matchId) {
      return { status: 'corrupted', reason: 'Missing matchId.' };
    }
    const idb = resolveIdb();
    if (!idb) {
      return { status: 'unavailable', reason: 'IndexedDB is unavailable in this environment.' };
    }

    let db: IDBDatabase | null = null;
    try {
      const opened = await openScorecardDb(idb, dbName);
      db = opened;
      const raw = await new Promise<unknown>((resolve, reject) => {
        const tx = opened.transaction(OFFLINE_SCORECARD_STORE_NAME, 'readonly');
        const store = tx.objectStore(OFFLINE_SCORECARD_STORE_NAME);
        const req = store.get(matchId);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('Failed to read scorecard.'));
        tx.onabort = () => reject(tx.error ?? new Error('Read transaction aborted.'));
      });

      const parsed = parseStoredOfflineRecord(raw);
      if (parsed.status === 'corrupted' || parsed.status === 'incompatible') {
        deleteCorruptedRecordBestEffort(opened, matchId);
      }
      return parsed;
    } catch (error) {
      if (isErrorNamed(error, 'SecurityError') || isErrorNamed(error, 'NotAllowedError')) {
        return { status: 'unavailable', reason: 'Storage permission denied.' };
      }
      return { status: 'unavailable', reason: 'Storage read failed.' };
    } finally {
      db?.close();
    }
  }

  async function writeSnapshotToDb(
    snapshot: OfflineScorecardSnapshot,
    authoritativeReplace: boolean,
    generation: number,
  ): Promise<OfflineSaveResult> {
    const latest = latestSubmittedByMatch.get(snapshot.matchId);
    if (latest && latest.generation > generation) {
      return { ok: false, reason: 'stale' };
    }

    const idb = resolveIdb();
    if (!idb) {
      return { ok: false, reason: 'unavailable' };
    }

    let db: IDBDatabase | null = null;
    try {
      const opened = await openScorecardDb(idb, dbName);
      db = opened;
      return await new Promise<OfflineSaveResult>((resolve) => {
        const tx = opened.transaction(OFFLINE_SCORECARD_STORE_NAME, 'readwrite');
        const store = tx.objectStore(OFFLINE_SCORECARD_STORE_NAME);
        let outcome: OfflineSaveResult = { ok: true, snapshot };

        const getReq = store.get(snapshot.matchId);
        getReq.onsuccess = () => {
          if (!authoritativeReplace) {
            const existingParsed = parseStoredOfflineRecord(getReq.result);
            if (
              existingParsed.status === 'ok' &&
              isNewerOrSameRecord(existingParsed.snapshot, snapshot)
            ) {
              outcome = { ok: false, reason: 'stale' };
              return;
            }
          }
          const putReq = store.put(snapshot);
          putReq.onerror = () => {
            const err = putReq.error;
            if (isErrorNamed(err, 'QuotaExceededError')) {
              outcome = { ok: false, reason: 'quota_exceeded' };
            } else {
              outcome = { ok: false, reason: 'error' };
            }
          };
        };
        getReq.onerror = () => {
          outcome = { ok: false, reason: 'error' };
        };

        tx.oncomplete = () => resolve(outcome);
        tx.onerror = () => {
          if (isErrorNamed(tx.error, 'QuotaExceededError')) {
            resolve({ ok: false, reason: 'quota_exceeded' });
          } else if (isErrorNamed(tx.error, 'SecurityError') || isErrorNamed(tx.error, 'NotAllowedError')) {
            resolve({ ok: false, reason: 'denied' });
          } else {
            resolve({ ok: false, reason: 'error' });
          }
        };
        tx.onabort = () => {
          if (isErrorNamed(tx.error, 'QuotaExceededError')) {
            resolve({ ok: false, reason: 'quota_exceeded' });
          } else if (isErrorNamed(tx.error, 'SecurityError') || isErrorNamed(tx.error, 'NotAllowedError')) {
            resolve({ ok: false, reason: 'denied' });
          } else {
            resolve({ ok: false, reason: 'error' });
          }
        };
      });
    } catch (error) {
      if (isErrorNamed(error, 'SecurityError') || isErrorNamed(error, 'NotAllowedError')) {
        return { ok: false, reason: 'denied' };
      }
      if (isErrorNamed(error, 'QuotaExceededError')) {
        return { ok: false, reason: 'quota_exceeded' };
      }
      return { ok: false, reason: 'unavailable' };
    } finally {
      db?.close();
    }
  }

  async function saveScorecard(input: OfflineScorecardInput): Promise<OfflineSaveResult> {
    const candidate = validateOfflineSnapshotCandidate(input);
    if (!candidate) {
      return { ok: false, reason: 'invalid' };
    }

    const incomingCursor = {
      cycle: candidate.match.cycle,
      seq: candidate.lastContiguousSeq,
      savedAtMs: candidate.savedAtMs,
    };
    const authoritativeReplace = input.authoritativeReplace === true;

    if (!authoritativeReplace) {
      const persisted = latestPersistedByMatch.get(candidate.matchId);
      if (persisted && isNewerOrSameCursor(persisted, incomingCursor)) {
        return { ok: false, reason: 'stale' };
      }
      const submitted = latestSubmittedByMatch.get(candidate.matchId);
      if (submitted && isNewerOrSameCursor(submitted, incomingCursor)) {
        return { ok: false, reason: 'stale' };
      }
    }

    nextGeneration += 1;
    const generation = nextGeneration;
    latestSubmittedByMatch.set(candidate.matchId, {
      ...incomingCursor,
      generation,
    });

    const previousWrite = writeChains.get(candidate.matchId) ?? Promise.resolve();
    const currentWrite = previousWrite
      .catch(() => undefined)
      .then(async (): Promise<OfflineSaveResult> => {
        let result = await writeSnapshotToDb(candidate, authoritativeReplace, generation);
        if (!result.ok && result.reason === 'quota_exceeded' && candidate.recentBalls.length > 6) {
          const compact = validateOfflineSnapshotCandidate(input, 6);
          if (compact) {
            result = await writeSnapshotToDb(compact, authoritativeReplace, generation);
          }
        }

        const currentSubmitted = latestSubmittedByMatch.get(candidate.matchId);
        if (result.ok) {
          latestPersistedByMatch.set(candidate.matchId, incomingCursor);
          if (currentSubmitted && currentSubmitted.generation === generation) {
            latestSubmittedByMatch.delete(candidate.matchId);
          }
        } else {
          // Roll back active submission marker only if no newer generation has superseded it.
          if (currentSubmitted && currentSubmitted.generation === generation) {
            latestSubmittedByMatch.delete(candidate.matchId);
          }
        }
        return result;
      });

    writeChains.set(candidate.matchId, currentWrite);
    return currentWrite;
  }

  async function clearScorecard(matchId: string): Promise<boolean> {
    latestSubmittedByMatch.delete(matchId);
    latestPersistedByMatch.delete(matchId);
    const idb = resolveIdb();
    if (!idb) {
      return false;
    }
    let db: IDBDatabase | null = null;
    try {
      const opened = await openScorecardDb(idb, dbName);
      db = opened;
      await new Promise<void>((resolve, reject) => {
        const tx = opened.transaction(OFFLINE_SCORECARD_STORE_NAME, 'readwrite');
        tx.objectStore(OFFLINE_SCORECARD_STORE_NAME).delete(matchId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Failed to clear scorecard.'));
        tx.onabort = () => reject(tx.error ?? new Error('Clear transaction aborted.'));
      });
      return true;
    } catch {
      return false;
    } finally {
      db?.close();
    }
  }

  return {
    loadScorecard,
    saveScorecard,
    clearScorecard,
  };
}

export function buildScorecardPersistKey(
  input: Pick<OfflineScorecardInput, 'matchId' | 'match' | 'lastContiguousSeq'>,
): string {
  return `${input.matchId}:${input.match.cycle}:${input.lastContiguousSeq}`;
}

export interface PersistenceQueueOptions {
  schedule?: (fn: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  cancelSchedule?: (handle: ReturnType<typeof setTimeout>) => void;
  onResult?: (result: OfflineSaveResult, key: string) => void;
}

/**
 * Coordinates asynchronous IndexedDB persistence with bounded exponential backoff,
 * stopping automatic retries on persistent unavailable/denied storage and preserving
 * only the newest pending snapshot across rapid state updates.
 */
export function createScorecardPersistenceQueue(
  storage: ScorecardStorage,
  options: PersistenceQueueOptions = {},
): ScorecardPersistenceQueue {
  const schedule = options.schedule ?? ((fn, delayMs) => setTimeout(fn, delayMs));
  const cancelSchedule = options.cancelSchedule ?? ((handle) => clearTimeout(handle));

  let disposed = false;
  let inFlight = false;
  let timerHandle: ReturnType<typeof setTimeout> | null = null;
  let pending: { key: string; input: OfflineScorecardInput } | null = null;
  let pendingAuthoritativeReplace = false;
  let lastPersistedKey: string | null = null;
  let lastPersistedCursor: { cycle: number; seq: number } | null = null;

  let consecutiveTransientFailures = 0;
  let persistentBlockFailures = 0;
  let retriesHalted = false;
  let activeBackoffDelayMs = 0;

  const scheduleFlush = (delayMs: number) => {
    if (disposed || inFlight || retriesHalted || timerHandle !== null || pending === null) {
      return;
    }
    timerHandle = schedule(() => {
      timerHandle = null;
      activeBackoffDelayMs = 0;
      void flush();
    }, delayMs);
  };

  const flush = async (): Promise<void> => {
    if (disposed || inFlight || retriesHalted || pending === null) {
      return;
    }
    const target = pending;
    const authoritativeReplace =
      pendingAuthoritativeReplace || target.input.authoritativeReplace === true;
    pending = null;
    inFlight = true;

    try {
      const result = await storage.saveScorecard({
        ...target.input,
        authoritativeReplace,
      });

      if (disposed) {
        return;
      }

      if (result.ok) {
        lastPersistedKey = target.key;
        lastPersistedCursor = {
          cycle: result.snapshot.match.cycle,
          seq: result.snapshot.lastContiguousSeq,
        };
        pendingAuthoritativeReplace = false;
        consecutiveTransientFailures = 0;
        persistentBlockFailures = 0;
        retriesHalted = false;
        activeBackoffDelayMs = 0;
      } else if (result.reason === 'stale') {
        if (
          lastPersistedCursor &&
          (lastPersistedCursor.cycle > target.input.match.cycle ||
            (lastPersistedCursor.cycle === target.input.match.cycle &&
              lastPersistedCursor.seq >= target.input.lastContiguousSeq))
        ) {
          lastPersistedKey = target.key;
        }
        pendingAuthoritativeReplace = false;
        consecutiveTransientFailures = 0;
        persistentBlockFailures = 0;
        activeBackoffDelayMs = 0;
      } else if (result.reason === 'invalid') {
        // Drop invalid snapshot; do not retry it.
      } else if (result.reason === 'unavailable' || result.reason === 'denied') {
        if (authoritativeReplace) {
          pendingAuthoritativeReplace = true;
        }
        persistentBlockFailures += 1;
        if (persistentBlockFailures > MAX_PERSISTENT_BLOCK_RETRIES) {
          // Confirmed persistent unavailable or denied storage: stop automatic retries.
          retriesHalted = true;
          pending = null;
          activeBackoffDelayMs = 0;
        } else {
          if (pending === null) {
            pending = target;
          }
          activeBackoffDelayMs = PERSISTENT_BLOCK_CONFIRM_DELAY_MS;
        }
      } else {
        // Transient error or quota_exceeded: bounded exponential backoff (500ms, 1000ms, 2000ms).
        if (authoritativeReplace) {
          pendingAuthoritativeReplace = true;
        }
        consecutiveTransientFailures += 1;
        if (consecutiveTransientFailures > MAX_TRANSIENT_RETRIES) {
          retriesHalted = true;
          pending = null;
          activeBackoffDelayMs = 0;
        } else {
          if (pending === null) {
            pending = target;
          }
          activeBackoffDelayMs =
            TRANSIENT_RETRY_DELAYS_MS[consecutiveTransientFailures - 1] ?? 2000;
        }
      }

      options.onResult?.(result, target.key);
    } catch {
      if (!disposed) {
        if (authoritativeReplace) {
          pendingAuthoritativeReplace = true;
        }
        consecutiveTransientFailures += 1;
        if (consecutiveTransientFailures > MAX_TRANSIENT_RETRIES) {
          retriesHalted = true;
          pending = null;
          activeBackoffDelayMs = 0;
        } else {
          if (pending === null) {
            pending = target;
          }
          activeBackoffDelayMs =
            TRANSIENT_RETRY_DELAYS_MS[consecutiveTransientFailures - 1] ?? 2000;
        }
      }
    } finally {
      inFlight = false;
      if (!disposed && !retriesHalted && pending !== null) {
        scheduleFlush(activeBackoffDelayMs);
      }
    }
  };

  return {
    enqueue(input: OfflineScorecardInput) {
      if (disposed || retriesHalted) {
        return;
      }
      const key = buildScorecardPersistKey(input);
      if (key === lastPersistedKey && !input.authoritativeReplace) {
        return;
      }
      if (input.authoritativeReplace) {
        pendingAuthoritativeReplace = true;
      }
      pending = { key, input };
      // If a backoff timer is already active, keep waiting rather than bypassing backoff.
      scheduleFlush(activeBackoffDelayMs);
    },
    getLastPersistedKey() {
      return lastPersistedKey;
    },
    dispose() {
      disposed = true;
      if (timerHandle !== null) {
        cancelSchedule(timerHandle);
        timerHandle = null;
      }
      pending = null;
      activeBackoffDelayMs = 0;
    },
  };
}
