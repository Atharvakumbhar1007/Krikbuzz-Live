import { useId, type FormEvent } from 'react';
import {
  countUnicodeCodePoints,
  MAX_ASK_CODE_POINTS,
} from '../../../../shared/contracts';
import type { MatchConnectionStatus } from '../match/matchStore';
import styles from './AskPanel.module.css';

const SHORTCUTS = [
  'What is the current score?',
  'Who is top scorer?',
  'How many wickets have fallen?',
  'What is the run rate?',
  'Last completed over total?',
  'How many sixes have been hit?',
] as const;

export interface AskPanelProps {
  id?: string;
  question: string;
  lastQuestion: string | null;
  answer: string | null;
  loading: boolean;
  error: string | null;
  cooldownSeconds: number;
  connectionStatus?: MatchConnectionStatus;
  onQuestionChange: (val: string) => void;
  onAsk: (question: string) => Promise<void>;
  onRetry: () => void;
}

export function AskPanel({
  id,
  question,
  lastQuestion,
  answer,
  loading,
  error,
  cooldownSeconds,
  connectionStatus = 'live',
  onQuestionChange,
  onAsk,
  onRetry,
}: AskPanelProps) {
  const headingId = useId();
  const inputId = useId();
  const count = countUnicodeCodePoints(question);
  const overLimit = count > MAX_ASK_CODE_POINTS;
  const isOfflineOrDisconnected =
    connectionStatus === 'offline' ||
    connectionStatus === 'reconnecting' ||
    connectionStatus === 'unavailable';
  const canSubmit =
    !isOfflineOrDisconnected &&
    !loading &&
    cooldownSeconds === 0 &&
    question.trim().length > 0 &&
    !overLimit;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    void onAsk(question);
  }

  return (
    <section id={id} className={styles.card} aria-labelledby={headingId}>
      <div className={styles.cardHeader}>
        <h2 id={headingId} className={styles.cardTitle}>
          Ask the match
        </h2>
        <span className={styles.badge}>DB-grounded</span>
      </div>

      <p className={styles.lead}>
        Answers come strictly from persisted PostgreSQL match rows — never invented stats.
      </p>

      <div className={styles.shortcuts} aria-label="Quick match questions">
        {SHORTCUTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            className={styles.shortcutButton}
            disabled={isOfflineOrDisconnected || loading || cooldownSeconds > 0}
            onClick={() => {
              void onAsk(prompt);
            }}
          >
            {prompt}
          </button>
        ))}
      </div>

      <form className={styles.form} onSubmit={handleSubmit}>
        <label htmlFor={inputId} className={styles.srOnly}>
          Ask a question about this match
        </label>
        <input
          id={inputId}
          type="text"
          value={question}
          disabled={isOfflineOrDisconnected || loading}
          placeholder={
            isOfflineOrDisconnected
              ? 'Offline — reconnect to ask live match questions'
              : 'Ask about score, top scorer, wickets, run rate…'
          }
          onChange={(e) => onQuestionChange(e.target.value)}
          className={styles.input}
          aria-invalid={overLimit ? true : undefined}
        />

        <div className={styles.footerRow}>
          <span className={styles.counter} data-over={overLimit ? 'true' : 'false'}>
            {count}/{MAX_ASK_CODE_POINTS}
          </span>
          <button type="submit" className={styles.submitButton} disabled={!canSubmit}>
            {cooldownSeconds > 0 ? `Wait ${cooldownSeconds}s` : loading ? 'Checking…' : 'Ask'}
          </button>
        </div>
      </form>

      {isOfflineOrDisconnected && (
        <p className={styles.lead} role="status">
          {connectionStatus === 'offline'
            ? "You're offline. Ask the Match requires an internet connection and is unavailable while offline."
            : connectionStatus === 'reconnecting'
              ? 'Syncing with match server… Ask the Match will re-enable once connected.'
              : 'Match server unreachable. Ask the Match is unavailable until connection returns.'}
        </p>
      )}

      {loading && (
        <div className={styles.answerBox} role="status" aria-live="polite">
          Checking persisted match records…
        </div>
      )}

      {answer && !loading && (
        <div className={styles.answerBox} role="status" aria-live="polite">
          {lastQuestion && <p className={styles.questionEcho}>Q: {lastQuestion}</p>}
          <p className={styles.answerText}>{answer}</p>
        </div>
      )}

      {error && !loading && (
        <div className={styles.errorBox} role="alert">
          <p className={styles.errorText}>{error}</p>
          {lastQuestion && cooldownSeconds === 0 && (
            <button type="button" className={styles.retryButton} onClick={onRetry}>
              Retry
            </button>
          )}
        </div>
      )}
    </section>
  );
}
