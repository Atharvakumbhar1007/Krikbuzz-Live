import { IDBFactory as FakeIDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyIncomingBall,
  applySnapshotRefresh,
  bootstrapFromSnapshot,
  createInitialMatchFeedState,
  extractPersistableScorecard,
  MAX_RETAINED_BALLS,
  restoreFromOfflineSnapshot,
} from '../../client/src/features/match/matchStore.js';
import {
  MAX_OFFLINE_RECENT_BALLS,
  OFFLINE_SCORECARD_DB_NAME,
  OFFLINE_SCORECARD_DB_VERSION,
  OFFLINE_SCORECARD_SCHEMA_VERSION,
  OFFLINE_SCORECARD_STORE_NAME,
} from '../../client/src/features/offline/offlineTypes.js';
import {
  createScorecardPersistenceQueue,
  createScorecardStorage,
  parseStoredOfflineRecord,
  type ScorecardStorage,
} from '../../client/src/features/offline/scorecardStorage.js';
import type { BallEventDto, MatchSummaryDto } from '../../shared/contracts.js';

function makeBall(seq: number, overrides: Partial<BallEventDto> = {}): BallEventDto {
  const legal = overrides.isLegal ?? true;
  const legalBalls = legal ? seq : Math.max(0, seq - 1);
  return {
    type: 'ball',
    matchId: 'demo',
    seq,
    cycle: 1,
    innings: 1,
    over: Math.floor(Math.max(0, legalBalls - 1) / 6) + 1,
    kind: '1',
    batRuns: 1,
    extras: 0,
    isLegal: true,
    isWicket: false,
    freeHit: false,
    strikerId: 'dc-01',
    striker: 'Aarav Rao',
    nonStrikerId: 'dc-02',
    nonStriker: 'Kabir Menon',
    bowlerId: 'cs-07',
    bowler: 'Omkar Sawant',
    dismissedId: null,
    dismissed: null,
    score: {
      runs: seq,
      wickets: 0,
      legalBalls,
      overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
      runRate: legalBalls > 0 ? Math.round(((seq * 6) / legalBalls) * 100) / 100 : 0,
    },
    occurredAt: new Date(Date.UTC(2026, 11, 22, 10, 0, seq % 60)).toISOString(),
    commentary: null,
    ...overrides,
  };
}

function makeMatch(lastSeq: number, overrides: Partial<MatchSummaryDto> = {}): MatchSummaryDto {
  return {
    id: 'demo',
    title: 'Deccan Comets vs Coastal Strikers',
    cycle: 1,
    innings: 1,
    lastSeq,
    homeTeam: 'Deccan Comets',
    awayTeam: 'Coastal Strikers',
    battingTeam: 'Deccan Comets',
    bowlingTeam: 'Coastal Strikers',
    target: null,
    score: {
      runs: lastSeq,
      wickets: 0,
      legalBalls: lastSeq,
      overs: `${Math.floor(lastSeq / 6)}.${lastSeq % 6}`,
      runRate: lastSeq > 0 ? 6 : 0,
    },
    freeHit: false,
    striker: { id: 'dc-02', name: 'Kabir Menon' },
    nonStriker: { id: 'dc-01', name: 'Aarav Rao' },
    bowler: { id: 'cs-07', name: 'Omkar Sawant' },
    inningsComplete: false,
    matchComplete: false,
    lastResult: null,
    nextPredictable: { cycle: 1, innings: 1, over: Math.floor(lastSeq / 6) + 2 },
    nextBallAt: new Date(Date.UTC(2026, 11, 22, 10, 1, 0)).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 11, 22, 10, 0, lastSeq % 60)).toISOString(),
    ...overrides,
  };
}

async function seedRawRecord(idb: IDBFactory, value: unknown): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = idb.open(OFFLINE_SCORECARD_DB_NAME, OFFLINE_SCORECARD_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OFFLINE_SCORECARD_STORE_NAME)) {
        db.createObjectStore(OFFLINE_SCORECARD_STORE_NAME, { keyPath: 'matchId' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(OFFLINE_SCORECARD_STORE_NAME, 'readwrite');
      tx.objectStore(OFFLINE_SCORECARD_STORE_NAME).put(value);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
    req.onerror = () => reject(req.error);
  });
}

describe('Offline scorecard IndexedDB storage', () => {
  it('1 & 2. saves and restores a valid coherent scorecard snapshot', async () => {
    const storage = createScorecardStorage({ indexedDB: new FakeIDBFactory() });
    const match = makeMatch(3);
    const balls = [makeBall(1), makeBall(2), makeBall(3)];

    const saveResult = await storage.saveScorecard({
      matchId: 'demo',
      match,
      recentBalls: balls,
      lastContiguousSeq: 3,
      savedAtMs: 1766390400000,
    });
    expect(saveResult.ok).toBe(true);

    const loadResult = await storage.loadScorecard('demo');
    expect(loadResult.status).toBe('ok');
    if (loadResult.status === 'ok') {
      expect(loadResult.snapshot.schemaVersion).toBe(OFFLINE_SCORECARD_SCHEMA_VERSION);
      expect(loadResult.snapshot.lastContiguousSeq).toBe(3);
      expect(loadResult.snapshot.match.battingTeam).toBe('Deccan Comets');
      expect(loadResult.snapshot.recentBalls).toHaveLength(3);
      expect(loadResult.snapshot.savedAtMs).toBe(1766390400000);
      // Ensure zero sensitive fields exist.
      const serialized = JSON.stringify(loadResult.snapshot);
      expect(serialized).not.toContain('password');
      expect(serialized).not.toContain('token');
    }
  });

  it('3. rejects and clears corrupted cached data', async () => {
    const idb = new FakeIDBFactory();
    await seedRawRecord(idb, {
      schemaVersion: OFFLINE_SCORECARD_SCHEMA_VERSION,
      matchId: 'demo',
      match: { broken: true },
      recentBalls: 'not-an-array',
      lastContiguousSeq: -5,
      savedAtMs: 1000,
    });

    const storage = createScorecardStorage({ indexedDB: idb });
    const loadResult = await storage.loadScorecard('demo');
    expect(loadResult.status).toBe('corrupted');

    // Corrupted record should be safely cleaned up.
    const secondLoad = await storage.loadScorecard('demo');
    expect(secondLoad.status).toBe('empty');
  });

  it('4. rejects incompatible schema versions safely', async () => {
    const idb = new FakeIDBFactory();
    await seedRawRecord(idb, {
      schemaVersion: 99,
      matchId: 'demo',
      match: makeMatch(2),
      recentBalls: [makeBall(1), makeBall(2)],
      lastContiguousSeq: 2,
      savedAtMs: 1000,
    });

    const storage = createScorecardStorage({ indexedDB: idb });
    const loadResult = await storage.loadScorecard('demo');
    expect(loadResult.status).toBe('incompatible');
    if (loadResult.status === 'incompatible') {
      expect(loadResult.foundVersion).toBe(99);
    }

    const afterDiscard = await storage.loadScorecard('demo');
    expect(afterDiscard.status).toBe('empty');
  });

  it('5. returns empty state cleanly when no saved record exists', async () => {
    const storage = createScorecardStorage({ indexedDB: new FakeIDBFactory() });
    const loadResult = await storage.loadScorecard('demo');
    expect(loadResult).toEqual({ status: 'empty' });
  });

  it('6. handles unavailable IndexedDB, permission denied, and quota exceeded without crashing', async () => {
    // IndexedDB unavailable
    const noDbStorage = createScorecardStorage({ indexedDB: null });
    expect((await noDbStorage.loadScorecard('demo')).status).toBe('unavailable');
    expect(
      await noDbStorage.saveScorecard({
        matchId: 'demo',
        match: makeMatch(1),
        recentBalls: [makeBall(1)],
        lastContiguousSeq: 1,
        savedAtMs: 1000,
      }),
    ).toEqual({ ok: false, reason: 'unavailable' });

    // Permission denied (SecurityError on open)
    const deniedIdb = {
      open() {
        const err = new Error('Permission denied');
        err.name = 'SecurityError';
        throw err;
      },
    } as unknown as IDBFactory;
    const deniedStorage = createScorecardStorage({ indexedDB: deniedIdb });
    expect((await deniedStorage.loadScorecard('demo')).status).toBe('unavailable');
    expect(
      await deniedStorage.saveScorecard({
        matchId: 'demo',
        match: makeMatch(1),
        recentBalls: [makeBall(1)],
        lastContiguousSeq: 1,
        savedAtMs: 1000,
      }),
    ).toEqual({ ok: false, reason: 'denied' });

    // QuotaExceededError on write
    const quotaIdb = {
      open() {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: () => {
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  get: () => {
                    const getReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      (getReq.onsuccess as (() => void) | undefined)?.();
                    });
                    return getReq;
                  },
                  put: () => {
                    const putReq: Record<string, unknown> = {
                      error: Object.assign(new Error('Quota exceeded'), { name: 'QuotaExceededError' }),
                    };
                    queueMicrotask(() => {
                      (putReq.onerror as (() => void) | undefined)?.();
                      tx.error = putReq.error;
                      (tx.onabort as (() => void) | undefined)?.();
                    });
                    return putReq;
                  },
                }),
              };
              return tx;
            },
          },
        };
        queueMicrotask(() => {
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
    } as unknown as IDBFactory;
    const quotaStorage = createScorecardStorage({ indexedDB: quotaIdb });
    expect(
      await quotaStorage.saveScorecard({
        matchId: 'demo',
        match: makeMatch(1),
        recentBalls: [makeBall(1)],
        lastContiguousSeq: 1,
        savedAtMs: 1000,
      }),
    ).toEqual({ ok: false, reason: 'quota_exceeded' });
  });

  it('7. bounds persisted recent ball history to MAX_OFFLINE_RECENT_BALLS', async () => {
    const storage = createScorecardStorage({ indexedDB: new FakeIDBFactory() });
    const balls = Array.from({ length: 60 }, (_, idx) => makeBall(idx + 1));
    const saveResult = await storage.saveScorecard({
      matchId: 'demo',
      match: makeMatch(60),
      recentBalls: balls,
      lastContiguousSeq: 60,
      savedAtMs: 2000,
    });
    expect(saveResult.ok).toBe(true);
    if (saveResult.ok) {
      expect(saveResult.snapshot.recentBalls).toHaveLength(MAX_OFFLINE_RECENT_BALLS);
      expect(saveResult.snapshot.recentBalls[0]?.seq).toBe(60 - MAX_OFFLINE_RECENT_BALLS + 1);
      expect(saveResult.snapshot.recentBalls[MAX_OFFLINE_RECENT_BALLS - 1]?.seq).toBe(60);
    }
  });

  it('8. prevents delayed async writes with older cursors from overwriting newer snapshots', async () => {
    const storage = createScorecardStorage({ indexedDB: new FakeIDBFactory() });

    // Submit newer seq=10 and older seq=5 concurrently without awaiting first.
    const writeNew = storage.saveScorecard({
      matchId: 'demo',
      match: makeMatch(10),
      recentBalls: [makeBall(9), makeBall(10)],
      lastContiguousSeq: 10,
      savedAtMs: 5000,
    });
    const writeOld = storage.saveScorecard({
      matchId: 'demo',
      match: makeMatch(5),
      recentBalls: [makeBall(4), makeBall(5)],
      lastContiguousSeq: 5,
      savedAtMs: 4000,
    });

    const [newRes, oldRes] = await Promise.all([writeNew, writeOld]);
    expect(newRes.ok).toBe(true);
    expect(oldRes).toEqual({ ok: false, reason: 'stale' });

    const loaded = await storage.loadScorecard('demo');
    expect(loaded.status).toBe('ok');
    if (loaded.status === 'ok') {
      expect(loaded.snapshot.lastContiguousSeq).toBe(10);
      expect(loaded.snapshot.match.score.runs).toBe(10);
    }
  });

  it('10. rejects invalid sequence numbers and inconsistent snapshot cursors', async () => {
    const storage = createScorecardStorage({ indexedDB: new FakeIDBFactory() });
    const badSeq = await storage.saveScorecard({
      matchId: 'demo',
      match: makeMatch(5),
      recentBalls: [makeBall(5)],
      lastContiguousSeq: -1,
      savedAtMs: 1000,
    });
    expect(badSeq).toEqual({ ok: false, reason: 'invalid' });

    const mismatch = await storage.saveScorecard({
      matchId: 'demo',
      match: makeMatch(5),
      recentBalls: [makeBall(6)],
      lastContiguousSeq: 5,
      savedAtMs: 1000,
    });
    expect(mismatch).toEqual({ ok: false, reason: 'invalid' });

    expect(
      parseStoredOfflineRecord({
        schemaVersion: OFFLINE_SCORECARD_SCHEMA_VERSION,
        matchId: 'demo',
        match: makeMatch(2),
        recentBalls: [makeBall(2), makeBall(1)],
        lastContiguousSeq: 2,
        savedAtMs: 1000,
      }).status,
    ).toBe('corrupted');
  });
});

describe('Offline/online match store transitions and recovery', () => {
  it('9 & 13. restores offline snapshot when unbootstrapped, but never overwrites newer live state', () => {
    const snapshot = {
      schemaVersion: OFFLINE_SCORECARD_SCHEMA_VERSION,
      matchId: 'demo',
      match: makeMatch(4),
      recentBalls: [makeBall(3), makeBall(4)],
      lastContiguousSeq: 4,
      savedAtMs: 1766390400000,
    };

    const offlineBoot = restoreFromOfflineSnapshot(createInitialMatchFeedState('demo'), snapshot);
    expect(offlineBoot.isOfflineSnapshot).toBe(true);
    expect(offlineBoot.hasAuthoritativeSync).toBe(false);
    expect(offlineBoot.lastContiguousSeq).toBe(4);
    expect(offlineBoot.displayScore?.runs).toBe(4);
    expect(extractPersistableScorecard(offlineBoot)).toBeNull();

    // Live bootstrap replaces offline snapshot with authoritative data.
    const liveState = bootstrapFromSnapshot(
      offlineBoot,
      makeMatch(7),
      [makeBall(5), makeBall(6), makeBall(7)],
      1766390500000,
    );
    expect(liveState.isOfflineSnapshot).toBe(false);
    expect(liveState.hasAuthoritativeSync).toBe(true);
    expect(liveState.lastContiguousSeq).toBe(7);

    // Delayed IndexedDB restore must NOT replace authoritative live state.
    const afterLateRestore = restoreFromOfflineSnapshot(liveState, snapshot);
    expect(afterLateRestore.lastContiguousSeq).toBe(7);
    expect(afterLateRestore.hasAuthoritativeSync).toBe(true);
    expect(afterLateRestore.isOfflineSnapshot).toBe(false);
  });

  it('11 & 12. avoids duplicate deliveries after reconnect and handles match cycle rollover', () => {
    const cached = {
      schemaVersion: OFFLINE_SCORECARD_SCHEMA_VERSION,
      matchId: 'demo',
      match: makeMatch(10, { cycle: 1, innings: 2 }),
      recentBalls: [makeBall(9, { cycle: 1, innings: 2 }), makeBall(10, { cycle: 1, innings: 2 })],
      lastContiguousSeq: 10,
      savedAtMs: 1766390400000,
    };

    let state = restoreFromOfflineSnapshot(createInitialMatchFeedState('demo'), cached);

    // Server progressed to cycle 2 at seq 12 while offline.
    const aheadServerMatch = makeMatch(12, {
      cycle: 2,
      innings: 1,
      battingTeam: 'Coastal Strikers',
      bowlingTeam: 'Deccan Comets',
      score: { runs: 6, wickets: 0, legalBalls: 2, overs: '0.2', runRate: 18 },
    });
    state = applySnapshotRefresh(state, aheadServerMatch, 1766390600000);
    expect(state.pendingAheadSnapshot?.cycle).toBe(2);
    expect(state.lastContiguousSeq).toBe(10);

    // Duplicate ball seq=10 on replay is ignored.
    const dup = applyIncomingBall(
      state,
      makeBall(10, { cycle: 1, innings: 2 }),
      { isReplayed: true, nowMs: 1766390601000 },
    );
    expect(dup.action).toBe('duplicate');

    // Out-of-order ball seq=12 triggers gap recovery from seq=10.
    const gap = applyIncomingBall(
      state,
      makeBall(12, { cycle: 2, innings: 1 }),
      { isReplayed: true, nowMs: 1766390601000 },
    );
    expect(gap.action).toBe('gap');
    if (gap.action === 'gap') {
      expect(gap.resumeFromSeq).toBe(10);
    }

    // Apply seq=11 (end of cycle 1) then seq=12 (cycle 2 rollover).
    const step11 = applyIncomingBall(
      state,
      makeBall(11, { cycle: 1, innings: 2 }),
      { isReplayed: true, nowMs: 1766390602000 },
    );
    expect(step11.action).toBe('applied');
    state = step11.state;

    const step12 = applyIncomingBall(
      state,
      makeBall(12, {
        cycle: 2,
        innings: 1,
        kind: '4',
        batRuns: 4,
        score: { runs: 6, wickets: 0, legalBalls: 2, overs: '0.2', runRate: 18 },
      }),
      { isReplayed: true, nowMs: 1766390603000 },
    );
    expect(step12.action).toBe('applied');
    state = step12.state;

    expect(state.lastContiguousSeq).toBe(12);
    expect(state.match?.cycle).toBe(2);
    expect(state.match?.battingTeam).toBe('Coastal Strikers');
    expect(state.pendingAheadSnapshot).toBeNull();
    expect(state.hasAuthoritativeSync).toBe(true);

    const persistable = extractPersistableScorecard(state);
    expect(persistable).not.toBeNull();
    expect(persistable?.match.cycle).toBe(2);
    expect(persistable?.lastContiguousSeq).toBe(12);
  });

  it('1 & 7 & 8. replays 121 missed balls contiguously without skipping and bounds UI and IDB history', () => {
    const cached = {
      schemaVersion: OFFLINE_SCORECARD_SCHEMA_VERSION,
      matchId: 'demo',
      match: makeMatch(3),
      recentBalls: [makeBall(1), makeBall(2), makeBall(3)],
      lastContiguousSeq: 3,
      savedAtMs: 1766390400000,
    };
    let state = restoreFromOfflineSnapshot(createInitialMatchFeedState('demo'), cached);

    const serverMatch = makeMatch(124, {
      innings: 2,
      battingTeam: 'Coastal Strikers',
      bowlingTeam: 'Deccan Comets',
      target: 121,
    });
    state = applySnapshotRefresh(state, serverMatch, 1766390800000);
    expect(state.pendingAheadSnapshot?.lastSeq).toBe(124);

    let replayedCount = 0;
    let replayedWickets = 0;
    for (let seq = 4; seq <= 124; seq += 1) {
      const isWicket = seq === 15 || seq === 80;
      const res = applyIncomingBall(
        state,
        makeBall(seq, {
          innings: seq > 120 ? 2 : 1,
          isWicket,
          kind: isWicket ? 'bowled' : '1',
          batRuns: isWicket ? 0 : 1,
          dismissedId: isWicket ? 'dc-01' : null,
          dismissed: isWicket ? 'Aarav Rao' : null,
        }),
        { isReplayed: true, nowMs: 1766390800000 + seq },
      );
      expect(res.action).toBe('applied');
      if (res.action === 'applied') {
        replayedCount += 1;
        if (isWicket) replayedWickets += 1;
        state = res.state;
      }
    }

    expect(replayedCount).toBe(121);
    expect(replayedWickets).toBe(2);
    expect(state.lastContiguousSeq).toBe(124);
    expect(state.entries).toHaveLength(MAX_RETAINED_BALLS);
    expect(state.entries[0]?.ball.seq).toBe(124 - MAX_RETAINED_BALLS + 1);
    expect(state.entries[MAX_RETAINED_BALLS - 1]?.ball.seq).toBe(124);
    expect(state.pendingAheadSnapshot).toBeNull();
    expect(state.match?.innings).toBe(2);
    expect(state.match?.target).toBe(121);

    const persistable = extractPersistableScorecard(state);
    expect(persistable).not.toBeNull();
    expect(persistable?.recentBalls).toHaveLength(MAX_OFFLINE_RECENT_BALLS);
    expect(persistable?.recentBalls[0]?.seq).toBe(124 - MAX_OFFLINE_RECENT_BALLS + 1);
  });

  it('2 & 3 & 5. replays 250 missed balls across innings boundary and accepts live deliveries arriving during/after replay', () => {
    const cached = {
      schemaVersion: OFFLINE_SCORECARD_SCHEMA_VERSION,
      matchId: 'demo',
      match: makeMatch(10),
      recentBalls: [makeBall(9), makeBall(10)],
      lastContiguousSeq: 10,
      savedAtMs: 1766390400000,
    };
    let state = restoreFromOfflineSnapshot(createInitialMatchFeedState('demo'), cached);

    const serverMatch = makeMatch(260, {
      innings: 2,
      battingTeam: 'Coastal Strikers',
      bowlingTeam: 'Deccan Comets',
      target: 145,
    });
    state = applySnapshotRefresh(state, serverMatch, 1766391000000);

    const processedSeqs: number[] = [];
    for (let seq = 11; seq <= 260; seq += 1) {
      const res = applyIncomingBall(
        state,
        makeBall(seq, { innings: seq >= 131 ? 2 : 1 }),
        { isReplayed: true, nowMs: 1766391000000 + seq },
      );
      expect(res.action).toBe('applied');
      if (res.action === 'applied') {
        processedSeqs.push(seq);
        state = res.state;
      }
    }

    // Live deliveries 261 and 262 arrive right after replay completes.
    for (const liveSeq of [261, 262]) {
      const liveRes = applyIncomingBall(
        state,
        makeBall(liveSeq, { innings: 2 }),
        { isReplayed: false, nowMs: 1766391000500 + liveSeq },
      );
      expect(liveRes.action).toBe('applied');
      if (liveRes.action === 'applied') {
        processedSeqs.push(liveSeq);
        state = liveRes.state;
      }
    }

    expect(processedSeqs).toHaveLength(252);
    expect(processedSeqs[0]).toBe(11);
    expect(processedSeqs[251]).toBe(262);
    expect(state.lastContiguousSeq).toBe(262);
    expect(state.entries).toHaveLength(MAX_RETAINED_BALLS);
    expect(state.entries[MAX_RETAINED_BALLS - 1]?.animateLive).toBe(true);
    expect(state.entries[MAX_RETAINED_BALLS - 3]?.animateLive).toBe(false);
  });
});

describe('Snapshot persistence queue hardening', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('11. does not mark cancelled or superseded deferred writes as persisted and flushes the latest snapshot', async () => {
    const storage = createScorecardStorage({ indexedDB: new FakeIDBFactory() });
    const scheduledFns: Array<() => void> = [];
    const queue = createScorecardPersistenceQueue(storage, {
      schedule: (fn) => {
        scheduledFns.push(fn);
        return scheduledFns.length as unknown as ReturnType<typeof setTimeout>;
      },
      cancelSchedule: () => {},
    });

    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(1),
      recentBalls: [makeBall(1)],
      lastContiguousSeq: 1,
      savedAtMs: 1000,
      authoritativeReplace: true,
    });
    // Disposed before scheduled timer executes: must NOT mark seq 1 as persisted.
    expect(queue.getLastPersistedKey()).toBeNull();
    queue.dispose();
    expect(queue.getLastPersistedKey()).toBeNull();
    expect((await storage.loadScorecard('demo')).status).toBe('empty');

    // Fresh queue under rapid updates: always converges to saving latest snapshot.
    const results: string[] = [];
    const activeQueue = createScorecardPersistenceQueue(storage, {
      onResult: (res, key) => {
        if (res.ok) results.push(key);
      },
    });
    for (let seq = 1; seq <= 10; seq += 1) {
      activeQueue.enqueue({
        matchId: 'demo',
        match: makeMatch(seq),
        recentBalls: [makeBall(seq)],
        lastContiguousSeq: seq,
        savedAtMs: 1000 + seq,
        authoritativeReplace: seq === 1,
      });
    }
    await new Promise((r) => setTimeout(r, 30));
    expect(activeQueue.getLastPersistedKey()).toBe('demo:1:10');
    expect(results[results.length - 1]).toBe('demo:1:10');

    const loaded = await storage.loadScorecard('demo');
    expect(loaded.status).toBe('ok');
    if (loaded.status === 'ok') {
      expect(loaded.snapshot.lastContiguousSeq).toBe(10);
    }
    activeQueue.dispose();
  });

  it('12. recovers cleanly after failed persistence with backoff and retries without losing authoritativeReplace', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    let attempts = 0;
    const savedSnapshots = new Map<string, ReturnType<typeof makeMatch>>();
    const flakyStorage: ScorecardStorage = {
      loadScorecard: async () => ({ status: 'empty' }),
      clearScorecard: async () => true,
      saveScorecard: async (input) => {
        attempts += 1;
        if (attempts === 1) {
          return { ok: false, reason: 'error' };
        }
        savedSnapshots.set(input.matchId, input.match);
        return {
          ok: true,
          snapshot: {
            schemaVersion: OFFLINE_SCORECARD_SCHEMA_VERSION,
            matchId: input.matchId,
            match: input.match,
            recentBalls: [...input.recentBalls],
            lastContiguousSeq: input.lastContiguousSeq,
            savedAtMs: input.savedAtMs,
          },
        };
      },
    };

    const queue = createScorecardPersistenceQueue(flakyStorage);
    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(5),
      recentBalls: [makeBall(5)],
      lastContiguousSeq: 5,
      savedAtMs: 2000,
      authoritativeReplace: true,
    });

    await vi.advanceTimersByTimeAsync(10);
    expect(attempts).toBe(1);
    expect(queue.getLastPersistedKey()).toBeNull();

    // Retries after 500ms transient backoff and succeeds.
    await vi.advanceTimersByTimeAsync(500);
    expect(attempts).toBe(2);
    expect(queue.getLastPersistedKey()).toBe('demo:1:5');
    expect(savedSnapshots.get('demo')?.lastSeq).toBe(5);
    queue.dispose();
  });
});

describe('Phase 09.2 storage & bounded retry regressions (fake-indexeddb + fake timers)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function createFailingOpenIdb(options: {
    failCount: number;
    errorName?: string;
    backing?: InstanceType<typeof FakeIDBFactory>;
  }) {
    const backing = options.backing ?? new FakeIDBFactory();
    let openAttempts = 0;
    const factory = {
      open(name: string, version?: number) {
        openAttempts += 1;
        if (openAttempts <= options.failCount) {
          const err = new Error('Simulated IDB open failure');
          if (options.errorName) {
            err.name = options.errorName;
          }
          throw err;
        }
        return backing.open(name, version);
      },
      deleteDatabase(name: string) {
        return backing.deleteDatabase(name);
      },
      cmp(a: unknown, b: unknown) {
        return backing.cmp(a, b);
      },
    } as unknown as IDBFactory;
    return { factory, backing, getOpenAttempts: () => openAttempts };
  }

  it('R1. first IndexedDB open fails, identical snapshot retry succeeds (not misclassified as stale)', async () => {
    const { factory } = createFailingOpenIdb({ failCount: 1 });
    const storage = createScorecardStorage({ indexedDB: factory });
    const input = {
      matchId: 'demo',
      match: makeMatch(4),
      recentBalls: [makeBall(3), makeBall(4)],
      lastContiguousSeq: 4,
      savedAtMs: 5000,
    };

    const first = await storage.saveScorecard(input);
    expect(first).toEqual({ ok: false, reason: 'unavailable' });
    expect((await storage.loadScorecard('demo')).status).toBe('empty');

    const second = await storage.saveScorecard(input);
    expect(second.ok).toBe(true);
    const loaded = await storage.loadScorecard('demo');
    expect(loaded.status).toBe('ok');
    if (loaded.status === 'ok') {
      expect(loaded.snapshot.lastContiguousSeq).toBe(4);
    }
  });

  const createResultTracker = () => {
    let resolveNext: () => void = () => {};
    let current = new Promise<void>((r) => {
      resolveNext = r;
    });
    return {
      onResult: () => {
        resolveNext();
        current = new Promise<void>((r) => {
          resolveNext = r;
        });
      },
      waitNext: async () => current,
    };
  };

  it('R2. failed storage does not mark snapshot persisted until a retry actually succeeds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { factory } = createFailingOpenIdb({ failCount: 1 });
    const storage = createScorecardStorage({ indexedDB: factory });
    const tracker = createResultTracker();
    const queue = createScorecardPersistenceQueue(storage, { onResult: tracker.onResult });

    const firstAttempt = tracker.waitNext();
    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(7),
      recentBalls: [makeBall(7)],
      lastContiguousSeq: 7,
      savedAtMs: 7000,
    });

    await vi.advanceTimersByTimeAsync(10);
    await firstAttempt;
    expect(queue.getLastPersistedKey()).toBeNull();
    expect((await storage.loadScorecard('demo')).status).toBe('empty');

    const secondAttempt = tracker.waitNext();
    await vi.advanceTimersByTimeAsync(500);
    await secondAttempt;
    expect(queue.getLastPersistedKey()).toBe('demo:1:7');
    const loaded = await storage.loadScorecard('demo');
    expect(loaded.status).toBe('ok');
    queue.dispose();
  });

  it('R3. permanently unavailable storage stops automatic retries after bounded confirmation', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { factory, getOpenAttempts } = createFailingOpenIdb({ failCount: Infinity });
    const storage = createScorecardStorage({ indexedDB: factory });
    const saveSpy = vi.spyOn(storage, 'saveScorecard');
    const queue = createScorecardPersistenceQueue(storage);

    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(1),
      recentBalls: [makeBall(1)],
      lastContiguousSeq: 1,
      savedAtMs: 1000,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(saveSpy).toHaveBeenCalledTimes(1);

    // 1 confirmation retry at 500ms, then stops completely even if new balls arrive.
    await vi.advanceTimersByTimeAsync(500);
    expect(saveSpy).toHaveBeenCalledTimes(2);
    expect(getOpenAttempts()).toBe(2);

    for (let seq = 2; seq <= 10; seq += 1) {
      queue.enqueue({
        matchId: 'demo',
        match: makeMatch(seq),
        recentBalls: [makeBall(seq)],
        lastContiguousSeq: seq,
        savedAtMs: 1000 + seq,
      });
    }
    await vi.advanceTimersByTimeAsync(60_000);
    expect(saveSpy).toHaveBeenCalledTimes(2);
    expect(queue.getLastPersistedKey()).toBeNull();
    queue.dispose();
  });

  it('R4. permission denial (SecurityError) does not create an immediate retry loop', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { factory } = createFailingOpenIdb({
      failCount: Infinity,
      errorName: 'SecurityError',
    });
    const storage = createScorecardStorage({ indexedDB: factory });
    const saveSpy = vi.spyOn(storage, 'saveScorecard');
    const queue = createScorecardPersistenceQueue(storage);

    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(1),
      recentBalls: [makeBall(1)],
      lastContiguousSeq: 1,
      savedAtMs: 1000,
    });

    await vi.advanceTimersByTimeAsync(300);
    expect(saveSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(saveSpy).toHaveBeenCalledTimes(2);
    queue.dispose();
  });

  it('R5. new snapshots supersede older pending retries and do not bypass backoff', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { factory } = createFailingOpenIdb({ failCount: 1 });
    const storage = createScorecardStorage({ indexedDB: factory });
    const saveSpy = vi.spyOn(storage, 'saveScorecard');
    const tracker = createResultTracker();
    const queue = createScorecardPersistenceQueue(storage, { onResult: tracker.onResult });

    const attempt1 = tracker.waitNext();
    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(1),
      recentBalls: [makeBall(1)],
      lastContiguousSeq: 1,
      savedAtMs: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    await attempt1;
    expect(saveSpy).toHaveBeenCalledTimes(1);

    // Enqueue newer snapshots while in 500ms backoff window.
    await vi.advanceTimersByTimeAsync(100);
    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(2),
      recentBalls: [makeBall(2)],
      lastContiguousSeq: 2,
      savedAtMs: 2000,
    });
    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(3),
      recentBalls: [makeBall(3)],
      lastContiguousSeq: 3,
      savedAtMs: 3000,
    });
    expect(saveSpy).toHaveBeenCalledTimes(1);

    const attempt2 = tracker.waitNext();
    await vi.advanceTimersByTimeAsync(400);
    await attempt2;
    expect(saveSpy).toHaveBeenCalledTimes(2);
    expect(saveSpy.mock.calls[1]?.[0].lastContiguousSeq).toBe(3);

    const loaded = await storage.loadScorecard('demo');
    expect(loaded.status).toBe('ok');
    if (loaded.status === 'ok') {
      expect(loaded.snapshot.lastContiguousSeq).toBe(3);
    }
    queue.dispose();
  });

  it('R6. exponential backoff (500ms, 1000ms, 2000ms, max 3 retries) survives frequent incoming updates', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const backing = new FakeIDBFactory();
    const storage = createScorecardStorage({ indexedDB: backing });
    const saveSpy = vi
      .spyOn(storage, 'saveScorecard')
      .mockResolvedValue({ ok: false, reason: 'error' });
    const queue = createScorecardPersistenceQueue(storage);

    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(1),
      recentBalls: [makeBall(1)],
      lastContiguousSeq: 1,
      savedAtMs: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(saveSpy).toHaveBeenCalledTimes(1);

    // Frequent updates during 500ms backoff must not bypass backoff.
    await vi.advanceTimersByTimeAsync(100);
    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(2),
      recentBalls: [makeBall(2)],
      lastContiguousSeq: 2,
      savedAtMs: 2000,
    });
    await vi.advanceTimersByTimeAsync(399);
    expect(saveSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1); // t=500ms -> retry 1
    expect(saveSpy).toHaveBeenCalledTimes(2);
    expect(saveSpy.mock.calls[1]?.[0].lastContiguousSeq).toBe(2);

    // Frequent update during 1000ms backoff.
    await vi.advanceTimersByTimeAsync(200);
    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(3),
      recentBalls: [makeBall(3)],
      lastContiguousSeq: 3,
      savedAtMs: 3000,
    });
    await vi.advanceTimersByTimeAsync(799);
    expect(saveSpy).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(1); // t=1500ms -> retry 2
    expect(saveSpy).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(1999);
    expect(saveSpy).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(1); // t=3500ms -> retry 3 (final)
    expect(saveSpy).toHaveBeenCalledTimes(4);

    // Exhausted retries must not loop on further updates.
    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(4),
      recentBalls: [makeBall(4)],
      lastContiguousSeq: 4,
      savedAtMs: 4000,
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(saveSpy).toHaveBeenCalledTimes(4);
    queue.dispose();
  });

  it('R7. queue disposal cancels scheduled backoff retries cleanly', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { factory } = createFailingOpenIdb({ failCount: 1 });
    const storage = createScorecardStorage({ indexedDB: factory });
    const saveSpy = vi.spyOn(storage, 'saveScorecard');
    const queue = createScorecardPersistenceQueue(storage);

    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(1),
      recentBalls: [makeBall(1)],
      lastContiguousSeq: 1,
      savedAtMs: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(saveSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(200);
    queue.dispose();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect((await storage.loadScorecard('demo')).status).toBe('empty');
  });

  it('R8. successful persistence resets failure counters for subsequent episodes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    let mode: 'fail' | 'ok' = 'fail';
    let calls = 0;
    const realStorage = createScorecardStorage({ indexedDB: new FakeIDBFactory() });
    const wrappedStorage: ScorecardStorage = {
      loadScorecard: (id) => realStorage.loadScorecard(id),
      clearScorecard: (id) => realStorage.clearScorecard(id),
      saveScorecard: async (input) => {
        calls += 1;
        if (mode === 'fail') {
          return { ok: false, reason: 'error' };
        }
        return realStorage.saveScorecard(input);
      },
    };
    const tracker = createResultTracker();
    const queue = createScorecardPersistenceQueue(wrappedStorage, { onResult: tracker.onResult });

    // Episode 1: fail at 0ms, fail at 500ms, then succeed at 1500ms (2 retries used).
    const ep1Call1 = tracker.waitNext();
    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(1),
      recentBalls: [makeBall(1)],
      lastContiguousSeq: 1,
      savedAtMs: 1000,
    });
    await vi.advanceTimersByTimeAsync(0); // call 1 (fail)
    await ep1Call1;
    const ep1Call2 = tracker.waitNext();
    await vi.advanceTimersByTimeAsync(500); // call 2 (fail)
    await ep1Call2;
    mode = 'ok';
    const ep1Call3 = tracker.waitNext();
    await vi.advanceTimersByTimeAsync(1000); // call 3 (succeed)
    await ep1Call3;
    expect(calls).toBe(3);
    expect(queue.getLastPersistedKey()).toBe('demo:1:1');

    // Episode 2: fail twice more -> must get fresh full 3-retry budget starting at 500ms!
    mode = 'fail';
    const ep2Call1 = tracker.waitNext();
    queue.enqueue({
      matchId: 'demo',
      match: makeMatch(2),
      recentBalls: [makeBall(2)],
      lastContiguousSeq: 2,
      savedAtMs: 2000,
    });
    await vi.advanceTimersByTimeAsync(0); // call 4 (fail -> 500ms)
    await ep2Call1;
    expect(calls).toBe(4);
    const ep2Call2 = tracker.waitNext();
    await vi.advanceTimersByTimeAsync(500); // call 5 (fail -> 1000ms)
    await ep2Call2;
    expect(calls).toBe(5);
    const ep2Call3 = tracker.waitNext();
    await vi.advanceTimersByTimeAsync(1000); // call 6 (fail -> 2000ms)
    await ep2Call3;
    expect(calls).toBe(6);
    mode = 'ok';
    const ep2Call4 = tracker.waitNext();
    await vi.advanceTimersByTimeAsync(2000); // call 7 (succeed on retry 3!)
    await ep2Call4;
    expect(calls).toBe(7);
    expect(queue.getLastPersistedKey()).toBe('demo:1:2');
    queue.dispose();
  });

  it('R9. stale-write protection prevents delayed/older snapshots overwriting newer snapshots', async () => {
    const backing = new FakeIDBFactory();
    const storage = createScorecardStorage({ indexedDB: backing });

    const okNew = await storage.saveScorecard({
      matchId: 'demo',
      match: makeMatch(10),
      recentBalls: [makeBall(10)],
      lastContiguousSeq: 10,
      savedAtMs: 10000,
    });
    expect(okNew.ok).toBe(true);

    // Delayed older snapshot must still be rejected as stale.
    const staleOld = await storage.saveScorecard({
      matchId: 'demo',
      match: makeMatch(8),
      recentBalls: [makeBall(8)],
      lastContiguousSeq: 8,
      savedAtMs: 9000,
    });
    expect(staleOld).toEqual({ ok: false, reason: 'stale' });

    // Identical already-persisted snapshot without authoritativeReplace is stale.
    const staleDup = await storage.saveScorecard({
      matchId: 'demo',
      match: makeMatch(10),
      recentBalls: [makeBall(10)],
      lastContiguousSeq: 10,
      savedAtMs: 10000,
    });
    expect(staleDup).toEqual({ ok: false, reason: 'stale' });

    // Authoritative replacement (e.g. server DB reset) still works cleanly.
    const authReplace = await storage.saveScorecard({
      matchId: 'demo',
      match: makeMatch(2),
      recentBalls: [makeBall(2)],
      lastContiguousSeq: 2,
      savedAtMs: 12000,
      authoritativeReplace: true,
    });
    expect(authReplace.ok).toBe(true);

    const loaded = await storage.loadScorecard('demo');
    expect(loaded.status).toBe('ok');
    if (loaded.status === 'ok') {
      expect(loaded.snapshot.lastContiguousSeq).toBe(2);
    }
  });
});
