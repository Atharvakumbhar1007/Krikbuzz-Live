import { useId, useState, type FormEvent } from 'react';
import type {
  NextPredictable,
  PredictionBucket,
  PredictionDto,
} from '../../../../shared/contracts';
import { Icon } from '../../components/ui/Icon';
import type { AuthSession } from '../auth/authContextValue';
import type { MyPredictionsState } from './usePredictions';
import styles from './Predictions.module.css';

const BUCKET_OPTIONS: ReadonlyArray<{
  value: PredictionBucket;
  label: string;
  hint: string;
}> = [
  { value: '0-5', label: '0–5 runs', hint: 'Quiet over' },
  { value: '6-10', label: '6–10 runs', hint: 'Steady over' },
  { value: '11+', label: '11+ runs', hint: 'Big over' },
];

function formatBucketLabel(bucket: PredictionBucket): string {
  if (bucket === '0-5') return '0–5';
  if (bucket === '6-10') return '6–10';
  return '11+';
}

export interface PredictionsPanelProps {
  session: AuthSession | null;
  nextPredictable: NextPredictable | null;
  matchComplete: boolean;
  inningsComplete: boolean;
  isConnectionReady: boolean;
  myState: MyPredictionsState;
  onSubmit: (target: NextPredictable, bucket: PredictionBucket) => Promise<boolean>;
  onSignInRequested: () => void;
  onRetryHistory: () => void;
}

export function PredictionsPanel({
  session,
  nextPredictable,
  matchComplete,
  inningsComplete,
  isConnectionReady,
  myState,
  onSubmit,
  onSignInRequested,
  onRetryHistory,
}: PredictionsPanelProps) {
  const idPrefix = useId();
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');

  const existingPickForTarget: PredictionDto | undefined =
    session && nextPredictable
      ? myState.predictions.find(
          (p) =>
            p.cycle === nextPredictable.cycle &&
            p.innings === nextPredictable.innings &&
            p.over === nextPredictable.over,
        )
      : undefined;

  const recentPicks = myState.predictions.slice(0, 6);
  const canSubmit =
    Boolean(session) &&
    nextPredictable !== null &&
    !existingPickForTarget &&
    isConnectionReady &&
    !myState.submitting;

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || !nextPredictable) {
      return;
    }
    await onSubmit(nextPredictable, selectedBucket);
  }

  return (
    <section className={styles.card} aria-labelledby={`${idPrefix}-heading`}>
      <div className={styles.cardHeader}>
        <div className={styles.titleGroup}>
          <span className={styles.iconBox}>
            <Icon name="target" size={16} />
          </span>
          <h2 id={`${idPrefix}-heading`} className={styles.cardTitle}>
            Predict next over
          </h2>
        </div>
        {nextPredictable ? (
          <span className={styles.windowPill}>
            Inn {nextPredictable.innings} · Over {nextPredictable.over}
          </span>
        ) : (
          <span className={styles.closedPill}>Closed</span>
        )}
      </div>

      <p className={styles.subCopy}>
        Correct bucket <strong>+10 pts</strong> · Adjacent <strong>+3 pts</strong> · Miss{' '}
        <strong>0 pts</strong>. Locks automatically on the first delivery.
      </p>

      {!nextPredictable ? (
        <div className={styles.infoBox}>
          {matchComplete
            ? 'Match complete. Predictions open again when the next match cycle begins.'
            : inningsComplete
              ? 'Innings break. Waiting for the next eligible over.'
              : 'No over is open for predictions right now. Next window opens at the start of the next cycle.'}
        </div>
      ) : !session ? (
        <div className={styles.signInBox}>
          <p className={styles.signInText}>
            {isConnectionReady
              ? `Innings ${nextPredictable.innings}, Over ${nextPredictable.over} is open. Sign in to lock in your call and climb the live leaderboard.`
              : 'Predictions require a live internet connection and are unavailable while offline or syncing.'}
          </p>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={!isConnectionReady}
            onClick={onSignInRequested}
          >
            Sign in to predict
          </button>
        </div>
      ) : existingPickForTarget ? (
        <div className={styles.lockedPickBox} role="status">
          <span className={styles.lockedPickBadge}>Submitted</span>
          <p className={styles.lockedPickText}>
            Your call for Innings {nextPredictable.innings}, Over {nextPredictable.over} is{' '}
            <strong>{formatBucketLabel(existingPickForTarget.bucket)} runs</strong>.
          </p>
          <p className={styles.lockedPickMeta}>
            {existingPickForTarget.status === 'pending'
              ? 'Waiting for this over to finish for automatic scoring.'
              : existingPickForTarget.status === 'settled'
                ? `Actual ${existingPickForTarget.actualRuns ?? 0} runs · +${existingPickForTarget.points ?? 0} pts`
                : 'Void — this over never started.'}
          </p>
        </div>
      ) : (
        <form
          className={styles.form}
          onSubmit={(event) => {
            void handleFormSubmit(event);
          }}
        >
          <fieldset className={styles.radioGroup} disabled={myState.submitting || !isConnectionReady}>
            <legend className={styles.radioLegend}>
              Total runs in Innings {nextPredictable.innings}, Over {nextPredictable.over}
            </legend>
            <div className={styles.bucketGrid}>
              {BUCKET_OPTIONS.map((option) => {
                const inputId = `${idPrefix}-bucket-${option.value}`;
                const active = selectedBucket === option.value;
                return (
                  <label
                    key={option.value}
                    htmlFor={inputId}
                    className={styles.bucketOption}
                    data-selected={active ? 'true' : 'false'}
                  >
                    <input
                      id={inputId}
                      type="radio"
                      name={`${idPrefix}-bucket`}
                      value={option.value}
                      checked={active}
                      onChange={() => setSelectedBucket(option.value)}
                      className={styles.radioInput}
                    />
                    <span className={styles.bucketLabel}>{option.label}</span>
                    <span className={styles.bucketHint}>{option.hint}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {!isConnectionReady && (
            <p className={styles.warnText}>
              Offline or waiting for a live connection. Predictions are paused until the feed
              reconnects.
            </p>
          )}

          <button type="submit" className={styles.primaryButton} disabled={!canSubmit}>
            {myState.submitting
              ? 'Submitting…'
              : `Lock in ${formatBucketLabel(selectedBucket)} runs`}
          </button>
        </form>
      )}

      {myState.submitNotice && (
        <div className={styles.successBanner} role="status">
          {myState.submitNotice}
        </div>
      )}

      {myState.submitError && (
        <div className={styles.errorBanner} role="alert">
          {myState.submitError}
        </div>
      )}

      {session && (
        <div className={styles.historyBlock}>
          <div className={styles.historyHeader}>
            <h3 className={styles.historyTitle}>Your picks</h3>
            {myState.error && (
              <button type="button" className={styles.linkButton} onClick={onRetryHistory}>
                Retry
              </button>
            )}
          </div>

          {myState.loading && recentPicks.length === 0 ? (
            <p className={styles.emptyText}>Loading your predictions…</p>
          ) : myState.error && recentPicks.length === 0 ? (
            <p className={styles.warnText}>{myState.error}</p>
          ) : recentPicks.length === 0 ? (
            <p className={styles.emptyText}>No predictions placed yet. Pick the next over above.</p>
          ) : (
            <ul className={styles.historyList}>
              {recentPicks.map((pick) => (
                <li key={pick.id} className={styles.historyItem} data-status={pick.status}>
                  <div className={styles.historyTop}>
                    <span className={styles.historyOver}>
                      Inn {pick.innings} · Ov {pick.over}
                      <span className={styles.historyCycle}> (Cyc {pick.cycle})</span>
                    </span>
                    <span className={styles.historyBadge} data-status={pick.status}>
                      {pick.status === 'settled'
                        ? `+${pick.points ?? 0} pts`
                        : pick.status === 'void'
                          ? 'Void'
                          : 'Pending'}
                    </span>
                  </div>
                  <p className={styles.historyDetail}>
                    {pick.status === 'settled' && pick.actualRuns !== null && pick.actualBucket
                      ? `Picked ${formatBucketLabel(pick.bucket)} · Actual ${pick.actualRuns} runs (${formatBucketLabel(pick.actualBucket)})`
                      : pick.status === 'void'
                        ? `Picked ${formatBucketLabel(pick.bucket)} · Over never started`
                        : `Picked ${formatBucketLabel(pick.bucket)} runs · Waiting for over end`}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
