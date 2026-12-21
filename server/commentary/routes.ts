import type { FastifyInstance, FastifyReply } from 'fastify';
import type pg from 'pg';
import type {
  CommentaryEntryDto,
  CommentaryProvenance,
  CommentaryRangeResponse,
  CommentaryStatus,
  ErrorResponse,
} from '../../shared/contracts.js';
import { toSafeNonNegativeInt } from '../matches/errors.js';

export interface RegisterCommentaryRoutesOptions {
  pool: pg.Pool | undefined;
}

const POSITIVE_INT = /^[1-9]\d*$/;
const MAX_COMMENTARY_RANGE = 100;
const DEFAULT_COMMENTARY_WINDOW = 36;

interface CommentaryDbRow {
  seq: string | number;
  status: CommentaryStatus;
  line: string | null;
  provenance: CommentaryProvenance | null;
  provider: string | null;
  model: string | null;
  updated_at: Date;
}

function sendError(reply: FastifyReply, statusCode: number, code: string, message: string) {
  const body: ErrorResponse = { code, message };
  return reply.code(statusCode).type('application/json; charset=utf-8').send(body);
}

function parsePositiveIntParam(raw: string | null): number | null {
  if (raw === null || !POSITIVE_INT.test(raw)) {
    return null;
  }
  const big = BigInt(raw);
  if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
    return null;
  }
  return Number(big);
}

export function registerCommentaryRoutes(
  app: FastifyInstance,
  options: RegisterCommentaryRoutesOptions,
): void {
  const { pool } = options;

  app.get<{ Params: { id: string } }>('/api/matches/:id/commentary', async (request, reply) => {
    if (!pool) {
      return sendError(reply, 503, 'SERVICE_UNAVAILABLE', 'Commentary service is unavailable.');
    }

    const matchId = request.params.id;
    const matchRes = await pool.query<{ last_seq: string | number }>(
      'SELECT last_seq FROM matches WHERE id = $1',
      [matchId],
    );
    const matchRow = matchRes.rows[0];
    if (!matchRow) {
      return sendError(reply, 404, 'NOT_FOUND', 'Match not found.');
    }

    const headSeq = toSafeNonNegativeInt(matchRow.last_seq, 'last_seq');
    const rawUrl = request.raw.url ?? '';
    const qIdx = rawUrl.indexOf('?');
    const params = qIdx === -1 ? new URLSearchParams() : new URLSearchParams(rawUrl.slice(qIdx + 1));

    const fromVals = params.getAll('from');
    const toVals = params.getAll('to');
    if (fromVals.length > 1 || toVals.length > 1) {
      return sendError(reply, 400, 'INVALID_RANGE', 'Range parameters must not be repeated.');
    }

    let fromSeq = Math.max(1, headSeq - DEFAULT_COMMENTARY_WINDOW + 1);
    let toSeq = headSeq;

    if (fromVals.length === 1) {
      const parsedFrom = parsePositiveIntParam(fromVals[0] ?? null);
      if (parsedFrom === null) {
        return sendError(reply, 400, 'INVALID_RANGE', 'Parameter from must be a positive integer.');
      }
      fromSeq = parsedFrom;
    }
    if (toVals.length === 1) {
      const parsedTo = parsePositiveIntParam(toVals[0] ?? null);
      if (parsedTo === null) {
        return sendError(reply, 400, 'INVALID_RANGE', 'Parameter to must be a positive integer.');
      }
      toSeq = parsedTo;
    }

    if (headSeq === 0 || toSeq < fromSeq) {
      const empty: CommentaryRangeResponse = { matchId, entries: [] };
      return reply.code(200).type('application/json; charset=utf-8').send(empty);
    }

    if (toSeq - fromSeq + 1 > MAX_COMMENTARY_RANGE) {
      return sendError(
        reply,
        400,
        'INVALID_RANGE',
        `Commentary range cannot exceed ${MAX_COMMENTARY_RANGE} deliveries.`,
      );
    }

    const rows = await pool.query<CommentaryDbRow>(
      `SELECT seq, status, line, provenance, provider, model, updated_at
       FROM commentary
       WHERE match_id = $1 AND seq BETWEEN $2 AND $3
       ORDER BY seq ASC`,
      [matchId, fromSeq, toSeq],
    );

    const entries: CommentaryEntryDto[] = rows.rows.map((row) => ({
      ballSeq: toSafeNonNegativeInt(row.seq, 'commentary.seq'),
      status: row.status,
      line: row.line,
      provenance: row.provenance,
      provider: row.provider,
      model: row.model,
      updatedAt: row.updated_at.toISOString(),
    }));

    const body: CommentaryRangeResponse = { matchId, entries };
    return reply.code(200).type('application/json; charset=utf-8').send(body);
  });
}
