import { Icon } from '../../components/ui/Icon';
import styles from './Pwa.module.css';

export interface UpdateAvailableProps {
  visible: boolean;
  onRefresh: () => void;
  onDismiss: () => void;
}

export function UpdateAvailable({ visible, onRefresh, onDismiss }: UpdateAvailableProps) {
  if (!visible) {
    return null;
  }

  return (
    <div className={styles.updateBanner} role="status" aria-live="polite">
      <div className={styles.updateLead}>
        <span className={styles.updateIcon}>
          <Icon name="refresh" size={17} />
        </span>
        <p className={styles.updateText}>
          A new version of Krikbuzz Live is available. Refresh when convenient.
        </p>
      </div>
      <div className={styles.updateActions}>
        <button type="button" className={styles.refreshButton} onClick={onRefresh}>
          Refresh app
        </button>
        <button type="button" className={styles.dismissButton} onClick={onDismiss}>
          Later
        </button>
      </div>
    </div>
  );
}
