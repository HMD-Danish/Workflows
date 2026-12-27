import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icon.jsx';

const ThemeContext = createContext(null);
const ToastContext = createContext(null);

const THEME_KEY = 'ft:theme';
const THEME_PREFS = ['system', 'light', 'dark'];

function systemTheme() {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
  return 'light';
}

function readStoredPref() {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return THEME_PREFS.includes(value) ? value : 'system';
  } catch { return 'system'; }
}

export function ThemeProvider({ children }) {
  const [pref, setPrefState] = useState(readStoredPref);
  const [system, setSystem] = useState(systemTheme);
  const firstApply = useRef(true);
  const fadeTimer = useRef(null);
  const resolved = pref === 'system' ? system : pref;

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event) => setSystem(event.matches ? 'dark' : 'light');
    setSystem(query.matches ? 'dark' : 'light');
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    const mode = resolved;
    const root = document.documentElement;
    if (!firstApply.current && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      root.classList.add('theme-fade');
      if (fadeTimer.current) clearTimeout(fadeTimer.current);
      fadeTimer.current = setTimeout(() => root.classList.remove('theme-fade'), 420);
    }
    firstApply.current = false;
    root.dataset.theme = mode;
    root.style.colorScheme = mode;
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    if (bg) meta.setAttribute('content', bg);
  }, [resolved]);

  useEffect(() => () => { if (fadeTimer.current) clearTimeout(fadeTimer.current); }, []);

  const setPref = useCallback((next) => {
    if (!THEME_PREFS.includes(next)) return;
    setPrefState(next);
    // Mirror locally for an instant, flash-free next load. The server stores the per-user choice.
    try { localStorage.setItem(THEME_KEY, next); } catch { /* storage is optional */ }
  }, []);

  const value = useMemo(() => ({ mode: resolved, pref, systemMode: system, setPref }), [resolved, pref, system, setPref]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used inside ThemeProvider');
  return context;
}

const toastIcons = { success: 'CheckCircle2', error: 'AlertTriangle', info: 'Info' };

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());

  const dismiss = useCallback((id) => {
    setToasts((items) => items.filter((item) => item.id !== id));
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  const toast = useCallback((message, tone = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((items) => [...items.slice(-3), { id, message: String(message), tone }]);
    const timer = setTimeout(() => {
      setToasts((items) => items.filter((item) => item.id !== id));
      timers.current.delete(id);
    }, 4200);
    timers.current.set(id, timer);
    return id;
  }, []);

  useEffect(() => () => {
    for (const timer of timers.current.values()) clearTimeout(timer);
    timers.current.clear();
  }, []);

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-stack" aria-live="polite" aria-atomic="false">
        {toasts.map((item) => (
          <div key={item.id} className={`toast toast-${item.tone}`} role="status">
            <Icon name={toastIcons[item.tone] || 'Info'} size="sm" />
            <span>{item.message}</span>
            <button type="button" className="toast-close" onClick={() => dismiss(item.id)} aria-label="Dismiss message" title="Dismiss message">
              <Icon name="X" size="sm" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context;
}
