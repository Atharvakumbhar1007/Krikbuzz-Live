import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  applyIncomingBall,
  applySnapshotRefresh,
  bootstrapFromSnapshot,
  createInitialMatchFeedState,
  describeBallFactual,
  selectCurrentOverEntries,
} from '../../client/src/features/match/matchStore.js';
import {
  writeWithBackpressure,
  type WritableBackpressureTarget,
} from '../../server/matches/routes.js';
import { isAllowedWsOrigin, parseWsUpgradeQuery } from '../../server/realtime/protocol.js';
import type { BallEventDto, MatchSummaryDto } from '../../shared/contracts.js';

function makeBall(seq: number, overrides: Partial<BallEventDto> = {}): BallEventDto {
  return {
    type: 'ball',
    matchId: 'demo',
    seq,
    cycle: 1,
    innings: 1,
    over: 1,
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
      legalBalls: seq,
      overs: `0.${seq % 6}`,
      runRate: 6,
    },
    occurredAt: new Date(Date.UTC(2026, 11, 21, 10, 0, seq)).toISOString(),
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
      overs: `0.${lastSeq % 6}`,
      runRate: lastSeq > 0 ? 6 : 0,
    },
    freeHit: false,
    striker: { id: 'dc-02', name: 'Kabir Menon' },
    nonStriker: { id: 'dc-01', name: 'Aarav Rao' },
    bowler: { id: 'cs-07', name: 'Omkar Sawant' },
    inningsComplete: false,
    matchComplete: false,
    lastResult: null,
    nextPredictable: { cycle: 1, innings: 1, over: 2 },
    nextBallAt: new Date(Date.UTC(2026, 11, 21, 10, 0, lastSeq + 3)).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 11, 21, 10, 0, lastSeq)).toISOString(),
    ...overrides,
  };
}

describe('WebSocket protocol validation', () => {
  it('parses valid matchId and since cursor and defaults omitted since to 0', () => {
    expect(parseWsUpgradeQuery('/ws?matchId=demo')).toEqual({
      ok: true,
      matchId: 'demo',
      since: 0,
    });
    expect(parseWsUpgradeQuery('/ws?matchId=demo&since=42')).toEqual({
      ok: true,
      matchId: 'demo',
      since: 42,
    });
  });

  it('rejects missing/repeated/invalid matchId, bad cursors, and URL tokens', () => {
    for (const bad of [
      '/ws',
      '/ws?since=0',
      '/ws?matchId=demo&matchId=other',
      '/ws?matchId=../bad',
      '/ws?matchId=demo&since=-1',
      '/ws?matchId=demo&since=1.5',
      '/ws?matchId=demo&since=1&since=2',
      '/ws?matchId=demo&since=9007199254740992',
      '/ws?matchId=demo&token=secret',
      '/ws?matchId=demo&jwt=secret',
      '/ws?matchId=demo&auth=secret',
      '/ws?matchId=demo&access_token=secret',
    ]) {
      expect(parseWsUpgradeQuery(bad).ok).toBe(false);
    }
  });

  it('validates Origin header while allowing originless clients', () => {
    expect(
      isAllowedWsOrigin({
        originHeader: undefined,
        hostHeader: 'example.com',
        allowedOrigins: [],
        isProduction: true,
      }),
    ).toBe(true);

    expect(
      isAllowedWsOrigin({
        originHeader: 'https://app.example.com',
        hostHeader: 'api.example.com',
        allowedOrigins: ['https://app.example.com'],
        isProduction: true,
      }),
    ).toBe(true);

    expect(
      isAllowedWsOrigin({
        originHeader: 'https://evil.example.net',
        hostHeader: 'app.example.com',
        allowedOrigins: ['https://app.example.com'],
        isProduction: true,
      }),
    ).toBe(false);

    expect(
      isAllowedWsOrigin({
        originHeader: 'http://127.0.0.1:5173',
        hostHeader: '127.0.0.1:3000',
        allowedOrigins: [],
        isProduction: false,
      }),
    ).toBe(true);

    expect(
      isAllowedWsOrigin({
        originHeader: 'null',
        hostHeader: '127.0.0.1:3000',
        allowedOrigins: [],
        isProduction: false,
      }),
    ).toBe(false);
  });
});

describe('HTTP backpressure listener cleanup', () => {
  it('removes losing drain and close listeners across repeated backpressure waits', async () => {
    class FakeWritable extends EventEmitter implements WritableBackpressureTarget {
      public destroyed = false;
      public write(): boolean {
        return false;
      }
    }

    const fake = new FakeWritable();
    for (let i = 0; i < 50; i += 1) {
      const waitPromise = writeWithBackpressure(fake, `chunk-${i}`, () => false);
      fake.emit('drain');
      const ok = await waitPromise;
      expect(ok).toBe(true);
      expect(fake.listenerCount('drain')).toBe(0);
      expect(fake.listenerCount('close')).toBe(0);
    }

    const closePromise = writeWithBackpressure(fake, 'last', () => true);
    expect(await closePromise).toBe(false);

    const raceClose = writeWithBackpressure(fake, 'race', () => false);
    fake.destroyed = true;
    fake.emit('close');
    expect(await raceClose).toBe(false);
    expect(fake.listenerCount('drain')).toBe(0);
    expect(fake.listenerCount('close')).toBe(0);
  });
});

describe('Match centre pure client store', () => {
  it('bootstraps without double counting, ignores duplicates, detects gaps, and rejects stale snapshots', () => {
    const initial = createInitialMatchFeedState('demo');
    const boot = bootstrapFromSnapshot(initial, makeMatch(3), [
      makeBall(1),
      makeBall(2),
      makeBall(3),
    ]);
    expect(boot.lastContiguousSeq).toBe(3);
    expect(boot.displayScore?.runs).toBe(3);
    expect(boot.entries).toHaveLength(3);

    // Duplicate ignored.
    const dup = applyIncomingBall(boot, makeBall(3), { isReplayed: false, nowMs: 1000 });
    expect(dup.action).toBe('duplicate');

    // Gap triggers immediate reconnect from last contiguous seq.
    const gap = applyIncomingBall(boot, makeBall(5), { isReplayed: false, nowMs: 1000 });
    expect(gap.action).toBe('gap');
    if (gap.action === 'gap') {
      expect(gap.resumeFromSeq).toBe(3);
    }

    // Contiguous live wicket advances score and animates.
    const liveWicket = applyIncomingBall(
      boot,
      makeBall(4, {
        kind: 'bowled',
        batRuns: 0,
        isWicket: true,
        dismissedId: 'dc-01',
        dismissed: 'Aarav Rao',
        score: { runs: 3, wickets: 1, legalBalls: 4, overs: '0.4', runRate: 4.5 },
      }),
      { isReplayed: false, nowMs: 2000 },
    );
    expect(liveWicket.action).toBe('applied');
    expect(liveWicket.state.lastContiguousSeq).toBe(4);
    expect(liveWicket.state.entries[3]?.animateLive).toBe(true);
    expect(liveWicket.state.announcement).toContain('Wicket');

    // Replayed wicket must NOT animate as new.
    const replayedWicket = applyIncomingBall(
      boot,
      makeBall(4, {
        kind: 'bowled',
        batRuns: 0,
        isWicket: true,
        dismissedId: 'dc-01',
        dismissed: 'Aarav Rao',
        score: { runs: 3, wickets: 1, legalBalls: 4, overs: '0.4', runRate: 4.5 },
      }),
      { isReplayed: true, nowMs: 2000 },
    );
    expect(replayedWicket.state.entries[3]?.isReplayed).toBe(true);
    expect(replayedWicket.state.entries[3]?.animateLive).toBe(false);

    // Stale snapshot (seq 2 < current 4) is rejected without regressing score or batters.
    const staleRefresh = applySnapshotRefresh(
      liveWicket.state,
      makeMatch(2, { striker: { id: 'dc-01', name: 'Old Striker' } }),
    );
    expect(staleRefresh.match?.lastSeq).toBe(3);
    expect(staleRefresh.displayScore?.runs).toBe(3);
    expect(staleRefresh.displayScore?.wickets).toBe(1);

    // Pre-delivery striker wording is factual on wicket description.
    const wicketEntry = liveWicket.state.entries[3];
    expect(wicketEntry).toBeDefined();
    if (wicketEntry) {
      const wicketDesc = describeBallFactual(wicketEntry.ball);
      expect(wicketDesc.meta).toContain('Pre-delivery striker');
    }
  });

  it('retains illegal extra deliveries in the current over strip', () => {
    const boot = bootstrapFromSnapshot(createInitialMatchFeedState('demo'), makeMatch(3), [
      makeBall(1, { kind: 'wide', batRuns: 0, extras: 1, isLegal: false, score: { runs: 1, wickets: 0, legalBalls: 0, overs: '0.0', runRate: 0 } }),
      makeBall(2, { kind: 'dot', batRuns: 0, extras: 0, isLegal: true, score: { runs: 1, wickets: 0, legalBalls: 1, overs: '0.1', runRate: 6 } }),
      makeBall(3, { kind: 'no_ball', batRuns: 0, extras: 1, isLegal: false, score: { runs: 2, wickets: 0, legalBalls: 1, overs: '0.1', runRate: 12 } }),
    ]);

    const over = selectCurrentOverEntries(boot.entries, boot.match, boot.displayScore);
    expect(over.overNumber).toBe(1);
    expect(over.entries).toHaveLength(3);
    expect(over.emptyLegalSlots).toBe(5);
  });
});
