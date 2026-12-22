import type {
  CommentaryEntryDto,
  CommentaryEventDto,
  CommentaryProvenance,
  CommentaryStatus,
} from '../../../../shared/contracts.js';

export const MAX_RETAINED_COMMENTARY = 200;

export interface CommentaryLineMeta {
  provenance: CommentaryProvenance | null;
  provider: string | null;
}

export type CommentaryMap = Readonly<Record<number, string>>;
export type CommentaryStatusMap = Readonly<Record<number, CommentaryStatus>>;
export type CommentaryMetaMap = Readonly<Record<number, CommentaryLineMeta>>;

export function mergeCommentaryStatuses(
  existing: CommentaryStatusMap,
  incoming: ReadonlyArray<{ ballSeq: number; status: CommentaryStatus }>,
  maxEntries = MAX_RETAINED_COMMENTARY,
): CommentaryStatusMap {
  if (incoming.length === 0) {
    return existing;
  }
  const next: Record<number, CommentaryStatus> = { ...existing };
  for (const item of incoming) {
    // A REST response may have started before the live completion arrived.
    const current = next[item.ballSeq];
    if (current === 'completed' || (current === 'failed' && item.status !== 'completed')) {
      continue;
    }
    next[item.ballSeq] = item.status;
  }
  const keys = Object.keys(next)
    .map(Number)
    .sort((a, b) => a - b);
  if (keys.length <= maxEntries) {
    return next;
  }
  const trimmed: Record<number, CommentaryStatus> = {};
  for (const key of keys.slice(keys.length - maxEntries)) {
    const val = next[key];
    if (val !== undefined) {
      trimmed[key] = val;
    }
  }
  return trimmed;
}

export function extractCommentaryStatuses(
  entries: readonly CommentaryEntryDto[],
): Array<{ ballSeq: number; status: CommentaryStatus }> {
  return entries.map((entry) => ({ ballSeq: entry.ballSeq, status: entry.status }));
}

export function mergeCommentaryPatches(
  existing: CommentaryMap,
  incoming: ReadonlyArray<{ ballSeq: number; line: string }>,
  maxEntries = MAX_RETAINED_COMMENTARY,
): CommentaryMap {
  if (incoming.length === 0) {
    return existing;
  }
  const next: Record<number, string> = { ...existing };
  for (const item of incoming) {
    next[item.ballSeq] = item.line;
  }
  const keys = Object.keys(next)
    .map(Number)
    .sort((a, b) => a - b);
  if (keys.length <= maxEntries) {
    return next;
  }
  const trimmed: Record<number, string> = {};
  for (const key of keys.slice(keys.length - maxEntries)) {
    const val = next[key];
    if (val !== undefined) {
      trimmed[key] = val;
    }
  }
  return trimmed;
}

export function mergeCommentaryMeta(
  existing: CommentaryMetaMap,
  incoming: ReadonlyArray<{
    ballSeq: number;
    provenance: CommentaryProvenance | null;
    provider: string | null;
  }>,
  maxEntries = MAX_RETAINED_COMMENTARY,
): CommentaryMetaMap {
  if (incoming.length === 0) {
    return existing;
  }
  const next: Record<number, CommentaryLineMeta> = { ...existing };
  for (const item of incoming) {
    next[item.ballSeq] = { provenance: item.provenance, provider: item.provider };
  }
  const keys = Object.keys(next)
    .map(Number)
    .sort((a, b) => a - b);
  if (keys.length <= maxEntries) {
    return next;
  }
  const trimmed: Record<number, CommentaryLineMeta> = {};
  for (const key of keys.slice(keys.length - maxEntries)) {
    const val = next[key];
    if (val !== undefined) {
      trimmed[key] = val;
    }
  }
  return trimmed;
}

export function extractCompletedLines(entries: readonly CommentaryEntryDto[]): Array<{
  ballSeq: number;
  line: string;
}> {
  const result: Array<{ ballSeq: number; line: string }> = [];
  for (const entry of entries) {
    if (entry.status === 'completed' && entry.line !== null) {
      result.push({ ballSeq: entry.ballSeq, line: entry.line });
    }
  }
  return result;
}

export function extractCommentaryMeta(entries: readonly CommentaryEntryDto[]): Array<{
  ballSeq: number;
  provenance: CommentaryProvenance | null;
  provider: string | null;
}> {
  const result: Array<{
    ballSeq: number;
    provenance: CommentaryProvenance | null;
    provider: string | null;
  }> = [];
  for (const entry of entries) {
    if (entry.status === 'completed' && entry.line !== null) {
      result.push({
        ballSeq: entry.ballSeq,
        provenance: entry.provenance,
        provider: entry.provider,
      });
    }
  }
  return result;
}

export function toCommentaryPatch(event: CommentaryEventDto): { ballSeq: number; line: string } {
  return { ballSeq: event.ballSeq, line: event.line };
}
