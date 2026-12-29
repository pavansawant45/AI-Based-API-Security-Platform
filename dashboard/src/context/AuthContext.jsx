import React, { createContext, useCallback, useContext, useState } from 'react';
import { apiRequest } from '../api/client';

const SESSION_KEY = 'api_security_admin_key';

const AuthContext = createContext(null);

/**
 * Stores the admin API key strictly in memory + sessionStorage.
 * Never persists to localStorage and never ships a hard-coded key.
 */
export function AuthProvider({ children }) {
  const [apiKey, setApiKey] = useState(() => {
    try {
      return window.sessionStorage.getItem(SESSION_KEY) || '';
    } catch {
      return '';
    }
  });

  const signIn = useCallback(async (candidateKey) => {
    const trimmed = candidateKey.trim();
    if (!trimmed) {
      return { ok: false, status: 0, error: 'Please enter an admin API key.' };
    }

    try {
      await apiRequest('/admin/system', { apiKey: trimmed });
      setApiKey(trimmed);
      try {
        window.sessionStorage.setItem(SESSION_KEY, trimmed);
      } catch {
        // sessionStorage unavailable — still kept in memory for this tab
      }
      return { ok: true };
    } catch (err) {
      if (err.status === 401) {
        return {
          ok: false,
          status: 401,
          error: '401 Unauthorized — Invalid or inactive API key.',
        };
      }
      if (err.status === 403) {
        return {
          ok: false,
          status: 403,
          error: '403 Forbidden — This API key does not have the admin role.',
        };
      }
      if (err.status === 429) {
        return {
          ok: false,
          status: 429,
          error: '429 Too Many Requests — Admin rate limit reached. Please wait a moment and try again.',
        };
      }
      return {
        ok: false,
        status: err.status || 0,
        error: err.message || 'Unable to verify API key.',
      };
    }
  }, []);

  const signOut = useCallback(() => {
    setApiKey('');
    try {
      window.sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore storage errors
    }
  }, []);

  const value = {
    apiKey,
    isAuthenticated: Boolean(apiKey),
    signIn,
    signOut,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
