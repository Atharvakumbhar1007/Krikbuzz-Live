import { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  AuthContext,
  type AuthContextValue,
  type AuthSession,
} from './authContextValue';

export function AuthProvider({
  children,
  onNavigateToAccount,
}: {
  children: ReactNode;
  onNavigateToAccount: () => void;
}) {
  const [session, setSessionState] = useState<AuthSession | null>(null);
  const [returnToMatchAfterAuth, setReturnToMatchAfterAuth] = useState(false);

  const setSession = useCallback((next: AuthSession | null) => {
    setSessionState(next);
  }, []);

  const clearSession = useCallback(() => {
    setSessionState(null);
  }, []);

  const requestSignInFromMatch = useCallback(() => {
    setReturnToMatchAfterAuth(true);
    onNavigateToAccount();
  }, [onNavigateToAccount]);

  const consumeReturnToMatch = useCallback(() => {
    if (!returnToMatchAfterAuth) {
      return false;
    }
    setReturnToMatchAfterAuth(false);
    return true;
  }, [returnToMatchAfterAuth]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      setSession,
      clearSession,
      returnToMatchAfterAuth,
      requestSignInFromMatch,
      consumeReturnToMatch,
    }),
    [
      session,
      setSession,
      clearSession,
      returnToMatchAfterAuth,
      requestSignInFromMatch,
      consumeReturnToMatch,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
