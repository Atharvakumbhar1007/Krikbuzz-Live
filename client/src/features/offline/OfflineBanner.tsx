import { Icon } from '../../components/ui/Icon';
import type { MatchConnectionStatus } from '../match/matchStore';
import { formatSavedTimestamp } from './offlineTypes';
import styles from './OfflineBanner.module.css';

export interface OfflineBannerProps {
  connectionStatus: MatchConnectionStatus;
  hasSavedMatch: boolean;
  lastSavedAtMs: number | null;
  offlineRestoreChecked: boolean;
  error: string | null;
  onRetry: () => void;
}

export function OfflineBanner({
  connectionStatus,
  hasSavedMatch,
  lastSavedAtMs,
  offlineRestoreChecked,
  error,
  onRetry,
}: OfflineBannerProps) {
  const formattedTime = formatSavedTimestamp(lastSavedAtMs);

  if (connectionStatus === 'offline') {
    if (hasSavedMatch) {
      return (
        <div className={styles.banner} data-tone="offline" role="status" aria-live="polite">
          <div className={styles.lead}>
            <span className={styles.iconBox}>
              <Icon name="offline" size={16} />
            </span>
            <div className={styles.copy}>
              <p className={styles.headline}>
                You&apos;re offline. Showing the last saved score.
              </p>
              {formattedTime && (
                <p className={styles.timestamp}>Last updated at {formattedTime}</p>
              )}
            </div>
          </div>
          <button type="button" className={styles.retryButton} onClick={onRetry}>
            Retry
          </button>
        </div>
      );
    }

    if (!offlineRestoreChecked) {
      return null;
    }

    return (
      <div className={styles.banner} data-tone="empty" role="status" aria-live="polite">
        <div className={styles.lead}>
          <span className={styles.iconBox}>
            <Icon name="offline" size={16} />
          </span>
          <div className={styles.copy}>
            <p className={styles.headline}>
              No saved match is available yet. Connect to the internet to load the latest score.
            </p>
          </div>
        </div>
        <button type="button" className={styles.retryButton} onClick={onRetry}>
          Retry
        </button>
      </div>
    );
  }

  if (connectionStatus === 'reconnecting' && hasSavedMatch) {
    return (
      <div className={styles.banner} data-tone="syncing" role="status" aria-live="polite">
        <div className={styles.lead}>
          <span className={styles.iconBox}>
            <Icon name="sync" size={16} />
          </span>
          <div className={styles.copy}>
            <p className={styles.headline}>
              Reconnecting — syncing missed deliveries…
            </p>
            {formattedTime && (
              <p className={styles.timestamp}>Last saved at {formattedTime}</p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (connectionStatus === 'unavailable') {
    if (hasSavedMatch) {
      return (
        <div className={styles.banner} data-tone="offline" role="status" aria-live="polite">
          <div className={styles.lead}>
            <span className={styles.iconBox}>
              <Icon name="offline" size={16} />
            </span>
            <div className={styles.copy}>
              <p className={styles.headline}>
                Live server unreachable. Showing the last saved score.
              </p>
              {formattedTime && (
                <p className={styles.timestamp}>Last updated at {formattedTime}</p>
              )}
            </div>
          </div>
          <button type="button" className={styles.retryButton} onClick={onRetry}>
            Retry
          </button>
        </div>
      );
    }

    if (!offlineRestoreChecked && !error) {
      return null;
    }

    return (
      <div className={styles.banner} data-tone="error" role="alert">
        <div className={styles.lead}>
          <span className={styles.iconBox}>
            <Icon name="alert" size={16} />
          </span>
          <div className={styles.copy}>
            <p className={styles.headline}>
              {error ?? 'Live match feed is temporarily unavailable.'}
            </p>
          </div>
        </div>
        <button type="button" className={styles.retryButton} onClick={onRetry}>
          Retry
        </button>
      </div>
    );
  }

  return null;
}
