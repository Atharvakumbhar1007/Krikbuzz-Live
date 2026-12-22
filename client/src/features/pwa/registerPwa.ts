export interface ServiceWorkerEligibilityInput {
  readonly isProd: boolean;
  readonly enableInDev?: boolean;
  readonly isSecureContext: boolean;
  readonly hasServiceWorker: boolean;
}

export function isServiceWorkerSupportedAndEligible(
  input: ServiceWorkerEligibilityInput,
): boolean {
  if (!input.hasServiceWorker || !input.isSecureContext) {
    return false;
  }
  return input.isProd || input.enableInDev === true;
}

export interface RegisterPwaCallbacks {
  onNeedRefresh: (applyUpdate: () => void) => void;
  onOfflineReady?: () => void;
  onReload?: () => void;
}

export interface MinimalServiceWorkerContainer {
  readonly controller: ServiceWorker | null;
  register: (scriptURL: string, options?: RegistrationOptions) => Promise<ServiceWorkerRegistration>;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

export interface MinimalWindow {
  readonly isSecureContext: boolean;
  readonly location: { reload: () => void };
  addEventListener: (type: string, listener: () => void, options?: { once?: boolean }) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

export interface MinimalDocument {
  readonly readyState: DocumentReadyState;
  readonly visibilityState: DocumentVisibilityState;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

export interface RegisterPwaOptions extends RegisterPwaCallbacks {
  readonly serviceWorker?: MinimalServiceWorkerContainer | null;
  readonly win?: MinimalWindow;
  readonly doc?: MinimalDocument;
  readonly isEligible?: boolean;
}

export interface PwaRegistrationHandle {
  readonly registered: boolean;
  applyUpdate: () => void;
  checkForUpdates: () => Promise<void>;
  cleanup: () => void;
}

export function registerPwa(options: RegisterPwaOptions): PwaRegistrationHandle {
  const noop = (): void => {};
  const noopAsync = async (): Promise<void> => {};

  const win = options.win ?? (typeof window !== 'undefined' ? window : undefined);
  const doc = options.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const swContainer =
    options.serviceWorker !== undefined
      ? options.serviceWorker
      : typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? navigator.serviceWorker
        : null;

  if (!win || !doc || !swContainer) {
    return { registered: false, applyUpdate: noop, checkForUpdates: noopAsync, cleanup: noop };
  }

  const eligible =
    options.isEligible ??
    isServiceWorkerSupportedAndEligible({
      isProd: import.meta.env.PROD,
      enableInDev: import.meta.env.VITE_ENABLE_PWA_DEV === 'true',
      isSecureContext: win.isSecureContext,
      hasServiceWorker: true,
    });

  if (!eligible) {
    return { registered: false, applyUpdate: noop, checkForUpdates: noopAsync, cleanup: noop };
  }

  let disposed = false;
  let reloading = false;
  let userAcceptedUpdate = false;
  let registrationRef: ServiceWorkerRegistration | null = null;
  let waitingWorkerRef: ServiceWorker | null = null;
  let removeStateListener: (() => void) | null = null;
  let removeUpdateListener: (() => void) | null = null;
  let removeLoadListener: (() => void) | null = null;

  const triggerReloadOnce = () => {
    if (reloading || disposed || !userAcceptedUpdate) {
      return;
    }
    reloading = true;
    if (options.onReload) {
      options.onReload();
    } else {
      win.location.reload();
    }
  };

  // Only reload when the user explicitly accepted an update; ignore first-visit clients.claim().
  const handleControllerChange = () => {
    triggerReloadOnce();
  };

  swContainer.addEventListener('controllerchange', handleControllerChange);

  const applyUpdate = () => {
    const waiting = waitingWorkerRef ?? registrationRef?.waiting ?? null;
    if (!waiting || disposed) {
      return;
    }
    userAcceptedUpdate = true;
    waiting.postMessage({ type: 'SKIP_WAITING' });
  };

  const notifyNeedRefresh = (worker: ServiceWorker) => {
    if (disposed) {
      return;
    }
    waitingWorkerRef = worker;
    options.onNeedRefresh(applyUpdate);
  };

  const attachUpdateFoundListener = (reg: ServiceWorkerRegistration) => {
    if (reg.waiting && swContainer.controller) {
      notifyNeedRefresh(reg.waiting);
    }

    const onUpdateFound = () => {
      const installing = reg.installing;
      if (!installing) {
        return;
      }
      removeStateListener?.();
      const onStateChange = () => {
        if (installing.state === 'installed') {
          if (swContainer.controller) {
            notifyNeedRefresh(installing);
          } else {
            options.onOfflineReady?.();
          }
        }
      };
      installing.addEventListener('statechange', onStateChange);
      removeStateListener = () => installing.removeEventListener('statechange', onStateChange);
    };

    reg.addEventListener('updatefound', onUpdateFound);
    return () => {
      reg.removeEventListener('updatefound', onUpdateFound);
    };
  };

  const startRegistration = async () => {
    try {
      const reg = await swContainer.register('/sw.js', { scope: '/' });
      if (disposed) {
        return;
      }
      registrationRef = reg;
      removeUpdateListener = attachUpdateFoundListener(reg);
    } catch {
      // Registration failure must never break the live scoreboard.
    }
  };

  if (doc.readyState === 'complete') {
    void startRegistration();
  } else {
    const onLoad = () => {
      removeLoadListener = null;
      void startRegistration();
    };
    win.addEventListener('load', onLoad, { once: true });
    removeLoadListener = () => win.removeEventListener('load', onLoad);
  }

  const checkForUpdates = async () => {
    if (disposed || !registrationRef) {
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }
    try {
      await registrationRef.update();
    } catch {
      // Ignore offline update check failures cleanly.
    }
  };

  const onVisibilityChange = () => {
    if (doc.visibilityState === 'visible') {
      void checkForUpdates();
    }
  };

  doc.addEventListener('visibilitychange', onVisibilityChange);

  return {
    registered: true,
    applyUpdate,
    checkForUpdates,
    cleanup: () => {
      disposed = true;
      swContainer.removeEventListener('controllerchange', handleControllerChange);
      doc.removeEventListener('visibilitychange', onVisibilityChange);
      removeLoadListener?.();
      removeLoadListener = null;
      removeUpdateListener?.();
      removeUpdateListener = null;
      removeStateListener?.();
      removeStateListener = null;
    },
  };
}
