import {
  authSuccessResponseSchema,
  errorResponseSchema,
  meResponseSchema,
  type AuthSuccessResponse,
  type LoginRequest,
  type PublicUser,
  type SignupRequest,
} from '../../../../shared/contracts';

const AUTH_TIMEOUT_MS = 10000;

export interface AuthErrorResult {
  ok: false;
  status: number | null;
  code: string;
  message: string;
  retryAfterSeconds: number | null;
}

export type AuthResult<T> = { ok: true; data: T } | AuthErrorResult;

function parseRetryAfter(headerValue: string | null): number | null {
  if (!headerValue) {
    return null;
  }
  const seconds = Number(headerValue);
  if (Number.isInteger(seconds) && seconds > 0) {
    return seconds;
  }
  return null;
}

async function parseErrorResponse(response: Response): Promise<AuthErrorResult> {
  const retryAfterSeconds = parseRetryAfter(response.headers.get('retry-after'));
  try {
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      const payload: unknown = await response.json();
      const parsed = errorResponseSchema.safeParse(payload);
      if (parsed.success) {
        const retrySuffix =
          response.status === 429 && retryAfterSeconds !== null
            ? ` Try again in ${retryAfterSeconds}s.`
            : '';
        return {
          ok: false,
          status: response.status,
          code: parsed.data.code,
          message: `${parsed.data.message}${retrySuffix}`,
          retryAfterSeconds,
        };
      }
    }
  } catch {
    // Fall through to generic sanitized error.
  }
  return {
    ok: false,
    status: response.status,
    code: 'REQUEST_FAILED',
    message: `Request failed with HTTP ${response.status}.`,
    retryAfterSeconds,
  };
}

async function requestAuth<T>(
  url: string,
  init: RequestInit,
  signal: AbortSignal | undefined,
  parseSuccess: (payload: unknown) => T | null,
): Promise<AuthResult<T>> {
  const controller = new AbortController();
  let timedOut = false;

  const forwardAbort = () => {
    controller.abort();
  };
  if (signal) {
    if (signal.aborted) {
      return {
        ok: false,
        status: null,
        code: 'ABORTED',
        message: 'Request cancelled.',
        retryAfterSeconds: null,
      };
    }
    signal.addEventListener('abort', forwardAbort, { once: true });
  }

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, AUTH_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...init,
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!response.ok) {
      return await parseErrorResponse(response);
    }

    if (response.status === 204) {
      const parsed = parseSuccess(undefined);
      if (parsed !== null) {
        return { ok: true, data: parsed };
      }
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        status: response.status,
        code: 'INVALID_RESPONSE',
        message: 'Server returned an unexpected response format.',
        retryAfterSeconds: null,
      };
    }

    const payload: unknown = await response.json();
    const parsed = parseSuccess(payload);
    if (parsed === null) {
      return {
        ok: false,
        status: response.status,
        code: 'INVALID_RESPONSE',
        message: 'Server response did not match the expected contract.',
        retryAfterSeconds: null,
      };
    }

    return { ok: true, data: parsed };
  } catch {
    if (signal?.aborted && !timedOut) {
      return {
        ok: false,
        status: null,
        code: 'ABORTED',
        message: 'Request cancelled.',
        retryAfterSeconds: null,
      };
    }
    return {
      ok: false,
      status: null,
      code: timedOut ? 'TIMEOUT' : 'NETWORK_ERROR',
      message: timedOut
        ? 'Request timed out. Please try again.'
        : 'Could not reach the authentication server. Verify it is running and try again.',
      retryAfterSeconds: null,
    };
  } finally {
    globalThis.clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', forwardAbort);
    }
  }
}

export function signupRequest(
  input: SignupRequest,
  signal?: AbortSignal,
): Promise<AuthResult<AuthSuccessResponse>> {
  return requestAuth(
    '/api/auth/signup',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(input),
    },
    signal,
    (payload) => {
      const parsed = authSuccessResponseSchema.safeParse(payload);
      return parsed.success ? parsed.data : null;
    },
  );
}

export function loginRequest(
  input: LoginRequest,
  signal?: AbortSignal,
): Promise<AuthResult<AuthSuccessResponse>> {
  return requestAuth(
    '/api/auth/login',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(input),
    },
    signal,
    (payload) => {
      const parsed = authSuccessResponseSchema.safeParse(payload);
      return parsed.success ? parsed.data : null;
    },
  );
}

export function fetchMeRequest(
  token: string,
  signal?: AbortSignal,
): Promise<AuthResult<PublicUser>> {
  return requestAuth(
    '/api/auth/me',
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    signal,
    (payload) => {
      const parsed = meResponseSchema.safeParse(payload);
      return parsed.success ? parsed.data.user : null;
    },
  );
}

export function logoutRequest(
  token: string,
  signal?: AbortSignal,
): Promise<AuthResult<void>> {
  return requestAuth(
    '/api/auth/logout',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    signal,
    () => undefined,
  );
}
