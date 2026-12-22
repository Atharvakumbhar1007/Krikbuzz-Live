import { describe, expect, it } from 'vitest';
import type {
  BallEventDto,
  CommentaryEntryDto,
  LeaderboardEntryDto,
  MatchSummaryDto,
} from '../../shared/contracts.js';
import {
  extractCommentaryMeta,
  mergeCommentaryMeta,
} from '../../client/src/features/commentary/commentaryStore.js';
import {
  computeChasingMetrics,
  filterDeliveries,
  getGranularDeliveryTone,
  resolveCommentaryBadge,
  splitLeaderboardPodium,
} from '../../client/src/features/match/matchViewHelpers.js';
import {
  computeTeamShortCode,
  getTeamIdentity,
} from '../../client/src/features/match/teamIdentity.js';

function makeBall(overrides: Partial<BallEventDto> = {}): BallEventDto {
  return {
    type: 'ball',
    matchId: 'demo',
    seq: 1,
    cycle: 1,
    innings: 1,
    over: 1,
    kind: 'dot',
    batRuns: 0,
    extras: 0,
    isLegal: true,
    isWicket: false,
    freeHit: false,
    strikerId: 'p1',
    striker: 'Kabir Menon',
    nonStrikerId: 'p2',
    nonStriker: 'Aarav Rao',
    bowlerId: 'p3',
    bowler: 'Omkar Sawant',
    dismissedId: null,
    dismissed: null,
    score: {
      runs: 0,
      wickets: 0,
      legalBalls: 1,
      overs: '0.1',
      runRate: 0,
    },
    occurredAt: '2026-12-22T06:00:00.000Z',
    commentary: null,
    ...overrides,
  };
}

function makeMatch(overrides: Partial<MatchSummaryDto> = {}): MatchSummaryDto {
  return {
    id: 'demo',
    title: 'Deccan Comets vs Coastal Strikers',
    cycle: 1,
    innings: 1,
    lastSeq: 10,
    homeTeam: 'Deccan Comets',
    awayTeam: 'Coastal Strikers',
    battingTeam: 'Deccan Comets',
    bowlingTeam: 'Coastal Strikers',
    target: null,
    score: {
      runs: 48,
      wickets: 1,
      legalBalls: 30,
      overs: '5.0',
      runRate: 9.6,
    },
    freeHit: false,
    striker: { id: 'p1', name: 'Kabir Menon' },
    nonStriker: { id: 'p2', name: 'Aarav Rao' },
    bowler: { id: 'p3', name: 'Omkar Sawant' },
    inningsComplete: false,
    matchComplete: false,
    lastResult: null,
    nextPredictable: { cycle: 1, innings: 1, over: 6 },
    nextBallAt: null,
    updatedAt: '2026-12-22T06:00:00.000Z',
    ...overrides,
  };
}

describe('Phase 10 UI helpers', () => {
  it('resolves known team identities and deterministic fallbacks', () => {
    const deccan = getTeamIdentity('Deccan Comets');
    const coastal = getTeamIdentity('Coastal Strikers');
    const customA = getTeamIdentity('Royal Bengal');
    const customB = getTeamIdentity('Royal Bengal');
    const single = computeTeamShortCode('Mumbai');

    expect(deccan.shortCode).toBe('DC');
    expect(deccan.motif).toBe('comet');
    expect(coastal.shortCode).toBe('CS');
    expect(coastal.motif).toBe('wave');
    expect(customA.shortCode).toBe('RB');
    expect(customA.motif).toBe('crest');
    expect(customA.accent).toBe(customB.accent);
    expect(single).toBe('MU');
  });

  it('computes chasing target, remaining balls, and required run rate only in active 2nd innings', () => {
    expect(computeChasingMetrics(makeMatch({ innings: 1, target: null }))).toBeNull();

    const chasing = computeChasingMetrics(
      makeMatch({
        innings: 2,
        target: 181,
        score: { runs: 121, wickets: 3, legalBalls: 84, overs: '14.0', runRate: 8.64 },
      }),
    );
    expect(chasing).toEqual({
      target: 181,
      runsNeeded: 60,
      ballsRemaining: 36,
      requiredRunRate: '10.00',
    });

    const completedChase = computeChasingMetrics(
      makeMatch({
        innings: 2,
        target: 181,
        matchComplete: true,
        inningsComplete: true,
        score: { runs: 182, wickets: 4, legalBalls: 118, overs: '19.4', runRate: 9.25 },
      }),
    );
    expect(completedChase).toEqual({
      target: 181,
      runsNeeded: 0,
      ballsRemaining: 2,
      requiredRunRate: null,
    });
  });

  it('classifies granular delivery tones and filters loaded deliveries accurately', () => {
    const dot = makeBall({ seq: 1, kind: 'dot' });
    const two = makeBall({ seq: 2, kind: '2', batRuns: 2 });
    const four = makeBall({ seq: 3, kind: '4', batRuns: 4 });
    const six = makeBall({ seq: 4, kind: '6', batRuns: 6 });
    const wicket = makeBall({ seq: 5, kind: 'bowled', isWicket: true, dismissed: 'Kabir Menon' });
    const wide = makeBall({ seq: 6, kind: 'wide', extras: 1, isLegal: false });
    const noBall = makeBall({ seq: 7, kind: 'no_ball', extras: 1, isLegal: false, freeHit: true });

    expect(getGranularDeliveryTone(dot)).toBe('dot');
    expect(getGranularDeliveryTone(two)).toBe('run');
    expect(getGranularDeliveryTone(four)).toBe('four');
    expect(getGranularDeliveryTone(six)).toBe('six');
    expect(getGranularDeliveryTone(wicket)).toBe('wicket');
    expect(getGranularDeliveryTone(wide)).toBe('extra');
    expect(getGranularDeliveryTone(noBall)).toBe('extra');

    const stream = [dot, two, four, six, wicket, wide, noBall];
    expect(filterDeliveries(stream, 'all')).toHaveLength(7);
    expect(filterDeliveries(stream, 'boundaries').map((b) => b.seq)).toEqual([3, 4]);
    expect(filterDeliveries(stream, 'wickets').map((b) => b.seq)).toEqual([5]);
  });

  it('splits leaderboard podium cleanly for 0, 1, 2, and 3+ users', () => {
    const mkEntry = (rank: number, id: string, pts: number): LeaderboardEntryDto => ({
      rank,
      userId: id,
      name: `Player ${rank}`,
      points: pts,
    });

    expect(splitLeaderboardPodium([])).toEqual({ podium: [], rest: [] });
    expect(splitLeaderboardPodium([mkEntry(1, 'u1', 10)])).toEqual({
      podium: [],
      rest: [mkEntry(1, 'u1', 10)],
    });
    expect(splitLeaderboardPodium([mkEntry(1, 'u1', 10), mkEntry(2, 'u2', 3)])).toEqual({
      podium: [],
      rest: [mkEntry(1, 'u1', 10), mkEntry(2, 'u2', 3)],
    });

    const fourPlayers = [
      mkEntry(1, 'u1', 23),
      mkEntry(2, 'u2', 13),
      mkEntry(3, 'u3', 10),
      mkEntry(4, 'u4', 3),
    ];
    expect(splitLeaderboardPodium(fourPlayers)).toEqual({
      podium: fourPlayers.slice(0, 3),
      rest: fourPlayers.slice(3),
    });
  });

  it('preserves commentary provenance and bounds commentary meta cache', () => {
    expect(resolveCommentaryBadge({ provenance: 'fresh', provider: 'groq' })).toEqual({
      label: 'AI',
      isAiFresh: true,
    });
    expect(resolveCommentaryBadge({ provenance: 'cache_reused', provider: 'groq' })).toEqual({
      label: 'Cached commentary',
      isAiFresh: false,
    });
    expect(resolveCommentaryBadge({ provenance: 'fresh', provider: 'fallback' })).toEqual({
      label: 'Match note',
      isAiFresh: false,
    });
    expect(resolveCommentaryBadge(undefined)).toEqual({
      label: 'Commentary',
      isAiFresh: false,
    });

    const entries: CommentaryEntryDto[] = [
      {
        ballSeq: 1,
        status: 'completed',
        line: 'Clean strike.',
        provenance: 'fresh',
        provider: 'groq',
        model: 'llama-3.1-8b-instant',
        updatedAt: '2026-12-22T06:00:00.000Z',
      },
      {
        ballSeq: 2,
        status: 'pending',
        line: null,
        provenance: null,
        provider: null,
        model: null,
        updatedAt: '2026-12-22T06:00:01.000Z',
      },
    ];
    const extracted = extractCommentaryMeta(entries);
    expect(extracted).toEqual([{ ballSeq: 1, provenance: 'fresh', provider: 'groq' }]);
    const merged = mergeCommentaryMeta({}, extracted, 2);
    expect(merged[1]).toEqual({ provenance: 'fresh', provider: 'groq' });
  });
});
