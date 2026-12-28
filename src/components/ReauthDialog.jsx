import React, { useEffect, useRef, useState } from 'react';
import { Button, Modal } from './ui.jsx';
import OtpInput from './OtpInput.jsx';
import HoldButton from './ui/HoldButton.jsx';
import { Icon } from './Icon.jsx';
import { errorText } from '../lib/utils.js';

/**
 * Re-authentication dialog for sensitive admin actions. Always asks for the
 * password and an authenticator code (admins must have 2FA on), entered with
 * CodeSlots. Recovery codes use a normal text input behind a link.
 */
export default function ReauthDialog({
  open, title = 'Confirm your password', description, confirmLabel = 'Confirm', danger = false,
  busy = false, error = '', onCancel, onConfirm, children, requireTotp = true, holdConfirm = false,
}) {
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [otpStatus, setOtpStatus] = useState('idle');
  const [useRecovery, setUseRecovery] = useState(false);
  const [recovery, setRecovery] = useState('');
  const [localError, setLocalError] = useState('');
  const wasBusy = useRef(false);

  useEffect(() => {
    if (open) {
      setPassword(''); setTotp(''); setRecovery(''); setUseRecovery(false);
      setOtpStatus('idle'); setLocalError('');
      wasBusy.current = false;
    }
  }, [open]);

  // A backend error after a submit shows the shake and drains the code slots.
  useEffect(() => {
    if (!open) return;
    if (busy) { wasBusy.current = true; return; }
    if (wasBusy.current && error && /code|authenticator|two-factor|2fa/i.test(String(error))) {
      wasBusy.current = false;
      if (!useRecovery) setOtpStatus('error');
    }
  }, [busy, error, open, useRecovery]);

  const submit = (event, codeOverride) => {
    event?.preventDefault?.();
    if (busy) return;
    if (!password) { setLocalError('Enter your password to continue.'); return; }
    const code = useRecovery ? recovery.trim() : (codeOverride ?? totp).trim();
    if (requireTotp) {
      if (useRecovery && !/^[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}$/.test(code)) { setLocalError('Enter one of your recovery codes.'); return; }
      if (!useRecovery && !/^\d{6}$/.test(code)) { setLocalError('Enter the 6-digit code from your authenticator app.'); return; }
    }
    setLocalError('');
    onConfirm?.({ password, totp: code });
  };

  const shown = localError || error;
  return (
    <Modal open={open} onClose={busy ? undefined : onCancel} title={title} subtitle={description} size="sm">
      <form className="dialog-form" onSubmit={submit} noValidate>
        {children}
        <div className="field">
          <label className="field-label" htmlFor="reauth-password">Your password</label>
          <div className="input-shell">
            <input id="reauth-password" type="password" autoComplete="current-password" value={password} onChange={(event) => { setPassword(event.target.value); if (localError) setLocalError(''); }} placeholder="Enter your password" maxLength={200} autoFocus />
          </div>
        </div>
        {requireTotp && !useRecovery && (
          <div className="field">
            <span className="field-label">Authenticator code</span>
            <OtpInput
              value={totp}
              status={otpStatus}
              disabled={busy}
              ariaLabel="Authenticator code, 6 digits"
              onChange={(next) => { setTotp(next); if (next) setOtpStatus('idle'); if (localError) setLocalError(''); }}
              onComplete={(code) => { if (password) submit(null, code); }}
            />
            <button type="button" className="link-btn" onClick={() => { setUseRecovery(true); setLocalError(''); }}>Use a recovery code</button>
          </div>
        )}
        {requireTotp && useRecovery && (
          <div className="field">
            <label className="field-label" htmlFor="reauth-recovery">Recovery code</label>
            <div className="input-shell">
              <input id="reauth-recovery" type="text" autoComplete="off" value={recovery} onChange={(event) => { setRecovery(event.target.value); if (localError) setLocalError(''); }} placeholder="ABCD-EFGH" maxLength={12} autoCapitalize="characters" spellCheck="false" autoFocus />
            </div>
            <button type="button" className="link-btn" onClick={() => { setUseRecovery(false); setLocalError(''); }}>Use an authenticator code</button>
          </div>
        )}
        {shown && <div className="form-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{errorText({ message: shown }, shown)}</span></div>}
        <div className="dialog-actions">
          <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
          {holdConfirm ? (
            <HoldButton
              size="md"
              holdTime={danger ? 1000 : 900}
              doneLabel={confirmLabel}
              backgroundColor="var(--glass-strong)"
              fillColor={danger ? 'var(--red)' : 'var(--teal)'}
              textColor="var(--text)"
              fillTextColor="var(--white)"
              disabled={busy || !password || (requireTotp && (useRecovery ? !recovery.trim() : totp.length !== 6))}
              onHold={() => submit(null)}
            >
              {confirmLabel}
            </HoldButton>
          ) : (
            <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={busy} disabled={!password || (requireTotp && (useRecovery ? !recovery.trim() : totp.length !== 6))}>{confirmLabel}</Button>
          )}
        </div>
      </form>
    </Modal>
  );
}
