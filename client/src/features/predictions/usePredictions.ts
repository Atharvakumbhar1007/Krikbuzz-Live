import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  LeaderboardEntryDto,
  LeaderboardEventDto,
  NextPredictable,
  PredictionBucket,
  PredictionDto,
} from '../../../../shared/contracts';
import type { AuthSession } from '../auth/authContextValue';
import {
  fetchLeaderboard,
  fetchMyPredictions,
  submitPredictionRequest,
} from './predictionsClient';

export interface LeaderboardState {
  cycle: number | null;
  asOfSeq: number;
  entries: readonly LeaderboardEntryDto[];
  loading: boolean;
  error: string | null;
}

export interface MyPredictionsState {
  predictions: readonly PredictionDto[];
  serverNextPredictable: NextPredictable | null;
  loading: boolean;
  error: string | null;
  submitting: boolean;
  submitError: string | null;
  submitNotice: string | null;
}

interface ScopedMyPredictions extends MyPredictionsState {
  ownerUserId: string | null;
}

const EMPTY_MY_STATE: MyPredictionsState = {
  predictions: [],
  serverNextPredictable: null,
  loading: false,
  error: null,
  submitting: false,
  submitError: null,
  submitNotice: null,
};

export interface UsePredictionsOptions {
  matchId: string;
  session: AuthSession | null;
  currentCycle: number | null;
  onUnauthorized: () => void;
  onRefreshEligibility: () => void;
}

export function usePredictions({
  matchId,
  session,
  currentCycle,
  onUnauthorized,
  onRefreshEligibility,
}: UsePredictionsOptions) {
  const [boardState, setBoardState] = useState<LeaderboardState>({
    cycle: null,
    asOfSeq: 0,
    entries: [],
    loading: true,
    error: null,
  });

  const [scopedMyState, setScopedMyState] = useState<ScopedMyPredictions>({
    ownerUserId: null,
    ...EMPTY_MY_STATE,
  });

  const boardRef = useRef(boardState);
  useEffect(() => {
    boardRef.current = boardState;
  }, [boardState]);

  const boardAbortRef = useRef<AbortController | null>(null);
  const myAbortRef = useRef<AbortController | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);
  const submittingRef = useRef(false);
  const activeUserIdRef = useRef<string | null>(session?.user.id ?? null);
  const sessionTokenRef = useRef<string | null>(session?.token ?? null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      boardAbortRef.current?.abort();
      myAbortRef.current?.abort();
      submitAbortRef.current?.abort();
    };
  }, []);

  const applyLeaderboardIfFresh = useCallback(
    (incoming: { cycle: number; asOfSeq: number; leaderboard: readonly LeaderboardEntryDto[] }) => {
      setBoardState((prev) => {
        if (prev.cycle !== null) {
          if (incoming.cycle < prev.cycle) {
            return prev;
          }
          if (incoming.cycle === prev.cycle && incoming.asOfSeq < prev.asOfSeq) {
            return prev;
          }
        }
        const next: LeaderboardState = {
          cycle: incoming.cycle,
          asOfSeq: incoming.asOfSeq,
          entries: incoming.leaderboard,
          loading: false,
          error: null,
        };
        boardRef.current = next;
        return next;
      });
    },
    [],
  );

  const runLeaderboardFetch = useCallback(async () => {
    boardAbortRef.current?.abort();
    const controller = new AbortController();
    boardAbortRef.current = controller;

    const result = await fetchLeaderboard(matchId, controller.signal);
    if (!mountedRef.current || boardAbortRef.current !== controller) {
      return;
    }
    if (!result.ok) {
      if (result.code === 'ABORTED') {
        return;
      }
      setBoardState((prev) => ({
        ...prev,
        loading: false,
        error: result.message,
      }));
      return;
    }
    applyLeaderboardIfFresh(result.data);
  }, [matchId, applyLeaderboardIfFresh]);

  const refreshLeaderboard = useCallback(async () => {
    setBoardState((prev) => ({
      ...prev,
      loading: prev.entries.length === 0 && prev.cycle === null,
      error: null,
    }));
    await runLeaderboardFetch();
  }, [runLeaderboardFetch]);

  const runMyPredictionsFetch = useCallback(async (): Promise<PredictionDto[] | null> => {
    const token = sessionTokenRef.current;
    const expectedUserId = activeUserIdRef.current;
    if (!token || !expectedUserId) {
      return null;
    }

    myAbortRef.current?.abort();
    const controller = new AbortController();
    myAbortRef.current = controller;

    const result = await fetchMyPredictions(matchId, token, controller.signal);
    if (
      !mountedRef.current ||
      myAbortRef.current !== controller ||
      activeUserIdRef.current !== expectedUserId
    ) {
      return null;
    }

    if (!result.ok) {
      if (result.code === 'ABORTED') {
        return null;
      }
      if (result.status === 401) {
        onUnauthorized();
        return null;
      }
      setScopedMyState((prev) => ({
        ...(prev.ownerUserId === expectedUserId ? prev : { ownerUserId: expectedUserId, ...EMPTY_MY_STATE }),
        loading: false,
        error: result.message,
      }));
      return null;
    }

    setScopedMyState((prev) => ({
      ...(prev.ownerUserId === expectedUserId ? prev : { ownerUserId: expectedUserId, ...EMPTY_MY_STATE }),
      ownerUserId: expectedUserId,
      predictions: result.data.predictions,
      serverNextPredictable: result.data.nextPredictable,
      loading: false,
      error: null,
    }));
    return result.data.predictions;
  }, [matchId, onUnauthorized]);

  const refreshMyPredictions = useCallback(async (): Promise<PredictionDto[] | null> => {
    const expectedUserId = activeUserIdRef.current;
    if (!expectedUserId) {
      return null;
    }
    setScopedMyState((prev) => ({
      ...(prev.ownerUserId === expectedUserId ? prev : { ownerUserId: expectedUserId, ...EMPTY_MY_STATE }),
      loading: prev.ownerUserId !== expectedUserId || prev.predictions.length === 0,
      error: null,
    }));
    return runMyPredictionsFetch();
  }, [runMyPredictionsFetch]);

  // Reset board if the match rolls over to a newer cycle.
  useEffect(() => {
    if (
      currentCycle !== null &&
      boardRef.current.cycle !== null &&
      currentCycle > boardRef.current.cycle
    ) {
      void runLeaderboardFetch();
    }
  }, [currentCycle, runLeaderboardFetch]);

  // Initial public leaderboard load (async promise callback satisfies react-hooks/set-state-in-effect).
  useEffect(() => {
    const controller = new AbortController();
    boardAbortRef.current = controller;
    let cancelled = false;
    void fetchLeaderboard(matchId, controller.signal).then((result) => {
      if (cancelled || !mountedRef.current || boardAbortRef.current !== controller) {
        return;
      }
      if (!result.ok) {
        if (result.code === 'ABORTED') {
          return;
        }
        setBoardState((prev) => ({
          ...prev,
          loading: false,
          error: result.message,
        }));
        return;
      }
      applyLeaderboardIfFresh(result.data);
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [matchId, applyLeaderboardIfFresh]);

  // Cancel outdated private requests and fetch fresh picks whenever auth identity changes.
  useEffect(() => {
    const nextUserId = session?.user.id ?? null;
    const nextToken = session?.token ?? null;
    activeUserIdRef.current = nextUserId;
    sessionTokenRef.current = nextToken;

    myAbortRef.current?.abort();
    submitAbortRef.current?.abort();
    submittingRef.current = false;

    if (!nextToken || !nextUserId) {
      return;
    }

    void runMyPredictionsFetch();
  }, [session?.user.id, session?.token, runMyPredictionsFetch]);

  const currentUserId = session?.user.id ?? null;
  // Derive visible state strictly scoped to the current user so account switches never flash stale picks.
  const myState = useMemo<MyPredictionsState>(() => {
    if (!currentUserId) {
      return EMPTY_MY_STATE;
    }
    if (scopedMyState.ownerUserId !== currentUserId) {
      return { ...EMPTY_MY_STATE, loading: true };
    }
    return {
      predictions: scopedMyState.predictions,
      serverNextPredictable: scopedMyState.serverNextPredictable,
      loading: scopedMyState.loading,
      error: scopedMyState.error,
      submitting: scopedMyState.submitting,
      submitError: scopedMyState.submitError,
      submitNotice: scopedMyState.submitNotice,
    };
  }, [currentUserId, scopedMyState]);

  const handleLeaderboardEvent = useCallback(
    (event: LeaderboardEventDto) => {
      applyLeaderboardIfFresh(event);
      if (sessionTokenRef.current && activeUserIdRef.current) {
        void runMyPredictionsFetch();
      }
    },
    [applyLeaderboardIfFresh, runMyPredictionsFetch],
  );

  const handleReconnected = useCallback(() => {
    void runLeaderboardFetch();
    if (sessionTokenRef.current && activeUserIdRef.current) {
      void runMyPredictionsFetch();
    }
  }, [runLeaderboardFetch, runMyPredictionsFetch]);

  const submitPrediction = useCallback(
    async (target: NextPredictable, bucket: PredictionBucket): Promise<boolean> => {
      const token = sessionTokenRef.current;
      const expectedUserId = activeUserIdRef.current;
      if (!token || !expectedUserId || submittingRef.current) {
        return false;
      }

      submittingRef.current = true;
      submitAbortRef.current?.abort();
      const controller = new AbortController();
      submitAbortRef.current = controller;

      setScopedMyState((prev) => ({
        ...(prev.ownerUserId === expectedUserId ? prev : { ownerUserId: expectedUserId, ...EMPTY_MY_STATE }),
        submitting: true,
        submitError: null,
        submitNotice: null,
      }));

      try {
        const result = await submitPredictionRequest(
          matchId,
          token,
          {
            innings: target.innings,
            over: target.over,
            bucket,
            expectedCycle: target.cycle,
          },
          controller.signal,
        );

        if (
          !mountedRef.current ||
          submitAbortRef.current !== controller ||
          activeUserIdRef.current !== expectedUserId
        ) {
          return false;
        }

        if (result.ok) {
          const saved = result.data.prediction;
          setScopedMyState((prev) => {
            const base =
              prev.ownerUserId === expectedUserId ? prev : { ownerUserId: expectedUserId, ...EMPTY_MY_STATE };
            const withoutDup = base.predictions.filter((p) => p.id !== saved.id);
            return {
              ...base,
              ownerUserId: expectedUserId,
              predictions: [saved, ...withoutDup].sort((a, b) => {
                if (b.cycle !== a.cycle) return b.cycle - a.cycle;
                if (b.innings !== a.innings) return b.innings - a.innings;
                return b.over - a.over;
              }),
              submitError: null,
              submitNotice: `Prediction saved: ${saved.bucket} runs for Innings ${saved.innings}, Over ${saved.over}.`,
            };
          });
          return true;
        }

        if (result.code === 'ABORTED') {
          return false;
        }

        if (result.status === 401) {
          onUnauthorized();
          return false;
        }

        if (result.status === 409) {
          setScopedMyState((prev) => ({
            ...(prev.ownerUserId === expectedUserId ? prev : { ownerUserId: expectedUserId, ...EMPTY_MY_STATE }),
            submitError: result.message,
            submitNotice: null,
          }));
          onRefreshEligibility();
          void runMyPredictionsFetch();
          return false;
        }

        if (result.ambiguousNetworkFailure) {
          // On ambiguous network failure, check personal history before advising retry.
          setScopedMyState((prev) => ({
            ...(prev.ownerUserId === expectedUserId ? prev : { ownerUserId: expectedUserId, ...EMPTY_MY_STATE }),
            submitError: result.message,
            submitNotice: null,
          }));
          const refreshed = await runMyPredictionsFetch();
          if (!mountedRef.current || activeUserIdRef.current !== expectedUserId) {
            return false;
          }
          const landed = refreshed?.find(
            (p) =>
              p.cycle === target.cycle &&
              p.innings === target.innings &&
              p.over === target.over,
          );
          if (landed) {
            setScopedMyState((prev) => ({
              ...(prev.ownerUserId === expectedUserId ? prev : { ownerUserId: expectedUserId, ...EMPTY_MY_STATE }),
              submitError: null,
              submitNotice: `Confirmed saved prediction: ${landed.bucket} runs for Innings ${landed.innings}, Over ${landed.over}.`,
            }));
            return true;
          }
          setScopedMyState((prev) => ({
            ...(prev.ownerUserId === expectedUserId ? prev : { ownerUserId: expectedUserId, ...EMPTY_MY_STATE }),
            submitError:
              'Connection interrupted and no saved prediction was found for this over. You may safely try again.',
          }));
          return false;
        }

        setScopedMyState((prev) => ({
          ...(prev.ownerUserId === expectedUserId ? prev : { ownerUserId: expectedUserId, ...EMPTY_MY_STATE }),
          submitError: result.message,
          submitNotice: null,
        }));
        return false;
      } finally {
        if (submitAbortRef.current === controller) {
          submitAbortRef.current = null;
        }
        if (mountedRef.current) {
          submittingRef.current = false;
          setScopedMyState((prev) =>
            prev.ownerUserId === expectedUserId ? { ...prev, submitting: false } : prev,
          );
        }
      }
    },
    [matchId, onUnauthorized, onRefreshEligibility, runMyPredictionsFetch],
  );

  return {
    boardState,
    myState,
    refreshLeaderboard,
    refreshMyPredictions,
    handleLeaderboardEvent,
    handleReconnected,
    submitPrediction,
  };
}
