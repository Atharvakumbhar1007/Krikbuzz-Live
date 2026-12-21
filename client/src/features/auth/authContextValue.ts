import { createContext, useContext } from 'react';
import type { PublicUser } from '../../../../shared/contracts';

export interface AuthSession {
  // Token stays strictly in React memory (never persisted to storage, cookies, or URLs).
  readonly token: string;
  readonly user: PublicUser;
}

export interface AuthContextValue {
  session: AuthSession | null;
  setSession: (next: AuthSession | null) => void;
  clearSession: () => void;
  returnToMatchAfterAuth: boolean;
  requestSignInFromMatch: () => void;
  consumeReturnToMatch: () => boolean;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return ctx;
}
