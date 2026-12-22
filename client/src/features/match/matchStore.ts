import type { BallEventDto, MatchSummaryDto } from '../../../../shared/contracts.js';
import type { ScoreDto } from '../../../../shared/cricket.js';
import {
  MAX_OFFLINE_RECENT_BALLS,
  type OfflineScorecardInput,
  type OfflineScorecardSnapshot,
} from '../offline/offlineTypes.js';

export const RECENT_DISPLAY_WINDOW = 36;
export const MAX_RETAINED_BALLS = 120;

export type MatchConnectionStatus =
  | 'loading'
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'stale'
  | 'offline'
  | 'unavailable';

export interface CaughtUpNotice {
  count: number;
  wickets: number;
  fromSeq: number;
  toSeq: number;
}

export interface SnapshotResyncNotice {
  toSeq: number;
}

export interface FeedBallEntry {
  readonly ball: BallEventDto;
  readonly isReplayed: boolean;
  readonly animateLive: boolean;
}

export interface MatchFeedState {
  readonly matchId: string;
  readonly match: MatchSummaryDto | null;
  readonly pendingAheadSnapshot: MatchSummaryDto | null;
  readonly displayScore: ScoreDto | null;
  readonly entries: readonly FeedBallEntry[];
  readonly lastContiguousSeq: number;
  readonly connectionStatus: MatchConnectionStatus;
  readonly caughtUpNotice: CaughtUpNotice | null;
  readonly resyncedNotice: SnapshotResyncNotice | null;
  readonly announcement: string;
  readonly lastDeliveryAtMs: number | null;
  readonly error: string | null;
  readonly hasBootstrapped: boolean;
  readonly hasAuthoritativeSync: boolean;
  readonly isOfflineSnapshot: boolean;
  readonly lastSavedAtMs: number | null;
  readonly offlineRestoreChecked: boolean;
}

export function createInitialMatchFeedState(matchId = 'demo'): MatchFeedState {
  return {
    matchId,
    match: null,
    pendingAheadSnapshot: null,
    displayScore: null,
    entries: [],
    lastContiguousSeq: 0,
    connectionStatus: 'loading',
    caughtUpNotice: null,
    resyncedNotice: null,
    announcement: 'Loading live match score.',
    lastDeliveryAtMs: null,
    error: null,
    hasBootstrapped: false,
    hasAuthoritativeSync: false,
    isOfflineSnapshot: false,
    lastSavedAtMs: null,
    offlineRestoreChecked: false,
  };
}

function mergeEntries(
  existing: readonly FeedBallEntry[],
  incoming: readonly FeedBallEntry[],
): FeedBallEntry[] {
  if (incoming.length === 0) {
    return existing.length <= MAX_RETAINED_BALLS
      ? [...existing]
      : existing.slice(existing.length - MAX_RETAINED_BALLS);
  }
  const lastExisting = existing[existing.length - 1];
  const firstIncoming = incoming[0];
  if (
    incoming.length === 1 &&
    lastExisting &&
    firstIncoming &&
    firstIncoming.ball.seq > lastExisting.ball.seq
  ) {
    const appended = [...existing, firstIncoming];
    return appended.length <= MAX_RETAINED_BALLS
      ? appended
      : appended.slice(appended.length - MAX_RETAINED_BALLS);
  }

  const bySeq = new Map<number, FeedBallEntry>();
  for (const entry of existing) {
    bySeq.set(entry.ball.seq, entry);
  }
  for (const entry of incoming) {
    if (!bySeq.has(entry.ball.seq)) {
      bySeq.set(entry.ball.seq, entry);
    }
  }
  const sorted = Array.from(bySeq.values()).sort((a, b) => a.ball.seq - b.ball.seq);
  if (sorted.length <= MAX_RETAINED_BALLS) {
    return sorted;
  }
  return sorted.slice(sorted.length - MAX_RETAINED_BALLS);
}

export function bootstrapFromSnapshot(
  state: MatchFeedState,
  match: MatchSummaryDto,
  recentBalls: readonly BallEventDto[],
  nowMs = Date.now(),
): MatchFeedState {
  const displayEntries: FeedBallEntry[] = recentBalls
    .filter((ball) => ball.matchId === state.matchId && ball.seq <= match.lastSeq)
    .map((ball) => ({
      ball,
      isReplayed: false,
      animateLive: false,
    }));

  // Display window is strictly visual; score and cursor come atomically from the REST snapshot.
  const entries = mergeEntries([], displayEntries);
  return {
    ...state,
    match,
    pendingAheadSnapshot: null,
    displayScore: match.score,
    entries,
    lastContiguousSeq: match.lastSeq,
    error: null,
    hasBootstrapped: true,
    hasAuthoritativeSync: true,
    isOfflineSnapshot: false,
    lastSavedAtMs: nowMs,
    offlineRestoreChecked: true,
    caughtUpNotice: null,
    resyncedNotice: null,
    announcement:
      match.lastSeq === 0
        ? `${match.battingTeam} ready to bat. Waiting for first delivery.`
        : `${match.battingTeam} ${match.score.runs} for ${match.score.wickets} after ${match.score.overs} overs.`,
  };
}

export function restoreFromOfflineSnapshot(
  state: MatchFeedState,
  snapshot: OfflineScorecardSnapshot,
): MatchFeedState {
  if (snapshot.matchId !== state.matchId) {
    return { ...state, offlineRestoreChecked: true };
  }
  // Never allow an asynchronous IndexedDB restore to overwrite newer authoritative live data.
  if (state.hasAuthoritativeSync) {
    return { ...state, offlineRestoreChecked: true };
  }
  if (state.match !== null && state.lastContiguousSeq >= snapshot.lastContiguousSeq) {
    return { ...state, offlineRestoreChecked: true };
  }

  const cachedEntries: FeedBallEntry[] = snapshot.recentBalls
    .filter((ball) => ball.matchId === state.matchId && ball.seq <= snapshot.lastContiguousSeq)
    .map((ball) => ({
      ball,
      isReplayed: false,
      animateLive: false,
    }));

  return {
    ...state,
    match: snapshot.match,
    pendingAheadSnapshot: null,
    displayScore: snapshot.match.score,
    entries: mergeEntries([], cachedEntries),
    lastContiguousSeq: snapshot.lastContiguousSeq,
    isOfflineSnapshot: true,
    lastSavedAtMs: snapshot.savedAtMs,
    offlineRestoreChecked: true,
    error: null,
    announcement: `Offline. Showing last saved score: ${snapshot.match.battingTeam} ${snapshot.match.score.runs} for ${snapshot.match.score.wickets} after ${snapshot.match.score.overs} overs.`,
  };
}

export type IncomingBallResult =
  | { action: 'duplicate' | 'ignored'; state: MatchFeedState }
  | { action: 'gap'; state: MatchFeedState; resumeFromSeq: number }
  | { action: 'applied'; state: MatchFeedState; shouldRefreshSnapshot: boolean };

function buildLiveAnnouncement(ball: BallEventDto): string | null {
  if (ball.isWicket) {
    return `Wicket. ${ball.dismissed ?? ball.striker} bowled by ${ball.bowler}. Score ${ball.score.runs} for ${ball.score.wickets} after ${ball.score.overs} overs.`;
  }
  if (ball.kind === '4' || ball.kind === '6') {
    const label = ball.kind === '6' ? 'Six' : 'Four';
    return `${label} runs. Score ${ball.score.runs} for ${ball.score.wickets}.`;
  }
  if (ball.isLegal && ball.score.legalBalls > 0 && ball.score.legalBalls % 6 === 0) {
    return `End of over ${ball.over}. Score ${ball.score.runs} for ${ball.score.wickets} after ${ball.score.overs} overs.`;
  }
  if (ball.score.wickets === 10 || ball.score.legalBalls === 120) {
    return `Innings complete. ${ball.score.runs} for ${ball.score.wickets} after ${ball.score.overs} overs.`;
  }
  return null;
}

export function applyIncomingBall(
  state: MatchFeedState,
  ball: BallEventDto,
  options: { isReplayed: boolean; nowMs: number },
): IncomingBallResult {
  if (ball.matchId !== state.matchId) {
    return { action: 'ignored', state };
  }
  if (ball.seq <= state.lastContiguousSeq) {
    return { action: 'duplicate', state };
  }
  if (ball.seq > state.lastContiguousSeq + 1) {
    return {
      action: 'gap',
      state,
      resumeFromSeq: state.lastContiguousSeq,
    };
  }

  const nextEntries = mergeEntries(state.entries, [
    {
      ball,
      isReplayed: options.isReplayed,
      animateLive: !options.isReplayed,
    },
  ]);

  const liveAnnouncement = options.isReplayed ? null : buildLiveAnnouncement(ball);
  const nextStatus: MatchConnectionStatus =
    state.connectionStatus === 'stale' ? 'live' : state.connectionStatus;

  // Promote a deferred ahead snapshot only once contiguous replay reaches its exact cursor.
  const pending = state.pendingAheadSnapshot;
  let nextMatch = state.match;
  let nextPending = pending;
  let shouldRefreshSnapshot = true;

  if (pending !== null) {
    if (pending.lastSeq === ball.seq) {
      nextMatch = pending;
      nextPending = null;
      shouldRefreshSnapshot = false;
    } else if (pending.lastSeq < ball.seq) {
      nextPending = null;
    }
  }

  return {
    action: 'applied',
    shouldRefreshSnapshot,
    state: {
      ...state,
      match: nextMatch,
      pendingAheadSnapshot: nextPending,
      entries: nextEntries,
      displayScore: ball.score,
      lastContiguousSeq: ball.seq,
      lastDeliveryAtMs: options.nowMs,
      lastSavedAtMs: options.nowMs,
      hasAuthoritativeSync: true,
      hasBootstrapped: true,
      isOfflineSnapshot: false,
      connectionStatus: nextStatus,
      announcement: liveAnnouncement ?? state.announcement,
    },
  };
}

export function applySnapshotRefresh(
  state: MatchFeedState,
  freshMatch: MatchSummaryDto,
  nowMs = Date.now(),
): MatchFeedState {
  if (freshMatch.id !== state.matchId) {
    return state;
  }
  // Never let a slow stale snapshot regress the live scoreboard or active batters.
  if (freshMatch.lastSeq < state.lastContiguousSeq) {
    return state;
  }
  // Defer ahead snapshots until contiguous replay reaches their cursor so older
  // replayed balls cannot regress an already-advanced displayScore.
  if (freshMatch.lastSeq > state.lastContiguousSeq) {
    const existingPending = state.pendingAheadSnapshot;
    if (existingPending && existingPending.lastSeq > freshMatch.lastSeq) {
      return state;
    }
    return {
      ...state,
      pendingAheadSnapshot: freshMatch,
    };
  }
  return {
    ...state,
    match: freshMatch,
    pendingAheadSnapshot:
      state.pendingAheadSnapshot && state.pendingAheadSnapshot.lastSeq <= freshMatch.lastSeq
        ? null
        : state.pendingAheadSnapshot,
    displayScore: state.displayScore ?? freshMatch.score,
    hasAuthoritativeSync: true,
    hasBootstrapped: true,
    isOfflineSnapshot: false,
    lastSavedAtMs: nowMs,
    error: null,
  };
}

export function extractPersistableScorecard(
  state: MatchFeedState,
  authoritativeReplace = false,
): OfflineScorecardInput | null {
  if (
    !state.hasAuthoritativeSync ||
    state.isOfflineSnapshot ||
    state.match === null ||
    state.displayScore === null ||
    state.lastSavedAtMs === null
  ) {
    return null;
  }
  // Only persist coherent snapshots where match metadata and contiguous ball cursor match.
  if (state.match.id !== state.matchId || state.match.lastSeq !== state.lastContiguousSeq) {
    return null;
  }
  const boundedBalls = state.entries
    .slice(-MAX_OFFLINE_RECENT_BALLS)
    .map((entry) => entry.ball)
    .filter((ball) => ball.matchId === state.matchId && ball.seq <= state.lastContiguousSeq);

  return {
    matchId: state.matchId,
    match: state.match,
    recentBalls: boundedBalls,
    lastContiguousSeq: state.lastContiguousSeq,
    savedAtMs: state.lastSavedAtMs,
    authoritativeReplace,
  };
}

export function buildCaughtUpAnnouncement(
  notice: CaughtUpNotice,
  score: ScoreDto | null,
): string {
  const ballWord = notice.count === 1 ? 'ball' : 'balls';
  const wicketPart =
    notice.wickets > 0
      ? `, including ${notice.wickets} ${notice.wickets === 1 ? 'wicket' : 'wickets'}`
      : '';
  const scorePart = score
    ? ` Score ${score.runs} for ${score.wickets} after ${score.overs} overs.`
    : '';
  return `Caught up on ${notice.count} ${ballWord}${wicketPart}.${scorePart}`;
}

export interface FactualBallDescription {
  readonly badge: string;
  readonly tone: 'dot' | 'run' | 'boundary' | 'wicket' | 'extra';
  readonly headline: string;
  readonly meta: string;
  readonly legalLabel: string;
}

export function describeBallFactual(ball: BallEventDto): FactualBallDescription {
  const legalInOver = ball.isLegal
    ? `${ball.over - 1}.${ball.score.legalBalls % 6 === 0 ? 6 : ball.score.legalBalls % 6}`
    : `${ball.over - 1}.${ball.score.legalBalls % 6}*`;

  switch (ball.kind) {
    case 'dot':
      return {
        badge: '•',
        tone: 'dot',
        headline: 'Dot ball',
        meta: `Batter: ${ball.striker} · Bowler: ${ball.bowler}`,
        legalLabel: legalInOver,
      };
    case '1':
      return {
        badge: '1',
        tone: 'run',
        headline: '1 run',
        meta: `Batter: ${ball.striker} · Bowler: ${ball.bowler}`,
        legalLabel: legalInOver,
      };
    case '2':
      return {
        badge: '2',
        tone: 'run',
        headline: '2 runs',
        meta: `Batter: ${ball.striker} · Bowler: ${ball.bowler}`,
        legalLabel: legalInOver,
      };
    case '3':
      return {
        badge: '3',
        tone: 'run',
        headline: '3 runs',
        meta: `Batter: ${ball.striker} · Bowler: ${ball.bowler}`,
        legalLabel: legalInOver,
      };
    case '4':
      return {
        badge: '4',
        tone: 'boundary',
        headline: 'Four runs',
        meta: `Batter: ${ball.striker} · Bowler: ${ball.bowler}`,
        legalLabel: legalInOver,
      };
    case '6':
      return {
        badge: '6',
        tone: 'boundary',
        headline: 'Six runs',
        meta: `Batter: ${ball.striker} · Bowler: ${ball.bowler}`,
        legalLabel: legalInOver,
      };
    case 'bowled':
      return {
        badge: 'W',
        tone: 'wicket',
        headline: `Wicket — ${ball.dismissed ?? ball.striker} bowled`,
        meta: `Bowler: ${ball.bowler} · Pre-delivery striker: ${ball.striker}`,
        legalLabel: legalInOver,
      };
    case 'wide':
      return {
        badge: 'Wd',
        tone: 'extra',
        headline: 'Wide (+1 extra)',
        meta: `Bowler: ${ball.bowler} · Illegal delivery${ball.freeHit ? ' · Free hit stays' : ''}`,
        legalLabel: legalInOver,
      };
    case 'no_ball':
      return {
        badge: 'NB',
        tone: 'extra',
        headline: 'No-ball (+1 extra) · Free hit next',
        meta: `Bowler: ${ball.bowler} · Illegal delivery`,
        legalLabel: legalInOver,
      };
  }
}

export function selectCurrentOverEntries(
  entries: readonly FeedBallEntry[],
  match: MatchSummaryDto | null,
  displayScore: ScoreDto | null,
): { overNumber: number; entries: FeedBallEntry[]; emptyLegalSlots: number } {
  if (!match || !displayScore || entries.length === 0) {
    return { overNumber: 1, entries: [], emptyLegalSlots: 6 };
  }

  const latest = entries[entries.length - 1]?.ball;
  if (!latest) {
    return { overNumber: 1, entries: [], emptyLegalSlots: 6 };
  }

  // Show the over of the most recently committed delivery (keeps completed over visible until next ball starts).
  const targetCycle = latest.cycle;
  const targetInnings = latest.innings;
  const overNumber = latest.over;

  const overEntries = entries.filter(
    (entry) =>
      entry.ball.cycle === targetCycle &&
      entry.ball.innings === targetInnings &&
      entry.ball.over === overNumber,
  );
  const legalCount = overEntries.filter((entry) => entry.ball.isLegal).length;
  return {
    overNumber,
    entries: overEntries,
    emptyLegalSlots: Math.max(0, 6 - legalCount),
  };
}
