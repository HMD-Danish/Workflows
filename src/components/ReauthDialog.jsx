import React, { useEffect, useState } from 'react';
import { Button, Modal } from './ui.jsx';
import { Icon } from './Icon.jsx';
import { errorText } from '../lib/utils.js';

/**
 * Re-authentication dialog for sensitive admin actions. Always asks for the
 * password and an authenticator code (admins must have 2FA on). Optional extra
 * confirmation fields (typed version / DELETE) and checkboxes are passed as children.
 */
export default function ReauthDialog({
  open, title = 'Confirm your password', description, confirmLabel = 'Confirm', danger = false,
  busy = false, error = '', onCancel, onConfirm, children, requireTotp = true,
}) {
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    if (open) { setPassword(''); setTotp(''); setLocalError(''); }
  }, [open]);

  const submit = (event) => {
    event.preventDefault();
    if (!password) { setLocalError('Enter your password to continue.'); return; }
    if (requireTotp && !/^\d{6}$/.test(totp.trim())) { setLocalError('Enter the 6-digit code from your authenticator app.'); return; }
    setLocalError('');
    onConfirm?.({ password, totp: totp.trim() });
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
        {requireTotp && (
          <div className="field">
            <label className="field-label" htmlFor="reauth-totp">Authenticator code</label>
            <div className="input-shell">
              <input id="reauth-totp" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" value={totp} onChange={(event) => { setTotp(event.target.value.replace(/[^0-9]/g, '').slice(0, 6)); if (localError) setLocalError(''); }} placeholder="123456" maxLength={6} />
            </div>
          </div>
        )}
        {shown && <div className="form-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{errorText({ message: shown }, shown)}</span></div>}
        <div className="dialog-actions">
          <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={busy} disabled={!password || (requireTotp && totp.length !== 6)}>{confirmLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}
