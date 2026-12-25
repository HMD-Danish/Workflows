import React from 'react';
import { passwordStrength } from '../../shared/password-policy.js';
import { cx } from '../lib/utils.js';

export default function PasswordStrength({ password, id }) {
  const strength = passwordStrength(password);
  if (!password) return null;
  return (
    <div className={cx('pw-strength', `is-${strength.tone}`)} aria-live="polite">
      <div className="pw-strength-bar" aria-hidden="true"><span style={{ width: `${strength.percent}%` }} /></div>
      <p id={id} className="pw-strength-label">Password strength: <strong>{strength.label}</strong> · at least 12 characters</p>
    </div>
  );
}
