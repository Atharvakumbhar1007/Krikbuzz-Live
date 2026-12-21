import { useId } from 'react';
import type { LeaderboardState } from './usePredictions';
import styles from './Predictions.module.css';

export interface LeaderboardPanelProps {
  boardState: LeaderboardState;
  currentUserId: string | null;
  onRetry: () => void;
}

export function LeaderboardPanel({
  boardState,
  currentUserId,
  onRetry,
}: LeaderboardPanelProps) {
  const idPrefix = useId();
  const { entries, cycle, loading, error } = boardState;

  return (
    <section className={styles.card} aria-labelledby={`${idPrefix}-heading`}>
      <div className={styles.cardHeader}>
        <h2 id={`${idPrefix}-heading`} className={styles.cardTitle}>
          Leaderboard
        </h2>
        {cycle !== null && <span className={styles.cycleTag}>Cycle {cycle}</span>}
      </div>

      {loading && entries.length === 0 ? (
        <p className={styles.emptyText}>Loading standings…</p>
      ) : error && entries.length === 0 ? (
        <div className={styles.boardError}>
          <p className={styles.warnText}>{error}</p>
          <button type="button" className={styles.secondaryButton} onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : entries.length === 0 ? (
        <p className={styles.emptyText}>
          No settled predictions yet{cycle !== null ? ` in Cycle ${cycle}` : ''}. Rankings update
          automatically at the end of each over.
        </p>
      ) : (
        <>
          <ol className={styles.boardList}>
            {entries.map((entry) => {
              const isSelf = currentUserId !== null && entry.userId === currentUserId;
              return (
                <li
                  key={entry.userId}
                  className={styles.boardRow}
                  data-self={isSelf ? 'true' : 'false'}
                >
                  <span className={styles.rankCell} aria-label={`Rank ${entry.rank}`}>
                    #{entry.rank}
                  </span>
                  <span className={styles.nameCell}>
                    {entry.name}
                    {isSelf && <span className={styles.youChip}>You</span>}
                  </span>
                  <span className={styles.pointsCell}>{entry.points} pts</span>
                </li>
              );
            })}
          </ol>
          {error && (
            <div className={styles.boardInlineError}>
              <span>{error}</span>
              <button type="button" className={styles.linkButton} onClick={onRetry}>
                Retry
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
