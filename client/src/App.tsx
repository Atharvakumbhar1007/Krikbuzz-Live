import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthProvider } from './features/auth/AuthContext';
import { useAuth } from './features/auth/authContextValue';
import { AuthPanel } from './features/auth/AuthPanel';
import {
  MatchCentre,
  type MatchDiagnosticsSnapshot,
} from './features/match/MatchCentre';
import { InstallAppButton } from './features/pwa/InstallAppButton';
import { registerPwa } from './features/pwa/registerPwa';
import { UpdateAvailable } from './features/pwa/UpdateAvailable';
import {
  createHealthChecker,
  type ConnectionState,
  type HealthCheckSnapshot,
  type HealthChecker,
} from './healthClient';
import styles from './App.module.css';

type AppView = 'match' | 'account' | 'status';

const REQUEST_TIMEOUT_MS = 5000;

function formatCheckedTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getStatusCopy(state: ConnectionState): { label: string; announcement: string } {
  switch (state) {
    case 'checking':
      return {
        label: 'Checking',
        announcement: 'Checking API server health.',
      };
    case 'connected':
      return {
        label: 'Connected',
        announcement: 'API server is connected and healthy.',
      };
    case 'unavailable':
      return {
        label: 'Unavailable',
        announcement: 'API server is unavailable. Use Retry to check again.',
      };
  }
}

function AppShell({
  view,
  setView,
}: {
  view: AppView;
  setView: (next: AppView) => void;
}) {
  const { session } = useAuth();
  const [snapshot, setSnapshot] = useState<HealthCheckSnapshot>({
    state: 'checking',
    detail: 'Contacting GET /api/health on the current origin.',
    checkedAt: null,
    httpStatus: null,
  });
  const [matchDiag, setMatchDiag] = useState<MatchDiagnosticsSnapshot | null>(null);
  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [updateReady, setUpdateReady] = useState(false);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const applyUpdateRef = useRef<(() => void) | null>(null);
  const checkerRef = useRef<HealthChecker | null>(null);

  const handleRetry = useCallback(() => {
    void checkerRef.current?.check({ emitChecking: true });
  }, []);

  const handleDiagnosticsChange = useCallback((diag: MatchDiagnosticsSnapshot) => {
    setMatchDiag(diag);
  }, []);

  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const pwaHandle = registerPwa({
      onNeedRefresh: (applyUpdate) => {
        applyUpdateRef.current = applyUpdate;
        setUpdateReady(true);
        setUpdateDismissed(false);
      },
    });

    const checker = createHealthChecker({
      timeoutMs: REQUEST_TIMEOUT_MS,
      onUpdate: setSnapshot,
    });
    checkerRef.current = checker;
    void checker.check({ emitChecking: false });

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      pwaHandle.cleanup();
      if (checkerRef.current === checker) {
        checkerRef.current = null;
      }
      checker.dispose();
    };
  }, []);

  const isAppOffline =
    !browserOnline || matchDiag?.connectionStatus === 'offline';

  const statusCopy = getStatusCopy(snapshot.state);

  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#main-content">
        Skip to main content
      </a>

      <header className={styles.header}>
        <div className={styles.brandRow}>
          <div className={styles.brand}>
            <svg
              className={styles.logoMark}
              viewBox="0 0 40 40"
              width="36"
              height="36"
              aria-hidden="true"
              focusable="false"
            >
              <rect width="40" height="40" rx="10" fill="#13382b" />
              <path d="M13 30V13M20 30V11M27 30V13" stroke="#e8dcc0" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M12 12.5H20M20 12.5H28" stroke="#f4f1e8" strokeWidth="2" strokeLinecap="round" />
              <circle cx="29.5" cy="26.5" r="6.2" fill="#d44545" stroke="#0b1f18" strokeWidth="1.5" />
              <path d="M25.6 22.8L33.2 30.2" stroke="#f7f4ec" strokeWidth="1.2" strokeDasharray="1.8 1.6" strokeLinecap="round" />
            </svg>
            <div>
              <h1 className={styles.wordmark}>Krikbuzz Live</h1>
              <p className={styles.edition}>Deccan Comets vs Coastal Strikers</p>
            </div>
          </div>

          <InstallAppButton />
        </div>

        <nav className={styles.nav} aria-label="Primary navigation">
          <button
            type="button"
            className={styles.navButton}
            aria-current={view === 'match' ? 'page' : undefined}
            onClick={() => setView('match')}
          >
            Live Match
          </button>
          <button
            type="button"
            className={styles.navButton}
            aria-current={view === 'account' ? 'page' : undefined}
            onClick={() => setView('account')}
          >
            {session ? session.user.name.split(' ')[0] : 'Account'}
          </button>
          <button
            type="button"
            className={styles.navButton}
            aria-current={view === 'status' ? 'page' : undefined}
            onClick={() => setView('status')}
          >
            Diagnostics
          </button>
        </nav>
      </header>

      <main id="main-content" className={styles.main}>
        <UpdateAvailable
          visible={updateReady && !updateDismissed}
          onRefresh={() => applyUpdateRef.current?.()}
          onDismiss={() => setUpdateDismissed(true)}
        />

        {/* Keep views mounted so switching tabs never drops an active WebSocket or in-memory session. */}
        <div hidden={view !== 'match'}>
          <MatchCentre onDiagnosticsChange={handleDiagnosticsChange} />
        </div>

        <div hidden={view !== 'account'} className={styles.narrowSection}>
          <AuthPanel
            isOffline={isAppOffline}
            onAuthenticated={() => setView('match')}
          />
        </div>

        <div hidden={view !== 'status'} className={`${styles.stack} ${styles.narrowSection}`}>
          <section className={styles.panel} aria-labelledby="status-heading">
            <div className={styles.panelHeader}>
              <h2 id="status-heading" className={styles.heading}>
                API connection
              </h2>
              <span className={styles.phasePill}>Diagnostics</span>
            </div>

            <p className={styles.lead}>
              Liveness probe checking <code>GET /api/health</code> over the same origin.
            </p>

            <div
              className={styles.statusCard}
              data-state={snapshot.state}
              role="status"
              aria-live="polite"
              aria-atomic="true"
            >
              <div className={styles.statusRow}>
                <span className={styles.statusDot} aria-hidden="true" />
                <span className={styles.statusLabel}>{statusCopy.label}</span>
                <span className={styles.srOnly}>{statusCopy.announcement}</span>
              </div>

              <p className={styles.statusDetail}>{snapshot.detail}</p>

              <dl className={styles.metaList}>
                <div className={styles.metaItem}>
                  <dt>Endpoint</dt>
                  <dd>
                    <code>GET /api/health</code>
                  </dd>
                </div>
                <div className={styles.metaItem}>
                  <dt>HTTP status</dt>
                  <dd className={styles.tabular}>
                    {snapshot.httpStatus !== null ? snapshot.httpStatus : '—'}
                  </dd>
                </div>
                <div className={styles.metaItem}>
                  <dt>Last check</dt>
                  <dd className={styles.tabular}>
                    {snapshot.checkedAt !== null ? formatCheckedTime(snapshot.checkedAt) : 'Pending'}
                  </dd>
                </div>
              </dl>
            </div>

            {snapshot.state === 'unavailable' && (
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.retryButton}
                  onClick={handleRetry}
                >
                  Retry
                </button>
              </div>
            )}
          </section>

          <section className={styles.notePanel} aria-labelledby="stream-diag-heading">
            <h2 id="stream-diag-heading" className={styles.noteHeading}>
              Match &amp; stream diagnostics
            </h2>
            <dl className={styles.metaList}>
              <div className={styles.metaItem}>
                <dt>Feed status</dt>
                <dd>{matchDiag?.connectionStatus ?? 'loading'}</dd>
              </div>
              <div className={styles.metaItem}>
                <dt>Cycle</dt>
                <dd className={styles.tabular}>{matchDiag?.cycle ?? '—'}</dd>
              </div>
              <div className={styles.metaItem}>
                <dt>Last contiguous seq</dt>
                <dd className={styles.tabular}>{matchDiag?.lastContiguousSeq ?? 0}</dd>
              </div>
              <div className={styles.metaItem}>
                <dt>Snapshot seq</dt>
                <dd className={styles.tabular}>{matchDiag?.snapshotSeq ?? '—'}</dd>
              </div>
              <div className={styles.metaItem}>
                <dt>Deferred ahead seq</dt>
                <dd className={styles.tabular}>{matchDiag?.pendingAheadSnapshotSeq ?? 'None'}</dd>
              </div>
              <div className={styles.metaItem}>
                <dt>Leaderboard asOfSeq</dt>
                <dd className={styles.tabular}>
                  {matchDiag
                    ? `${matchDiag.leaderboardAsOfSeq} (cyc ${matchDiag.leaderboardCycle ?? '—'})`
                    : '—'}
                </dd>
              </div>
            </dl>
            <p className={styles.noteText}>
              Next eligible prediction window:{' '}
              <strong>{matchDiag?.nextPredictableLabel ?? 'Loading…'}</strong>
            </p>
          </section>

          <section className={styles.notePanel} aria-labelledby="scope-heading">
            <h2 id="scope-heading" className={styles.noteHeading}>
              Current Phase 09 scope
            </h2>
            <p className={styles.noteText}>
              Installable Progressive Web App with offline-ready application shell, bounded
              IndexedDB scorecard persistence, offline/syncing/live indicators, ordered
              missed-ball replay on reconnect, over predictions, moderated fan chat, AI ball
              commentary, database-grounded Ask the Match assistant, authentication, and
              PostgreSQL persistence.
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}

export function App() {
  const [view, setView] = useState<AppView>('match');
  const goToAccount = useCallback(() => setView('account'), []);

  return (
    <AuthProvider onNavigateToAccount={goToAccount}>
      <AppShell view={view} setView={setView} />
    </AuthProvider>
  );
}
