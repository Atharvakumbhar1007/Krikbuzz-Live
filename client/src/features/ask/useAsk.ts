import { useCallback, useEffect, useRef, useState } from 'react';
import { postAskQuestion } from './askClient';

const MAX_IN_MEMORY_ASK_HISTORY = 4;

export interface AskTurn {
  id: string;
  question: string;
  answer: string;
}

export function useAsk(matchId = 'demo') {
  const [question, setQuestion] = useState('');
  const [lastQuestion, setLastQuestion] = useState<string | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const [history, setHistory] = useState<readonly AskTurn[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const cooldownUntilRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  // Abort stale responses when switching matches.
  useEffect(() => {
    abortRef.current?.abort();
    return () => {
      abortRef.current?.abort();
    };
  }, [matchId]);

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
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const ask = useCallback(
    async (rawQuestion: string) => {
      const trimmed = rawQuestion.trim();
      if (!trimmed || cooldownSeconds > 0) {
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setQuestion(rawQuestion);
      setLastQuestion(trimmed);
      setAnswer(null);
      setError(null);
      setLoading(true);

      const result = await postAskQuestion(matchId, trimmed, controller.signal);
      if (!mountedRef.current || abortRef.current !== controller) {
        return;
      }
      abortRef.current = null;
      setLoading(false);

      if (result.ok) {
        setAnswer(result.data.answer);
        setHistory((prev) => {
          const nextTurn: AskTurn = {
            id: `${Date.now()}-${prev.length}`,
            question: trimmed,
            answer: result.data.answer,
          };
          return [nextTurn, ...prev].slice(0, MAX_IN_MEMORY_ASK_HISTORY);
        });
        setError(null);
        return;
      }
      if (result.code === 'ABORTED') {
        return;
      }
      if (result.status === 429) {
        const seconds = result.retryAfterSeconds ?? 1;
        cooldownUntilRef.current = Date.now() + seconds * 1000;
        setCooldownSeconds(seconds);
      }
      setError(result.message);
    },
    [matchId, cooldownSeconds],
  );

  const retry = useCallback(() => {
    if (lastQuestion) {
      void ask(lastQuestion);
    }
  }, [ask, lastQuestion]);

  return {
    question,
    setQuestion,
    lastQuestion,
    answer,
    history,
    loading,
    error,
    cooldownSeconds,
    ask,
    retry,
  };
}
