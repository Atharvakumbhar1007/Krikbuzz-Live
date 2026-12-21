import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessageDto } from '../../../../shared/contracts';
import type { AuthSession } from '../auth/authContextValue';
import { fetchChatHistory, postChatMessage } from './chatClient';
import { mergeChatMessages } from './chatStore';

export interface ChatFeedbackState {
  tone: 'blocked' | 'cooldown' | 'unavailable' | 'error';
  text: string;
}

export interface UseChatOptions {
  matchId: string;
  session: AuthSession | null;
  onUnauthorized: () => void;
}

export function useChat({ matchId, session, onUnauthorized }: UseChatOptions) {
  const [messages, setMessages] = useState<readonly ChatMessageDto[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextBeforeId, setNextBeforeId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<ChatFeedbackState | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [announcement, setAnnouncement] = useState('');

  // Keep draft strictly scoped to ownerUserId so account switches/logouts never leak text.
  const [scopedDraft, setScopedDraft] = useState<{ ownerUserId: string | null; text: string }>({
    ownerUserId: null,
    text: '',
  });

  const currentUserId = session?.user.id ?? null;
  const sessionTokenRef = useRef<string | null>(session?.token ?? null);
  const activeUserIdRef = useRef<string | null>(currentUserId);
  const sendingRef = useRef(false);
  const mountedRef = useRef(true);
  const historyAbortRef = useRef<AbortController | null>(null);
  const olderAbortRef = useRef<AbortController | null>(null);
  const sendAbortRef = useRef<AbortController | null>(null);
  const maxSeenIdRef = useRef(0);
  const cooldownUntilRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      historyAbortRef.current?.abort();
      olderAbortRef.current?.abort();
      sendAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const previousUser = activeUserIdRef.current;
    activeUserIdRef.current = currentUserId;
    sessionTokenRef.current = session?.token ?? null;
    if (previousUser !== currentUserId) {
      sendAbortRef.current?.abort();
      sendingRef.current = false;
      // Only clear transient send state in an async microtask to satisfy react-hooks/set-state-in-effect.
      queueMicrotask(() => {
        if (!mountedRef.current) return;
        setSending(false);
        setFeedback(null);
      });
    }
  }, [currentUserId, session?.token]);

  // Countdown timer driven by server Retry-After on HTTP 429.
  useEffect(() => {
    if (cooldownSeconds <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      const target = cooldownUntilRef.current;
      if (!target) {
        setCooldownSeconds(0);
        return;
      }
      const remaining = Math.max(0, Math.ceil((target - Date.now()) / 1000));
      setCooldownSeconds(remaining);
      if (remaining === 0) {
        cooldownUntilRef.current = null;
        setFeedback((prev) => (prev?.tone === 'cooldown' ? null : prev));
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const applyLatestHistory = useCallback(
    (incoming: readonly ChatMessageDto[], nextHasMore: boolean, cursor: number | null, preserveCursor: boolean) => {
      for (const msg of incoming) {
        if (msg.id > maxSeenIdRef.current) {
          maxSeenIdRef.current = msg.id;
        }
      }
      setMessages((prev) => mergeChatMessages(prev, incoming));
      if (!preserveCursor) {
        setHasMore(nextHasMore);
        setNextBeforeId(cursor);
      }
      setLoading(false);
      setLoadError(null);
    },
    [],
  );

  // Initial chat history load (async callback avoids synchronous setState inside effect).
  useEffect(() => {
    const controller = new AbortController();
    historyAbortRef.current = controller;
    let cancelled = false;
    void fetchChatHistory(matchId, controller.signal, { limit: 50 }).then((result) => {
      if (cancelled || !mountedRef.current || historyAbortRef.current !== controller) {
        return;
      }
      if (!result.ok) {
        if (result.code === 'ABORTED') return;
        setLoading(false);
        setLoadError(result.message);
        return;
      }
      applyLatestHistory(result.data.messages, result.data.hasMore, result.data.nextBeforeId, false);
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [matchId, applyLatestHistory]);

  const refreshLatestHistory = useCallback(async () => {
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;

    const result = await fetchChatHistory(matchId, controller.signal, { limit: 50 });
    if (!mountedRef.current || historyAbortRef.current !== controller) {
      return;
    }
    if (!result.ok) {
      if (result.code === 'ABORTED') return;
      setLoading(false);
      setLoadError(result.message);
      return;
    }
    setMessages((prev) => {
      const hadExisting = prev.length > 0;
      const merged = mergeChatMessages(prev, result.data.messages);
      if (!hadExisting) {
        setHasMore(result.data.hasMore);
        setNextBeforeId(result.data.nextBeforeId);
      }
      return merged;
    });
    for (const msg of result.data.messages) {
      if (msg.id > maxSeenIdRef.current) {
        maxSeenIdRef.current = msg.id;
      }
    }
    setLoading(false);
    setLoadError(null);
  }, [matchId]);

  const loadOlder = useCallback(async () => {
    if (!hasMore || nextBeforeId === null || loadingOlder) {
      return;
    }
    olderAbortRef.current?.abort();
    const controller = new AbortController();
    olderAbortRef.current = controller;
    setLoadingOlder(true);

    try {
      const result = await fetchChatHistory(matchId, controller.signal, {
        beforeId: nextBeforeId,
        limit: 50,
      });
      if (!mountedRef.current || olderAbortRef.current !== controller) {
        return;
      }
      if (!result.ok) {
        if (result.code === 'ABORTED') return;
        setLoadError(result.message);
        return;
      }
      setMessages((prev) => mergeChatMessages(result.data.messages, prev));
      setHasMore(result.data.hasMore);
      setNextBeforeId(result.data.nextBeforeId);
      setLoadError(null);
    } finally {
      if (olderAbortRef.current === controller) {
        olderAbortRef.current = null;
      }
      if (mountedRef.current) {
        setLoadingOlder(false);
      }
    }
  }, [matchId, hasMore, nextBeforeId, loadingOlder]);

  const handleChatEvent = useCallback((message: ChatMessageDto) => {
    if (message.matchId !== matchId) {
      return;
    }
    const isNewLive = message.id > maxSeenIdRef.current;
    if (isNewLive) {
      maxSeenIdRef.current = message.id;
    }
    setMessages((prev) => mergeChatMessages(prev, [message]));
    if (isNewLive && message.userId !== activeUserIdRef.current) {
      setAnnouncement(`${message.name} says: ${message.text}`);
    }
  }, [matchId]);

  const handleReconnected = useCallback(() => {
    void refreshLatestHistory();
  }, [refreshLatestHistory]);

  const draft = useMemo(() => {
    if (!currentUserId || scopedDraft.ownerUserId !== currentUserId) {
      return '';
    }
    return scopedDraft.text;
  }, [currentUserId, scopedDraft]);

  const setDraft = useCallback(
    (nextText: string) => {
      if (!currentUserId) return;
      setScopedDraft({ ownerUserId: currentUserId, text: nextText });
    },
    [currentUserId],
  );

  const sendMessage = useCallback(
    async (rawText: string): Promise<boolean> => {
      const token = sessionTokenRef.current;
      const expectedUserId = activeUserIdRef.current;
      if (!token || !expectedUserId || sendingRef.current || cooldownSeconds > 0) {
        return false;
      }

      sendingRef.current = true;
      sendAbortRef.current?.abort();
      const controller = new AbortController();
      sendAbortRef.current = controller;
      setSending(true);
      setFeedback(null);

      try {
        const result = await postChatMessage(matchId, token, rawText, controller.signal);
        if (
          !mountedRef.current ||
          sendAbortRef.current !== controller ||
          activeUserIdRef.current !== expectedUserId
        ) {
          return false;
        }

        if (result.ok) {
          const accepted = result.data.message;
          if (accepted.id > maxSeenIdRef.current) {
            maxSeenIdRef.current = accepted.id;
          }
          setMessages((prev) => mergeChatMessages(prev, [accepted]));
          setScopedDraft({ ownerUserId: expectedUserId, text: '' });
          setFeedback(null);
          return true;
        }

        if (result.code === 'ABORTED') {
          return false;
        }

        if (result.status === 401) {
          onUnauthorized();
          return false;
        }

        if (result.status === 422) {
          setFeedback({
            tone: 'blocked',
            text: 'Message blocked by moderation. Please revise to keep chat respectful.',
          });
          return false;
        }

        if (result.status === 429) {
          const seconds = result.retryAfterSeconds ?? 1;
          cooldownUntilRef.current = Date.now() + seconds * 1000;
          setCooldownSeconds(seconds);
          setFeedback({
            tone: 'cooldown',
            text: `Rate limit reached (5 messages per 10 seconds).`,
          });
          return false;
        }

        if (result.status === 503) {
          setFeedback({
            tone: 'unavailable',
            text: 'Chat moderation is temporarily unavailable. Message was not sent.',
          });
          return false;
        }

        setFeedback({
          tone: 'error',
          text: result.message,
        });
        if (result.ambiguousNetworkFailure) {
          // Do not resend automatically; let the fan inspect recovered chat history.
          void refreshLatestHistory();
        }
        return false;
      } finally {
        if (sendAbortRef.current === controller) {
          sendAbortRef.current = null;
        }
        if (mountedRef.current) {
          sendingRef.current = false;
          setSending(false);
        }
      }
    },
    [matchId, cooldownSeconds, onUnauthorized, refreshLatestHistory],
  );

  return {
    messages,
    hasMore,
    loading,
    loadingOlder,
    loadError,
    sending,
    feedback,
    cooldownSeconds,
    announcement,
    draft,
    setDraft,
    sendMessage,
    loadOlder,
    refreshLatestHistory,
    handleChatEvent,
    handleReconnected,
  };
}
