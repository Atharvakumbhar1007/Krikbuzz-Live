import {
  describeBallFactual,
  selectCurrentOverEntries,
  type MatchConnectionStatus,
} from './matchStore';
import { useMatchFeed } from './useMatchFeed';
import styles from './MatchCentre.module.css';

const STATUS_META: Record<MatchConnectionStatus, { label: string; tone: string }> = {
  loading: { label: 'Loading', tone: 'warn' },
  connecting: { label: 'Connecting', tone: 'warn' },
  live: { label: 'Live', tone: 'live' },
  reconnecting: { label: 'Reconnecting', tone: 'warn' },
  stale: { label: 'Stale', tone: 'warn' },
  offline: { label: 'Offline', tone: 'error' },
  unavailable: { label: 'Unavailable', tone: 'error' },
};

function formatTimeUtcLocal(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function MatchCentre() {
  const { state, retry } = useMatchFeed('demo');
  const { match, displayScore, entries, connectionStatus, caughtUpNotice, error } = state;
  const statusInfo = STATUS_META[connectionStatus];
  const currentOver = selectCurrentOverEntries(entries, match, displayScore);
  const reverseFeed = [...entries].reverse();

  const runsNeeded =
    match && match.target !== null && displayScore
      ? Math.max(0, match.target - displayScore.runs)
      : null;

  return (
    <div className={styles.wrapper}>
      <div className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">
        {state.announcement}
      </div>

      {/* Sticky broadcast scoreboard header */}
      <section className={styles.scoreHeader} aria-label="Live scoreboard">
        <div className={styles.scoreTopRow}>
          <span className={styles.simLabel}>Simulated live</span>
          <span className={styles.connPill} data-tone={statusInfo.tone}>
            <span className={styles.connDot} aria-hidden="true" />
            {statusInfo.label}
          </span>
        </div>

        {match && displayScore ? (
          <>
            <div className={styles.matchMetaRow}>
              <p className={styles.battingTeam}>{match.battingTeam}</p>
              <span className={styles.inningsTag}>
                {match.innings === 1 ? '1st Inn' : '2nd Inn'} · Cycle {match.cycle}
              </span>
            </div>
            <p className={styles.versusLine}>
              vs {match.bowlingTeam}
            </p>

            <div className={styles.scoreMainRow}>
              <div className={styles.scorePrimary}>
                <span className={styles.runsWickets}>
                  {displayScore.runs}/{displayScore.wickets}
                </span>
                <span className={styles.overs}>({displayScore.overs} ov)</span>
              </div>
              <div className={styles.rateBlock}>
                <span className={styles.rateLabel}>CRR</span>
                <span className={styles.rateValue}>{displayScore.runRate.toFixed(2)}</span>
              </div>
            </div>

            <div className={styles.chipRow}>
              {match.target !== null && (
                <span className={styles.targetChip}>
                  Target {match.target}
                  {runsNeeded !== null && !match.matchComplete ? ` · Need ${runsNeeded}` : ''}
                </span>
              )}
              {match.freeHit && !match.inningsComplete && (
                <span className={styles.freeHitChip}>Free hit</span>
              )}
              <span className={styles.seqChip}>seq {state.lastContiguousSeq}</span>
            </div>

            {match.matchComplete && match.lastResult && (
              <p className={styles.resultBanner}>
                {match.lastResult.summary} Next match cycle begins on the next delivery.
              </p>
            )}
            {match.inningsComplete && !match.matchComplete && (
              <p className={styles.resultBanner}>
                Innings complete ({displayScore.runs}/{displayScore.wickets} in {displayScore.overs}{' '}
                ov). Chase begins on the next delivery.
              </p>
            )}
          </>
        ) : (
          <div className={styles.skeletonBlock} aria-label="Loading match score">
            <div className={styles.skeletonLineWide} />
            <div className={styles.skeletonScore} />
            <div className={styles.skeletonLineShort} />
          </div>
        )}
      </section>

      {caughtUpNotice && (
        <div className={styles.caughtUpBanner} role="status">
          Caught up on {caughtUpNotice.count} {caughtUpNotice.count === 1 ? 'ball' : 'balls'}
          {caughtUpNotice.wickets > 0
            ? ` · ${caughtUpNotice.wickets} ${caughtUpNotice.wickets === 1 ? 'wicket' : 'wickets'}`
            : ''}{' '}
          (seq {caughtUpNotice.fromSeq}–{caughtUpNotice.toSeq})
        </div>
      )}

      {connectionStatus === 'stale' && (
        <div className={styles.warnBanner}>
          No new delivery received for over 10 seconds. Checking feed health…
        </div>
      )}

      {(connectionStatus === 'offline' || connectionStatus === 'unavailable' || error) && (
        <div className={styles.errorBanner} role="alert">
          <p className={styles.errorText}>
            {error ??
              (connectionStatus === 'offline'
                ? 'Offline — waiting for network connection to replay missed deliveries.'
                : 'Live feed unavailable.')}
          </p>
          <button type="button" className={styles.retryButton} onClick={retry}>
            Retry
          </button>
        </div>
      )}

      {/* Active crease snapshot (always sourced from consistent REST snapshot, never pre-delivery ball DTO) */}
      {match && (
        <section className={styles.card} aria-labelledby="crease-heading">
          <div className={styles.cardHeader}>
            <h2 id="crease-heading" className={styles.cardTitle}>
              At the crease
            </h2>
            <span className={styles.cardSub}>Snapshot seq {match.lastSeq}</span>
          </div>

          {match.inningsComplete ? (
            <p className={styles.emptyText}>
              {match.matchComplete
                ? 'Match completed. New opening pair takes the crease on the next delivery.'
                : 'Innings break. Chasing openers take the crease on the next delivery.'}
            </p>
          ) : (
            <div className={styles.creaseGrid}>
              <div className={styles.playerSlot}>
                <span className={styles.playerRole}>Striker *</span>
                <span className={styles.playerName}>{match.striker?.name ?? '—'}</span>
              </div>
              <div className={styles.playerSlot}>
                <span className={styles.playerRole}>Non-striker</span>
                <span className={styles.playerName}>{match.nonStriker?.name ?? '—'}</span>
              </div>
              <div className={styles.playerSlot}>
                <span className={styles.playerRole}>Bowler</span>
                <span className={styles.playerName}>{match.bowler?.name ?? '—'}</span>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Current over strip retaining illegal extra deliveries alongside 6 legal slots */}
      <section className={styles.card} aria-labelledby="over-heading">
        <div className={styles.cardHeader}>
          <h2 id="over-heading" className={styles.cardTitle}>
            Over {currentOver.overNumber}
          </h2>
          <span className={styles.cardSub}>Extras retained</span>
        </div>

        <div className={styles.overStrip} role="list" aria-label={`Deliveries in over ${currentOver.overNumber}`}>
          {currentOver.entries.map((entry) => {
            const desc = describeBallFactual(entry.ball);
            return (
              <span
                key={entry.ball.seq}
                role="listitem"
                className={styles.overBall}
                data-tone={desc.tone}
                data-animate={entry.animateLive ? 'true' : 'false'}
                title={`seq ${entry.ball.seq}: ${desc.headline}`}
              >
                {desc.badge}
              </span>
            );
          })}
          {Array.from({ length: currentOver.emptyLegalSlots }).map((_, idx) => (
            <span
              key={`empty-${idx}`}
              className={styles.overBallEmpty}
              aria-hidden="true"
            />
          ))}
        </div>
      </section>

      {/* Chronological delivery history (factual descriptions only — zero invented commentary) */}
      <section className={styles.card} aria-labelledby="feed-heading">
        <div className={styles.cardHeader}>
          <h2 id="feed-heading" className={styles.cardTitle}>
            Recent deliveries
          </h2>
          <span className={styles.cardSub}>
            {reverseFeed.length > 0 ? `${reverseFeed.length} shown` : 'Live stream'}
          </span>
        </div>

        {reverseFeed.length === 0 ? (
          <p className={styles.emptyText}>
            {connectionStatus === 'loading'
              ? 'Loading delivery history…'
              : 'No balls bowled yet. First delivery arrives automatically.'}
          </p>
        ) : (
          <ol className={styles.feedList}>
            {reverseFeed.map((entry) => {
              const { ball } = entry;
              const desc = describeBallFactual(ball);
              return (
                <li
                  key={`${ball.matchId}-${ball.seq}`}
                  className={styles.feedItem}
                  data-tone={desc.tone}
                  data-animate={entry.animateLive ? 'true' : 'false'}
                >
                  <div className={styles.feedBadgeCol}>
                    <span className={styles.feedBallBadge} data-tone={desc.tone}>
                      {desc.badge}
                    </span>
                    <span className={styles.feedOverLabel}>{desc.legalLabel}</span>
                  </div>

                  <div className={styles.feedBody}>
                    <div className={styles.feedHeadlineRow}>
                      <span className={styles.feedHeadline}>{desc.headline}</span>
                      <span className={styles.feedScore}>
                        {ball.score.runs}/{ball.score.wickets}
                      </span>
                    </div>
                    <p className={styles.feedMeta}>{desc.meta}</p>
                    <div className={styles.feedTagsRow}>
                      <span className={styles.feedTag}>
                        Inn {ball.innings} · Cyc {ball.cycle} · #{ball.seq}
                      </span>
                      <span className={styles.feedTime}>
                        {formatTimeUtcLocal(ball.occurredAt)}
                      </span>
                      {entry.isReplayed && (
                        <span className={styles.replayTag}>Replayed</span>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
