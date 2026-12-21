import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHealthChecker, type HealthCheckSnapshot } from '../../client/src/healthClient.js';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Health checker request lifecycle and cleanup', () => {
  it('transitions to connected on strict {"status":"ok"} response', async () => {
    const updates: HealthCheckSnapshot[] = [];
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse('{"status":"ok"}'));

    const checker = createHealthChecker({
      fetchImpl: fetchMock,
      now: () => '2026-12-21T08:00:00.000Z',
      onUpdate: (snapshot) => updates.push(snapshot),
    });

    await checker.check({ emitChecking: false });

    expect(checker.hasActiveRequest()).toBe(false);
    expect(updates).toEqual([
      {
        state: 'connected',
        detail: 'API liveness check returned {"status":"ok"}.',
        checkedAt: '2026-12-21T08:00:00.000Z',
        httpStatus: 200,
      },
    ]);
  });

  it('aborts the initial in-flight request on dispose and emits no stale update', async () => {
    const updates: HealthCheckSnapshot[] = [];
    const deferred = createDeferred<Response>();
    let capturedSignal: AbortSignal | undefined;

    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      capturedSignal = init?.signal ?? undefined;
      return deferred.promise;
    });

    const checker = createHealthChecker({
      fetchImpl: fetchMock,
      onUpdate: (snapshot) => updates.push(snapshot),
    });

    const pending = checker.check({ emitChecking: false });
    expect(checker.hasActiveRequest()).toBe(true);
    expect(capturedSignal?.aborted).toBe(false);

    checker.dispose();
    expect(capturedSignal?.aborted).toBe(true);
    expect(checker.hasActiveRequest()).toBe(false);

    deferred.resolve(jsonResponse('{"status":"ok"}'));
    await pending;
    expect(updates).toEqual([]);
  });

  it('aborts a manually triggered retry request on dispose and prevents updates', async () => {
    const updates: HealthCheckSnapshot[] = [];
    const firstDeferred = createDeferred<Response>();
    const retryDeferred = createDeferred<Response>();
    const signals: AbortSignal[] = [];

    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      if (init?.signal) {
        signals.push(init.signal);
      }
      return signals.length === 1 ? firstDeferred.promise : retryDeferred.promise;
    });

    const checker = createHealthChecker({
      fetchImpl: fetchMock,
      onUpdate: (snapshot) => updates.push(snapshot),
    });

    const initialPromise = checker.check({ emitChecking: false });
    const retryPromise = checker.check({ emitChecking: true });

    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    checker.dispose();
    expect(signals[1]?.aborted).toBe(true);

    firstDeferred.resolve(jsonResponse('{"status":"ok"}'));
    retryDeferred.resolve(jsonResponse('{"status":"ok"}'));
    await Promise.all([initialPromise, retryPromise]);

    // Only the synchronous "checking" transition from retry before dispose is emitted.
    expect(updates.map((u) => u.state)).toEqual(['checking']);
  });

  it('prevents a slow stale request from overwriting a newer response', async () => {
    const updates: HealthCheckSnapshot[] = [];
    const staleDeferred = createDeferred<Response>();
    const freshDeferred = createDeferred<Response>();
    let calls = 0;

    const fetchMock = vi.fn<typeof fetch>(() => {
      calls += 1;
      return calls === 1 ? staleDeferred.promise : freshDeferred.promise;
    });

    const checker = createHealthChecker({
      fetchImpl: fetchMock,
      now: () => '2026-12-21T08:00:01.000Z',
      onUpdate: (snapshot) => updates.push(snapshot),
    });

    const stalePromise = checker.check({ emitChecking: false });
    const freshPromise = checker.check({ emitChecking: true });

    freshDeferred.resolve(jsonResponse('{"status":"ok"}'));
    await freshPromise;

    staleDeferred.resolve(jsonResponse('{"status":"stale"}', 503));
    await stalePromise;

    expect(updates.map((u) => u.state)).toEqual(['checking', 'connected']);
    expect(updates[1]?.httpStatus).toBe(200);
  });

  it('aborts hanging requests on timeout and transitions to unavailable', async () => {
    vi.useFakeTimers();
    const updates: HealthCheckSnapshot[] = [];
    let capturedSignal: AbortSignal | undefined;

    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });

    const checker = createHealthChecker({
      fetchImpl: fetchMock,
      timeoutMs: 250,
      now: () => '2026-12-21T08:00:02.000Z',
      onUpdate: (snapshot) => updates.push(snapshot),
    });

    const promise = checker.check({ emitChecking: false });
    await vi.advanceTimersByTimeAsync(250);
    await promise;

    expect(capturedSignal?.aborted).toBe(true);
    expect(updates).toEqual([
      {
        state: 'unavailable',
        detail: 'Health check timed out. Verify the API server is running and retry.',
        checkedAt: '2026-12-21T08:00:02.000Z',
        httpStatus: null,
      },
    ]);
  });

  it('marks non-matching JSON contracts and non-200 responses as unavailable', async () => {
    const updates: HealthCheckSnapshot[] = [];
    let call = 0;

    const fetchMock = vi.fn<typeof fetch>(async () => {
      call += 1;
      return call === 1
        ? jsonResponse('{"status":"ok","extra":true}')
        : jsonResponse('{"code":"DOWN"}', 503);
    });

    const checker = createHealthChecker({
      fetchImpl: fetchMock,
      now: () => '2026-12-21T08:00:03.000Z',
      onUpdate: (snapshot) => updates.push(snapshot),
    });

    await checker.check({ emitChecking: false });
    await checker.check({ emitChecking: false });

    expect(updates.map((u) => u.state)).toEqual(['unavailable', 'unavailable']);
    expect(updates[0]?.detail).toContain('contract');
    expect(updates[1]?.detail).toContain('503');
  });
});
