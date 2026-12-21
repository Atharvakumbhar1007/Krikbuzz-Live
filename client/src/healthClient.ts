import { healthResponseSchema } from '../../shared/contracts.js';

export type ConnectionState = 'checking' | 'connected' | 'unavailable';

export interface HealthCheckSnapshot {
  state: ConnectionState;
  detail: string;
  checkedAt: string | null;
  httpStatus: number | null;
}

export interface HealthCheckerOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => string;
  onUpdate: (snapshot: HealthCheckSnapshot) => void;
}

export interface HealthChecker {
  check: (options?: { emitChecking?: boolean }) => Promise<void>;
  dispose: () => void;
  hasActiveRequest: () => boolean;
}

export function createHealthChecker(options: HealthCheckerOptions): HealthChecker {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 5000;
  const now = options.now ?? (() => new Date().toISOString());

  let activeController: AbortController | null = null;
  let activeTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let requestSeq = 0;
  let disposed = false;
  let lastCheckedAt: string | null = null;

  function clearActiveTimer(): void {
    if (activeTimer !== null) {
      globalThis.clearTimeout(activeTimer);
      activeTimer = null;
    }
  }

  function abortActive(): void {
    clearActiveTimer();
    const controller = activeController;
    activeController = null;
    controller?.abort();
  }

  function emitIfCurrent(seq: number, snapshot: HealthCheckSnapshot): void {
    if (disposed || seq !== requestSeq) {
      return;
    }
    lastCheckedAt = snapshot.checkedAt;
    options.onUpdate(snapshot);
  }

  async function check(checkOptions?: { emitChecking?: boolean }): Promise<void> {
    if (disposed) {
      return;
    }

    abortActive();
    requestSeq += 1;
    const seq = requestSeq;

    const controller = new AbortController();
    activeController = controller;
    let timedOut = false;

    if (checkOptions?.emitChecking !== false) {
      emitIfCurrent(seq, {
        state: 'checking',
        detail: 'Contacting GET /api/health on the current origin.',
        checkedAt: lastCheckedAt,
        httpStatus: null,
      });
    }

    activeTimer = globalThis.setTimeout(() => {
      timedOut = true;
      if (seq === requestSeq) {
        controller.abort();
      }
    }, timeoutMs);

    try {
      const response = await fetchImpl('/api/health', {
        method: 'GET',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      if (disposed || seq !== requestSeq || controller.signal.aborted) {
        return;
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (!response.ok) {
        emitIfCurrent(seq, {
          state: 'unavailable',
          detail: `Health endpoint returned HTTP ${response.status}.`,
          checkedAt: now(),
          httpStatus: response.status,
        });
        return;
      }

      if (!contentType.includes('application/json')) {
        emitIfCurrent(seq, {
          state: 'unavailable',
          detail: 'Health endpoint did not return JSON.',
          checkedAt: now(),
          httpStatus: response.status,
        });
        return;
      }

      const payload: unknown = await response.json();
      if (disposed || seq !== requestSeq || controller.signal.aborted) {
        return;
      }

      const parsed = healthResponseSchema.safeParse(payload);
      if (!parsed.success) {
        emitIfCurrent(seq, {
          state: 'unavailable',
          detail: 'Health response did not match the expected contract.',
          checkedAt: now(),
          httpStatus: response.status,
        });
        return;
      }

      emitIfCurrent(seq, {
        state: 'connected',
        detail: 'API liveness check returned {"status":"ok"}.',
        checkedAt: now(),
        httpStatus: response.status,
      });
    } catch {
      if (disposed || seq !== requestSeq) {
        return;
      }
      if (controller.signal.aborted && !timedOut) {
        return;
      }
      emitIfCurrent(seq, {
        state: 'unavailable',
        detail: timedOut
          ? 'Health check timed out. Verify the API server is running and retry.'
          : 'Could not reach the API server. Verify it is running and retry.',
        checkedAt: now(),
        httpStatus: null,
      });
    } finally {
      if (seq === requestSeq) {
        clearActiveTimer();
        if (activeController === controller) {
          activeController = null;
        }
      }
    }
  }

  function dispose(): void {
    disposed = true;
    requestSeq += 1;
    abortActive();
  }

  return {
    check,
    dispose,
    hasActiveRequest: () => activeController !== null,
  };
}
