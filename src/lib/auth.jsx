import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { emit } from './bus.js';

const AuthContext = createContext(null);

export function AppProvider({ children }) {
  const [boot, setBoot] = useState(null);
  const [status, setStatus] = useState('loading');
  const [bootError, setBootError] = useState('');
  const [maintenanceState, setMaintenanceState] = useState(null);

  const refreshBoot = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setStatus((current) => (current === 'authed' ? current : 'loading'));
    try {
      const data = await api('/bootstrap');
      setBoot(data);
      setBootError('');
      setMaintenanceState(null);
      setStatus('authed');
      return data;
    } catch (error) {
      if (error?.status === 401) {
        setBoot(null);
        setBootError('');
        setMaintenanceState(null);
        setStatus('guest');
        return null;
      }
      if (error?.status === 503 && error?.data?.maintenance) {
        setBoot(null);
        setBootError('');
        setMaintenanceState(error.data);
        setStatus('maintenance');
        return null;
      }
      setBootError(error?.message || 'Cannot reach FlowTeams. Please try again.');
      setStatus((current) => (current === 'authed' ? 'authed' : 'error'));
      if (silent) throw error;
      return null;
    }
  }, []);

  useEffect(() => {
    refreshBoot().catch(() => {});
  }, [refreshBoot]);

  const signIn = useCallback(async (email, password, totp) => {
    const body = { email, password };
    if (totp) body.totp = totp;
    const data = await api('/auth/login', { method: 'POST', body });
    await refreshBoot();
    return data.user;
  }, [refreshBoot]);

  const signUp = useCallback(async (name, email, password) => {
    const data = await api('/auth/signup', { method: 'POST', body: { name, email, password } });
    await refreshBoot();
    return data.user;
  }, [refreshBoot]);

  const signOut = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      // The local session still ends even if the network is unavailable.
    }
    emit('auth.logout');
    setBoot(null);
    setBootError('');
    setStatus('guest');
  }, []);

  const value = useMemo(() => ({
    boot, setBoot, status, bootError, refreshBoot, signIn, signUp, signOut, maintenanceState,
    user: boot?.user || null, teams: boot?.teams || [],
  }), [boot, status, bootError, refreshBoot, signIn, signUp, signOut, maintenanceState]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useApp() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useApp must be used inside AppProvider');
  return context;
}
