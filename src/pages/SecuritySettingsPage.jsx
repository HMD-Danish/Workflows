import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useApp } from '../lib/auth.jsx';
import { useToast } from '../lib/context.jsx';
import { cx, errorText, formatDateTime } from '../lib/utils.js';
import { Button, CopyButton, Modal, Spinner } from '../components/ui.jsx';
import { Icon } from '../components/Icon.jsx';
import PasswordStrength from '../components/PasswordStrength.jsx';
import OtpInput from '../components/OtpInput.jsx';
import HoldButton from '../components/ui/HoldButton.jsx';
import { createPasskeyCredential, passkeySupported } from '../lib/passkeys.js';
import { localPasswordProblem } from '../../shared/password-policy.js';

function Section({ icon, title, subtitle, children, badge }) {
  return (
    <section className="settings-card glass security-card" aria-label={title}>
      <div className="settings-card-head">
        <span className="settings-card-icon"><Icon name={icon} size={19} /></span>
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {badge}
      </div>
      {children}
    </section>
  );
}

export default function SecuritySettingsPage() {
  const { user, refreshBoot } = useApp();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [notices, setNotices] = useState([]);
  const [passkeys, setPasskeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  const [twoFactor, setTwoFactor] = useState({ enabled: false, recoveryCodesLeft: 0 });
  const [setupPassword, setSetupPassword] = useState('');
  const [setup, setSetup] = useState(null);
  const [setupCode, setSetupCode] = useState('');
  const [setupStatus, setSetupStatus] = useState('idle');
  const [regenStatus, setRegenStatus] = useState('idle');
  const [disableStatus, setDisableStatus] = useState('idle');
  const [regenRecovery, setRegenRecovery] = useState(false);
  const [disableRecovery, setDisableRecovery] = useState(false);
  const [setupBusy, setSetupBusy] = useState('');
  const [twoFactorError, setTwoFactorError] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState(null);
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenPassword, setRegenPassword] = useState('');
  const [regenCode, setRegenCode] = useState('');
  const [regenBusy, setRegenBusy] = useState(false);
  const [disableOpen, setDisableOpen] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [disableBusy, setDisableBusy] = useState(false);

  const [passkeyName, setPasskeyName] = useState('This device');
  const [passkeyPassword, setPasskeyPassword] = useState('');
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState('');
  const [removeTarget, setRemoveTarget] = useState(null);
  const [removePassword, setRemovePassword] = useState('');
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const [unlinkTarget, setUnlinkTarget] = useState(null);
  const [unlinkPassword, setUnlinkPassword] = useState('');
  const [unlinkBusy, setUnlinkBusy] = useState(false);
  const [unlinkError, setUnlinkError] = useState('');
  const [sessionBusy, setSessionBusy] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [security, sessionData, noticeData, passkeyData] = await Promise.all([
        api('/me/security'), api('/me/sessions'), api('/me/notices'), api('/me/passkeys'),
      ]);
      setStatus(security);
      setTwoFactor({ enabled: security.twoFactorEnabled, recoveryCodesLeft: security.recoveryCodesLeft });
      setSessions(sessionData.sessions || []);
      setNotices(noticeData.notices || []);
      setPasskeys(passkeyData.passkeys || []);
    } catch (failure) {
      setError(errorText(failure, 'Could not load your security settings.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (searchParams.get('linked')) toast('Sign-in method linked.', 'success');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const changePassword = async (event) => {
    event.preventDefault();
    if (passwordBusy) return;
    setPasswordError('');
    if (!currentPassword || !newPassword) { setPasswordError('Enter your current password and a new password.'); return; }
    const problem = localPasswordProblem(newPassword, { email: user?.email || '', name: user?.name || '' });
    if (problem) { setPasswordError(problem); return; }
    setPasswordBusy(true);
    try {
      await api('/me/password', { method: 'POST', body: { currentPassword, newPassword } });
      setCurrentPassword(''); setNewPassword('');
      toast('Password changed. Other sessions were signed out.', 'success');
      await load();
    } catch (failure) {
      setPasswordError(errorText(failure, 'Your password could not be changed.'));
    } finally { setPasswordBusy(false); }
  };

  const startTwoFactor = async (event) => {
    event.preventDefault();
    if (!setupPassword) { setTwoFactorError('Enter your password to start setup.'); return; }
    setSetupBusy('start'); setTwoFactorError('');
    try {
      const result = await api('/me/2fa/setup', { method: 'POST', body: { password: setupPassword } });
      setSetup(result); setSetupPassword(''); setSetupCode('');
    } catch (failure) {
      setTwoFactorError(errorText(failure, 'Could not start two-factor setup.'));
    } finally { setSetupBusy(''); }
  };

  const enableTwoFactor = async (event, codeOverride) => {
    event?.preventDefault?.();
    const code = String(codeOverride ?? setupCode).trim();
    if (!/^\d{6}$/.test(code)) { setTwoFactorError('Enter the 6-digit code from your authenticator app.'); return; }
    if (setupBusy === 'enable') return;
    setSetupBusy('enable'); setTwoFactorError('');
    try {
      const result = await api('/me/2fa/enable', { method: 'POST', body: { code } });
      setSetupStatus('success');
      setRecoveryCodes(result.recoveryCodes || []);
      setTwoFactor({ enabled: true, recoveryCodesLeft: 10 });
      setSetup(null); setSetupCode(''); setSetupStatus('idle');
      toast('Two-factor authentication is on.', 'success');
      await refreshBoot();
      await load();
    } catch (failure) {
      setSetupStatus('error');
      setTwoFactorError(errorText(failure, 'Could not turn on two-factor authentication.'));
    } finally { setSetupBusy(''); }
  };

  const regenerate = async (event, codeOverride) => {
    event?.preventDefault?.();
    const code = String(codeOverride ?? regenCode).trim();
    if (!code || regenBusy) return;
    setRegenBusy(true); setTwoFactorError('');
    try {
      const result = await api('/me/2fa/recovery', { method: 'POST', body: { password: regenPassword, code } });
      setRecoveryCodes(result.recoveryCodes || []);
      setRegenOpen(false); setRegenPassword(''); setRegenCode(''); setRegenStatus('idle');
      toast('New recovery codes created. Old codes no longer work.', 'success');
      await load();
    } catch (failure) {
      if (!regenRecovery) setRegenStatus('error');
      setTwoFactorError(errorText(failure, 'Could not create new recovery codes.'));
    } finally { setRegenBusy(false); }
  };

  const disableTwoFactor = async (event, codeOverride) => {
    event?.preventDefault?.();
    const code = String(codeOverride ?? disableCode).trim();
    if (!code || disableBusy) return;
    setDisableBusy(true); setTwoFactorError('');
    try {
      await api('/me/2fa/disable', { method: 'POST', body: { password: disablePassword, code } });
      setDisableOpen(false); setDisablePassword(''); setDisableCode(''); setDisableStatus('idle');
      setTwoFactor({ enabled: false, recoveryCodesLeft: 0 });
      toast('Two-factor authentication is off.', 'success');
      await refreshBoot();
      await load();
    } catch (failure) {
      if (!disableRecovery) setDisableStatus('error');
      setTwoFactorError(errorText(failure, 'Could not turn off two-factor authentication.'));
    } finally { setDisableBusy(false); }
  };

  const addPasskey = async (event) => {
    event.preventDefault();
    if (passkeyBusy) return;
    setPasskeyError('');
    if (!passkeySupported()) { setPasskeyError('This browser does not support passkeys.'); return; }
    if (!passkeyPassword) { setPasskeyError('Enter your password to add a passkey.'); return; }
    setPasskeyBusy(true);
    try {
      const optionsResult = await api('/me/passkeys/options', { method: 'POST', body: { password: passkeyPassword } });
      const credential = await createPasskeyCredential(optionsResult.options);
      await api('/me/passkeys', { method: 'POST', body: { challengeId: optionsResult.challengeId, credential, name: passkeyName.trim() || 'Passkey' } });
      setPasskeyPassword('');
      toast('Passkey added. You can now sign in with it.', 'success');
      await load();
    } catch (failure) {
      if (failure?.name === 'NotAllowedError') setPasskeyError('Adding the passkey was cancelled or timed out.');
      else setPasskeyError(errorText(failure, 'Could not add the passkey.'));
    } finally { setPasskeyBusy(false); }
  };

  const removePasskey = async (event) => {
    event?.preventDefault?.();
    if (!removeTarget || removeBusy) return;
    setRemoveBusy(true); setRemoveError('');
    try {
      await api(`/me/passkeys/${removeTarget.id}`, { method: 'DELETE', body: { password: removePassword } });
      setRemoveTarget(null); setRemovePassword('');
      toast('Passkey removed.', 'success');
      await load();
    } catch (failure) {
      setRemoveError(errorText(failure, 'Could not remove the passkey.'));
    } finally { setRemoveBusy(false); }
  };

  const unlink = async (event) => {
    event?.preventDefault?.();
    if (!unlinkTarget || unlinkBusy) return;
    setUnlinkBusy(true); setUnlinkError('');
    try {
      await api(`/me/oauth/${unlinkTarget}/unlink`, { method: 'POST', body: { password: unlinkPassword } });
      setUnlinkTarget(null); setUnlinkPassword('');
      toast('Sign-in method unlinked.', 'success');
      await load();
    } catch (failure) {
      setUnlinkError(errorText(failure, 'Could not unlink the sign-in method.'));
    } finally { setUnlinkBusy(false); }
  };

  const revokeSession = async (session) => {
    setSessionBusy(session.id);
    try {
      const result = await api(`/me/sessions/${session.id}`, { method: 'DELETE' });
      toast(result.current ? 'You signed out on this device.' : 'Device signed out.', 'success');
      if (result.current) { await refreshBoot(); navigate('/login', { replace: true }); return; }
      await load();
    } catch (failure) {
      toast(errorText(failure, 'Could not sign out that device.'), 'error');
    } finally { setSessionBusy(''); }
  };

  const signOutEverywhere = async () => {
    setSessionBusy('all');
    try {
      await api('/me/sessions/signout-all', { method: 'POST' });
      toast('Signed out everywhere.', 'success');
      await refreshBoot();
      navigate('/login', { replace: true });
    } catch (failure) {
      toast(errorText(failure, 'Could not sign out everywhere.'), 'error');
      setSessionBusy('');
    }
  };

  const markNoticesRead = async () => {
    try { await api('/me/notices/read', { method: 'POST' }); await load(); } catch { /* ignore */ }
  };

  if (loading && !status) {
    return <div className="page settings-page"><div className="settings-loading" role="status"><Spinner size={18} /> Loading security settings…</div></div>;
  }
  if (error && !status) {
    return <div className="page settings-page"><div className="form-error" role="alert"><span>{error}</span><Button variant="secondary" size="sm" onClick={load}>Try again</Button></div></div>;
  }

  const hasPassword = status?.hasPassword !== false;
  const identities = status?.identities || [];
  const googleLinked = identities.some((item) => item.provider === 'google');
  const githubLinked = identities.some((item) => item.provider === 'github');
  const methodCount = (hasPassword ? 1 : 0) + (status?.passkeys || 0) + identities.length;
  const safeChecks = [
    { ok: twoFactor.enabled, label: twoFactor.enabled ? 'Two-factor authentication is on' : 'Two-factor authentication is off', hint: twoFactor.enabled ? `${twoFactor.recoveryCodesLeft} recovery code(s) left` : 'Add an authenticator app for a second step at sign-in.' },
    { ok: (status?.passkeys || 0) > 0, label: (status?.passkeys || 0) > 0 ? `${status.passkeys} passkey(s) added` : 'No passkey yet', hint: (status?.passkeys || 0) > 0 ? 'Face ID or Touch ID sign-in is ready' : 'Optional: sign in with Face ID, Touch ID or Windows Hello.' },
    { ok: (status?.recoveryCodesLeft || 0) === 0 || (status?.recoveryCodesLeft || 0) >= 3, label: `${status?.recoveryCodesLeft || 0} recovery code(s) left`, hint: 'Keep at least 3 recovery codes in a safe place.' },
    { ok: true, label: hasPassword ? 'Password sign-in is set' : 'Password sign-in is not set', hint: 'Passwords need at least 12 characters and are checked against breach lists.' },
  ];
  const allSafe = twoFactor.enabled && hasPassword;

  return (
    <div className="page settings-page security-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Settings</p>
          <h1>Security</h1>
          <p className="page-lede">Passwords, two-factor authentication, passkeys, sign-in methods and devices.</p>
        </div>
        <div className="page-head-actions">
          <Link className="btn btn-secondary btn-sm" to="/app/settings"><Icon name="ChevronLeft" size="sm" /> <span>Settings</span></Link>
          <Link className="btn btn-secondary btn-sm" to="/app/settings/privacy"><Icon name="ShieldCheck" size="sm" /> <span>Privacy and data</span></Link>
        </div>
      </header>

      <div className={cx('security-safety glass', allSafe ? 'is-safe' : 'is-warn')} role="status">
        <span className="security-safety-icon"><Icon name={allSafe ? 'Check' : 'AlertTriangle'} size={22} /></span>
        <div className="security-safety-text">
          <h2>{allSafe ? "Everything's safe" : 'Your account can be safer'}</h2>
          <p>{allSafe ? 'Two-factor authentication is on and your account has a strong password policy.' : 'Turn on two-factor authentication below to protect your account.'}</p>
        </div>
        <ul className="security-checks">
          {safeChecks.map((item) => (
            <li key={item.label} className={item.ok ? 'is-ok' : 'is-warn'}>
              <Icon name={item.ok ? 'Check' : 'AlertCircle'} size={15} />
              <span><strong>{item.label}</strong><small>{item.hint}</small></span>
            </li>
          ))}
        </ul>
      </div>

      {recoveryCodes && (
        <Section icon="KeyRound" title="Your recovery codes" subtitle="Shown once. Store them somewhere safe." badge={<span className="admin-pill is-on">10 codes</span>}>
          <div className="recovery-grid" role="list">
            {recoveryCodes.map((code) => <code key={code} role="listitem">{code}</code>)}
          </div>
          <div className="admin-sheet-actions">
            <CopyButton value={recoveryCodes.join('\n')} label="Copy all codes" />
            <Button variant="secondary" size="sm" onClick={() => setRecoveryCodes(null)}>I saved them</Button>
          </div>
        </Section>
      )}

      <div className="settings-grid">
        <Section icon="Lock" title="Password" subtitle={user?.email}>
          <form className="settings-form" onSubmit={changePassword} noValidate>
            <div className="field">
              <label className="field-label" htmlFor="sec-current">Current password</label>
              <div className="input-shell"><input id="sec-current" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => { setCurrentPassword(event.target.value); if (passwordError) setPasswordError(''); }} /></div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="sec-new">New password</label>
              <div className="input-shell"><input id="sec-new" type="password" autoComplete="new-password" value={newPassword} onChange={(event) => { setNewPassword(event.target.value); if (passwordError) setPasswordError(''); }} /></div>
              <PasswordStrength password={newPassword} />
              <p className="field-note">At least 12 characters. No symbol or capital-letter rules. Passwords are checked against breach lists. Changing it signs out your other devices.</p>
            </div>
            {passwordError && <div className="form-error" role="alert"><span>{passwordError}</span></div>}
            <div className="settings-password-actions">
              <Button type="submit" variant="primary" icon="KeyRound" loading={passwordBusy} disabled={!currentPassword || !newPassword}>Change password</Button>
            </div>
          </form>
        </Section>

        <Section icon="ShieldCheck" title="Two-factor authentication" subtitle="A 6-digit code from an authenticator app at sign-in" badge={<span className={cx('admin-pill', twoFactor.enabled ? 'is-on' : 'is-warn')}>{twoFactor.enabled ? 'On' : 'Off'}</span>}>
          {twoFactorError && <div className="form-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{twoFactorError}</span></div>}
          {!twoFactor.enabled && !setup && (
            <form className="admin-form" onSubmit={startTwoFactor} noValidate>
              <p className="admin-sheet-copy">Add FlowTeams to your authenticator app, then enter its 6-digit code. You get 10 one-time recovery codes. Admins must keep two-factor authentication on.</p>
              <div className="field"><label className="field-label" htmlFor="sec-2fa-password">Your password</label><div className="input-shell"><input id="sec-2fa-password" type="password" autoComplete="current-password" value={setupPassword} onChange={(event) => setSetupPassword(event.target.value)} /></div></div>
              <div className="admin-sheet-actions"><Button type="submit" variant="primary" icon="KeyRound" loading={setupBusy === 'start'}>Set up 2FA</Button></div>
            </form>
          )}
          {setup && (
            <form className="admin-form" onSubmit={enableTwoFactor} noValidate>
              <div className="admin-secret-box">
                <span>Secret key</span>
                <code className="admin-secret">{setup.secret}</code>
                <a className="admin-secret-link" href={setup.otpauthUrl}>Open in your authenticator app</a>
              </div>
              <div className="field">
                <span className="field-label">6-digit code</span>
                <OtpInput
                  value={setupCode}
                  status={setupStatus}
                  disabled={setupBusy === 'enable'}
                  autoFocus
                  ariaLabel="6-digit authenticator code"
                  onChange={(next) => { setSetupCode(next); if (next) { setSetupStatus('idle'); if (twoFactorError) setTwoFactorError(''); } }}
                  onComplete={(code) => enableTwoFactor(null, code)}
                />
              </div>
              <div className="admin-sheet-actions">
                <Button type="button" variant="secondary" onClick={() => { setSetup(null); setSetupCode(''); }} disabled={setupBusy === 'enable'}>Cancel</Button>
                <Button type="submit" variant="primary" loading={setupBusy === 'enable'}>Turn on 2FA</Button>
              </div>
            </form>
          )}
          {twoFactor.enabled && (
            <div className="admin-form">
              <p className="admin-sheet-copy">Two-factor authentication is on. Recovery codes left: <strong>{twoFactor.recoveryCodesLeft}</strong>. {user?.role === 'admin' ? 'Admins must keep 2FA on.' : ''}</p>
              <div className="admin-sheet-actions">
                <Button variant="secondary" icon="RefreshCw" onClick={() => { setRegenOpen(true); setTwoFactorError(''); }}>New recovery codes</Button>
                {user?.role !== 'admin' && <Button variant="danger" icon="Trash2" onClick={() => { setDisableOpen(true); setTwoFactorError(''); }}>Turn off 2FA</Button>}
              </div>
            </div>
          )}
        </Section>

        <Section icon="Fingerprint" title="Passkeys" subtitle="Sign in with Face ID, Touch ID or Windows Hello" badge={<span className="admin-pill is-on">{passkeys.length} added</span>}>
          {passkeyError && <div className="form-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{passkeyError}</span></div>}
          {passkeys.length === 0 ? <p className="field-note">No passkey yet. Add one on this device and use it instead of your password.</p> : (
            <ul className="method-list">
              {passkeys.map((item) => (
                <li key={item.id}>
                  <span className="method-icon"><Icon name="Fingerprint" size={17} /></span>
                  <div><strong>{item.name}</strong><span>Added {formatDateTime(item.createdAt)}{item.lastUsedAt ? ` · last used ${formatDateTime(item.lastUsedAt)}` : ''}</span></div>
                  <Button variant="ghost" size="sm" icon="Trash2" className="btn-danger-text" onClick={() => { setRemoveTarget(item); setRemovePassword(''); setRemoveError(''); }}>Remove</Button>
                </li>
              ))}
            </ul>
          )}
          <form className="admin-form" onSubmit={addPasskey} noValidate>
            <div className="settings-two-col">
              <div className="field"><label className="field-label" htmlFor="sec-passkey-name">Passkey name</label><div className="input-shell"><input id="sec-passkey-name" type="text" value={passkeyName} onChange={(event) => setPasskeyName(event.target.value)} maxLength={60} /></div></div>
              <div className="field"><label className="field-label" htmlFor="sec-passkey-password">Your password</label><div className="input-shell"><input id="sec-passkey-password" type="password" autoComplete="current-password" value={passkeyPassword} onChange={(event) => setPasskeyPassword(event.target.value)} /></div></div>
            </div>
            <div className="admin-sheet-actions"><Button type="submit" variant="primary" icon="Plus" loading={passkeyBusy} disabled={!passkeySupported()}>Add passkey</Button></div>
            {!passkeySupported() && <p className="field-note">This browser does not support passkeys. Use a recent Chrome, Safari, Edge or Firefox.</p>}
          </form>
        </Section>

        <Section icon="KeyRound" title="Sign-in methods" subtitle="Google, GitHub and passkeys linked to your account" badge={<span className="admin-pill is-admin">{methodCount} method{methodCount === 1 ? '' : 's'}</span>}>
          <ul className="method-list">
            <li>
              <span className="method-icon">G</span>
              <div><strong>Google</strong><span>{googleLinked ? `Linked as ${identities.find((item) => item.provider === 'google')?.email || 'Google account'}` : 'Not linked'}</span></div>
              {googleLinked
                ? <Button variant="ghost" size="sm" className="btn-danger-text" onClick={() => { setUnlinkTarget('google'); setUnlinkPassword(''); setUnlinkError(''); }}>Unlink</Button>
                : <Button variant="secondary" size="sm" onClick={() => window.location.assign('/api/auth/oauth/google/start?mode=link')}>Link Google</Button>}
            </li>
            <li>
              <span className="method-icon"><Icon name="Github" size={17} /></span>
              <div><strong>GitHub</strong><span>{githubLinked ? `Linked as ${identities.find((item) => item.provider === 'github')?.email || 'GitHub account'}` : 'Not linked'}</span></div>
              {githubLinked
                ? <Button variant="ghost" size="sm" className="btn-danger-text" onClick={() => { setUnlinkTarget('github'); setUnlinkPassword(''); setUnlinkError(''); }}>Unlink</Button>
                : <Button variant="secondary" size="sm" onClick={() => window.location.assign('/api/auth/oauth/github/start?mode=link')}>Link GitHub</Button>}
            </li>
            <li>
              <span className="method-icon"><Icon name="Lock" size={17} /></span>
              <div><strong>Password</strong><span>{hasPassword ? 'Set' : 'Not set (OAuth account)'}</span></div>
            </li>
            <li>
              <span className="method-icon"><Icon name="Fingerprint" size={17} /></span>
              <div><strong>Passkeys</strong><span>{passkeys.length} added</span></div>
            </li>
          </ul>
          <p className="field-note">You cannot remove your last sign-in method. Each change needs your password.</p>
        </Section>

        <Section icon="Monitor" title="Devices and sessions" subtitle="Every device signed in to your account" badge={<HoldButton size="sm" holdTime={1000} doneLabel="Signed out" icon={<Icon name="LogOut" size={14} />} backgroundColor="var(--glass-inset)" fillColor="var(--red)" textColor="var(--red-text)" fillTextColor="var(--white)" disabled={sessionBusy === 'all'} onHold={signOutEverywhere}>Sign out everywhere</HoldButton>}>
          <ul className="method-list">
            {sessions.map((item) => (
              <li key={item.id}>
                <span className="method-icon"><Icon name="Monitor" size={17} /></span>
                <div>
                  <strong>{item.browser} on {item.os}{item.current ? ' · This device' : ''}</strong>
                  <span>{[item.city, item.country].filter(Boolean).join(', ') || 'Location not available'} · {item.ip || 'IP not available'} · Last active {formatDateTime(item.lastActive)} · Signed in {formatDateTime(item.createdAt)}</span>
                </div>
                <Button variant="secondary" size="sm" icon="LogOut" loading={sessionBusy === item.id} onClick={() => revokeSession(item)}>Sign out</Button>
              </li>
            ))}
          </ul>
        </Section>

        <Section icon="Bell" title="Security notices" subtitle="New devices, password changes, passkeys and 2FA" badge={notices.some((item) => !item.readAt) ? <Button variant="secondary" size="sm" onClick={markNoticesRead}>Mark all read</Button> : null}>
          {notices.length === 0 ? <p className="field-note">No security notices yet.</p> : (
            <ul className="notice-list">
              {notices.map((item) => (
                <li key={item.id} className={cx(!item.readAt && 'is-unread')}>
                  <Icon name="ShieldCheck" size={15} />
                  <div><strong>{item.title}</strong><span>{item.body}</span><small>{formatDateTime(item.createdAt)}</small></div>
                </li>
              ))}
            </ul>
          )}
          <p className="field-note">{status?.emailConfigured ? 'Security emails are sent to your address.' : 'Email delivery is not configured on this hosting plan, so these notices appear in the app only.'}</p>
        </Section>
      </div>

      <Modal open={Boolean(removeTarget)} onClose={removeBusy ? undefined : () => setRemoveTarget(null)} title="Remove passkey" subtitle={removeTarget?.name || ''} size="sm">
        <form className="dialog-form" onSubmit={removePasskey} noValidate>
          <p className="admin-sheet-copy">Confirm your password to remove this passkey. You cannot remove your last sign-in method.</p>
          <div className="field"><label className="field-label" htmlFor="remove-passkey-pw">Your password</label><div className="input-shell"><input id="remove-passkey-pw" type="password" autoComplete="current-password" value={removePassword} onChange={(event) => setRemovePassword(event.target.value)} autoFocus /></div></div>
          {removeError && <div className="form-error" role="alert"><span>{removeError}</span></div>}
          <div className="dialog-actions"><Button variant="secondary" onClick={() => setRemoveTarget(null)} disabled={removeBusy}>Cancel</Button><HoldButton size="md" holdTime={900} doneLabel="Removed" backgroundColor="var(--glass-strong)" fillColor="var(--red)" textColor="var(--text)" fillTextColor="var(--white)" disabled={!removePassword || removeBusy} onHold={() => removePasskey()}>Remove passkey</HoldButton></div>
        </form>
      </Modal>

      <Modal open={Boolean(unlinkTarget)} onClose={unlinkBusy ? undefined : () => setUnlinkTarget(null)} title={`Unlink ${unlinkTarget === 'github' ? 'GitHub' : 'Google'}`} size="sm">
        <form className="dialog-form" onSubmit={unlink} noValidate>
          <p className="admin-sheet-copy">Confirm your password. You cannot remove your last sign-in method.</p>
          <div className="field"><label className="field-label" htmlFor="unlink-pw">Your password</label><div className="input-shell"><input id="unlink-pw" type="password" autoComplete="current-password" value={unlinkPassword} onChange={(event) => setUnlinkPassword(event.target.value)} autoFocus /></div></div>
          {unlinkError && <div className="form-error" role="alert"><span>{unlinkError}</span></div>}
          <div className="dialog-actions"><Button variant="secondary" onClick={() => setUnlinkTarget(null)} disabled={unlinkBusy}>Cancel</Button><HoldButton size="md" holdTime={900} doneLabel="Unlinked" backgroundColor="var(--glass-strong)" fillColor="var(--red)" textColor="var(--text)" fillTextColor="var(--white)" disabled={!unlinkPassword || unlinkBusy} onHold={() => unlink()}>Unlink</HoldButton></div>
        </form>
      </Modal>

      <Modal open={regenOpen} onClose={regenBusy ? undefined : () => setRegenOpen(false)} title="New recovery codes" subtitle="Old recovery codes stop working" size="sm">
        <form className="dialog-form" onSubmit={regenerate} noValidate>
          <div className="field"><label className="field-label" htmlFor="regen-pw">Your password</label><div className="input-shell"><input id="regen-pw" type="password" autoComplete="current-password" value={regenPassword} onChange={(event) => setRegenPassword(event.target.value)} /></div></div>
          {!regenRecovery ? (
            <div className="field">
              <span className="field-label">Authenticator code</span>
              <OtpInput
                value={regenCode}
                status={regenStatus}
                disabled={regenBusy}
                ariaLabel="Authenticator code, 6 digits"
                onChange={(next) => { setRegenCode(next); if (next) { setRegenStatus('idle'); if (twoFactorError) setTwoFactorError(''); } }}
                onComplete={(code) => { if (regenPassword) regenerate(null, code); }}
              />
              <button type="button" className="link-btn" onClick={() => { setRegenRecovery(true); setRegenCode(''); setRegenStatus('idle'); }}>Use a recovery code</button>
            </div>
          ) : (
            <div className="field">
              <label className="field-label" htmlFor="regen-code">Recovery code</label>
              <div className="input-shell"><input id="regen-code" type="text" autoComplete="off" value={regenCode} onChange={(event) => { setRegenCode(event.target.value); if (twoFactorError) setTwoFactorError(''); }} placeholder="ABCD-EFGH" maxLength={12} /></div>
              <button type="button" className="link-btn" onClick={() => { setRegenRecovery(false); setRegenCode(''); }}>Use an authenticator code</button>
            </div>
          )}
          {twoFactorError && <div className="form-error" role="alert"><span>{twoFactorError}</span></div>}
          <div className="dialog-actions"><Button variant="secondary" onClick={() => setRegenOpen(false)} disabled={regenBusy}>Cancel</Button><Button type="submit" variant="primary" loading={regenBusy} disabled={!regenPassword || !regenCode}>Create new codes</Button></div>
        </form>
      </Modal>

      <Modal open={disableOpen} onClose={disableBusy ? undefined : () => setDisableOpen(false)} title="Turn off two-factor authentication" size="sm">
        <form className="dialog-form" onSubmit={disableTwoFactor} noValidate>
          <p className="admin-sheet-copy">Confirm your password and a current code.</p>
          <div className="field"><label className="field-label" htmlFor="disable-pw">Your password</label><div className="input-shell"><input id="disable-pw" type="password" autoComplete="current-password" value={disablePassword} onChange={(event) => setDisablePassword(event.target.value)} /></div></div>
          {!disableRecovery ? (
            <div className="field">
              <span className="field-label">Authenticator code</span>
              <OtpInput
                value={disableCode}
                status={disableStatus}
                disabled={disableBusy}
                ariaLabel="Authenticator code, 6 digits"
                onChange={(next) => { setDisableCode(next); if (next) { setDisableStatus('idle'); if (twoFactorError) setTwoFactorError(''); } }}
                onComplete={(code) => { if (disablePassword) disableTwoFactor(null, code); }}
              />
              <button type="button" className="link-btn" onClick={() => { setDisableRecovery(true); setDisableCode(''); setDisableStatus('idle'); }}>Use a recovery code</button>
            </div>
          ) : (
            <div className="field">
              <label className="field-label" htmlFor="disable-code">Recovery code</label>
              <div className="input-shell"><input id="disable-code" type="text" autoComplete="off" value={disableCode} onChange={(event) => { setDisableCode(event.target.value); if (twoFactorError) setTwoFactorError(''); }} placeholder="ABCD-EFGH" maxLength={12} /></div>
              <button type="button" className="link-btn" onClick={() => { setDisableRecovery(false); setDisableCode(''); }}>Use an authenticator code</button>
            </div>
          )}
          {twoFactorError && <div className="form-error" role="alert"><span>{twoFactorError}</span></div>}
          <div className="dialog-actions"><Button variant="secondary" onClick={() => setDisableOpen(false)} disabled={disableBusy}>Cancel</Button><Button type="submit" variant="danger" loading={disableBusy} disabled={!disablePassword || !disableCode}>Turn off 2FA</Button></div>
        </form>
      </Modal>
    </div>
  );
}
