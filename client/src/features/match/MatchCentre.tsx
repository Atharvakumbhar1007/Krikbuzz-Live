import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ChatMessageDto,
  CommentaryEventDto,
  LeaderboardEventDto,
} from '../../../../shared/contracts';
import { MAX_LEGAL_BALLS_PER_INNINGS } from '../../../../shared/cricket';
import { Avatar } from '../../components/ui/Avatar';
import { EmptyState } from '../../components/ui/EmptyState';
import { Icon } from '../../components/ui/Icon';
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
import {
  computeChasingMetrics,
  filterDeliveries,
  getGranularDeliveryTone,
  resolveCommentaryBadge,
  type DeliveryFilter,
} from './matchViewHelpers';
import { TeamEmblem } from './TeamEmblem';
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
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryFilter>('all');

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
  const filteredFeed = filterDeliveries(
    reverseFeed.map((entry) => entry.ball),
    deliveryFilter,
  );
  const filteredSet =
    deliveryFilter === 'all' ? null : new Set(filteredFeed.map((ball) => ball.seq));
  const displayedEntries =
    filteredSet === null
      ? reverseFeed
      : reverseFeed.filter((entry) => filteredSet.has(entry.ball.seq));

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

  const chasingMetrics = match ? computeChasingMetrics(match) : null;
  const remainingBallsInInnings =
    match && displayScore && !match.inningsComplete && !match.matchComplete
      ? Math.max(0, MAX_LEGAL_BALLS_PER_INNINGS - displayScore.legalBalls)
      : null;

  const latestEntry = entries.length > 0 ? entries[entries.length - 1] ?? null : null;
  const latestTone = latestEntry ? getGranularDeliveryTone(latestEntry.ball) : null;
  const shouldAnimateLatest =
    Boolean(latestEntry?.animateLive) && connectionStatus === 'live' && !isOfflineSnapshot;
  const liveScoreHeaderTone =
    shouldAnimateLatest && (latestTone === 'four' || latestTone === 'six' || latestTone === 'wicket')
      ? latestTone
      : undefined;
  const latestBallDesc = latestEntry ? describeBallFactual(latestEntry.ball) : null;

  return (
    <div className={styles.wrapper}>
      <div className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">
        {state.announcement}
      </div>

      <section
        id="scoreboard-section"
        className={styles.scoreHeader}
        data-live-tone={liveScoreHeaderTone}
        aria-label="Match scoreboard"
      >
        <div className={styles.scoreTopRow}>
          <div className={styles.scoreTopLeft}>
            <span className={styles.simLabel}>{headerContextLabel}</span>
            {match && (
              <span className={styles.inningsTag}>
                {match.innings === 1 ? '1st Innings' : '2nd Innings'}
              </span>
            )}
          </div>
          <span className={styles.connPill} data-tone={statusInfo.tone}>
            <span className={styles.connDot} aria-hidden="true" />
            {statusInfo.label}
          </span>
        </div>

        {match && displayScore ? (
          <>
            <div className={styles.scoreHeroGrid}>
              <div className={styles.teamIdentityBlock}>
                <div className={styles.battingRow}>
                  <TeamEmblem teamName={match.battingTeam} size={40} />
                  <div className={styles.teamTitleStack}>
                    <div className={styles.battingBadgeRow}>
                      <p className={styles.battingTeam}>{match.battingTeam}</p>
                      <span className={styles.roleChipBatting}>Batting</span>
                    </div>
                    <div className={styles.bowlingRow}>
                      <TeamEmblem teamName={match.bowlingTeam} size={20} />
                      <span>vs {match.bowlingTeam} (Bowling)</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className={styles.scoreFiguresBlock}>
                <div
                  key={shouldAnimateLatest && latestEntry ? `score-${latestEntry.ball.seq}` : 'score-static'}
                  className={
                    shouldAnimateLatest
                      ? `${styles.scorePrimary} ${styles.scorePrimaryAnimated}`
                      : styles.scorePrimary
                  }
                >
                  <span className={styles.runsWickets}>
                    {displayScore.runs}/{displayScore.wickets}
                  </span>
                  <span className={styles.overs}>({displayScore.overs} ov)</span>
                </div>

                <div className={styles.metricsStrip}>
                  <div className={styles.metricCard}>
                    <span className={styles.metricLabel}>CRR</span>
                    <span className={styles.metricValue}>{displayScore.runRate.toFixed(2)}</span>
                  </div>
                  {chasingMetrics?.requiredRunRate && (
                    <div className={styles.metricCard}>
                      <span className={styles.metricLabel}>RRR</span>
                      <span className={styles.metricValue}>{chasingMetrics.requiredRunRate}</span>
                    </div>
                  )}
                  {remainingBallsInInnings !== null && (
                    <div className={styles.metricCard}>
                      <span className={styles.metricLabel}>Balls left</span>
                      <span className={styles.metricValue}>{remainingBallsInInnings}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {(match.target !== null || match.freeHit || latestEntry) && (
              <div className={styles.scoreFooterRow}>
                <div className={styles.chipRow}>
                  {chasingMetrics && (
                    <span className={styles.targetChip}>
                      Target {chasingMetrics.target}
                      {!match.matchComplete ? ` · Need ${chasingMetrics.runsNeeded}` : ''}
                    </span>
                  )}
                  {match.freeHit && !match.inningsComplete && (
                    <span className={styles.freeHitChip}>Free hit</span>
                  )}
                </div>

                {latestEntry && latestBallDesc && latestTone && (
                  <div className={styles.lastBallBar}>
                    <span>Last ball</span>
                    <span
                      key={shouldAnimateLatest ? `pill-${latestEntry.ball.seq}` : 'pill-static'}
                      className={
                        shouldAnimateLatest
                          ? `${styles.lastBallPill} ${styles.lastBallPillAnimated}`
                          : styles.lastBallPill
                      }
                      data-tone={latestTone}
                    >
                      {latestBallDesc.badge}
                    </span>
                    <span>
                      {latestBallDesc.headline} ({latestBallDesc.legalLabel})
                    </span>
                  </div>
                )}
              </div>
            )}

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
          <EmptyState
            icon="offline"
            title="No saved scorecard"
            description="No saved match score yet. Connect to load live updates."
          />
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
        <div className={styles.warnBanner} role="status">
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
              <EmptyState
                icon="cricketBall"
                title={match.matchComplete ? 'Match complete' : 'Innings break'}
                description={
                  match.matchComplete
                    ? 'New opening pair takes the crease on the next delivery.'
                    : 'Chasing openers take the crease on the next delivery.'
                }
              />
            ) : (
              <div className={styles.creaseGrid}>
                <div className={`${styles.playerSlot} ${styles.playerSlotStriker}`}>
                  <div className={styles.playerSlotTop}>
                    <span className={styles.playerRole}>Striker</span>
                    <span className={styles.strikerBadge} aria-label="On strike">
                      * On strike
                    </span>
                  </div>
                  <div className={styles.playerIdentity}>
                    <Avatar name={match.striker?.name ?? 'Striker'} size="sm" tone="emerald" />
                    <span className={styles.playerName}>{match.striker?.name ?? '—'}</span>
                  </div>
                </div>

                <div className={styles.playerSlot}>
                  <div className={styles.playerSlotTop}>
                    <span className={styles.playerRole}>Non-striker</span>
                  </div>
                  <div className={styles.playerIdentity}>
                    <Avatar name={match.nonStriker?.name ?? 'Non-striker'} size="sm" tone="slate" />
                    <span className={styles.playerName}>{match.nonStriker?.name ?? '—'}</span>
                  </div>
                </div>

                <div className={styles.playerSlot}>
                  <div className={styles.playerSlotTop}>
                    <span className={styles.playerRole}>Bowler</span>
                    <span className={styles.bowlerBadge}>Bowling</span>
                  </div>
                  <div className={styles.playerIdentity}>
                    <Avatar name={match.bowler?.name ?? 'Bowler'} size="sm" tone="cyan" />
                    <span className={styles.playerName}>{match.bowler?.name ?? '—'}</span>
                  </div>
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
            <span className={styles.cardSub}>Extras preserved separately</span>
          </div>

          <div
            className={styles.overStrip}
            role="list"
            aria-label={`Deliveries in over ${currentOver.overNumber}`}
          >
            {currentOver.entries.map((entry) => {
              const desc = describeBallFactual(entry.ball);
              const tone = getGranularDeliveryTone(entry.ball);
              return (
                <span
                  key={entry.ball.seq}
                  role="listitem"
                  className={styles.overBall}
                  data-tone={tone}
                  data-animate={entry.animateLive ? 'true' : 'false'}
                  title={desc.headline}
                  aria-label={`Over ${entry.ball.over}, ball ${desc.legalLabel}: ${desc.headline}`}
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

        <div className={styles.areaSide}>
          <div className={styles.sideAnchor} id="ask-section">
            <AskPanel
              id="ask-panel"
              question={ask.question}
              lastQuestion={ask.lastQuestion}
              answer={ask.answer}
              history={ask.history}
              loading={ask.loading}
              error={ask.error}
              cooldownSeconds={ask.cooldownSeconds}
              connectionStatus={connectionStatus}
              onQuestionChange={ask.setQuestion}
              onAsk={ask.ask}
              onRetry={ask.retry}
            />
          </div>

          <div className={styles.sideAnchor} id="predict-panel">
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

          <div className={styles.sideAnchor} id="leaderboard-panel">
            <LeaderboardPanel
              boardState={predictions.boardState}
              currentUserId={session?.user.id ?? null}
              onRetry={() => {
                void predictions.refreshLeaderboard();
              }}
            />
          </div>

          <div className={styles.sideAnchor} id="chat-section">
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
          </div>
        </div>

        <section
          id="feed-panel"
          className={`${styles.card} ${styles.areaFeed}`}
          aria-labelledby="feed-heading"
        >
          <div className={styles.feedHeaderControls}>
            <div>
              <h2 id="feed-heading" className={styles.cardTitle}>
                Recent deliveries
              </h2>
              <p className={styles.filterNote}>
                {reverseFeed.length > 0
                  ? `Showing ${displayedEntries.length} of ${reverseFeed.length} loaded balls`
                  : connectionStatus === 'offline'
                    ? 'Offline snapshot'
                    : 'Waiting for delivery stream'}
              </p>
            </div>

            {reverseFeed.length > 0 && (
              <div className={styles.filterGroup} role="group" aria-label="Filter loaded deliveries">
                <button
                  type="button"
                  className={styles.filterButton}
                  aria-pressed={deliveryFilter === 'all'}
                  onClick={() => setDeliveryFilter('all')}
                >
                  All
                </button>
                <button
                  type="button"
                  className={styles.filterButton}
                  aria-pressed={deliveryFilter === 'boundaries'}
                  onClick={() => setDeliveryFilter('boundaries')}
                >
                  Boundaries
                </button>
                <button
                  type="button"
                  className={styles.filterButton}
                  aria-pressed={deliveryFilter === 'wickets'}
                  onClick={() => setDeliveryFilter('wickets')}
                >
                  Wickets
                </button>
              </div>
            )}
          </div>

          {reverseFeed.length === 0 ? (
            <EmptyState
              icon="cricketBall"
              title="Waiting for deliveries"
              description={
                connectionStatus === 'loading'
                  ? 'Loading delivery history…'
                  : connectionStatus === 'offline'
                    ? 'Offline — connect to the internet to load live deliveries.'
                    : 'No balls bowled yet. First delivery arrives automatically.'
              }
            />
          ) : displayedEntries.length === 0 ? (
            <EmptyState
              icon="cricketBall"
              title="No matching balls in loaded window"
              description="No boundaries or wickets in the currently loaded recent deliveries."
              action={
                <button
                  type="button"
                  className={styles.filterButton}
                  onClick={() => setDeliveryFilter('all')}
                >
                  Show all loaded deliveries
                </button>
              }
            />
          ) : (
            <ol className={styles.feedList}>
              {displayedEntries.map((entry, idx) => {
                const { ball } = entry;
                const desc = describeBallFactual(ball);
                const tone = getGranularDeliveryTone(ball);
                const line = commentary.linesBySeq[ball.seq];
                const commStatus = commentary.statusBySeq[ball.seq];
                const commBadge = resolveCommentaryBadge(commentary.metaBySeq[ball.seq]);

                return (
                  <li
                    key={`${ball.matchId}-${ball.seq}`}
                    className={styles.feedItem}
                    data-tone={tone}
                    data-latest={deliveryFilter === 'all' && idx === 0 ? 'true' : 'false'}
                    data-animate={entry.animateLive ? 'true' : 'false'}
                  >
                    <div className={styles.feedBadgeCol}>
                      <span className={styles.feedBallBadge} data-tone={tone}>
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
                      {line ? (
                        <p className={styles.commentaryLine}>
                          <span
                            className={
                              commBadge.isAiFresh
                                ? styles.commentaryBadge
                                : `${styles.commentaryBadge} ${styles.commentaryBadgeNeutral}`
                            }
                          >
                            {commBadge.isAiFresh && <Icon name="sparkle" size={11} />}
                            <span>{commBadge.label}</span>
                          </span>
                          {line}
                        </p>
                      ) : commStatus === 'failed' ? (
                        <p className={styles.commentaryPending}>Match commentary unavailable</p>
                      ) : (
                        <p className={styles.commentaryPending}>Commentary pending…</p>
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

      <nav className={styles.mobileNav} aria-label="Match sections">
        <a className={styles.mobileNavLink} href="#scoreboard-section">
          <Icon name="live" size={16} />
          <span>Live</span>
        </a>
        <a className={styles.mobileNavLink} href="#predict-panel">
          <Icon name="target" size={16} />
          <span>Predict</span>
        </a>
        <a className={styles.mobileNavLink} href="#ask-panel">
          <Icon name="sparkle" size={16} />
          <span>Ask AI</span>
        </a>
        <a className={styles.mobileNavLink} href="#chat-panel">
          <Icon name="chat" size={16} />
          <span>Chat</span>
        </a>
        <a className={styles.mobileNavLink} href="#leaderboard-panel">
          <Icon name="trophy" size={16} />
          <span>Ranks</span>
        </a>
      </nav>
    </div>
  );
}
