import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  loginRequestSchema,
  signupRequestSchema,
} from '../../../../shared/contracts';
import { Avatar } from '../../components/ui/Avatar';
import { Icon } from '../../components/ui/Icon';
import { loginRequest, logoutRequest, signupRequest } from './authClient';
import { useAuth } from './authContextValue';
import styles from './AuthPanel.module.css';

type AuthMode = 'login' | 'signup';

interface FieldErrors {
  name?: string;
  email?: string;
  password?: string;
}

function mapZodFieldErrors(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
  mode: AuthMode,
): FieldErrors {
  const next: FieldErrors = {};
  for (const issue of issues) {
    const key = issue.path[0];
    if (key === 'name' && !next.name) {
      next.name = 'Enter a display name (1 to 100 characters).';
    } else if (key === 'email' && !next.email) {
      next.email = 'Enter a valid email address.';
    } else if (key === 'password' && !next.password) {
      next.password =
        mode === 'signup'
          ? 'Password must be between 8 and 128 characters.'
          : 'Enter your password (maximum 128 characters).';
    }
  }
  return next;
}

export function AuthPanel({
  onAuthenticated,
  isOffline = false,
}: {
  onAuthenticated?: () => void;
  isOffline?: boolean;
}) {
  const { session, setSession, clearSession, returnToMatchAfterAuth, consumeReturnToMatch } =
    useAuth();
  const idPrefix = useId();
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>(
    'Browsing anonymously. Sign in or create an account when ready.',
  );
  const [submitting, setSubmitting] = useState(false);
  const [revocationError, setRevocationError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const inFlightRef = useRef(false);
  const activeControllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const loginTabRef = useRef<HTMLButtonElement | null>(null);
  const signupTabRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
      inFlightRef.current = false;
    };
  }, []);

  function switchMode(nextMode: AuthMode): void {
    if (nextMode === mode || submitting) {
      return;
    }
    setMode(nextMode);
    setShowPassword(false);
    setFieldErrors({});
    setServerError(null);
    setStatusMessage(
      nextMode === 'login' ? 'Sign in form selected.' : 'Create account form selected.',
    );
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const targetMode: AuthMode = mode === 'login' ? 'signup' : 'login';
      switchMode(targetMode);
      if (targetMode === 'login') {
        loginTabRef.current?.focus();
      } else {
        signupTabRef.current?.focus();
      }
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlightRef.current || submitting || isOffline) {
      if (isOffline) {
        setServerError('You are offline. Sign in and account creation require an internet connection.');
        setStatusMessage('Sign in unavailable while offline.');
      }
      return;
    }

    setServerError(null);

    const parsed =
      mode === 'signup'
        ? signupRequestSchema.safeParse({ email, password, name })
        : loginRequestSchema.safeParse({ email, password });

    if (!parsed.success) {
      const nextErrors = mapZodFieldErrors(parsed.error.issues, mode);
      setFieldErrors(nextErrors);
      setStatusMessage('Please fix the highlighted form errors.');
      return;
    }

    setFieldErrors({});
    inFlightRef.current = true;
    setSubmitting(true);
    setStatusMessage(mode === 'signup' ? 'Creating account.' : 'Signing in.');

    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;

    try {
      const result =
        mode === 'signup'
          ? await signupRequest(
              signupRequestSchema.parse({ email, password, name }),
              controller.signal,
            )
          : await loginRequest(
              loginRequestSchema.parse({ email, password }),
              controller.signal,
            );

      if (!mountedRef.current || activeControllerRef.current !== controller) {
        return;
      }

      if (!result.ok) {
        if (result.code === 'ABORTED') {
          return;
        }
        setServerError(result.message);
        setStatusMessage(result.message);
        return;
      }

      // Clear password field from component state after authentication succeeds.
      setPassword('');
      setShowPassword(false);
      setRevocationError(null);
      setSession({
        token: result.data.token,
        user: result.data.user,
      });
      setStatusMessage(`Signed in as ${result.data.user.name} (${result.data.user.role}).`);
      if (consumeReturnToMatch()) {
        onAuthenticated?.();
      }
    } finally {
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
      if (mountedRef.current) {
        inFlightRef.current = false;
        setSubmitting(false);
      }
    }
  }

  async function handleLogout(): Promise<void> {
    if (!session || inFlightRef.current || loggingOut) {
      return;
    }

    inFlightRef.current = true;
    setLoggingOut(true);
    setRevocationError(null);
    setStatusMessage('Signing out.');

    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;

    try {
      const result = await logoutRequest(session.token, controller.signal);

      if (!mountedRef.current || activeControllerRef.current !== controller) {
        return;
      }

      if (result.ok) {
        clearSession();
        setPassword('');
        setShowPassword(false);
        setServerError(null);
        setStatusMessage('Signed out. Your session has been revoked.');
        return;
      }

      if (result.status === 401) {
        clearSession();
        setPassword('');
        setShowPassword(false);
        setServerError('Your session expired or was already revoked. Sign in again.');
        setStatusMessage('Session cleared because credentials are no longer valid.');
        return;
      }

      if (result.code === 'ABORTED') {
        return;
      }

      const failureMessage = `Could not confirm server-side logout: ${result.message} Retry Log out to revoke this session on the server, or refresh the page to clear the in-memory token.`;
      setRevocationError(failureMessage);
      setStatusMessage('Logout revocation failed. Retry or refresh to clear memory.');
    } finally {
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
      if (mountedRef.current) {
        inFlightRef.current = false;
        setLoggingOut(false);
      }
    }
  }

  const loginTabId = `${idPrefix}-tab-login`;
  const signupTabId = `${idPrefix}-tab-signup`;
  const formPanelId = `${idPrefix}-panel`;
  const nameInputId = `${idPrefix}-name`;
  const emailInputId = `${idPrefix}-email`;
  const passwordInputId = `${idPrefix}-password`;
  const nameErrorId = `${idPrefix}-name-error`;
  const emailErrorId = `${idPrefix}-email-error`;
  const passwordErrorId = `${idPrefix}-password-error`;

  return (
    <section className={styles.panel} aria-labelledby={`${idPrefix}-heading`}>
      <div className={styles.headerRow}>
        <div className={styles.brandGroup}>
          <Icon name="brand" size={28} />
          <h2 id={`${idPrefix}-heading`} className={styles.heading}>
            Account
          </h2>
        </div>
        <span className={styles.scopePill}>In-memory session</span>
      </div>

      <p className={styles.intro}>
        {returnToMatchAfterAuth && !session
          ? 'Sign in or create a free fan account to submit your over prediction — you will return straight to the live match.'
          : 'Public visitors can watch the match and leaderboard without signing in. Authentication stores your session token in memory only — refreshing this page signs the browser out.'}
      </p>

      <div className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">
        {statusMessage}
      </div>

      {session ? (
        <div className={styles.signedInCard}>
          <div className={styles.identityHeader}>
            <div className={styles.identityUser}>
              <Avatar name={session.user.name} size="lg" tone="emerald" />
              <div>
                <p className={styles.identityName}>{session.user.name}</p>
                <p className={styles.identityEmail}>{session.user.email}</p>
              </div>
            </div>
            <span className={styles.roleBadge} data-role={session.user.role}>
              {session.user.role}
            </span>
          </div>

          <p className={styles.memoryNotice}>
            Signed in with an opaque server-side session token (24-hour server expiry). No token is
            saved to browser storage or URLs; refreshing signs you out.
          </p>

          {revocationError && (
            <div className={styles.errorBanner} role="alert">
              {revocationError}
            </div>
          )}

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.logoutButton}
              disabled={loggingOut}
              onClick={() => {
                void handleLogout();
              }}
            >
              {loggingOut ? 'Logging out…' : 'Log out'}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className={styles.tabs} role="tablist" aria-label="Authentication mode">
            <button
              ref={loginTabRef}
              id={loginTabId}
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              aria-controls={formPanelId}
              tabIndex={mode === 'login' ? 0 : -1}
              className={styles.tab}
              onClick={() => switchMode('login')}
              onKeyDown={handleTabKeyDown}
            >
              Sign in
            </button>
            <button
              ref={signupTabRef}
              id={signupTabId}
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              aria-controls={formPanelId}
              tabIndex={mode === 'signup' ? 0 : -1}
              className={styles.tab}
              onClick={() => switchMode('signup')}
              onKeyDown={handleTabKeyDown}
            >
              Create account
            </button>
          </div>

          <form
            id={formPanelId}
            role="tabpanel"
            aria-labelledby={mode === 'login' ? loginTabId : signupTabId}
            className={styles.form}
            noValidate
            onSubmit={(event) => {
              void handleSubmit(event);
            }}
          >
            {mode === 'signup' && (
              <div className={styles.field}>
                <label htmlFor={nameInputId} className={styles.label}>
                  Display name
                </label>
                <input
                  id={nameInputId}
                  name="name"
                  type="text"
                  autoComplete="name"
                  maxLength={100}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  aria-invalid={fieldErrors.name ? true : undefined}
                  aria-describedby={fieldErrors.name ? nameErrorId : undefined}
                  className={styles.input}
                  required
                />
                {fieldErrors.name && (
                  <p id={nameErrorId} className={styles.fieldError}>
                    {fieldErrors.name}
                  </p>
                )}
              </div>
            )}

            <div className={styles.field}>
              <label htmlFor={emailInputId} className={styles.label}>
                Email address
              </label>
              <input
                id={emailInputId}
                name="email"
                type="email"
                autoComplete="email"
                inputMode="email"
                maxLength={320}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-invalid={fieldErrors.email ? true : undefined}
                aria-describedby={fieldErrors.email ? emailErrorId : undefined}
                className={styles.input}
                required
              />
              {fieldErrors.email && (
                <p id={emailErrorId} className={styles.fieldError}>
                  {fieldErrors.email}
                </p>
              )}
            </div>

            <div className={styles.field}>
              <label htmlFor={passwordInputId} className={styles.label}>
                Password
              </label>
              <div className={styles.passwordWrap}>
                <input
                  id={passwordInputId}
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  maxLength={128}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  aria-invalid={fieldErrors.password ? true : undefined}
                  aria-describedby={fieldErrors.password ? passwordErrorId : undefined}
                  className={`${styles.input} ${styles.passwordInput}`}
                  required
                />
                <button
                  type="button"
                  className={styles.togglePassword}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  <Icon name={showPassword ? 'eyeOff' : 'eye'} size={16} />
                </button>
              </div>
              {mode === 'signup' && !fieldErrors.password && (
                <p className={styles.hint}>Use 8 to 128 characters. Spaces are preserved.</p>
              )}
              {fieldErrors.password && (
                <p id={passwordErrorId} className={styles.fieldError}>
                  {fieldErrors.password}
                </p>
              )}
            </div>

            {isOffline && (
              <div className={styles.errorBanner} role="status">
                You&apos;re offline. Sign in and account creation require an internet connection
                and are paused until you reconnect. Saved scorecards remain readable without
                signing in.
              </div>
            )}

            {serverError && (
              <div className={styles.errorBanner} role="alert">
                {serverError}
              </div>
            )}

            <div className={styles.actions}>
              <button
                type="submit"
                className={styles.submitButton}
                disabled={submitting || isOffline}
              >
                {submitting
                  ? mode === 'signup'
                    ? 'Creating account…'
                    : 'Signing in…'
                  : mode === 'signup'
                    ? 'Create account'
                    : 'Sign in'}
              </button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
