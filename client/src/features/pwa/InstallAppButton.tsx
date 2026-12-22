import { Icon } from '../../components/ui/Icon';
import { useInstallPrompt } from './useInstallPrompt';
import styles from './Pwa.module.css';

export function InstallAppButton() {
  const {
    isInstalled,
    canInstallNative,
    isIosManualInstall,
    iosGuideOpen,
    setIosGuideOpen,
    installing,
    triggerInstall,
  } = useInstallPrompt();

  if (isInstalled || (!canInstallNative && !isIosManualInstall)) {
    return null;
  }

  if (canInstallNative) {
    return (
      <button
        type="button"
        className={styles.installButton}
        disabled={installing}
        onClick={() => {
          void triggerInstall();
        }}
      >
        <Icon name="install" size={15} />
        <span>{installing ? 'Installing…' : 'Install app'}</span>
      </button>
    );
  }

  return (
    <div className={styles.iosWrap}>
      <button
        type="button"
        className={styles.installButton}
        aria-expanded={iosGuideOpen}
        onClick={() => setIosGuideOpen((prev) => !prev)}
      >
        <Icon name="install" size={15} />
        <span>Install app</span>
      </button>
      {iosGuideOpen && (
        <div className={styles.iosPopover} role="status">
          <p className={styles.iosText}>
            On Safari for iPhone or iPad, tap <strong>Share</strong> and select{' '}
            <strong>Add to Home Screen</strong> to install Krikbuzz Live.
          </p>
          <button
            type="button"
            className={styles.dismissButton}
            onClick={() => setIosGuideOpen(false)}
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
}
