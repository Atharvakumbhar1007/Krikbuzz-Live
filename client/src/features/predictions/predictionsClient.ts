import {
  errorResponseSchema,
  leaderboardResponseSchema,
  myPredictionsResponseSchema,
  predictionCreatedResponseSchema,
  type CreatePredictionRequest,
  type LeaderboardResponse,
  type MyPredictionsResponse,
  type PredictionCreatedResponse,
} from '../../../../shared/contracts';

export type ApiResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      status: number | null;
      code: string;
      message: string;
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
    // Fall through to generic status text.
  }
  return {
    code: `HTTP_${res.status}`,
    message: `Request failed (HTTP ${res.status}).`,
  };
}

export async function fetchLeaderboard(
  matchId: string,
  signal: AbortSignal,
  cycle?: number,
): Promise<ApiResult<LeaderboardResponse>> {
  const query = cycle !== undefined ? `?cycle=${cycle}` : '';
  try {
    const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard${query}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) {
      const err = await parseErrorBody(res);
      return { ok: false, status: res.status, ...err, ambiguousNetworkFailure: false };
    }
    const parsed = leaderboardResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      return {
        ok: false,
        status: res.status,
        code: 'INVALID_RESPONSE',
        message: 'Unexpected leaderboard response format.',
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
      message: 'Could not reach the leaderboard right now.',
      ambiguousNetworkFailure: false,
    };
  }
}

export async function fetchMyPredictions(
  matchId: string,
  token: string,
  signal: AbortSignal,
): Promise<ApiResult<MyPredictionsResponse>> {
  try {
    const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      signal,
    });
    if (!res.ok) {
      const err = await parseErrorBody(res);
      return { ok: false, status: res.status, ...err, ambiguousNetworkFailure: false };
    }
    const parsed = myPredictionsResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      return {
        ok: false,
        status: res.status,
        code: 'INVALID_RESPONSE',
        message: 'Unexpected prediction history format.',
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
      message: 'Could not load your predictions right now.',
      ambiguousNetworkFailure: false,
    };
  }
}

export async function submitPredictionRequest(
  matchId: string,
  token: string,
  payload: CreatePredictionRequest,
  signal: AbortSignal,
): Promise<ApiResult<PredictionCreatedResponse>> {
  try {
    const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal,
    });
    if (res.status !== 201) {
      const err = await parseErrorBody(res);
      return { ok: false, status: res.status, ...err, ambiguousNetworkFailure: false };
    }
    const parsed = predictionCreatedResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      return {
        ok: false,
        status: res.status,
        code: 'INVALID_RESPONSE',
        message: 'Unexpected server confirmation format.',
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
      message: 'Network error while submitting prediction. Checking your saved picks…',
      ambiguousNetworkFailure: true,
    };
  }
}
