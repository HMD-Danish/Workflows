import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useApp } from '../lib/auth.jsx';
import { useToast } from '../lib/context.jsx';
import { api } from '../lib/api.js';
import { cx, errorText, safeNext } from '../lib/utils.js';
import { Button, Logo, LogoMark, Modal, ThemeToggle } from '../components/ui.jsx';
import LoginAd from '../components/LoginAd.jsx';
import PasswordStrength from '../components/PasswordStrength.jsx';
import OtpInput from '../components/OtpInput.jsx';
import { Icon } from '../components/Icon.jsx';
import { passkeySupported, getPasskeyCredential } from '../lib/passkeys.js';
import { localPasswordProblem, passwordStrength, PASSWORD_MIN_LENGTH } from '../../shared/password-policy.js';

function GoogleMark() {
  return (
    <svg className="oauth-mark" viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.9z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z" />
    </svg>
  );
}

function GitHubMark() {
  return (
    <svg className="oauth-mark" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path fill="currentColor" d="M12 .5C5.65.5.5 5.65.5 12.02c0 5.09 3.29 9.4 7.86 10.93.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.87-1.54-3.87-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.71.08-.71 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.23-1.28-5.23-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 2.89-.39c.98 0 1.97.13 2.89.39 2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.09 0 4.42-2.69 5.4-5.25 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A11.53 11.53 0 0 0 23.5 12.02C23.5 5.65 18.35.5 12 .5z" />
    </svg>
  );
}

function PasskeyMark() {
  return (
    <svg className="oauth-mark" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path fill="currentColor" d="M12 2a5 5 0 0 0-5 5v2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5zm-3 5a3 3 0 0 1 6 0v2H9V7zm3 6a2 2 0 0 1 1 3.7V18h-2v-1.3A2 2 0 0 1 12 13z" />
    </svg>
  );
}

export default function LoginPage({ joinToken = '', joinInfo = null, adminEntry = false }) {
  const { status, signIn, signUp, refreshBoot } = useApp();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = adminEntry ? '/app/settings/admin/system/maintenance' : safeNext(searchParams.get('next'));
  const oauthLinkTicket = searchParams.get('oauthLink') || '';
  const oauthLinkProvider = searchParams.get('provider') || '';
  const oauthErrorParam = searchParams.get('oauthError') || '';

  const [mode, setMode] = useState('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [totp, setTotp] = useState('');
  const [otpStatus, setOtpStatus] = useState('idle');
  const [useRecovery, setUseRecovery] = useState(false);
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const formRef = useRef(null);
  const [error, setError] = useState(oauthErrorParam || '');
  const [busy, setBusy] = useState(false);
  const [providers, setProviders] = useState({ google: false, github: false, passkeys: true });
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [linkPassword, setLinkPassword] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotStep, setForgotStep] = useState('email');
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotTrap, setForgotTrap] = useState('');
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const errorRef = useRef(null);
  const isCreate = mode === 'create';

  useEffect(() => {
    api('/auth/providers').then(setProviders).catch(() => {});
  }, []);

  useEffect(() => {
    if (error) errorRef.current?.focus?.({ preventScroll: true });
  }, [error]);

  if (status === 'authed' && !joinToken) {
    return <Navigate to={next} replace />;
  }

  const oauthButtons = Boolean(providers.google || providers.github);
  const canPasskey = passkeySupported();
  const strength = useMemo(() => passwordStrength(password), [password]);

  const switchMode = (nextMode) => {
    if (busy || nextMode === mode) return;
    setMode(nextMode);
    setError('');
    setShowPassword(false);
    setTotp('');
    setOtpStatus('idle');
    setUseRecovery(false);
    setTwoFactorRequired(false);
  };

  const startOAuth = (provider) => {
    if (busy) return;
    window.location.assign(`/api/auth/oauth/${provider}/start?next=${encodeURIComponent(next)}`);
  };

  const signInWithPasskey = async () => {
    if (passkeyBusy || !canPasskey) return;
    setError('');
    setPasskeyBusy(true);
    try {
      const cleanEmail = email.trim();
      const optionsResult = await api('/auth/passkey/options', { method: 'POST', body: cleanEmail ? { email: cleanEmail } : {} });
      const credential = await getPasskeyCredential(optionsResult.options);
      await api('/auth/passkey/verify', { method: 'POST', body: { challengeId: optionsResult.challengeId, credential } });
      await refreshBoot();
      toast('Welcome back.', 'success');
      navigate(joinToken ? '/app/alerts' : next, { replace: true });
    } catch (failure) {
      if (failure?.name === 'NotAllowedError') setError('Passkey sign-in was cancelled or timed out.');
      else if (failure?.name === 'InvalidStateError') setError('This device has no passkey for FlowTeams yet. Add one in Settings > Security first.');
      else setError(errorText(failure, 'Passkey sign-in could not be completed.'));
    } finally {
      setPasskeyBusy(false);
    }
  };

  const confirmLink = async (event) => {
    event.preventDefault();
    if (linkBusy) return;
    if (!linkPassword) { setLinkError('Enter your password to link this sign-in method.'); return; }
    setLinkBusy(true);
    setLinkError('');
    try {
      const result = await api('/auth/oauth/link', { method: 'POST', body: { ticket: oauthLinkTicket, password: linkPassword } });
      await refreshBoot();
      toast(`${oauthLinkProvider === 'github' ? 'GitHub' : 'Google'} is linked to your account.`, 'success');
      navigate(result?.next || next, { replace: true });
    } catch (failure) {
      setLinkError(errorText(failure, 'That password is not correct.'));
    } finally {
      setLinkBusy(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    const cleanEmail = email.trim();
    if (isCreate && !name.trim()) { setError('Enter your name.'); return; }
    if (!cleanEmail) { setError('Enter your email address.'); return; }
    if (!isCreate && !password) { setError('Enter your password.'); return; }
    if (isCreate) {
      const problem = localPasswordProblem(password, { email: cleanEmail, name: name.trim() });
      if (problem) { setError(problem); return; }
    }
    if (!isCreate && twoFactorRequired) {
      const validCode = useRecovery
        ? /^[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}$/.test(totp.trim())
        : /^\d{6}$/.test(totp.trim());
      if (!validCode) {
        if (!useRecovery) setOtpStatus('error');
        setError(useRecovery ? 'Enter one of your recovery codes.' : 'Enter the 6-digit code from your authenticator app.');
        return;
      }
    }

    setBusy(true);
    try {
      if (isCreate) await signUp(name, cleanEmail, password);
      else await signIn(cleanEmail, password, totp.trim());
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
        setUseRecovery(false);
      }
      if (twoFactorRequired && !useRecovery) {
        setOtpStatus('error');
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
              <Icon name="UserPlus" size={17} />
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

          {(oauthButtons || (providers.passkeys && canPasskey)) && (
            <div className="oauth-block" aria-label="Other sign-in options">
              {providers.google && (
                <button type="button" className="oauth-btn" onClick={() => startOAuth('google')} disabled={busy}>
                  <GoogleMark /> <span>Continue with Google</span>
                </button>
              )}
              {providers.github && (
                <button type="button" className="oauth-btn" onClick={() => startOAuth('github')} disabled={busy}>
                  <GitHubMark /> <span>Continue with GitHub</span>
                </button>
              )}
              {providers.passkeys && canPasskey && (
                <button type="button" className="oauth-btn" onClick={signInWithPasskey} disabled={busy || passkeyBusy}>
                  <PasskeyMark /> <span>{passkeyBusy ? 'Waiting for your device…' : 'Sign in with a passkey'}</span>
                </button>
              )}
              <div className="oauth-divider"><span>or use your email</span></div>
            </div>
          )}

          <form ref={formRef} id="auth-form" className="auth-form" onSubmit={handleSubmit} noValidate aria-labelledby={isCreate ? 'tab-create' : 'tab-signin'}>
            <div className={cx('field-morph', isCreate && 'is-open')} aria-hidden={!isCreate}>
              <div className="field-morph-inner">
                <label className="field-label" htmlFor="auth-name">Name</label>
                <div className="input-shell">
                  <Icon name="User" size={17} />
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
                <Icon name="Mail" size={17} />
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
                {isCreate && <span className="field-hint">At least {PASSWORD_MIN_LENGTH} characters</span>}
              </div>
              <div className="input-shell">
                <Icon name="Lock" size={17} />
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
                  title={showPassword ? 'Hide password' : 'Show password'}
                  tabIndex={0}
                >
                  {showPassword ? <Icon name="EyeOff" size={17} /> : <Icon name="Eye" size={17} />}
                </button>
              </div>
              {isCreate && password && (
                <PasswordStrength password={password} id="auth-password-strength" />
              )}
            </div>

            {!isCreate && (
              <div className="forgot-row">
                <button type="button" className="link-btn forgot-link" onClick={() => { setForgotOpen(true); setForgotStep('email'); setForgotEmail(email); setForgotError(''); setForgotTrap(''); }}>
                  Forgot password?
                </button>
              </div>
            )}

            {!isCreate && twoFactorRequired && !useRecovery && (
              <div className="field auth-code-field">
                <div className="field-label-row">
                  <span className="field-label">Authenticator code</span>
                  <span className="field-hint">6 digits</span>
                </div>
                <OtpInput
                  value={totp}
                  status={otpStatus}
                  disabled={busy}
                  autoFocus
                  ariaLabel="Authenticator code, 6 digits"
                  onChange={(next) => { setTotp(next); if (next) { setOtpStatus('idle'); if (error) setError(''); } }}
                  onComplete={(code) => {
                    if (busy) return;
                    setOtpStatus('success');
                    window.setTimeout(() => formRef.current?.requestSubmit(), 420);
                  }}
                />
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => { setUseRecovery(true); setTotp(''); setOtpStatus('idle'); if (error) setError(''); }}
                >
                  Use a recovery code
                </button>
              </div>
            )}

            {!isCreate && twoFactorRequired && useRecovery && (
              <div className="field">
                <div className="field-label-row">
                  <label className="field-label" htmlFor="auth-totp">Recovery code</label>
                  <span className="field-hint">One of your saved codes</span>
                </div>
                <div className="input-shell">
                  <Icon name="KeyRound" size={17} />
                  <input
                    id="auth-totp"
                    name="totp"
                    type="text"
                    inputMode="text"
                    autoComplete="off"
                    placeholder="ABCD-EFGH"
                    value={totp}
                    onChange={(event) => { setTotp(event.target.value.replace(/[^A-Za-z0-9-]/g, '').slice(0, 12)); if (error) setError(''); }}
                    disabled={busy}
                    maxLength={12}
                    autoCapitalize="characters"
                    spellCheck="false"
                    autoFocus
                 />
                </div>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => { setUseRecovery(false); setTotp(''); if (error) setError(''); }}
                >
                  Use an authenticator code
                </button>
              </div>
            )}

            <div className={cx('form-error-slot', error && 'has-error')} aria-live="assertive">
              {error && (
                <div className="form-error" role="alert" ref={errorRef} tabIndex={-1}>
                  <Icon name="AlertCircle" size="sm" />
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
              iconRight={!busy ? 'ArrowRight' : undefined}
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
        open={Boolean(oauthLinkTicket)}
        onClose={linkBusy ? undefined : () => navigate('/login', { replace: true })}
        title={`Link ${oauthLinkProvider === 'github' ? 'GitHub' : 'Google'} to your account`}
        subtitle="This email already has a FlowTeams account. Confirm your password to link it."
        size="sm"
      >
        <form className="dialog-form" onSubmit={confirmLink} noValidate>
          <div className="field">
            <label className="field-label" htmlFor="oauth-link-password">Your FlowTeams password</label>
            <div className="input-shell">
              <Icon name="Lock" size={17} />
              <input
                id="oauth-link-password"
                type="password"
                autoComplete="current-password"
                value={linkPassword}
                onChange={(event) => { setLinkPassword(event.target.value); if (linkError) setLinkError(''); }}
                placeholder="Enter your password"
                maxLength={200}
                disabled={linkBusy}
                autoFocus
              />
            </div>
          </div>
          {linkError && <div className="form-error" role="alert"><Icon name="AlertCircle" size="sm" /><span>{linkError}</span></div>}
          <div className="dialog-actions">
            <Button variant="secondary" onClick={() => navigate('/login', { replace: true })} disabled={linkBusy}>Cancel</Button>
            <Button type="submit" variant="primary" loading={linkBusy} disabled={!linkPassword}>Link and sign in</Button>
          </div>
        </form>
      </Modal>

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
                <Icon name="Mail" size={17} />
                <input id="forgot-email" type="email" autoComplete="email" value={forgotEmail} onChange={(event) => { setForgotEmail(event.target.value); if (forgotError) setForgotError(''); }} placeholder="name@company.com" maxLength={254} disabled={forgotBusy} autoFocus />
              </div>
            </div>
            <div className="hp-field" aria-hidden="true">
              <label htmlFor="forgot-website">Website</label>
              <input id="forgot-website" tabIndex={-1} autoComplete="off" value={forgotTrap} onChange={(event) => setForgotTrap(event.target.value)} />
            </div>
            {forgotError && <div className="form-error" role="alert"><Icon name="AlertCircle" size="sm" /><span>{forgotError}</span></div>}
            <div className="dialog-actions">
              <Button variant="secondary" onClick={() => setForgotOpen(false)} disabled={forgotBusy}>Cancel</Button>
              <Button type="submit" variant="primary" loading={forgotBusy} disabled={!forgotEmail.trim()}>Send reset link</Button>
            </div>
          </form>
        ) : (
          <div className="forgot-sent">
            <span className="forgot-check" aria-hidden="true"><Icon name="Check" size={26} /></span>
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
