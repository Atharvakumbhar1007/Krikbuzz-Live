import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ballEventSchema,
  ballsResponseSchema,
  chatEventSchema,
  commentaryEventSchema,
  leaderboardEventSchema,
  matchesResponseSchema,
  matchSummaryEventSchema,
  type ChatMessageDto,
  type CommentaryEventDto,
  type LeaderboardEventDto,
  type MatchSummaryDto,
} from '../../../../shared/contracts';
import {
  createScorecardPersistenceQueue,
  createScorecardStorage,
  type ScorecardPersistenceQueue,
  type ScorecardStorage,
} from '../offline/scorecardStorage';
import {
  applyIncomingBall,
  applySnapshotRefresh,
  bootstrapFromSnapshot,
  buildCaughtUpAnnouncement,
  createInitialMatchFeedState,
  extractPersistableScorecard,
  RECENT_DISPLAY_WINDOW,
  restoreFromOfflineSnapshot,
  type CaughtUpNotice,
  type MatchFeedState,
} from './matchStore';

const STALE_AFTER_MS = 10000;
const BASE_RETRY_MS = 500;
const MAX_RETRY_MS = 10000;
const REPLAY_SETTLE_MS = 350;
const SNAPSHOT_FALLBACK_MS = 1500;
const FETCH_TIMEOUT_MS = 6000;
const SYNC_STALL_MS = 8000;
const SYNC_WATCHDOG_POLL_MS = 2000;

export interface UseMatchFeedOptions {
  onLeaderboardEvent?: (event: LeaderboardEventDto) => void;
  onChatEvent?: (message: ChatMessageDto) => void;
  onCommentaryEvent?: (event: CommentaryEventDto) => void;
  onReconnected?: () => void;
  storage?: ScorecardStorage;
}

function computeBackoffMs(attempt: number): number {
  const exponential = Math.min(MAX_RETRY_MS, BASE_RETRY_MS * 2 ** Math.min(attempt, 6));
  const jitter = 0.8 + Math.random() * 0.4;
  return Math.round(exponential * jitter);
}

function buildWsUrl(matchId: string, since: number): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
}

function isLikelyNetworkFailure(error: unknown): boolean {
  if (!navigator.onLine) {
    return true;
  }
  if (error instanceof TypeError) {
    return true;
  }
  if (error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }
  return false;
}

const defaultScorecardStorage = createScorecardStorage();

export function useMatchFeed(matchId = 'demo', options: UseMatchFeedOptions = {}) {
  const [state, setState] = useState<MatchFeedState>(() => createInitialMatchFeedState(matchId));
  const [retryToken, setRetryToken] = useState(0);

  const storage = options.storage ?? defaultScorecardStorage;
  const stateRef = useRef(state);

  const onLeaderboardEventRef = useRef(options.onLeaderboardEvent);
  useEffect(() => {
    onLeaderboardEventRef.current = options.onLeaderboardEvent;
  }, [options.onLeaderboardEvent]);

  const onChatEventRef = useRef(options.onChatEvent);
  useEffect(() => {
    onChatEventRef.current = options.onChatEvent;
  }, [options.onChatEvent]);

  const onCommentaryEventRef = useRef(options.onCommentaryEvent);
  useEffect(() => {
    onCommentaryEventRef.current = options.onCommentaryEvent;
  }, [options.onCommentaryEvent]);

  const onReconnectedRef = useRef(options.onReconnected);
  useEffect(() => {
    onReconnectedRef.current = options.onReconnected;
  }, [options.onReconnected]);

  const manualRetry = useCallback(() => {
    setRetryToken((prev) => prev + 1);
  }, []);

  const refreshSnapshotRef = useRef<(() => void) | null>(null);
  const refreshMatchSnapshot = useCallback(() => {
    refreshSnapshotRef.current?.();
  }, []);

  // Coordinate asynchronous persistence via a non-starving queue so cancelled React
  // effects or transient write errors never falsely suppress future saves.
  const persistenceQueueRef = useRef<ScorecardPersistenceQueue | null>(null);
  const pendingAuthoritativeReplaceRef = useRef<boolean>(false);

  useEffect(() => {
    const queue = createScorecardPersistenceQueue(storage);
    persistenceQueueRef.current = queue;
    return () => {
      if (persistenceQueueRef.current === queue) {
        persistenceQueueRef.current = null;
      }
      queue.dispose();
    };
  }, [storage]);

  useEffect(() => {
    const queue = persistenceQueueRef.current;
    if (!queue) {
      return;
    }
    const candidate = extractPersistableScorecard(
      state,
      pendingAuthoritativeReplaceRef.current,
    );
    if (!candidate) {
      return;
    }
    if (pendingAuthoritativeReplaceRef.current) {
      pendingAuthoritativeReplaceRef.current = false;
    }
    queue.enqueue(candidate);
  }, [state]);

  useEffect(() => {
    let disposed = false;
    let activeSocket: WebSocket | null = null;
    let activeFetchController: AbortController | null = null;
    let snapshotRefreshController: AbortController | null = null;
    let reconnectTimer: number | null = null;
    let replaySettleTimer: number | null = null;
    let snapshotFallbackTimer: number | null = null;
    let syncWatchdogTimer: number | null = null;
    let reconnectAttempts = 0;
    let hasConnectedOnce = false;
    let reconnectingBatch: CaughtUpNotice | null = null;
    let expectingReplay = false;
    let syncTargetSeq = 0;
    let lastSyncProgressAtMs = Date.now();
    let reconnectNotifiedForCurrentSync = false;
    let snapshotRefreshInFlight = false;
    let snapshotRefreshQueued = false;

    const clearSnapshotFallbackTimer = () => {
      if (snapshotFallbackTimer !== null) {
        window.clearTimeout(snapshotFallbackTimer);
        snapshotFallbackTimer = null;
      }
    };

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const clearReplaySettleTimer = () => {
      if (replaySettleTimer !== null) {
        window.clearTimeout(replaySettleTimer);
        replaySettleTimer = null;
      }
    };

    const clearSyncWatchdog = () => {
      if (syncWatchdogTimer !== null) {
        window.clearInterval(syncWatchdogTimer);
        syncWatchdogTimer = null;
      }
    };

    const closeSocket = () => {
      clearSyncWatchdog();
      if (activeSocket) {
        const sock = activeSocket;
        activeSocket = null;
        sock.onopen = null;
        sock.onmessage = null;
        sock.onclose = null;
        sock.onerror = null;
        if (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING) {
          sock.close(1000, 'Client cleanup');
        }
      }
    };

    const commitState = (updater: (prev: MatchFeedState) => MatchFeedState) => {
      if (disposed) {
        return;
      }
      const next = updater(stateRef.current);
      stateRef.current = next;
      setState(next);
    };

    const restorePromise = storage
      .loadScorecard(matchId)
      .then((loadResult) => {
        if (disposed) {
          return;
        }
        if (loadResult.status === 'ok') {
          commitState((prev) => restoreFromOfflineSnapshot(prev, loadResult.snapshot));
        } else {
          commitState((prev) =>
            prev.offlineRestoreChecked ? prev : { ...prev, offlineRestoreChecked: true },
          );
        }
      })
      .catch(() => {
        if (!disposed) {
          commitState((prev) =>
            prev.offlineRestoreChecked ? prev : { ...prev, offlineRestoreChecked: true },
          );
        }
      });

    const notifyReconnectedOnce = () => {
      if (!reconnectNotifiedForCurrentSync) {
        reconnectNotifiedForCurrentSync = true;
        onReconnectedRef.current?.();
      }
    };

    const flushReplayNotice = () => {
      clearReplaySettleTimer();
      if (disposed) {
        return;
      }
      const notice = reconnectingBatch;
      reconnectingBatch = null;
      expectingReplay = false;
      commitState((prev) => {
        const readyForLive =
          activeSocket !== null &&
          activeSocket.readyState === WebSocket.OPEN &&
          prev.lastContiguousSeq >= syncTargetSeq;
        return {
          ...prev,
          connectionStatus: readyForLive ? 'live' : prev.connectionStatus,
          hasAuthoritativeSync: readyForLive ? true : prev.hasAuthoritativeSync,
          isOfflineSnapshot: readyForLive ? false : prev.isOfflineSnapshot,
          caughtUpNotice: notice ?? prev.caughtUpNotice,
          resyncedNotice: notice ? null : prev.resyncedNotice,
          announcement: notice
            ? buildCaughtUpAnnouncement(notice, prev.displayScore)
            : prev.announcement,
        };
      });
    };

    const fetchWithTimeout = async (
      url: string,
      parentSignal: AbortSignal,
    ): Promise<Response> => {
      const timeoutController = new AbortController();
      const onParentAbort = () => timeoutController.abort();
      if (parentSignal.aborted) {
        timeoutController.abort();
      } else {
        parentSignal.addEventListener('abort', onParentAbort, { once: true });
      }
      const timer = window.setTimeout(() => timeoutController.abort(), FETCH_TIMEOUT_MS);
      try {
        return await fetch(url, {
          method: 'GET',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal: timeoutController.signal,
        });
      } finally {
        window.clearTimeout(timer);
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    };

    const fetchDemoMatch = async (signal: AbortSignal): Promise<MatchSummaryDto | null> => {
      const res = await fetchWithTimeout('/api/matches', signal);
      if (!res.ok) {
        throw new Error(`Match snapshot returned HTTP ${res.status}`);
      }
      const parsed = matchesResponseSchema.parse(await res.json());
      return parsed.matches.find((m) => m.id === matchId) ?? null;
    };

    const refreshSnapshot = async () => {
      clearSnapshotFallbackTimer();
      if (disposed) {
        return;
      }
      if (snapshotRefreshInFlight) {
        snapshotRefreshQueued = true;
        return;
      }
      snapshotRefreshInFlight = true;
      snapshotRefreshController?.abort();
      const controller = new AbortController();
      snapshotRefreshController = controller;

      try {
        const fresh = await fetchDemoMatch(controller.signal);
        if (disposed || !fresh) {
          return;
        }
        commitState((prev) => applySnapshotRefresh(prev, fresh));
      } catch {
        // Ignore transient snapshot refresh failures; next ball or reconnect refreshes state.
      } finally {
        if (snapshotRefreshController === controller) {
          snapshotRefreshController = null;
        }
        snapshotRefreshInFlight = false;
        if (snapshotRefreshQueued && !disposed) {
          snapshotRefreshQueued = false;
          void refreshSnapshot();
        }
      }
    };

    refreshSnapshotRef.current = () => {
      void refreshSnapshot();
    };

    const scheduleSnapshotFallback = () => {
      if (snapshotFallbackTimer !== null || disposed) {
        return;
      }
      snapshotFallbackTimer = window.setTimeout(() => {
        snapshotFallbackTimer = null;
        if (disposed) {
          return;
        }
        const current = stateRef.current;
        if (current.match && current.match.lastSeq < current.lastContiguousSeq) {
          void refreshSnapshot();
        }
      }, SNAPSHOT_FALLBACK_MS);
    };

    const scheduleReconnect = (fromBootstrap: boolean, likelyOffline: boolean) => {
      if (disposed || reconnectTimer !== null) {
        return;
      }
      if (!navigator.onLine) {
        commitState((prev) => ({
          ...prev,
          connectionStatus: 'offline',
          error: null,
          announcement: 'You are offline. Showing the last saved score.',
        }));
        return;
      }

      const delay = computeBackoffMs(reconnectAttempts);
      reconnectAttempts += 1;

      commitState((prev) => {
        const hasSavedMatch = prev.match !== null;
        const nextStatus = likelyOffline
          ? 'offline'
          : fromBootstrap && !hasSavedMatch
            ? 'unavailable'
            : hasSavedMatch && prev.connectionStatus === 'offline'
              ? 'offline'
              : 'reconnecting';
        return {
          ...prev,
          connectionStatus: nextStatus,
          error: nextStatus === 'offline' ? null : prev.error,
        };
      });

      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        if (disposed) {
          return;
        }
        void reconcileAndConnect(false, stateRef.current.connectionStatus === 'offline');
      }, delay);
    };

    const connectSocket = (since: number, isReconnect: boolean, targetSeq: number) => {
      if (disposed) {
        return;
      }
      clearReconnectTimer();
      closeSocket();

      if (!navigator.onLine) {
        commitState((prev) => ({
          ...prev,
          connectionStatus: 'offline',
          error: null,
        }));
        return;
      }

      expectingReplay = isReconnect;
      syncTargetSeq = targetSeq;
      reconnectingBatch = null;
      reconnectNotifiedForCurrentSync = false;
      lastSyncProgressAtMs = Date.now();

      commitState((prev) => ({
        ...prev,
        connectionStatus: isReconnect ? 'reconnecting' : 'connecting',
        caughtUpNotice: isReconnect ? prev.caughtUpNotice : null,
      }));

      const socket = new WebSocket(buildWsUrl(matchId, since));
      activeSocket = socket;

      socket.onopen = () => {
        if (disposed || activeSocket !== socket) {
          return;
        }
        const wasReconnect = hasConnectedOnce || stateRef.current.isOfflineSnapshot;
        hasConnectedOnce = true;
        reconnectAttempts = 0;
        lastSyncProgressAtMs = Date.now();

        const current = stateRef.current;
        const alreadyCaughtUp = current.lastContiguousSeq >= syncTargetSeq;

        if (!wasReconnect || alreadyCaughtUp) {
          expectingReplay = false;
          commitState((prev) => ({
            ...prev,
            connectionStatus: 'live',
            hasAuthoritativeSync: true,
            isOfflineSnapshot: false,
            error: null,
            lastDeliveryAtMs: prev.lastDeliveryAtMs ?? Date.now(),
          }));
          if (wasReconnect) {
            notifyReconnectedOnce();
            void refreshSnapshot();
          }
        } else {
          // Stay in 'reconnecting' until missed balls up to syncTargetSeq finish replaying.
          commitState((prev) => ({
            ...prev,
            connectionStatus: 'reconnecting',
            error: null,
          }));
          clearSyncWatchdog();
          // Progress-aware inactivity watchdog: healthy long replays never time out while advancing.
          syncWatchdogTimer = window.setInterval(() => {
            if (disposed || activeSocket !== socket) {
              clearSyncWatchdog();
              return;
            }
            if (stateRef.current.lastContiguousSeq >= syncTargetSeq) {
              clearSyncWatchdog();
              return;
            }
            if (Date.now() - lastSyncProgressAtMs >= SYNC_STALL_MS) {
              clearSyncWatchdog();
              void reconcileAndConnect(true);
            }
          }, SYNC_WATCHDOG_POLL_MS);
        }
      };

      socket.onmessage = (event) => {
        if (disposed || activeSocket !== socket || typeof event.data !== 'string') {
          return;
        }
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(event.data);
        } catch {
          return;
        }

        if (typeof parsedJson !== 'object' || parsedJson === null || !('type' in parsedJson)) {
          return;
        }
        const msgType = (parsedJson as { type: unknown }).type;

        if (msgType === 'match_summary') {
          const parsedSummary = matchSummaryEventSchema.safeParse(parsedJson);
          if (!parsedSummary.success) {
            return;
          }
          clearSnapshotFallbackTimer();
          commitState((prev) => applySnapshotRefresh(prev, parsedSummary.data.match));
          return;
        }

        if (msgType === 'leaderboard') {
          const parsedBoard = leaderboardEventSchema.safeParse(parsedJson);
          if (!parsedBoard.success || parsedBoard.data.matchId !== matchId) {
            return;
          }
          // Non-ball event: never advances ball cursor or modifies match deliveries.
          onLeaderboardEventRef.current?.(parsedBoard.data);
          return;
        }

        if (msgType === 'chat') {
          const parsedChat = chatEventSchema.safeParse(parsedJson);
          if (!parsedChat.success || parsedChat.data.matchId !== matchId) {
            return;
          }
          // Non-ball event: never advances ball cursor, scoreboard, replay, or heartbeat.
          onChatEventRef.current?.(parsedChat.data.message);
          return;
        }

        if (msgType === 'commentary') {
          const parsedCommentary = commentaryEventSchema.safeParse(parsedJson);
          if (!parsedCommentary.success || parsedCommentary.data.matchId !== matchId) {
            return;
          }
          // Secondary AI event: never advances ball cursor, scoreboard, replay, or heartbeat.
          onCommentaryEventRef.current?.(parsedCommentary.data);
          return;
        }

        if (msgType !== 'ball') {
          return;
        }

        const parsed = ballEventSchema.safeParse(parsedJson);
        if (!parsed.success) {
          return;
        }
        const ball = parsed.data;
        const isReplayed = expectingReplay && ball.seq <= syncTargetSeq;

        const outcome = applyIncomingBall(stateRef.current, ball, {
          isReplayed,
          nowMs: Date.now(),
        });

        if (outcome.action === 'duplicate' || outcome.action === 'ignored') {
          return;
        }

        if (outcome.action === 'gap') {
          // Immediately reopen from last contiguous sequence on any detected gap.
          clearReplaySettleTimer();
          closeSocket();
          connectSocket(outcome.resumeFromSeq, true, Math.max(syncTargetSeq, ball.seq));
          return;
        }

        lastSyncProgressAtMs = Date.now();
        let nextState = outcome.state;
        let finishedSyncNow = false;

        if (isReplayed) {
          const prevBatch = reconnectingBatch;
          reconnectingBatch = prevBatch
            ? {
                count: prevBatch.count + 1,
                wickets: prevBatch.wickets + (ball.isWicket ? 1 : 0),
                fromSeq: prevBatch.fromSeq,
                toSeq: ball.seq,
              }
            : {
                count: 1,
                wickets: ball.isWicket ? 1 : 0,
                fromSeq: ball.seq,
                toSeq: ball.seq,
              };

          if (ball.seq >= syncTargetSeq) {
            clearSyncWatchdog();
            finishedSyncNow = true;
            nextState = {
              ...nextState,
              connectionStatus: 'live',
              hasAuthoritativeSync: true,
              isOfflineSnapshot: false,
              resyncedNotice: null,
            };
          }
          clearReplaySettleTimer();
          replaySettleTimer = window.setTimeout(flushReplayNotice, REPLAY_SETTLE_MS);
        } else {
          expectingReplay = false;
          if (nextState.connectionStatus === 'reconnecting' && ball.seq >= syncTargetSeq) {
            clearSyncWatchdog();
            finishedSyncNow = true;
            nextState = {
              ...nextState,
              connectionStatus: 'live',
              hasAuthoritativeSync: true,
              isOfflineSnapshot: false,
              resyncedNotice: null,
            };
          }
        }

        commitState(() => nextState);
        if (finishedSyncNow) {
          notifyReconnectedOnce();
        }
        if (outcome.action === 'applied' && outcome.shouldRefreshSnapshot && !isReplayed) {
          // Primary live snapshot updates arrive via match_summary WS event; fallback only if delayed.
          scheduleSnapshotFallback();
        }
      };

      socket.onclose = (event) => {
        if (disposed || activeSocket !== socket) {
          return;
        }
        activeSocket = null;
        clearSyncWatchdog();
        clearReplaySettleTimer();
        // If server rejected cursor with policy code (1008), run full authoritative reconcile.
        if (event.code === 1008) {
          void reconcileAndConnect(true);
          return;
        }
        scheduleReconnect(false, !navigator.onLine);
      };

      socket.onerror = () => {
        if (disposed || activeSocket !== socket) {
          return;
        }
        // Let onclose drive reconnect cleanly.
      };
    };

    const bootstrapWithMatch = async (
      demo: MatchSummaryDto,
      controller: AbortController,
      resyncedFromIncompatibleCursor = false,
    ) => {
      const windowStart = Math.max(0, demo.lastSeq - RECENT_DISPLAY_WINDOW);
      let recentBalls = [] as ReturnType<typeof ballsResponseSchema.parse>['balls'];
      if (demo.lastSeq > 0) {
        const historyRes = await fetchWithTimeout(
          `/api/matches/${encodeURIComponent(matchId)}/balls?since=${windowStart}`,
          controller.signal,
        );
        if (historyRes.ok) {
          const parsedHistory = ballsResponseSchema.safeParse(await historyRes.json());
          if (parsedHistory.success) {
            recentBalls = parsedHistory.data.balls;
          }
        }
      }

      if (disposed || activeFetchController !== controller) {
        return;
      }

      pendingAuthoritativeReplaceRef.current = true;
      commitState((prev) => {
        const bootstrapped = bootstrapFromSnapshot(prev, demo, recentBalls);
        if (!resyncedFromIncompatibleCursor) {
          return bootstrapped;
        }
        return {
          ...bootstrapped,
          caughtUpNotice: null,
          resyncedNotice: { toSeq: demo.lastSeq },
          announcement: `${bootstrapped.announcement} Latest match state restored from server.`,
        };
      });
      connectSocket(demo.lastSeq, false, demo.lastSeq);
      if (resyncedFromIncompatibleCursor) {
        notifyReconnectedOnce();
      }
    };

    async function reconcileAndConnect(forceFullBootstrap = false, quietRetry = false) {
      if (disposed) {
        return;
      }
      clearReconnectTimer();
      clearReplaySettleTimer();
      closeSocket();
      activeFetchController?.abort();

      if (!navigator.onLine) {
        await restorePromise;
        if (disposed) {
          return;
        }
        commitState((prev) => ({
          ...prev,
          connectionStatus: 'offline',
          error: null,
          offlineRestoreChecked: true,
          announcement: prev.match
            ? "You're offline. Showing the last saved score."
            : 'No saved match is available yet. Connect to the internet to load the latest score.',
        }));
        return;
      }

      const controller = new AbortController();
      activeFetchController = controller;

      if (!quietRetry) {
        commitState((prev) => ({
          ...prev,
          connectionStatus:
            prev.hasBootstrapped || prev.isOfflineSnapshot || hasConnectedOnce
              ? 'reconnecting'
              : 'loading',
          error: null,
        }));
      }

      try {
        const demo = await fetchDemoMatch(controller.signal);
        if (disposed || activeFetchController !== controller) {
          return;
        }
        if (!demo) {
          throw new Error('Match demo is not available.');
        }

        // Wait for any initial IndexedDB read so stateRef reflects cached cursor before deciding replay.
        await restorePromise;
        if (disposed || activeFetchController !== controller) {
          return;
        }

        const current = stateRef.current;
        const localSeq = current.lastContiguousSeq;
        const localMatch = current.match;
        const canAttemptReplay =
          !forceFullBootstrap &&
          localMatch !== null &&
          (current.hasAuthoritativeSync || current.isOfflineSnapshot) &&
          Number.isSafeInteger(localSeq) &&
          localSeq >= 0 &&
          localSeq <= demo.lastSeq;

        if (!canAttemptReplay) {
          const hadPriorState = localMatch !== null;
          await bootstrapWithMatch(demo, controller, hadPriorState);
          return;
        }

        if (localSeq === demo.lastSeq) {
          if (localMatch.cycle !== demo.cycle || localMatch.innings !== demo.innings) {
            await bootstrapWithMatch(demo, controller, true);
            return;
          }
          commitState((prev) => applySnapshotRefresh(prev, demo));
          connectSocket(localSeq, current.isOfflineSnapshot || hasConnectedOnce, demo.lastSeq);
          return;
        }

        // Recover every missed delivery in order from localSeq up to demo.lastSeq via WebSocket replay,
        // regardless of gap size (> 120 balls included).
        commitState((prev) => applySnapshotRefresh(prev, demo));
        connectSocket(localSeq, true, demo.lastSeq);
      } catch (error) {
        if (disposed || activeFetchController !== controller) {
          return;
        }
        await restorePromise;
        if (disposed || activeFetchController !== controller) {
          return;
        }
        const likelyOffline = isLikelyNetworkFailure(error);
        const message =
          error instanceof Error ? error.message : 'Unable to load match data.';
        commitState((prev) => ({
          ...prev,
          connectionStatus: likelyOffline || prev.match !== null ? 'offline' : 'unavailable',
          error: likelyOffline || prev.match !== null ? null : message,
          offlineRestoreChecked: true,
          announcement: prev.match
            ? "You're offline. Showing the last saved score."
            : 'Unable to load match data. Use Retry to reconnect.',
        }));
        scheduleReconnect(!stateRef.current.hasBootstrapped, likelyOffline);
      } finally {
        if (activeFetchController === controller) {
          activeFetchController = null;
        }
      }
    }

    const handleOnline = () => {
      if (disposed) {
        return;
      }
      reconnectAttempts = 0;
      clearReconnectTimer();
      void reconcileAndConnect();
    };

    const handleOffline = () => {
      if (disposed) {
        return;
      }
      clearReconnectTimer();
      clearReplaySettleTimer();
      activeFetchController?.abort();
      closeSocket();
      commitState((prev) => ({
        ...prev,
        connectionStatus: 'offline',
        error: null,
        announcement: prev.match
          ? "You're offline. Showing the last saved score."
          : 'Connection lost. Waiting for network to return.',
      }));
    };

    const staleInterval = window.setInterval(() => {
      if (disposed) {
        return;
      }
      const current = stateRef.current;
      if (
        current.connectionStatus === 'live' &&
        current.lastDeliveryAtMs !== null &&
        Date.now() - current.lastDeliveryAtMs > STALE_AFTER_MS
      ) {
        commitState((prev) =>
          prev.connectionStatus === 'live'
            ? { ...prev, connectionStatus: 'stale' }
            : prev,
        );
      }
    }, 2000);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    void reconcileAndConnect();

    return () => {
      disposed = true;
      window.clearInterval(staleInterval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearReconnectTimer();
      clearReplaySettleTimer();
      clearSnapshotFallbackTimer();
      clearSyncWatchdog();
      refreshSnapshotRef.current = null;
      activeFetchController?.abort();
      snapshotRefreshController?.abort();
      closeSocket();
    };
  }, [matchId, retryToken, storage]);

  return { state, retry: manualRetry, refreshMatchSnapshot };
}
