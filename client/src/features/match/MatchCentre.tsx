import { useCallback, useEffect, useRef } from 'react';
import type {
  ChatMessageDto,
  CommentaryEventDto,
  LeaderboardEventDto,
} from '../../../../shared/contracts';
import { AskPanel } from '../ask/AskPanel';
import { useAsk } from '../ask/useAsk';
import { useAuth } from '../auth/authContextValue';
import { ChatPanel } from '../chat/ChatPanel';
import { useChat } from '../chat/useChat';
import { useCommentary } from '../commentary/useCommentary';
import { OfflineBanner } from '../offline/OfflineBanner';
import { LeaderboardPanel } from '../predictions/LeaderboardPanel';
import { PredictionsPanel } from '../predictions/PredictionsPanel';
import { usePredictions } from '../predictions/usePredictions';
import {
  describeBallFactual,
  selectCurrentOverEntries,
  type MatchConnectionStatus,
} from './matchStore';
import { useMatchFeed } from './useMatchFeed';
import styles from './MatchCentre.module.css';

export interface MatchDiagnosticsSnapshot {
  connectionStatus: MatchConnectionStatus;
  cycle: number | null;
  lastContiguousSeq: number;
  snapshotSeq: number | null;
  pendingAheadSnapshotSeq: number | null;
  leaderboardAsOfSeq: number;
  leaderboardCycle: number | null;
  nextPredictableLabel: string;
}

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

export function MatchCentre({
  onDiagnosticsChange,
}: {
  onDiagnosticsChange?: (diag: MatchDiagnosticsSnapshot) => void;
}) {
  const { session, clearSession, requestSignInFromMatch } = useAuth();

  const onLeaderboardEventRef = useRef<(event: LeaderboardEventDto) => void>(() => {});
  const onChatEventRef = useRef<(message: ChatMessageDto) => void>(() => {});
  const onCommentaryEventRef = useRef<(event: CommentaryEventDto) => void>(() => {});
  const onReconnectedRef = useRef<() => void>(() => {});

  const handleLeaderboardEvent = useCallback((event: LeaderboardEventDto) => {
    onLeaderboardEventRef.current(event);
  }, []);

  const handleChatEvent = useCallback((message: ChatMessageDto) => {
    onChatEventRef.current(message);
  }, []);

  const handleCommentaryEvent = useCallback((event: CommentaryEventDto) => {
    onCommentaryEventRef.current(event);
  }, []);

  const handleReconnected = useCallback(() => {
    onReconnectedRef.current();
  }, []);

  const { state, retry, refreshMatchSnapshot } = useMatchFeed('demo', {
    onLeaderboardEvent: handleLeaderboardEvent,
    onChatEvent: handleChatEvent,
    onCommentaryEvent: handleCommentaryEvent,
    onReconnected: handleReconnected,
  });

  const predictions = usePredictions({
    matchId: 'demo',
    session,
    currentCycle: state.match?.cycle ?? null,
    onUnauthorized: clearSession,
    onRefreshEligibility: refreshMatchSnapshot,
  });

  const chat = useChat({
    matchId: 'demo',
    session,
    onUnauthorized: clearSession,
  });

  const commentary = useCommentary('demo');
  const ask = useAsk('demo');

  useEffect(() => {
    onLeaderboardEventRef.current = predictions.handleLeaderboardEvent;
  }, [predictions.handleLeaderboardEvent]);

  useEffect(() => {
    onChatEventRef.current = chat.handleChatEvent;
  }, [chat.handleChatEvent]);

  useEffect(() => {
    onCommentaryEventRef.current = commentary.handleCommentaryEvent;
  }, [commentary.handleCommentaryEvent]);

  const onPredictionsReconnect = predictions.handleReconnected;
  const onChatReconnect = chat.handleReconnected;
  const onCommentaryReconnect = commentary.handleReconnected;
  useEffect(() => {
    onReconnectedRef.current = () => {
      onPredictionsReconnect();
      onChatReconnect();
      onCommentaryReconnect();
    };
  }, [onPredictionsReconnect, onChatReconnect, onCommentaryReconnect]);

  const {
    match,
    displayScore,
    entries,
    connectionStatus,
    caughtUpNotice,
    resyncedNotice,
    error,
    isOfflineSnapshot,
    lastSavedAtMs,
    offlineRestoreChecked,
  } = state;
  const statusInfo = STATUS_META[connectionStatus];
  const currentOver = selectCurrentOverEntries(entries, match, displayScore);
  const reverseFeed = [...entries].reverse();

  // Prefer authoritative live match summary nextPredictable; fall back to private /me snapshot.
  const nextPredictable =
    match !== null
      ? match.nextPredictable
      : predictions.myState.serverNextPredictable;

  const isConnectionReady =
    !isOfflineSnapshot && (connectionStatus === 'live' || connectionStatus === 'connecting');

  const headerContextLabel =
    connectionStatus === 'live'
      ? 'Simulated live'
      : connectionStatus === 'offline' || isOfflineSnapshot
        ? match
          ? 'Saved offline'
          : 'Offline'
        : connectionStatus === 'reconnecting'
          ? match
            ? 'Syncing score'
            : 'Reconnecting'
          : connectionStatus === 'stale'
            ? 'Stale snapshot'
            : connectionStatus === 'unavailable'
              ? match
                ? 'Saved snapshot'
                : 'Unavailable'
              : 'Connecting';

  useEffect(() => {
    onDiagnosticsChange?.({
      connectionStatus,
      cycle: match?.cycle ?? null,
      lastContiguousSeq: state.lastContiguousSeq,
      snapshotSeq: match?.lastSeq ?? null,
      pendingAheadSnapshotSeq: state.pendingAheadSnapshot?.lastSeq ?? null,
      leaderboardAsOfSeq: predictions.boardState.asOfSeq,
      leaderboardCycle: predictions.boardState.cycle,
      nextPredictableLabel: nextPredictable
        ? `Cycle ${nextPredictable.cycle}, Inn ${nextPredictable.innings}, Over ${nextPredictable.over}`
        : 'Closed',
    });
  }, [
    onDiagnosticsChange,
    connectionStatus,
    match?.cycle,
    match?.lastSeq,
    state.lastContiguousSeq,
    state.pendingAheadSnapshot?.lastSeq,
    predictions.boardState.asOfSeq,
    predictions.boardState.cycle,
    nextPredictable,
  ]);

  const runsNeeded =
    match && match.target !== null && displayScore
      ? Math.max(0, match.target - displayScore.runs)
      : null;

  return (
    <div className={styles.wrapper}>
      <div className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">
        {state.announcement}
      </div>

      {/* Sticky broadcast scoreboard header (fan-facing; technical sequence ids live in Diagnostics) */}
      <section className={styles.scoreHeader} aria-label="Match scoreboard">
        <div className={styles.scoreTopRow}>
          <span className={styles.simLabel}>{headerContextLabel}</span>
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
                {match.innings === 1 ? '1st Innings' : '2nd Innings'}
              </span>
            </div>
            <p className={styles.versusLine}>vs {match.bowlingTeam}</p>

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
            </div>

            {match.matchComplete && match.lastResult && (
              <p className={styles.resultBanner}>
                {match.lastResult.summary} Next match begins on the next delivery.
              </p>
            )}
            {match.inningsComplete && !match.matchComplete && (
              <p className={styles.resultBanner}>
                Innings complete ({displayScore.runs}/{displayScore.wickets} in {displayScore.overs}{' '}
                ov). Chase begins on the next delivery.
              </p>
            )}
          </>
        ) : (connectionStatus === 'offline' || connectionStatus === 'unavailable') &&
          offlineRestoreChecked ? (
          <p className={styles.emptyText}>
            No saved match score yet. Connect to load live updates.
          </p>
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
            : ''}
        </div>
      )}

      {!caughtUpNotice && resyncedNotice && (
        <div className={styles.caughtUpBanner} role="status">
          Latest match score restored from server (seq {resyncedNotice.toSeq}).
        </div>
      )}

      {connectionStatus === 'stale' && (
        <div className={styles.warnBanner}>
          No new delivery received for over 10 seconds. Checking feed health…
        </div>
      )}

      <OfflineBanner
        connectionStatus={connectionStatus}
        hasSavedMatch={match !== null}
        lastSavedAtMs={lastSavedAtMs}
        offlineRestoreChecked={offlineRestoreChecked}
        error={error}
        onRetry={retry}
      />

      {/* Responsive layout: single column on phones (predictions below over), two columns on desktop */}
      <div className={styles.dashboardGrid}>
        {match && (
          <section className={`${styles.card} ${styles.areaCrease}`} aria-labelledby="crease-heading">
            <div className={styles.cardHeader}>
              <h2 id="crease-heading" className={styles.cardTitle}>
                At the crease
              </h2>
              <span className={styles.cardSub}>
                {match.innings === 1 ? '1st innings' : '2nd innings'}
              </span>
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

        <section className={`${styles.card} ${styles.areaOver}`} aria-labelledby="over-heading">
          <div className={styles.cardHeader}>
            <h2 id="over-heading" className={styles.cardTitle}>
              Over {currentOver.overNumber}
            </h2>
            <span className={styles.cardSub}>Extras retained</span>
          </div>

          <div
            className={styles.overStrip}
            role="list"
            aria-label={`Deliveries in over ${currentOver.overNumber}`}
          >
            {currentOver.entries.map((entry) => {
              const desc = describeBallFactual(entry.ball);
              return (
                <span
                  key={entry.ball.seq}
                  role="listitem"
                  className={styles.overBall}
                  data-tone={desc.tone}
                  data-animate={entry.animateLive ? 'true' : 'false'}
                  title={desc.headline}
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

        <nav className={styles.mobileJumpBar} aria-label="Match sections">
          <a className={styles.jumpPill} href="#ask-panel">
            Ask AI
          </a>
          <a className={styles.jumpPill} href="#chat-panel">
            Chat
          </a>
          <a className={styles.jumpPill} href="#predict-panel">
            Predict
          </a>
          <a className={styles.jumpPill} href="#feed-panel">
            Balls
          </a>
        </nav>

        <div className={styles.areaSide}>
          <AskPanel
            id="ask-panel"
            question={ask.question}
            lastQuestion={ask.lastQuestion}
            answer={ask.answer}
            loading={ask.loading}
            error={ask.error}
            cooldownSeconds={ask.cooldownSeconds}
            connectionStatus={connectionStatus}
            onQuestionChange={ask.setQuestion}
            onAsk={ask.ask}
            onRetry={ask.retry}
          />

          <ChatPanel
            id="chat-panel"
            session={session}
            isConnectionReady={isConnectionReady}
            messages={chat.messages}
            hasMore={chat.hasMore}
            loading={chat.loading}
            loadingOlder={chat.loadingOlder}
            loadError={chat.loadError}
            sending={chat.sending}
            feedback={chat.feedback}
            cooldownSeconds={chat.cooldownSeconds}
            announcement={chat.announcement}
            draft={chat.draft}
            onDraftChange={chat.setDraft}
            onSend={chat.sendMessage}
            onLoadOlder={chat.loadOlder}
            onRetryLoad={() => {
              void chat.refreshLatestHistory();
            }}
            onSignInRequested={requestSignInFromMatch}
          />

          <div id="predict-panel">
            <PredictionsPanel
              session={session}
              nextPredictable={nextPredictable}
              matchComplete={match?.matchComplete ?? false}
              inningsComplete={match?.inningsComplete ?? false}
              isConnectionReady={isConnectionReady}
              myState={predictions.myState}
              onSubmit={predictions.submitPrediction}
              onSignInRequested={requestSignInFromMatch}
              onRetryHistory={() => {
                void predictions.refreshMyPredictions();
              }}
            />
          </div>

          <LeaderboardPanel
            boardState={predictions.boardState}
            currentUserId={session?.user.id ?? null}
            onRetry={() => {
              void predictions.refreshLeaderboard();
            }}
          />
        </div>

        <section
          id="feed-panel"
          className={`${styles.card} ${styles.areaFeed}`}
          aria-labelledby="feed-heading"
        >
          <div className={styles.cardHeader}>
            <h2 id="feed-heading" className={styles.cardTitle}>
              Recent deliveries
            </h2>
            <span className={styles.cardSub}>
              {reverseFeed.length > 0
                ? `${reverseFeed.length} shown`
                : connectionStatus === 'offline'
                  ? 'Offline'
                  : 'Live stream'}
            </span>
          </div>

          {reverseFeed.length === 0 ? (
            <p className={styles.emptyText}>
              {connectionStatus === 'loading'
                ? 'Loading delivery history…'
                : connectionStatus === 'offline'
                  ? 'Offline — connect to the internet to load live deliveries.'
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
                      {commentary.linesBySeq[ball.seq] ? (
                        <p className={styles.commentaryLine}>
                          <span className={styles.commentaryBadge}>AI</span>{' '}
                          {commentary.linesBySeq[ball.seq]}
                        </p>
                      ) : commentary.statusBySeq[ball.seq] === 'failed' ? (
                        <p className={styles.commentaryPending}>AI commentary unavailable</p>
                      ) : (
                        <p className={styles.commentaryPending}>No commentary available yet</p>
                      )}
                      <div className={styles.feedTagsRow}>
                        <span className={styles.feedTag}>
                          {ball.innings === 1 ? '1st Inn' : '2nd Inn'} · Over {ball.over}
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
    </div>
  );
}
