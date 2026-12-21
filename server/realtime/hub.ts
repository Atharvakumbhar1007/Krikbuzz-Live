import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  BallEventDto,
  ChatMessageDto,
  CommentaryEventDto,
  LeaderboardEventDto,
  MatchSummaryDto,
} from '../../shared/contracts.js';
import {
  DEFAULT_BALL_PAGE_SIZE,
  FutureCursorError,
  MatchNotFoundError,
  type MatchService,
} from '../matches/service.js';
import {
  extractPathname,
  isAllowedWsOrigin,
  parseWsUpgradeQuery,
  rejectUpgrade,
} from './protocol.js';

export interface RealtimeHubOptions {
  matchService: MatchService | undefined;
  allowedOrigins?: readonly string[];
  isProduction?: boolean;
  replayPageSize?: number;
  maxQueueLength?: number;
  maxBufferedBytes?: number;
  maxDispatchQueueLength?: number;
  heartbeatIntervalMs?: number;
  repairIntervalMs?: number;
  maxPayloadBytes?: number;
  onError?: (error: unknown) => void;
}

export interface RealtimeHub {
  attach: (server: HttpServer) => void;
  start: () => void;
  close: () => Promise<void>;
  enqueueCommittedBall: (ball: BallEventDto) => boolean;
  enqueueMatchSummary: (summary: MatchSummaryDto) => boolean;
  enqueueLeaderboardUpdate: (event: LeaderboardEventDto) => boolean;
  enqueueChat: (message: ChatMessageDto) => boolean;
  enqueueCommentary: (event: CommentaryEventDto) => boolean;
  runRepairCheckOnce: () => Promise<void>;
  getSubscriberCount: (matchId?: string) => number;
}

interface SerializedBall {
  readonly matchId: string;
  readonly seq: number;
  readonly payload: string;
  readonly byteLength: number;
}

interface ClientState {
  readonly ws: WebSocket;
  readonly matchId: string;
  mode: 'catching_up' | 'live' | 'closed';
  lastContiguousSeq: number;
  buffer: SerializedBall[];
  isAlive: boolean;
  catchUpInFlight: boolean;
  needsAnotherCatchUp: boolean;
}

const DEFAULT_MAX_QUEUE_LENGTH = 200;
const DEFAULT_MAX_BUFFERED_BYTES = 262144;
const DEFAULT_MAX_DISPATCH_QUEUE = 1024;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 25000;
const DEFAULT_REPAIR_INTERVAL_MS = 2000;
const DEFAULT_MAX_PAYLOAD_BYTES = 1024;

function serializeBall(ball: BallEventDto): SerializedBall {
  const payload = JSON.stringify(ball);
  return {
    matchId: ball.matchId,
    seq: ball.seq,
    payload,
    byteLength: Buffer.byteLength(payload, 'utf8'),
  };
}

export function createRealtimeHub(options: RealtimeHubOptions): RealtimeHub {
  const { matchService } = options;
  const allowedOrigins = options.allowedOrigins ?? [];
  const isProduction = options.isProduction ?? false;
  const replayPageSize = options.replayPageSize ?? DEFAULT_BALL_PAGE_SIZE;
  const maxQueueLength = options.maxQueueLength ?? DEFAULT_MAX_QUEUE_LENGTH;
  const maxBufferedBytes = options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
  const maxDispatchQueueLength = options.maxDispatchQueueLength ?? DEFAULT_MAX_DISPATCH_QUEUE;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const repairIntervalMs = options.repairIntervalMs ?? DEFAULT_REPAIR_INTERVAL_MS;
  const maxPayloadBytes = options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES;

  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: maxPayloadBytes,
  });

  const subscribersByMatch = new Map<string, Set<ClientState>>();
  const lastDispatchedSeqByMatch = new Map<string, number>();
  const dispatchQueue: SerializedBall[] = [];
  let dispatchScheduled = false;
  let dispatchInFlight = false;
  let repairingDispatch = false;
  let closed = false;
  let attachedServer: HttpServer | null = null;
  let heartbeatTimer: NodeJS.Timeout | null = null;
  let repairTimer: NodeJS.Timeout | null = null;
  let repairInFlight = false;

  function addSubscriber(client: ClientState): void {
    let set = subscribersByMatch.get(client.matchId);
    if (!set) {
      set = new Set();
      subscribersByMatch.set(client.matchId, set);
    }
    set.add(client);
  }

  function removeSubscriber(client: ClientState): void {
    client.mode = 'closed';
    client.buffer = [];
    const set = subscribersByMatch.get(client.matchId);
    if (!set) {
      return;
    }
    set.delete(client);
    if (set.size === 0) {
      subscribersByMatch.delete(client.matchId);
    }
  }

  function disconnectSlowClient(client: ClientState): void {
    if (client.mode === 'closed') {
      return;
    }
    const ws = client.ws;
    removeSubscriber(client);
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.close(1013, 'Slow consumer: reconnect from last contiguous seq');
      } catch {
        ws.terminate();
      }
    } else if (ws.readyState === WebSocket.CONNECTING) {
      ws.terminate();
    }
  }

  function sendSerialized(client: ClientState, item: SerializedBall): boolean {
    if (client.mode === 'closed' || client.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    if (client.ws.bufferedAmount + item.byteLength > maxBufferedBytes) {
      disconnectSlowClient(client);
      return false;
    }
    try {
      client.ws.send(item.payload, { compress: false });
      return true;
    } catch {
      removeSubscriber(client);
      client.ws.terminate();
      return false;
    }
  }

  function bufferForClient(client: ClientState, item: SerializedBall): void {
    if (client.mode === 'closed' || item.seq <= client.lastContiguousSeq) {
      return;
    }
    if (client.buffer.length >= maxQueueLength) {
      disconnectSlowClient(client);
      return;
    }
    client.buffer.push(item);
  }

  function publishToSubscribers(item: SerializedBall): void {
    const subs = subscribersByMatch.get(item.matchId);
    if (!subs || subs.size === 0) {
      return;
    }
    // Snapshot iteration list so slow-client disconnects never mutate during traversal.
    for (const client of Array.from(subs)) {
      if (client.mode === 'closed') {
        continue;
      }
      if (item.seq <= client.lastContiguousSeq) {
        continue;
      }
      if (client.mode === 'catching_up') {
        bufferForClient(client, item);
        continue;
      }
      if (item.seq === client.lastContiguousSeq + 1) {
        if (sendSerialized(client, item)) {
          client.lastContiguousSeq = item.seq;
        }
        continue;
      }
      // Out-of-order live event detected: switch back to catching_up and repair gap via SQL.
      client.mode = 'catching_up';
      bufferForClient(client, item);
      void catchUpClient(client);
    }
  }

  function sortAndDedupeBuffer(client: ClientState): SerializedBall[] {
    if (client.buffer.length === 0) {
      return [];
    }
    client.buffer.sort((a, b) => a.seq - b.seq);
    const deduped: SerializedBall[] = [];
    let lastSeen = client.lastContiguousSeq;
    for (const item of client.buffer) {
      if (item.seq <= lastSeen) {
        continue;
      }
      lastSeen = item.seq;
      deduped.push(item);
    }
    return deduped;
  }

  function isClientClosed(client: ClientState): boolean {
    return client.mode === 'closed';
  }

  async function catchUpClient(client: ClientState): Promise<void> {
    if (isClientClosed(client) || !matchService) {
      return;
    }
    if (client.catchUpInFlight) {
      client.needsAnotherCatchUp = true;
      return;
    }

    client.catchUpInFlight = true;
    try {
      while (!isClientClosed(client) && !closed) {
        client.needsAnotherCatchUp = false;

        let stream;
        try {
          stream = await matchService.openBallsStream(
            client.matchId,
            client.lastContiguousSeq,
            replayPageSize,
          );
        } catch (error) {
          if (error instanceof MatchNotFoundError || error instanceof FutureCursorError) {
            removeSubscriber(client);
            if (client.ws.readyState === WebSocket.OPEN) {
              client.ws.close(1008, 'Resync required');
            }
            return;
          }
          options.onError?.(error);
          removeSubscriber(client);
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.close(1011, 'Replay unavailable; please retry');
          }
          return;
        }

        try {
          await stream.iteratePages(async (page) => {
            for (const ball of page) {
              if (isClientClosed(client) || closed) {
                return false;
              }
              if (ball.seq <= client.lastContiguousSeq) {
                continue;
              }
              const serialized = serializeBall(ball);
              if (!sendSerialized(client, serialized)) {
                return false;
              }
              client.lastContiguousSeq = ball.seq;
            }
            return !isClientClosed(client) && !closed;
          });
        } catch (error) {
          options.onError?.(error);
          removeSubscriber(client);
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.close(1011, 'Replay interrupted; please retry');
          }
          return;
        } finally {
          stream.release();
        }

        if (isClientClosed(client) || closed) {
          return;
        }

        // Synchronous drain + mode transition with NO await between final drain and 'live'.
        const buffered = sortAndDedupeBuffer(client);
        let gapDetected = false;
        let drainIndex = 0;

        while (drainIndex < buffered.length) {
          const item = buffered[drainIndex];
          if (!item) {
            break;
          }
          if (item.seq <= client.lastContiguousSeq) {
            drainIndex += 1;
            continue;
          }
          if (item.seq > client.lastContiguousSeq + 1) {
            gapDetected = true;
            break;
          }
          if (!sendSerialized(client, item)) {
            return;
          }
          client.lastContiguousSeq = item.seq;
          drainIndex += 1;
        }

        if (gapDetected) {
          client.buffer = buffered.slice(drainIndex);
          continue;
        }

        client.buffer = [];
        if (client.needsAnotherCatchUp) {
          continue;
        }
        client.mode = 'live';
        return;
      }
    } finally {
      client.catchUpInFlight = false;
    }
  }

  async function drainDispatchQueue(): Promise<void> {
    if (dispatchInFlight || closed) {
      return;
    }
    dispatchInFlight = true;
    try {
      while (dispatchQueue.length > 0 && !closed) {
        const item = dispatchQueue.shift();
        if (!item) {
          break;
        }
        const knownHead = lastDispatchedSeqByMatch.get(item.matchId);
        if (knownHead !== undefined && item.seq <= knownHead) {
          continue;
        }
        if (knownHead !== undefined && item.seq > knownHead + 1 && matchService && !repairingDispatch) {
          repairingDispatch = true;
          try {
            const gap = await matchService.readBallsSince(item.matchId, knownHead, replayPageSize);
            for (const missing of gap.balls) {
              const serialized = serializeBall(missing);
              lastDispatchedSeqByMatch.set(serialized.matchId, serialized.seq);
              publishToSubscribers(serialized);
            }
          } catch (error) {
            options.onError?.(error);
          } finally {
            repairingDispatch = false;
          }
          const updatedHead = lastDispatchedSeqByMatch.get(item.matchId);
          if (updatedHead !== undefined && item.seq <= updatedHead) {
            continue;
          }
        }
        lastDispatchedSeqByMatch.set(item.matchId, item.seq);
        publishToSubscribers(item);
      }
    } finally {
      dispatchInFlight = false;
      if (dispatchQueue.length > 0 && !closed) {
        scheduleDispatch();
      }
    }
  }

  function scheduleDispatch(): void {
    if (dispatchScheduled || closed) {
      return;
    }
    dispatchScheduled = true;
    setImmediate(() => {
      dispatchScheduled = false;
      void drainDispatchQueue();
    });
  }

  function enqueueCommittedBall(ball: BallEventDto): boolean {
    if (closed) {
      return false;
    }
    if (dispatchQueue.length >= maxDispatchQueueLength) {
      // Drop rather than block tick; periodic SQL head repair recovers missing seq safely.
      return false;
    }
    dispatchQueue.push(serializeBall(ball));
    scheduleDispatch();
    return true;
  }

  async function runRepairCheckOnce(): Promise<void> {
    if (closed || repairInFlight || !matchService) {
      return;
    }
    repairInFlight = true;
    try {
      for (const [matchId, subs] of Array.from(subscribersByMatch.entries())) {
        if (subs.size === 0 || closed) {
          continue;
        }
        const dbHead = await matchService.getHeadSeq(matchId);
        if (dbHead === null || closed) {
          continue;
        }

        const lastDispatched = lastDispatchedSeqByMatch.get(matchId);
        if (lastDispatched === undefined) {
          lastDispatchedSeqByMatch.set(matchId, dbHead);
        } else if (dbHead > lastDispatched) {
          const missed = await matchService.readBallsSince(matchId, lastDispatched, replayPageSize);
          for (const ball of missed.balls) {
            enqueueCommittedBall(ball);
          }
        }

        // Also rescue any live socket still behind dbHead (e.g. if a dispatch entry was dropped).
        for (const client of Array.from(subs)) {
          if (client.mode === 'live' && client.lastContiguousSeq < dbHead) {
            client.mode = 'catching_up';
            void catchUpClient(client);
          }
        }
      }
    } catch (error) {
      options.onError?.(error);
    } finally {
      repairInFlight = false;
    }
  }

  function handleConnection(ws: WebSocket, matchId: string, since: number): void {
    const client: ClientState = {
      ws,
      matchId,
      mode: 'catching_up',
      lastContiguousSeq: since,
      buffer: [],
      isAlive: true,
      catchUpInFlight: false,
      needsAnotherCatchUp: false,
    };

    // Register BEFORE reading committed head H so live deliveries are buffered during replay.
    addSubscriber(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', () => {
      // Public read-only stream: reject unsolicited client frames.
      removeSubscriber(client);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1008, 'Read-only WebSocket stream');
      } else {
        ws.terminate();
      }
    });

    ws.on('close', () => {
      removeSubscriber(client);
    });

    ws.on('error', () => {
      removeSubscriber(client);
    });

    void catchUpClient(client);
  }

  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const pathname = extractPathname(request.url);
    if (pathname !== '/ws') {
      return;
    }

    socket.on('error', () => {
      socket.destroy();
    });

    if (closed) {
      rejectUpgrade(socket, 503, 'SERVICE_UNAVAILABLE', 'Server is shutting down.');
      return;
    }

    if (request.method !== 'GET') {
      rejectUpgrade(socket, 405, 'METHOD_NOT_ALLOWED', 'WebSocket upgrade requires GET.');
      return;
    }

    if (!matchService) {
      rejectUpgrade(socket, 503, 'SERVICE_UNAVAILABLE', 'Match service is unavailable.');
      return;
    }

    const originAllowed = isAllowedWsOrigin({
      originHeader: request.headers.origin,
      hostHeader: request.headers.host,
      allowedOrigins,
      isProduction,
    });
    if (!originAllowed) {
      rejectUpgrade(socket, 403, 'ORIGIN_FORBIDDEN', 'Origin is not permitted.');
      return;
    }

    const parsed = parseWsUpgradeQuery(request.url);
    if (!parsed.ok) {
      rejectUpgrade(socket, parsed.statusCode, parsed.code, parsed.message);
      return;
    }

    void (async () => {
      let headSeq: number | null;
      try {
        headSeq = await matchService.getHeadSeq(parsed.matchId);
      } catch (error) {
        options.onError?.(error);
        rejectUpgrade(socket, 503, 'SERVICE_UNAVAILABLE', 'Database is unavailable.');
        return;
      }

      if (headSeq === null) {
        rejectUpgrade(socket, 404, 'NOT_FOUND', 'Match not found.');
        return;
      }

      if (parsed.since > headSeq) {
        rejectUpgrade(
          socket,
          400,
          'FUTURE_CURSOR',
          'Requested cursor is ahead of the match sequence head.',
        );
        return;
      }

      if (closed || socket.destroyed) {
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        if (closed) {
          ws.close(1001, 'Server shutting down');
          return;
        }
        handleConnection(ws, parsed.matchId, parsed.since);
      });
    })();
  };

  function attach(server: HttpServer): void {
    if (attachedServer === server) {
      return;
    }
    attachedServer = server;
    server.on('upgrade', onUpgrade);
  }

  function start(): void {
    if (closed) {
      return;
    }
    if (heartbeatTimer === null) {
      heartbeatTimer = setInterval(() => {
        for (const subs of Array.from(subscribersByMatch.values())) {
          for (const client of Array.from(subs)) {
            if (!client.isAlive) {
              removeSubscriber(client);
              client.ws.terminate();
              continue;
            }
            client.isAlive = false;
            try {
              client.ws.ping();
            } catch {
              removeSubscriber(client);
              client.ws.terminate();
            }
          }
        }
      }, heartbeatIntervalMs);
      heartbeatTimer.unref();
    }

    if (repairTimer === null) {
      repairTimer = setInterval(() => {
        void runRepairCheckOnce();
      }, repairIntervalMs);
      repairTimer.unref();
    }
  }

  async function close(): Promise<void> {
    if (closed) {
      return;
    }
    closed = true;

    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (repairTimer !== null) {
      clearInterval(repairTimer);
      repairTimer = null;
    }

    dispatchQueue.length = 0;

    if (attachedServer) {
      attachedServer.removeListener('upgrade', onUpgrade);
      attachedServer = null;
    }

    for (const subs of Array.from(subscribersByMatch.values())) {
      for (const client of Array.from(subs)) {
        client.mode = 'closed';
        client.buffer = [];
        try {
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.close(1001, 'Server shutting down');
          } else {
            client.ws.terminate();
          }
        } catch {
          client.ws.terminate();
        }
      }
    }
    subscribersByMatch.clear();

    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
  }

  function getSubscriberCount(matchId?: string): number {
    if (matchId !== undefined) {
      return subscribersByMatch.get(matchId)?.size ?? 0;
    }
    let total = 0;
    for (const set of subscribersByMatch.values()) {
      total += set.size;
    }
    return total;
  }

  function broadcastLiveSecondary(matchId: string, payload: string): boolean {
    if (closed) {
      return false;
    }
    const subs = subscribersByMatch.get(matchId);
    if (!subs || subs.size === 0) {
      return true;
    }
    const byteLength = Buffer.byteLength(payload, 'utf8');
    setImmediate(() => {
      if (closed) {
        return;
      }
      const currentSubs = subscribersByMatch.get(matchId);
      if (!currentSubs || currentSubs.size === 0) {
        return;
      }
      for (const client of Array.from(currentSubs)) {
        // Secondary events (match_summary, leaderboard) never buffer during replay or move ball cursors.
        if (client.mode !== 'live' || client.ws.readyState !== WebSocket.OPEN) {
          continue;
        }
        if (client.ws.bufferedAmount + byteLength > maxBufferedBytes) {
          disconnectSlowClient(client);
          continue;
        }
        try {
          client.ws.send(payload, { compress: false });
        } catch {
          removeSubscriber(client);
          client.ws.terminate();
        }
      }
    });
    return true;
  }

  function enqueueMatchSummary(summary: MatchSummaryDto): boolean {
    return broadcastLiveSecondary(
      summary.id,
      JSON.stringify({ type: 'match_summary', match: summary }),
    );
  }

  function enqueueLeaderboardUpdate(event: LeaderboardEventDto): boolean {
    return broadcastLiveSecondary(event.matchId, JSON.stringify(event));
  }

  function enqueueChat(message: ChatMessageDto): boolean {
    return broadcastLiveSecondary(
      message.matchId,
      JSON.stringify({ type: 'chat', matchId: message.matchId, message }),
    );
  }

  function enqueueCommentary(event: CommentaryEventDto): boolean {
    return broadcastLiveSecondary(event.matchId, JSON.stringify(event));
  }

  return {
    attach,
    start,
    close,
    enqueueCommittedBall,
    enqueueMatchSummary,
    enqueueLeaderboardUpdate,
    enqueueChat,
    enqueueCommentary,
    runRepairCheckOnce,
    getSubscriberCount,
  };
}
