import { useCallback, useEffect, useRef, useState } from 'react';
import {
  commentaryRangeResponseSchema,
  type CommentaryEventDto,
} from '../../../../shared/contracts';
import {
  extractCommentaryMeta,
  extractCommentaryStatuses,
  extractCompletedLines,
  mergeCommentaryMeta,
  mergeCommentaryPatches,
  mergeCommentaryStatuses,
  toCommentaryPatch,
  type CommentaryMap,
  type CommentaryMetaMap,
  type CommentaryStatusMap,
} from './commentaryStore';

export function useCommentary(matchId = 'demo') {
  const [linesBySeq, setLinesBySeq] = useState<CommentaryMap>({});
  const [statusBySeq, setStatusBySeq] = useState<CommentaryStatusMap>({});
  const [metaBySeq, setMetaBySeq] = useState<CommentaryMetaMap>({});
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  // Initial bounded commentary bootstrap (merges with any live WS patch that arrived earlier!).
  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    let cancelled = false;
    void fetch(`/api/matches/${encodeURIComponent(matchId)}/commentary`, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const parsed = commentaryRangeResponseSchema.safeParse(await res.json());
        return parsed.success ? parsed.data : null;
      })
      .then((data) => {
        if (cancelled || !data || !mountedRef.current || abortRef.current !== controller) {
          return;
        }
        const patches = extractCompletedLines(data.entries);
        const statuses = extractCommentaryStatuses(data.entries);
        const metas = extractCommentaryMeta(data.entries);
        if (patches.length > 0) {
          setLinesBySeq((prev) => mergeCommentaryPatches(prev, patches));
        }
        if (statuses.length > 0) {
          setStatusBySeq((prev) => mergeCommentaryStatuses(prev, statuses));
        }
        if (metas.length > 0) {
          setMetaBySeq((prev) => mergeCommentaryMeta(prev, metas));
        }
      })
      .catch(() => {
        // Silent recovery: live WS patches and next reconnect fetch recover lines.
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [matchId]);

  const refreshCommentary = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/commentary`, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok || !mountedRef.current || abortRef.current !== controller) {
        return;
      }
      const parsed = commentaryRangeResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        return;
      }
      const patches = extractCompletedLines(parsed.data.entries);
      const statuses = extractCommentaryStatuses(parsed.data.entries);
      const metas = extractCommentaryMeta(parsed.data.entries);
      if (patches.length > 0) {
        setLinesBySeq((prev) => mergeCommentaryPatches(prev, patches));
      }
      if (statuses.length > 0) {
        setStatusBySeq((prev) => mergeCommentaryStatuses(prev, statuses));
      }
      if (metas.length > 0) {
        setMetaBySeq((prev) => mergeCommentaryMeta(prev, metas));
      }
    } catch {
      // Ignore transient commentary recovery error; balls remain unaffected.
    }
  }, [matchId]);

  const handleCommentaryEvent = useCallback(
    (event: CommentaryEventDto) => {
      if (event.matchId !== matchId) {
        return;
      }
      setLinesBySeq((prev) => mergeCommentaryPatches(prev, [toCommentaryPatch(event)]));
      setStatusBySeq((prev) =>
        mergeCommentaryStatuses(prev, [{ ballSeq: event.ballSeq, status: 'completed' }]),
      );
    },
    [matchId],
  );

  const handleReconnected = useCallback(() => {
    void refreshCommentary();
  }, [refreshCommentary]);

  return {
    linesBySeq,
    statusBySeq,
    metaBySeq,
    handleCommentaryEvent,
    handleReconnected,
    refreshCommentary,
  };
}
