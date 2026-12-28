import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { cx } from '../lib/utils.js';
import { LogoMark, Spinner } from './ui.jsx';
import Switch from './ui/Switch.jsx';
import { Icon } from './Icon.jsx';
import {
  DEFAULT_MAINTENANCE_TITLE, DEFAULT_MAINTENANCE_MESSAGE, SUBSCRIBE_PRIVACY_NOTE,
  SUBSCRIBE_HONEYPOT_FIELD,
} from '../../shared/maintenance-policy.js';

export function friendlyCountdown(ms) {
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return 'Almost done.';
  const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
  if (totalMinutes < 60) return `Back in about ${totalMinutes} minute${totalMinutes === 1 ? '' : 's'}.`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) return `Back in about ${hours} hour${hours === 1 ? '' : 's'}${minutes ? ` ${minutes} min` : ''}.`;
  const days = Math.floor(hours / 24);
  return `Back in about ${days} day${days === 1 ? '' : 's'}.`;
}

/**
 * Full-page glass maintenance screen for signed-in non-admin sessions (and the
 * /admin fallback for normal accounts). The static /maintenance.html page is used
 * for document requests; this component keeps live sessions in sync.
 */
export default function MaintenanceScreen({ state = null, onAvailable = null, showAdminLink = true }) {
  const [status, setStatus] = useState(state || null);
  const [now, setNow] = useState(() => Date.now());
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [notifyReleases, setNotifyReleases] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState({ text: '', kind: '' });
  const [pop, setPop] = useState(0);
  const pollRef = useRef(null);

  const applyStatus = useCallback((data) => {
    if (!data || typeof data !== 'object') return;
    setStatus((previous) => ({ ...(previous || {}), ...data }));
    if (data.enabled === false) {
      if (onAvailable) onAvailable();
      else window.location.reload();
    }
  }, [onAvailable]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const data = await api('/maintenance/status');
        if (!cancelled) applyStatus(data);
      } catch { /* keep the last known state */ }
    };
    if (!state) load();
    pollRef.current = setInterval(load, 15000);
    return () => { cancelled = true; clearInterval(pollRef.current); };
  }, [state, applyStatus]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const estimatedEnd = status?.estimatedEnd ? Number(status.estimatedEnd) : 0;
  const countdown = estimatedEnd ? friendlyCountdown(estimatedEnd - now) : '';

  const subscribe = async (event) => {
    event.preventDefault();
    if (busy) return;
    const clean = email.trim();
    if (!clean) { setFeedback({ text: 'Enter your email address.', kind: 'warn' }); return; }
    setBusy(true);
    setFeedback({ text: '', kind: '' });
    try {
      const data = await api('/maintenance/subscribe', {
        method: 'POST',
        body: { email: clean, [SUBSCRIBE_HONEYPOT_FIELD]: website, notifyReleases },
      });
      setFeedback({ text: data?.notice || data?.message || 'Check your inbox to confirm your subscription.', kind: data?.notice ? 'warn' : 'ok' });
      if (!data?.notice) { setEmail(''); setPop((value) => value + 1); }
    } catch (failure) {
      setFeedback({ text: failure?.message || 'Could not subscribe right now. Try again soon.', kind: 'warn' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="maintenance-page">
      <div className="auth-blobs maintenance-blobs" aria-hidden="true">
        <span className="auth-blob blob-one" />
        <span className="auth-blob blob-two" />
        <span className="auth-blob blob-three" />
        <span className="auth-blob blob-four" />
      </div>
      <main className="maintenance-card glass" role="main">
        <span className="maintenance-logo"><LogoMark size={58} variant="color" draw glow /></span>
        <p className="maintenance-eyebrow">FlowTeams maintenance</p>
        <h1>{status?.title || DEFAULT_MAINTENANCE_TITLE}</h1>
        <p className="maintenance-message">{status?.message || DEFAULT_MAINTENANCE_MESSAGE}</p>
        {status?.statusLine && (
          <p className="maintenance-status"><span className="maintenance-pulse" aria-hidden="true" />{status.statusLine}</p>
        )}
        {countdown && (
          <p className="maintenance-countdown" aria-live="polite"><Icon name="Clock" size="sm" /> {countdown}</p>
        )}
        <div className="maintenance-divider" aria-hidden="true" />
        <section className="maintenance-subscribe" aria-labelledby="maintenance-subscribe-title">
          <h2 id="maintenance-subscribe-title">Subscribe for updates</h2>
          <p className="maintenance-subscribe-sub">We will email you when FlowTeams is back.</p>
          <form className="maintenance-form" onSubmit={subscribe} noValidate>
            <label className="maintenance-honeypot" aria-hidden="true">Website
              <input type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} />
            </label>
            <div className="maintenance-form-row">
              <input
                type="email" className="maintenance-input" placeholder="you@example.com" autoComplete="email" maxLength={254}
                value={email} onChange={(event) => setEmail(event.target.value)} aria-label="Your email address"
              />
              <button type="submit" className="btn btn-primary maintenance-submit" disabled={busy}>
                {busy ? <Spinner size={16} /> : <Icon name="BellRing" size="sm" />}
                <span className="btn-label">{busy ? 'Sending…' : 'Notify me'}</span>
              </button>
            </div>
            <div className="maintenance-opt maintenance-opt-switch">
              <span>Also tell me about new releases</span>
              <Switch checked={notifyReleases} onChange={setNotifyReleases} ariaLabel="Also tell me about new releases" tone="success" />
            </div>
          </form>
          {feedback.text && (
            <p key={pop} className={cx('maintenance-feedback', feedback.kind === 'ok' && 'is-ok', feedback.kind === 'warn' && 'is-warn', feedback.kind === 'ok' && 'success-pop')} role="status" aria-live="polite">
              <Icon name={feedback.kind === 'ok' ? 'CheckCircle2' : 'Info'} size="sm" /> {feedback.text}
            </p>
          )}
          <p className="maintenance-privacy">{SUBSCRIBE_PRIVACY_NOTE} Every email has an unsubscribe link.</p>
        </section>
        {showAdminLink && <a className="maintenance-admin-link" href="/admin">Admin sign-in</a>}
      </main>
    </div>
  );
}
