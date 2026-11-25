import { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { authApi } from '../api/services.js';
import { clearSession, getSession, setSession, setUnauthorizedHandler } from '../api/client.js';

export const AuthContext = createContext(null);

/**
 * Holds the signed-in user. The role shown in the UI only drives navigation; every API call is
 * authorised again by the backend.
 */
export function AuthProvider({ children }) {
  const navigate = useNavigate();
  const [user, setUser] = useState(() => getSession()?.user || null);
  const [ready, setReady] = useState(false);

  const logout = useCallback(
    (reason) => {
      clearSession();
      setUser(null);
      navigate('/login', { replace: true, state: reason ? { reason } : undefined });
    },
    [navigate],
  );

  // any 401 that survives the silent refresh ends the session
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      navigate('/login', {
        replace: true,
        state: { reason: 'Your session has expired. Please sign in again.' },
      });
    });
  }, [navigate]);

  // restore + verify a stored session once on load
  useEffect(() => {
    let alive = true;
    const stored = getSession();
    if (!stored?.accessToken) {
      setReady(true);
      return undefined;
    }
    authApi
      .me()
      .then((me) => {
        if (!alive) return;
        setSession({ ...getSession(), user: me });
        setUser(me);
      })
      .catch(() => alive && setUser(null))
      .finally(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, []);

  const login = useCallback(async (email, password) => {
    const res = await authApi.login(email, password);
    setSession({
      accessToken: res.accessToken,
      idToken: res.idToken,
      refreshToken: res.refreshToken,
      user: res.user,
    });
    setUser(res.user);
    return res.user;
  }, []);

  const register = useCallback(
    async (name, email, password) => {
      await authApi.register(name, email, password);
      return login(email, password);
    },
    [login],
  );

  const value = useMemo(
    () => ({ user, ready, login, register, logout }),
    [user, ready, login, register, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
