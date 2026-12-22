import { useId } from 'react';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Icon } from '../../components/ui/Icon';
import { Skeleton } from '../../components/ui/Skeleton';
import { splitLeaderboardPodium } from '../match/matchViewHelpers';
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
  const { podium, rest } = splitLeaderboardPodium(entries);

  return (
    <section className={styles.card} aria-labelledby={`${idPrefix}-heading`}>
      <div className={styles.cardHeader}>
        <div className={styles.titleGroup}>
          <span className={styles.iconBox}>
            <Icon name="trophy" size={16} />
          </span>
          <h2 id={`${idPrefix}-heading`} className={styles.cardTitle}>
            Leaderboard
          </h2>
        </div>
        {cycle !== null && <span className={styles.cycleTag}>Cycle {cycle}</span>}
      </div>

      {loading && entries.length === 0 ? (
        <div style={{ display: 'grid', gap: '8px' }} aria-label="Loading standings">
          <Skeleton height="36px" />
          <Skeleton height="36px" />
        </div>
      ) : error && entries.length === 0 ? (
        <div className={styles.boardError}>
          <p className={styles.warnText}>{error}</p>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : entries.length === 0 ? (
        <EmptyState
          icon="trophy"
          title="No scored predictions yet"
          description={`No settled predictions yet${cycle !== null ? ` in Cycle ${cycle}` : ''}. Standings update automatically at the end of each over.`}
        />
      ) : (
        <>
          {podium.length === 3 && (
            <div className={styles.podiumGrid} aria-label="Top three predictors">
              {podium.map((entry) => {
                const isSelf = currentUserId !== null && entry.userId === currentUserId;
                return (
                  <div
                    key={entry.userId}
                    className={styles.podiumCard}
                    data-rank={entry.rank}
                    data-self={isSelf ? 'true' : 'false'}
                  >
                    <span className={styles.podiumRank} aria-label={`Rank ${entry.rank}`}>
                      #{entry.rank}
                    </span>
                    <Avatar
                      name={entry.name}
                      size="md"
                      tone={entry.rank === 1 ? 'amber' : undefined}
                    />
                    <span className={styles.podiumName} title={entry.name}>
                      {entry.name}
                      {isSelf ? ' (You)' : ''}
                    </span>
                    <span className={styles.podiumPoints}>{entry.points} pts</span>
                  </div>
                );
              })}
            </div>
          )}

          {rest.length > 0 && (
            <ol className={styles.boardList}>
              {rest.map((entry) => {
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
                    <div className={styles.nameGroup}>
                      <Avatar name={entry.name} size="sm" />
                      <span className={styles.nameCell}>
                        {entry.name}
                        {isSelf && <span className={styles.youChip}>You</span>}
                      </span>
                    </div>
                    <span className={styles.pointsCell}>{entry.points} pts</span>
                  </li>
                );
              })}
            </ol>
          )}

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
