import type pg from 'pg';
import type { ChatHistoryResponse, ChatMessageDto } from '../../shared/contracts.js';
import { MatchNotFoundError, toSafeNonNegativeInt } from '../matches/errors.js';

export const DEFAULT_CHAT_PAGE_LIMIT = 50;
export const MAX_CHAT_PAGE_LIMIT = 100;

interface ChatMessageRow {
  id: string | number;
  match_id: string;
  cycle: number;
  user_id: string;
  name: string;
  text: string;
  created_at: Date;
}

function toChatMessageDto(row: ChatMessageRow): ChatMessageDto {
  return {
    id: toSafeNonNegativeInt(row.id, 'chat_message.id'),
    matchId: row.match_id,
    cycle: row.cycle,
    userId: row.user_id,
    name: row.name,
    text: row.text,
    createdAt: row.created_at.toISOString(),
  };
}

export interface ChatService {
  getMatchCycle: (matchId: string) => Promise<number | null>;
  insertAcceptedMessage: (params: {
    matchId: string;
    cycle: number;
    userId: string;
    displayName: string;
    text: string;
  }) => Promise<ChatMessageDto>;
  listMessages: (
    matchId: string,
    options?: { beforeId?: number; limit?: number },
  ) => Promise<ChatHistoryResponse>;
}

export function createChatService(pool: pg.Pool): ChatService {
  async function getMatchCycle(matchId: string): Promise<number | null> {
    // Plain non-locking MVCC read: chat never contends on the simulator FOR UPDATE row lock.
    const result = await pool.query<{ cycle: number }>(
      'SELECT cycle FROM matches WHERE id = $1',
      [matchId],
    );
    return result.rows[0]?.cycle ?? null;
  }

  async function insertAcceptedMessage(params: {
    matchId: string;
    cycle: number;
    userId: string;
    displayName: string;
    text: string;
  }): Promise<ChatMessageDto> {
    const inserted = await pool.query<{
      id: string | number;
      match_id: string;
      cycle: number;
      user_id: string;
      text: string;
      created_at: Date;
    }>(
      `INSERT INTO chat_messages (match_id, user_id, cycle, text)
       VALUES ($1, $2, $3, $4)
       RETURNING id, match_id, cycle, user_id, text, created_at`,
      [params.matchId, params.userId, params.cycle, params.text],
    );
    const row = inserted.rows[0];
    if (!row) {
      throw new Error('Chat insert returned no row.');
    }
    return {
      id: toSafeNonNegativeInt(row.id, 'chat_message.id'),
      matchId: row.match_id,
      cycle: row.cycle,
      userId: row.user_id,
      name: params.displayName,
      text: row.text,
      createdAt: row.created_at.toISOString(),
    };
  }

  async function listMessages(
    matchId: string,
    options: { beforeId?: number; limit?: number } = {},
  ): Promise<ChatHistoryResponse> {
    const cycle = await getMatchCycle(matchId);
    if (cycle === null) {
      throw new MatchNotFoundError(matchId);
    }

    const limit = Math.min(
      MAX_CHAT_PAGE_LIMIT,
      Math.max(1, options.limit ?? DEFAULT_CHAT_PAGE_LIMIT),
    );
    const fetchCount = limit + 1;

    const result =
      options.beforeId !== undefined
        ? await pool.query<ChatMessageRow>(
            `SELECT c.id, c.match_id, c.cycle, c.user_id, u.display_name AS name, c.text, c.created_at
             FROM chat_messages c
             INNER JOIN users u ON u.id = c.user_id
             WHERE c.match_id = $1 AND c.id < $2
             ORDER BY c.id DESC
             LIMIT $3`,
            [matchId, options.beforeId, fetchCount],
          )
        : await pool.query<ChatMessageRow>(
            `SELECT c.id, c.match_id, c.cycle, c.user_id, u.display_name AS name, c.text, c.created_at
             FROM chat_messages c
             INNER JOIN users u ON u.id = c.user_id
             WHERE c.match_id = $1
             ORDER BY c.id DESC
             LIMIT $2`,
            [matchId, fetchCount],
          );

    const hasMore = result.rows.length > limit;
    const pageDesc = hasMore ? result.rows.slice(0, limit) : result.rows;
    // Return oldest-first within each page for natural chat reading order.
    const messages = pageDesc.reverse().map(toChatMessageDto);
    const nextBeforeId = hasMore ? (messages[0]?.id ?? null) : null;

    return {
      matchId,
      messages,
      hasMore,
      nextBeforeId,
    };
  }

  return {
    getMatchCycle,
    insertAcceptedMessage,
    listMessages,
  };
}
