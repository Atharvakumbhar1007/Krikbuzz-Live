import {
  askResponseSchema,
  errorResponseSchema,
  type AskResponse,
} from '../../../../shared/contracts';

export type AskApiResult =
  | { ok: true; data: AskResponse }
  | {
      ok: false;
      status: number | null;
      code: string;
      message: string;
      retryAfterSeconds?: number;
    };

async function parseError(res: Response): Promise<{ code: string; message: string }> {
  try {
    const parsed = errorResponseSchema.safeParse(await res.json());
    if (parsed.success) {
      return { code: parsed.data.code, message: parsed.data.message };
    }
  } catch {
    // ignore
  }
  return { code: `HTTP_${res.status}`, message: `Request failed (HTTP ${res.status}).` };
}

export async function postAskQuestion(
  matchId: string,
  question: string,
  signal: AbortSignal,
): Promise<AskApiResult> {
  try {
    const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ question }),
      signal,
    });
    if (!res.ok) {
      const err = await parseError(res);
      let retryAfterSeconds: number | undefined;
      if (res.status === 429) {
        const hdr = res.headers.get('retry-after');
        retryAfterSeconds = hdr && /^\d+$/.test(hdr.trim()) ? Math.max(1, Number(hdr.trim())) : 1;
      }
      return {
        ok: false,
        status: res.status,
        ...err,
        ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      };
    }
    const parsed = askResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      return {
        ok: false,
        status: res.status,
        code: 'INVALID_RESPONSE',
        message: 'Unexpected assistant response format.',
      };
    }
    return { ok: true, data: parsed.data };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return {
        ok: false,
        status: null,
        code: 'ABORTED',
        message: 'Cancelled.',
      };
    }
    return {
      ok: false,
      status: null,
      code: 'NETWORK_ERROR',
      message: 'Could not reach the match assistant right now.',
    };
  }
}
