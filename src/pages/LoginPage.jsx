import React, { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle, ArrowRight, Check, Eye, EyeOff, Lock, Mail, User, UserPlus,
} from 'lucide-react';
import { useApp } from '../lib/auth.jsx';
import { useToast } from '../lib/context.jsx';
import { api } from '../lib/api.js';
import { cx, errorText, safeNext } from '../lib/utils.js';
import { Button, Logo, LogoMark, Modal, ThemeToggle } from '../components/ui.jsx';
import LoginAd from '../components/LoginAd.jsx';

export default function LoginPage({ joinToken = '', joinInfo = null }) {
  const { status, signIn, signUp, refreshBoot } = useApp();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = safeNext(searchParams.get('next'));

  const [mode, setMode] = useState('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [totp, setTotp] = useState('');
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotStep, setForgotStep] = useState('email');
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotTrap, setForgotTrap] = useState('');
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const errorRef = useRef(null);
  const isCreate = mode === 'create';

  useEffect(() => {
    if (error) errorRef.current?.focus?.({ preventScroll: true });
  }, [error]);

  if (status === 'authed' && !joinToken) {
    return <Navigate to={next} replace />;
  }

  const switchMode = (nextMode) => {
    if (busy || nextMode === mode) return;
    setMode(nextMode);
    setError('');
    setShowPassword(false);
    setTotp('');
    setTwoFactorRequired(false);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    const cleanEmail = email.trim();
    if (isCreate && !name.trim()) {
      setError('Enter your name.');
      return;
    }
    if (!cleanEmail) {
      setError('Enter your email address.');
      return;
    }
    if (!isCreate && !password) {
      setError('Enter your password.');
      return;
    }
    if (isCreate && password.length < 8) {
      setError('Your password must have at least 8 characters.');
      return;
    }
    if (!isCreate && twoFactorRequired && !/^\d{6}$/.test(totp.trim())) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }

    setBusy(true);
    try {
      if (isCreate) {
        await signUp(name, cleanEmail, password);
      } else {
        await signIn(cleanEmail, password, totp.trim());
      }

      if (joinToken) {
        try {
          const result = await api(`/invites/${encodeURIComponent(joinToken)}/accept`, { method: 'POST' });
          await refreshBoot();
          toast(result.alreadyMember ? `You are already a member of ${result.teamName}.` : `You joined ${result.teamName}.`, 'success');
        } catch (joinFailure) {
          setError(errorText(joinFailure, 'Your account is ready, but the invite could not be accepted.'));
          setBusy(false);
          return;
        }
      } else {
        toast(isCreate ? 'Welcome to FlowTeams.' : 'Welcome back.', 'success');
      }
      navigate(joinToken ? '/app/alerts' : next, { replace: true });
    } catch (failure) {
      if (failure?.data?.twoFactorRequired) {
        setTwoFactorRequired(true);
        setTotp('');
      }
      setError(errorText(failure, 'We could not complete that request. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-blobs" aria-hidden="true">
        <span className="auth-blob blob-one" />
        <span className="auth-blob blob-two" />
        <span className="auth-blob blob-three" />
        <span className="auth-blob blob-four" />
      </div>

      <header className="auth-top">
        <Logo to="/" size={32} />
        <ThemeToggle />
      </header>

      <main className="auth-layout">
        <div className="auth-main">
          <div className="auth-hero-logo">
            <LogoMark size={72} variant="color" draw glow label="FlowTeams logo" />
          </div>
          <section className={cx('auth-card glass', isCreate && 'is-create')} aria-labelledby="auth-title">
            <div className="auth-card-glow" aria-hidden="true" />
            <div className="auth-brand">
              <span className="auth-eyebrow">Channels + workflow alerts</span>
            </div>
          <h1 id="auth-title">Welcome to FlowTeams</h1>
          <p className="auth-lede">
            {isCreate
              ? 'Create your account. Then make a team, a channel, and your first webhook workflow.'
              : 'Sign in to open your channels and webhook alerts.'}
          </p>

          {joinToken && joinInfo && (
            <div className="join-banner" role="status">
              <UserPlus size={17} aria-hidden="true" />
              <span>You are joining <strong>{joinInfo.teamName}</strong>. Sign in or create an account to continue.</span>
            </div>
          )}

          <div className="auth-toggle" role="tablist" aria-label="Account action">
            <span className={cx('auth-toggle-thumb', isCreate && 'is-create')} aria-hidden="true" />
            <button
              type="button"
              role="tab"
              id="tab-signin"
              aria-selected={!isCreate}
              aria-controls="auth-form"
              className={cx('auth-toggle-btn', !isCreate && 'is-active')}
              onClick={() => switchMode('signin')}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              id="tab-create"
              aria-selected={isCreate}
              aria-controls="auth-form"
              className={cx('auth-toggle-btn', isCreate && 'is-active')}
              onClick={() => switchMode('create')}
            >
              Create account
            </button>
          </div>

          <form id="auth-form" className="auth-form" onSubmit={handleSubmit} noValidate aria-labelledby={isCreate ? 'tab-create' : 'tab-signin'}>
            <div className={cx('field-morph', isCreate && 'is-open')} aria-hidden={!isCreate}>
              <div className="field-morph-inner">
                <label className="field-label" htmlFor="auth-name">Name</label>
                <div className="input-shell">
                  <User size={17} aria-hidden="true" />
                  <input
                    id="auth-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    placeholder="Your name"
                    value={name}
                    onChange={(event) => { setName(event.target.value); if (error) setError(''); }}
                    disabled={!isCreate || busy}
                    tabIndex={isCreate ? 0 : -1}
                    maxLength={80}
                  />
                </div>
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="auth-email">Email</label>
              <div className="input-shell">
                <Mail size={17} aria-hidden="true" />
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="name@company.com"
                  value={email}
                  onChange={(event) => { setEmail(event.target.value); if (error) setError(''); }}
                  disabled={busy}
                  autoCapitalize="none"
                  spellCheck="false"
                  maxLength={254}
                />
              </div>
            </div>

            <div className="field">
              <div className="field-label-row">
                <label className="field-label" htmlFor="auth-password">Password</label>
                {isCreate && <span className="field-hint">At least 8 characters</span>}
              </div>
              <div className="input-shell">
                <Lock size={17} aria-hidden="true" />
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isCreate ? 'new-password' : 'current-password'}
                  placeholder={isCreate ? 'Make a strong password' : 'Your password'}
                  value={password}
                  onChange={(event) => { setPassword(event.target.value); if (error) setError(''); }}
                  disabled={busy}
                  maxLength={200}
                />
                <button
                  type="button"
                  className="input-reveal"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  tabIndex={0}
                >
                  {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>
            </div>

            {!isCreate && (
              <div className="forgot-row">
                <button type="button" className="link-btn forgot-link" onClick={() => { setForgotOpen(true); setForgotStep('email'); setForgotEmail(email); setForgotError(''); setForgotTrap(''); }}>
                  Forgot password?
                </button>
              </div>
            )}

            {!isCreate && twoFactorRequired && (
              <div className="field">
                <div className="field-label-row">
                  <label className="field-label" htmlFor="auth-totp">Authenticator code</label>
                  <span className="field-hint">6 digits</span>
                </div>
                <div className="input-shell">
                  <Lock size={17} aria-hidden="true" />
                  <input
                    id="auth-totp"
                    name="totp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]*"
                    placeholder="123456"
                    value={totp}
                    onChange={(event) => { setTotp(event.target.value.replace(/[^0-9]/g, '').slice(0, 6)); if (error) setError(''); }}
                    disabled={busy}
                    maxLength={6}
                    autoCapitalize="none"
                    spellCheck="false"
                  />
                </div>
              </div>
            )}

            <div className={cx('form-error-slot', error && 'has-error')} aria-live="assertive">
              {error && (
                <div className="form-error" role="alert" ref={errorRef} tabIndex={-1}>
                  <AlertCircle size={17} aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}
            </div>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={busy}
              className="auth-submit"
              iconRight={!busy ? ArrowRight : undefined}
            >
              {isCreate ? 'Create account' : 'Sign in'}
            </Button>
          </form>

          <p className="auth-small">
            {isCreate ? 'Already have an account?' : 'New to FlowTeams?'}{' '}
            <button type="button" className="link-btn" onClick={() => switchMode(isCreate ? 'signin' : 'create')} disabled={busy}>
              {isCreate ? 'Sign in instead' : 'Create an account'}
            </button>
          </p>
          </section>
        </div>

        <LoginAd />
      </main>

      <Modal
        open={forgotOpen}
        onClose={forgotBusy ? undefined : () => setForgotOpen(false)}
        title={forgotStep === 'email' ? 'Forgot password' : 'Check your email'}
        subtitle={forgotStep === 'email' ? 'Enter your account email and we will send a one-time reset link.' : 'If an account exists, a reset link is on its way.'}
        size="sm"
      >
        {forgotStep === 'email' ? (
          <form className="dialog-form" onSubmit={async (event) => {
            event.preventDefault();
            const clean = forgotEmail.trim();
            if (!clean) { setForgotError('Enter your email address.'); return; }
            setForgotBusy(true); setForgotError('');
            try {
              await api('/auth/forgot', { method: 'POST', body: { email: clean, website: forgotTrap } });
              setForgotStep('sent');
            } catch (failure) {
              setForgotError(errorText(failure, 'We could not send a reset link right now. Try again later.'));
            } finally { setForgotBusy(false); }
          }} noValidate>
            <div className="field">
              <label className="field-label" htmlFor="forgot-email">Email</label>
              <div className="input-shell">
                <Mail size={17} aria-hidden="true" />
                <input id="forgot-email" type="email" autoComplete="email" value={forgotEmail} onChange={(event) => { setForgotEmail(event.target.value); if (forgotError) setForgotError(''); }} placeholder="name@company.com" maxLength={254} disabled={forgotBusy} autoFocus />
              </div>
            </div>
            <div className="hp-field" aria-hidden="true">
              <label htmlFor="forgot-website">Website</label>
              <input id="forgot-website" tabIndex={-1} autoComplete="off" value={forgotTrap} onChange={(event) => setForgotTrap(event.target.value)} />
            </div>
            {forgotError && <div className="form-error" role="alert"><AlertCircle size={17} aria-hidden="true" /><span>{forgotError}</span></div>}
            <div className="dialog-actions">
              <Button variant="secondary" onClick={() => setForgotOpen(false)} disabled={forgotBusy}>Cancel</Button>
              <Button type="submit" variant="primary" loading={forgotBusy} disabled={!forgotEmail.trim()}>Send reset link</Button>
            </div>
          </form>
        ) : (
          <div className="forgot-sent">
            <span className="forgot-check" aria-hidden="true"><Check size={26} strokeWidth={3} /></span>
            <p><strong>If an account exists, we've sent a reset link.</strong></p>
            <p className="field-note">Open the link in the same browser within 30 minutes. If you did not ask for it, ignore the email.</p>
            <div className="dialog-actions">
              <Button variant="secondary" onClick={() => { setForgotStep('email'); setForgotError(''); }}>Use another email</Button>
              <Button variant="primary" onClick={() => setForgotOpen(false)}>Back to sign in</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
