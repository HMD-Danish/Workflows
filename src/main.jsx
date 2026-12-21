import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { ThemeProvider, ToastProvider } from './lib/context.jsx';
import { AppProvider } from './lib/auth.jsx';
import 'adaptivecards/lib/adaptivecards.css';
import './styles/base.css';
import './styles/auth.css';
import './styles/app.css';
import './styles/cards.css';
import './styles/feedback.css';
import './styles/admin.css';

// Specular edge light: every frosted panel tracks the pointer with CSS variables.
if (typeof window !== 'undefined') {
  let lastPanel = null;
  let frame = 0;
  let lastEvent = null;
  const apply = () => {
    frame = 0;
    if (!lastPanel || !lastEvent) return;
    const rect = lastPanel.getBoundingClientRect();
    lastPanel.style.setProperty('--mx', `${Math.round(lastEvent.clientX - rect.left)}px`);
    lastPanel.style.setProperty('--my', `${Math.round(lastEvent.clientY - rect.top)}px`);
  };
  window.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    const target = event.target instanceof Element
      ? (event.target.closest('.glass') || event.target.closest('.auth-card') || event.target.closest('.story-player') || event.target.closest('.join-card'))
      : null;
    if (lastPanel && lastPanel !== target) {
      lastPanel.style.removeProperty('--mx');
      lastPanel.style.removeProperty('--my');
    }
    lastPanel = target;
    if (!target) return;
    lastEvent = event;
    if (!frame) frame = requestAnimationFrame(apply);
  }, { passive: true });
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
