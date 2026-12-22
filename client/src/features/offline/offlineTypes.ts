import { z } from 'zod';
import {
  ballEventSchema,
  matchSummarySchema,
  type BallEventDto,
  type MatchSummaryDto,
} from '../../../../shared/contracts.js';

export const OFFLINE_SCORECARD_DB_NAME = 'krikbuzz-offline-db';
export const OFFLINE_SCORECARD_DB_VERSION = 1;
export const OFFLINE_SCORECARD_STORE_NAME = 'scorecards';
export const OFFLINE_SCORECARD_SCHEMA_VERSION = 1 as const;
export const MAX_OFFLINE_RECENT_BALLS = 36;

export const offlineScorecardSnapshotSchema = z
  .object({
    schemaVersion: z.literal(OFFLINE_SCORECARD_SCHEMA_VERSION),
    matchId: z.string().min(1),
    match: matchSummarySchema,
    recentBalls: z.array(ballEventSchema).max(MAX_OFFLINE_RECENT_BALLS),
    lastContiguousSeq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    savedAtMs: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  })
  .strict();

export type OfflineScorecardSnapshot = z.infer<typeof offlineScorecardSnapshotSchema>;

export interface OfflineScorecardInput {
  readonly matchId: string;
  readonly match: MatchSummaryDto;
  readonly recentBalls: readonly BallEventDto[];
  readonly lastContiguousSeq: number;
  readonly savedAtMs: number;
  readonly authoritativeReplace?: boolean;
}

export type OfflineLoadResult =
  | { readonly status: 'ok'; readonly snapshot: OfflineScorecardSnapshot }
  | { readonly status: 'empty' }
  | { readonly status: 'incompatible'; readonly foundVersion: unknown }
  | { readonly status: 'corrupted'; readonly reason: string }
  | { readonly status: 'unavailable'; readonly reason: string };

export type OfflineSaveResult =
  | { readonly ok: true; readonly snapshot: OfflineScorecardSnapshot }
  | {
      readonly ok: false;
      readonly reason:
        | 'invalid'
        | 'stale'
        | 'unavailable'
        | 'denied'
        | 'quota_exceeded'
        | 'error';
    };

export function formatSavedTimestamp(savedAtMs: number | null): string | null {
  if (savedAtMs === null || !Number.isFinite(savedAtMs)) {
    return null;
  }
  const saved = new Date(savedAtMs);
  if (Number.isNaN(saved.getTime())) {
    return null;
  }
  const now = new Date();
  const sameDay =
    saved.getFullYear() === now.getFullYear() &&
    saved.getMonth() === now.getMonth() &&
    saved.getDate() === now.getDate();

  const timeText = saved.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  if (sameDay) {
    return timeText;
  }
  const dateText = saved.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  });
  return `${dateText} at ${timeText}`;
}
