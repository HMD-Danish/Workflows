import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

const ThemeContext = createContext(null);
const ToastContext = createContext(null);

const THEME_PREFS = ['auto', 'light', 'dark'];
const THEME_KEY = 'ft:theme';

function normalizeTheme(value) {
  return THEME_PREFS.includes(value) ? value : 'auto';
}

function storedTheme() {
  try { return normalizeTheme(localStorage.getItem(THEME_KEY)); } catch { return 'auto'; }
}

function systemTheme() {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
  return 'light';
}

export function ThemeProvider({ children }) {
  const [themePref, setThemePrefState] = useState(storedTheme);
  const [system, setSystem] = useState(systemTheme);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event) => setSystem(event.matches ? 'dark' : 'light');
    setSystem(query.matches ? 'dark' : 'light');
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);

  const mode = themePref === 'auto' ? system : themePref;

  useEffect(() => {
    try {
      if (themePref === 'auto') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, themePref);
    } catch { /* ignore storage errors */ }
  }, [themePref]);

  useEffect(() => {
    document.documentElement.dataset.theme = mode;
    document.documentElement.dataset.themePreference = themePref;
    document.documentElement.style.colorScheme = mode;
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      const media = meta.getAttribute('media') || '';
      const matches = mode === 'dark' ? /dark/.test(media) || !media : /light/.test(media) || !media;
      if (matches) meta.setAttribute('content', mode === 'dark' ? '#0B0F12' : '#F5F5F7');
    });
  }, [mode, themePref]);

  const setThemePref = useCallback((value) => { setThemePrefState(normalizeTheme(value)); }, []);
  const setMode = useCallback((value) => { setThemePrefState(value === 'dark' || value === 'light' ? value : 'auto'); }, []);
  const toggleTheme = useCallback(() => {
    setThemePrefState((current) => {
      const effective = current === 'auto' ? systemTheme() : current;
      return effective === 'dark' ? 'light' : 'dark';
    });
  }, []);
  const value = useMemo(() => ({
    mode, themePref, setThemePref, setMode, toggleTheme,
  }), [mode, themePref, setThemePref, setMode, toggleTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used inside ThemeProvider');
  return context;
}

const toastIcons = { success: CheckCircle2, error: AlertTriangle, info: Info };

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
        {toasts.map((item) => {
          const Icon = toastIcons[item.tone] || Info;
          return (
            <div key={item.id} className={`toast toast-${item.tone}`} role="status">
              <Icon size={17} aria-hidden="true" />
              <span>{item.message}</span>
              <button type="button" className="toast-close" onClick={() => dismiss(item.id)} aria-label="Dismiss message">
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context;
}
