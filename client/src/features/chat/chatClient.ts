import {
  chatCreatedResponseSchema,
  chatHistoryResponseSchema,
  errorResponseSchema,
  type ChatCreatedResponse,
  type ChatHistoryResponse,
} from '../../../../shared/contracts';

export type ChatApiResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      status: number | null;
      code: string;
      message: string;
      retryAfterSeconds?: number;
      ambiguousNetworkFailure: boolean;
    };

async function parseErrorBody(res: Response): Promise<{ code: string; message: string }> {
  try {
    const json: unknown = await res.json();
    const parsed = errorResponseSchema.safeParse(json);
    if (parsed.success) {
      return { code: parsed.data.code, message: parsed.data.message };
    }
  } catch {
    // ignore invalid json
  }
  return {
    code: `HTTP_${res.status}`,
    message: `Request failed (HTTP ${res.status}).`,
  };
}

export async function fetchChatHistory(
  matchId: string,
  signal: AbortSignal,
  options: { beforeId?: number; limit?: number } = {},
): Promise<ChatApiResult<ChatHistoryResponse>> {
  const params = new URLSearchParams();
  if (options.limit !== undefined) {
    params.set('limit', String(options.limit));
  }
  if (options.beforeId !== undefined) {
    params.set('before', String(options.beforeId));
  }
  const qs = params.toString();
  const url = `/api/matches/${encodeURIComponent(matchId)}/chat${qs ? `?${qs}` : ''}`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) {
      const err = await parseErrorBody(res);
      return { ok: false, status: res.status, ...err, ambiguousNetworkFailure: false };
    }
    const parsed = chatHistoryResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      return {
        ok: false,
        status: res.status,
        code: 'INVALID_RESPONSE',
        message: 'Unexpected chat history format.',
        ambiguousNetworkFailure: false,
      };
    }
    return { ok: true, data: parsed.data };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return {
        ok: false,
        status: null,
        code: 'ABORTED',
        message: 'Request cancelled.',
        ambiguousNetworkFailure: false,
      };
    }
    return {
      ok: false,
      status: null,
      code: 'NETWORK_ERROR',
      message: 'Could not load chat messages right now.',
      ambiguousNetworkFailure: false,
    };
  }
}

export async function postChatMessage(
  matchId: string,
  token: string,
  text: string,
  signal: AbortSignal,
): Promise<ChatApiResult<ChatCreatedResponse>> {
  try {
    const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ text }),
      signal,
    });

    if (res.status !== 201) {
      const err = await parseErrorBody(res);
      let retryAfterSeconds: number | undefined;
      if (res.status === 429) {
        const rawHeader = res.headers.get('retry-after');
        if (rawHeader && /^\d+$/.test(rawHeader.trim())) {
          retryAfterSeconds = Math.max(1, Number(rawHeader.trim()));
        } else {
          retryAfterSeconds = 1;
        }
      }
      return {
        ok: false,
        status: res.status,
        ...err,
        ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
        ambiguousNetworkFailure: false,
      };
    }

    const parsed = chatCreatedResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      return {
        ok: false,
        status: res.status,
        code: 'INVALID_RESPONSE',
        message: 'Unexpected confirmation format. Refresh chat before resending.',
        ambiguousNetworkFailure: true,
      };
    }
    return { ok: true, data: parsed.data };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return {
        ok: false,
        status: null,
        code: 'ABORTED',
        message: 'Request cancelled.',
        ambiguousNetworkFailure: false,
      };
    }
    return {
      ok: false,
      status: null,
      code: 'NETWORK_ERROR',
      message:
        'Connection interrupted while sending. Check chat history before sending again (no automatic resend).',
      ambiguousNetworkFailure: true,
    };
  }
}
