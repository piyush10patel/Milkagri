import { useState, useEffect, useCallback, createContext, useContext } from 'react';
import { api, type ApiError } from '@/lib/api';

export interface AgentAssignments {
  hasDeliveryAssignment: boolean;
  hasCollectionAssignment: boolean;
  hasPickupAssignment: boolean;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'super_admin' | 'admin' | 'delivery_agent' | 'billing_staff' | 'read_only';
  isDemo?: boolean;
  // Only populated for delivery_agent — which milk-collection/delivery
  // routes this specific agent is actually assigned to, so nav/pages can
  // show only what's relevant to them instead of everything uniformly.
  // null for every other role (irrelevant there).
  assignments?: AgentAssignments | null;
}

export interface AuthState {
  user: User | null;
  loading: boolean;
  error: string | null;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthState | null>(null);

export function useAuthProvider(): AuthState {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Check session on mount
  useEffect(() => {
    let cancelled = false;
    api
      .get<{ user: User }>('/api/auth/me')
      .then((data) => {
        if (!cancelled) setUser(data.user);
      })
      .catch(() => {
        // Not authenticated — that's fine
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    setError(null);
    try {
      const data = await api.post<{ user: User }>('/api/auth/login', { email, password });
      await api.refreshCsrfToken();
      setUser(data.user);
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message || 'Login failed');
      throw err;
    }
  }, []);

  const register = useCallback(async (name: string, email: string, password: string) => {
    setError(null);
    try {
      const data = await api.post<{ user: User }>('/api/auth/register', { name, email, password });
      await api.refreshCsrfToken();
      setUser(data.user);
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message || 'Registration failed');
      throw err;
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/api/auth/logout');
    } catch {
      // Ignore logout errors
    }
    setUser(null);
    // Clear any cached responses from Cache Storage — it isn't gated by the
    // session cookie, so leftover entries would otherwise be readable by
    // the next person to use this device.
    if (typeof caches !== 'undefined') {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      } catch {
        // Best effort — don't block logout on cache cleanup failing.
      }
    }
  }, []);

  return { user, loading, error, login, register, logout };
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
