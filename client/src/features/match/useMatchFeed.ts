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
  applyIncomingBall,
  applySnapshotRefresh,
  bootstrapFromSnapshot,
  buildCaughtUpAnnouncement,
  createInitialMatchFeedState,
  RECENT_DISPLAY_WINDOW,
  type CaughtUpNotice,
  type MatchFeedState,
} from './matchStore';

const STALE_AFTER_MS = 10000;
const BASE_RETRY_MS = 500;
const MAX_RETRY_MS = 10000;
const REPLAY_SETTLE_MS = 350;
const SNAPSHOT_FALLBACK_MS = 1500;

export interface UseMatchFeedOptions {
  onLeaderboardEvent?: (event: LeaderboardEventDto) => void;
  onChatEvent?: (message: ChatMessageDto) => void;
  onCommentaryEvent?: (event: CommentaryEventDto) => void;
  onReconnected?: () => void;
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

export function useMatchFeed(matchId = 'demo', options: UseMatchFeedOptions = {}) {
  const [state, setState] = useState<MatchFeedState>(() => createInitialMatchFeedState(matchId));
  const [retryToken, setRetryToken] = useState(0);

  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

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

  useEffect(() => {
    let disposed = false;
    let activeSocket: WebSocket | null = null;
    let activeFetchController: AbortController | null = null;
    let snapshotRefreshController: AbortController | null = null;
    let reconnectTimer: number | null = null;
    let replaySettleTimer: number | null = null;
    let snapshotFallbackTimer: number | null = null;
    let reconnectAttempts = 0;
    let hasConnectedOnce = false;
    let reconnectingBatch: CaughtUpNotice | null = null;
    let expectingReplay = false;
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

    const closeSocket = () => {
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
      setState((prev) => {
        const next = updater(prev);
        stateRef.current = next;
        return next;
      });
    };

    const flushReplayNotice = () => {
      clearReplaySettleTimer();
      if (!reconnectingBatch || disposed) {
        return;
      }
      const notice = reconnectingBatch;
      reconnectingBatch = null;
      expectingReplay = false;
      commitState((prev) => ({
        ...prev,
        caughtUpNotice: notice,
        announcement: buildCaughtUpAnnouncement(notice, prev.displayScore),
      }));
    };

    const fetchDemoMatch = async (signal: AbortSignal): Promise<MatchSummaryDto | null> => {
      const res = await fetch('/api/matches', {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal,
      });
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

    const scheduleReconnect = (fromBootstrap: boolean) => {
      if (disposed || reconnectTimer !== null) {
        return;
      }
      if (!navigator.onLine) {
        commitState((prev) => ({
          ...prev,
          connectionStatus: 'offline',
          announcement: 'You are offline. Waiting for connection to return.',
        }));
        return;
      }

      const delay = computeBackoffMs(reconnectAttempts);
      reconnectAttempts += 1;

      commitState((prev) => ({
        ...prev,
        connectionStatus: fromBootstrap ? 'unavailable' : 'reconnecting',
      }));

      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        if (disposed) {
          return;
        }
        if (fromBootstrap || !stateRef.current.hasBootstrapped) {
          void bootstrap();
        } else {
          connectSocket(stateRef.current.lastContiguousSeq, true);
        }
      }, delay);
    };

    const connectSocket = (since: number, isReconnect: boolean) => {
      if (disposed) {
        return;
      }
      clearReconnectTimer();
      closeSocket();

      if (!navigator.onLine) {
        commitState((prev) => ({ ...prev, connectionStatus: 'offline' }));
        return;
      }

      expectingReplay = isReconnect;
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
        const wasReconnect = hasConnectedOnce;
        hasConnectedOnce = true;
        reconnectAttempts = 0;

        commitState((prev) => ({
          ...prev,
          connectionStatus: 'live',
          error: null,
          lastDeliveryAtMs: prev.lastDeliveryAtMs ?? Date.now(),
        }));

        if (wasReconnect) {
          void refreshSnapshot();
          onReconnectedRef.current?.();
          clearReplaySettleTimer();
          replaySettleTimer = window.setTimeout(flushReplayNotice, REPLAY_SETTLE_MS);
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
        const isReplayed = expectingReplay && replaySettleTimer !== null;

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
          connectSocket(outcome.resumeFromSeq, true);
          return;
        }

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
          clearReplaySettleTimer();
          replaySettleTimer = window.setTimeout(flushReplayNotice, REPLAY_SETTLE_MS);
        } else {
          expectingReplay = false;
        }

        commitState(() => outcome.state);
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
        clearReplaySettleTimer();
        // If server rejected cursor with policy code (1008), bootstrap afresh from REST.
        if (event.code === 1008) {
          void bootstrap();
          return;
        }
        scheduleReconnect(false);
      };

      socket.onerror = () => {
        if (disposed || activeSocket !== socket) {
          return;
        }
        // Let onclose drive reconnect cleanly.
      };
    };

    const bootstrap = async () => {
      if (disposed) {
        return;
      }
      clearReconnectTimer();
      clearReplaySettleTimer();
      closeSocket();
      activeFetchController?.abort();

      if (!navigator.onLine) {
        commitState((prev) => ({
          ...prev,
          connectionStatus: 'offline',
          error: 'No internet connection. Reconnect to resume live updates.',
        }));
        return;
      }

      const controller = new AbortController();
      activeFetchController = controller;

      commitState((prev) => ({
        ...prev,
        connectionStatus: prev.hasBootstrapped ? 'reconnecting' : 'loading',
        error: null,
      }));

      try {
        const demo = await fetchDemoMatch(controller.signal);
        if (disposed || activeFetchController !== controller) {
          return;
        }
        if (!demo) {
          throw new Error('Match demo is not available.');
        }

        const windowStart = Math.max(0, demo.lastSeq - RECENT_DISPLAY_WINDOW);
        let recentBalls = [] as ReturnType<typeof ballsResponseSchema.parse>['balls'];
        if (demo.lastSeq > 0) {
          const historyRes = await fetch(
            `/api/matches/${encodeURIComponent(matchId)}/balls?since=${windowStart}`,
            {
              method: 'GET',
              cache: 'no-store',
              headers: { Accept: 'application/json' },
              signal: controller.signal,
            },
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

        commitState((prev) => bootstrapFromSnapshot(prev, demo, recentBalls));
        connectSocket(demo.lastSeq, hasConnectedOnce);
      } catch (error) {
        if (disposed || activeFetchController !== controller) {
          return;
        }
        const message =
          error instanceof Error ? error.message : 'Unable to load match data.';
        commitState((prev) => ({
          ...prev,
          connectionStatus: 'unavailable',
          error: message,
          announcement: 'Unable to load match data. Use Retry to reconnect.',
        }));
        scheduleReconnect(true);
      } finally {
        if (activeFetchController === controller) {
          activeFetchController = null;
        }
      }
    };

    const handleOnline = () => {
      if (disposed) {
        return;
      }
      reconnectAttempts = 0;
      clearReconnectTimer();
      if (!stateRef.current.hasBootstrapped) {
        void bootstrap();
      } else {
        connectSocket(stateRef.current.lastContiguousSeq, true);
      }
    };

    const handleOffline = () => {
      if (disposed) {
        return;
      }
      clearReconnectTimer();
      clearReplaySettleTimer();
      closeSocket();
      commitState((prev) => ({
        ...prev,
        connectionStatus: 'offline',
        announcement: 'Connection lost. Waiting for network to return.',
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

    void bootstrap();

    return () => {
      disposed = true;
      window.clearInterval(staleInterval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearReconnectTimer();
      clearReplaySettleTimer();
      clearSnapshotFallbackTimer();
      refreshSnapshotRef.current = null;
      activeFetchController?.abort();
      snapshotRefreshController?.abort();
      closeSocket();
    };
  }, [matchId, retryToken]);

  return { state, retry: manualRetry, refreshMatchSnapshot };
}
