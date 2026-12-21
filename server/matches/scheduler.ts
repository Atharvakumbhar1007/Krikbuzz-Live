import { DEMO_MATCH_ID } from '../cricket/teams.js';
import { DEFAULT_TICK_INTERVAL_MS, type MatchService } from './service.js';

export interface MatchSchedulerStartResult {
  started: boolean;
  alreadyRunning: boolean;
}

export interface MatchScheduler {
  start: () => MatchSchedulerStartResult;
  stop: () => Promise<void>;
  isRunning: () => boolean;
}

export interface CreateMatchSchedulerOptions {
  matchService: MatchService;
  matchId?: string;
  tickIntervalMs?: number;
  now?: () => number;
  onError?: (error: unknown, retryDelayMs: number) => void;
}

const INITIAL_RETRY_DELAY_MS = 500;
const MAX_RETRY_DELAY_MS = 5000;

export function createMatchScheduler(options: CreateMatchSchedulerOptions): MatchScheduler {
  const { matchService } = options;
  const matchId = options.matchId ?? DEMO_MATCH_ID;
  const tickIntervalMs = options.tickIntervalMs ?? DEFAULT_TICK_INTERVAL_MS;
  const now = options.now ?? (() => Date.now());

  let running = false;
  let timer: NodeJS.Timeout | null = null;
  let activeTickPromise: Promise<void> | null = null;
  let retryDelayMs = INITIAL_RETRY_DELAY_MS;

  function scheduleNext(delayMs: number): void {
    if (!running || timer !== null) {
      return;
    }
    const clampedDelay = Math.max(0, Math.min(delayMs, MAX_RETRY_DELAY_MS));
    timer = setTimeout(() => {
      timer = null;
      void runCycle();
    }, clampedDelay);
    timer.unref();
  }

  async function runCycle(): Promise<void> {
    if (!running || activeTickPromise !== null) {
      return;
    }

    const work = (async () => {
      try {
        const result = await matchService.runTick({ matchId });
        retryDelayMs = INITIAL_RETRY_DELAY_MS;
        const delayMs = result.nextBallAt.getTime() - now();
        scheduleNext(Math.max(0, Math.min(tickIntervalMs, delayMs)));
      } catch (error) {
        const currentDelay = retryDelayMs;
        retryDelayMs = Math.min(MAX_RETRY_DELAY_MS, retryDelayMs * 2);
        options.onError?.(error, currentDelay);
        scheduleNext(currentDelay);
      }
    })();

    activeTickPromise = work;
    try {
      await work;
    } finally {
      if (activeTickPromise === work) {
        activeTickPromise = null;
      }
    }
  }

  function start(): MatchSchedulerStartResult {
    if (running) {
      return { started: false, alreadyRunning: true };
    }
    running = true;
    retryDelayMs = INITIAL_RETRY_DELAY_MS;
    // Immediately check persisted next_ball_at so overdue restarts deliver without extra sleep.
    scheduleNext(0);
    return { started: true, alreadyRunning: false };
  }

  async function stop(): Promise<void> {
    running = false;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (activeTickPromise !== null) {
      await activeTickPromise;
    }
  }

  return {
    start,
    stop,
    isRunning: () => running,
  };
}
