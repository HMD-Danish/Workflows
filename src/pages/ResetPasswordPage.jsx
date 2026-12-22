import React, { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, Check, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { cx, errorText } from '../lib/utils.js';
import { Button, Logo, LogoMark, ThemeToggle } from '../components/ui.jsx';

function strengthOf(password) {
  const value = String(password || '');
  let score = 0;
  if (value.length >= 8) score += 1;
  if (value.length >= 12) score += 1;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1;
  if (/[0-9]/.test(value)) score += 1;
  if (/[^A-Za-z0-9]/.test(value)) score += 1;
  if (!value) return { score: 0, label: 'Enter a new password', tone: 'empty' };
  if (score <= 2) return { score: 1, label: 'Weak', tone: 'weak' };
  if (score === 3) return { score: 2, label: 'Fair', tone: 'fair' };
  if (score === 4) return { score: 3, label: 'Strong', tone: 'strong' };
  return { score: 4, label: 'Very strong', tone: 'strong' };
}

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const strength = useMemo(() => strengthOf(password), [password]);

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (!token) { setError('This reset link is invalid or has expired. Request a new link.'); return; }
    if (password.length < 8) { setError('Your new password must have at least 8 characters.'); return; }
    if (password !== confirm) { setError('The passwords do not match.'); return; }
    setBusy(true);
    try {
      await api('/auth/reset', { method: 'POST', body: { token, password } });
      setDone(true);
    } catch (failure) {
      setError(errorText(failure, 'This reset link is invalid or has expired. Request a new link.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page reset-page">
      <div className="auth-blobs" aria-hidden="true">
        <span className="auth-blob blob-one" /><span className="auth-blob blob-two" /><span className="auth-blob blob-three" />
      </div>
      <header className="auth-top">
        <Logo to="/" size={32} />
        <ThemeToggle />
      </header>
      <main className="auth-layout">
        <div className="auth-main">
          <div className="auth-hero-logo"><LogoMark size={72} variant="color" draw glow label="FlowTeams logo" /></div>
          <section className="auth-card glass reset-card" aria-labelledby="reset-title">
            {done ? (
              <div className="reset-success" role="status">
                <span className="reset-success-check" aria-hidden="true"><Check size={30} strokeWidth={3} /></span>
                <p className="auth-eyebrow">Password updated</p>
                <h1 id="reset-title">You can sign in now</h1>
                <p className="auth-lede">All old sessions were signed out. Use your new password to sign in.</p>
                <Link className="btn btn-primary btn-lg reset-signin" to="/login">Sign in</Link>
              </div>
            ) : (
              <form onSubmit={submit} noValidate>
                <p className="auth-eyebrow"><ShieldCheck size={14} aria-hidden="true" /> Password reset</p>
                <h1 id="reset-title">Choose a new password</h1>
                <p className="auth-lede">Your link expires 30 minutes after it was created and works only once.</p>
                <div className="field">
                  <div className="field-label-row">
                    <label className="field-label" htmlFor="reset-password">New password</label>
                    <span className="field-hint">At least 8 characters</span>
                  </div>
                  <div className="input-shell">
                    <Lock size={17} aria-hidden="true" />
                    <input id="reset-password" type={show ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(event) => { setPassword(event.target.value); if (error) setError(''); }} placeholder="Make a strong password" maxLength={200} disabled={busy} autoFocus />
                    <button type="button" className="input-reveal" onClick={() => setShow((value) => !value)} aria-label={show ? 'Hide password' : 'Show password'}>
                      {show ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                    </button>
                  </div>
                  <div className={cx('strength-meter', `is-${strength.tone}`)} aria-live="polite">
                    <span className="strength-bars" aria-hidden="true">{[1, 2, 3, 4].map((i) => <i key={i} className={i <= strength.score ? 'is-on' : ''} />)}</span>
                    <span>{strength.label}</span>
                  </div>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="reset-confirm">Confirm new password</label>
                  <div className="input-shell">
                    <Lock size={17} aria-hidden="true" />
                    <input id="reset-confirm" type={show ? 'text' : 'password'} autoComplete="new-password" value={confirm} onChange={(event) => { setConfirm(event.target.value); if (error) setError(''); }} placeholder="Type it again" maxLength={200} disabled={busy} />
                  </div>
                </div>
                {error && <div className="form-error" role="alert"><AlertCircle size={17} aria-hidden="true" /><span>{error}</span></div>}
                <Button type="submit" variant="primary" size="lg" loading={busy} className="auth-submit">Update password</Button>
                <p className="auth-small"><Link className="link-btn" to="/login">Back to sign in</Link></p>
              </form>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
