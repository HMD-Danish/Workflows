import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { ThemeProvider, ToastProvider } from './lib/context.jsx';
import { AppProvider } from './lib/auth.jsx';
import 'adaptivecards/lib/adaptivecards.css';
import './styles/base.css';
import './styles/auth.css';
import './styles/login-ad.css';
import './styles/app.css';
import './styles/cards.css';
import './styles/feedback.css';
import './styles/admin.css';
import './styles/motion.css';
import './styles/alert-card.css';
import './styles/security.css';
import './styles/releases.css';
import './styles/home.css';
import './styles/social.css';
import './styles/ui.css';

// True spring easing from the motion kit; keeps the CSS bezier as a fallback.
if (typeof document !== 'undefined' && typeof CSS !== 'undefined' && CSS.supports?.('transition-timing-function', 'linear(0,1)')) {
  try {
    const z = 0.6;
    const w = 11;
    const d = w * Math.sqrt(1 - z * z);
    const points = [];
    for (let i = 0; i <= 40; i += 1) {
      const t = i / 40;
      points.push((1 - Math.exp(-z * w * t) * (Math.cos(d * t) + (z * w / d) * Math.sin(d * t))).toFixed(3));
    }
    points[40] = 1;
    document.documentElement.style.setProperty('--spring', `linear(${points.join(',')})`);
  } catch { /* keep fallback curve */ }
}

// Pause drifting background blobs while the tab is hidden.
if (typeof document !== 'undefined') {
  const syncHidden = () => document.documentElement.classList.toggle('is-tab-hidden', document.hidden);
  syncHidden();
  document.addEventListener('visibilitychange', syncHidden);
}

// Specular edge light + pointer tilt for liquid glass cards.
if (typeof window !== 'undefined') {
  let lastPanel = null;
  let lastTilt = null;
  let frame = 0;
  let lastEvent = null;
  const canTilt = () => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches !== false;
  const resetTilt = () => {
    if (!lastTilt) return;
    lastTilt.classList.remove('is-hot');
    lastTilt.style.removeProperty('--rx');
    lastTilt.style.removeProperty('--ry');
    lastTilt = null;
  };
  const apply = () => {
    frame = 0;
    if (!lastPanel || !lastEvent) return;
    const rect = lastPanel.getBoundingClientRect();
    lastPanel.style.setProperty('--mx', `${Math.round(lastEvent.clientX - rect.left)}px`);
    lastPanel.style.setProperty('--my', `${Math.round(lastEvent.clientY - rect.top)}px`);
    if (lastPanel.classList.contains('liquid-tilt') && lastTilt === lastPanel && canTilt()) {
      const x = Math.max(0, Math.min(1, (lastEvent.clientX - rect.left) / rect.width));
      const y = Math.max(0, Math.min(1, (lastEvent.clientY - rect.top) / rect.height));
      lastPanel.style.setProperty('--rx', `${((0.5 - y) * 9).toFixed(2)}deg`);
      lastPanel.style.setProperty('--ry', `${((x - 0.5) * 11).toFixed(2)}deg`);
    }
  };
  window.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    const targetEl = event.target instanceof Element ? event.target : null;
    const tilt = targetEl?.closest('.liquid-tilt') || null;
    if (lastTilt && lastTilt !== tilt) resetTilt();
    const panel = targetEl ? (
      tilt
      || targetEl.closest('.glass')
      || targetEl.closest('.auth-card')
      || targetEl.closest('.fta-frame')
      || targetEl.closest('.join-card')
    ) : null;
    if (lastPanel && lastPanel !== panel) {
      lastPanel.style.removeProperty('--mx');
      lastPanel.style.removeProperty('--my');
    }
    lastPanel = panel;
    if (tilt) {
      if (lastTilt !== tilt) resetTilt();
      if (canTilt()) {
        lastTilt = tilt;
        tilt.classList.add('is-hot');
      }
    }
    if (!panel) return;
    lastEvent = event;
    if (!frame) frame = requestAnimationFrame(apply);
  }, { passive: true });
  window.addEventListener('blur', () => {
    resetTilt();
    if (lastPanel) {
      lastPanel.style.removeProperty('--mx');
      lastPanel.style.removeProperty('--my');
    }
    lastPanel = null;
  });
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <ToastProvider>
          <AppProvider>
            <App />
          </AppProvider>
        </ToastProvider>
      </ThemeProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
