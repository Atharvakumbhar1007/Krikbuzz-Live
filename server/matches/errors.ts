export class MatchNotFoundError extends Error {
  constructor(matchId: string) {
    super(`Match not found: ${matchId}`);
    this.name = 'MatchNotFoundError';
  }
}

export class FutureCursorError extends Error {
  constructor(since: number, head: number) {
    super(`Cursor ${since} is ahead of current sequence ${head}.`);
    this.name = 'FutureCursorError';
  }
}

export function toSafeNonNegativeInt(raw: string | number, field: string): number {
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw < 0) {
      throw new Error(`Invalid integer value for ${field}.`);
    }
    return raw;
  }
  if (!/^\d+$/.test(raw)) {
    throw new Error(`Invalid bigint string for ${field}.`);
  }
  const big = BigInt(raw);
  if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`Sequence overflow for ${field}.`);
  }
  return Number(big);
}
