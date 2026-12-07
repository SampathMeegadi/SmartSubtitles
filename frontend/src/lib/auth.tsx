import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, tokenStore } from './api';

interface AuthState {
  email: string | null;
  ready: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [email, setEmail] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const loadMe = useCallback(async () => {
    if (!tokenStore.get()) return setReady(true);
    try {
      setEmail((await api.me()).email);
    } catch {
      // offline: keep the token, the user can still use offline mode
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    loadMe();
    const onLogout = () => setEmail(null);
    window.addEventListener('ss:logout', onLogout);
    return () => window.removeEventListener('ss:logout', onLogout);
  }, [loadMe]);

  const value: AuthState = {
    email,
    ready,
    async login(e, p) {
      tokenStore.set((await api.login(e, p)).access_token);
      await loadMe();
    },
    async register(e, p) {
      tokenStore.set((await api.register(e, p)).access_token);
      await loadMe();
    },
    logout() {
      tokenStore.clear();
      setEmail(null);
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
