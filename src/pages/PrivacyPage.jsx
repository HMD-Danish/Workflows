import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useApp } from '../lib/auth.jsx';
import { useToast } from '../lib/context.jsx';
import { errorText } from '../lib/utils.js';
import { Button, Modal } from '../components/ui.jsx';
import { Icon } from '../components/Icon.jsx';

const STORED = [
  ['Account', 'Your name, email address, hashed password, role, two-factor state and recovery-code hashes.'],
  ['Sign-in methods', 'Linked Google or GitHub ids, passkey public keys and sign-in counters. OAuth tokens are encrypted.'],
  ['Sessions', 'Hashed session token, browser, operating system, IP address, approximate city and last-active time for each signed-in device.'],
  ['Workspace data', 'Teams and channels you own or joined, public webhook workflow links, alerts and run history.'],
  ['Feedback', 'Rating, email address and optional comment that you send from the feedback form.'],
  ['Security notices', 'In-app notices about new devices, password changes, passkeys and two-factor changes.'],
  ['Updates subscription', 'If you subscribe to FlowTeams updates, we store your email address, the subscription status, the time you subscribed, the time you confirmed and a hashed unsubscribe token. Your email is used only for FlowTeams updates. Each email has an unsubscribe link, and unconfirmed addresses are deleted after 3 days.'],
  ['Audit log', 'Admin actions, sign-ins and security-relevant changes. The admin audit log cannot be deleted or edited.'],
];

export default function PrivacyPage() {
  const { refreshBoot, user } = useApp();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  const exportData = async () => {
    setExporting(true);
    setError('');
    try {
      const response = await fetch('/api/me/export', { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Could not export your data.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'flowteams-my-data.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast('Your data was exported as JSON.', 'success');
    } catch (failure) {
      setError(errorText(failure, 'Could not export your data.'));
    } finally {
      setExporting(false);
    }
  };

  const deleteAccount = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!password) { setError('Enter your password to delete your account.'); return; }
    setBusy(true);
    setError('');
    try {
      await api('/me/delete', { method: 'POST', body: { password } });
      toast('Your account was deleted.', 'success');
      await refreshBoot();
      navigate('/login', { replace: true });
    } catch (failure) {
      setError(errorText(failure, 'Your account could not be deleted.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page settings-page privacy-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Settings</p>
          <h1>Privacy and data</h1>
          <p className="page-lede">What FlowTeams stores about you, how to export it, and how to delete your account.</p>
        </div>
        <div className="page-head-actions">
          <Link className="btn btn-secondary btn-sm" to="/app/settings/security"><Icon name="ShieldCheck" size="sm" /> <span>Security</span></Link>
          <Link className="btn btn-secondary btn-sm" to="/app/settings"><Icon name="ChevronLeft" size="sm" /> <span>Settings</span></Link>
        </div>
      </header>

      {error && <div className="form-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{error}</span></div>}

      <div className="settings-grid">
        <section className="settings-card glass" aria-label="What we store">
          <div className="settings-card-head">
            <span className="settings-card-icon"><Icon name="ShieldCheck" size={19} /></span>
            <div><h2>What we store</h2><p>Minimum data needed to run FlowTeams for {user?.email}.</p></div>
          </div>
          <ul className="privacy-list">
            {STORED.map(([title, text]) => (
              <li key={title}><strong>{title}</strong><span>{text}</span></li>
            ))}
          </ul>
        </section>

        <section className="settings-card glass" aria-label="Export my data">
          <div className="settings-card-head">
            <span className="settings-card-icon"><Icon name="Download" size={19} /></span>
            <div><h2>Export my data</h2><p>Download your account data as JSON.</p></div>
          </div>
          <p className="admin-sheet-copy">The file includes your profile, teams and channels, feedback, sessions, passkeys, linked sign-in methods, notices and audit entries that name you. Action is recorded in the audit log.</p>
          <div className="admin-sheet-actions">
            <Button variant="primary" icon="Download" loading={exporting} onClick={exportData}>Export my data (JSON)</Button>
          </div>
        </section>

        <section className="settings-card glass privacy-danger" aria-label="Delete my account">
          <div className="settings-card-head">
            <span className="settings-card-icon"><Icon name="Trash2" size={19} /></span>
            <div><h2>Delete my account</h2><p>Permanent. This cannot be undone.</p></div>
          </div>
          <p className="admin-sheet-copy">Deleting your account removes your profile, sessions, passkeys, linked sign-in methods, team memberships and teams where you are the only member. Your feedback stays with the email anonymised. You must transfer ownership of any shared team first.</p>
          <div className="admin-sheet-actions">
            <Button variant="danger" icon="Trash2" onClick={() => { setDeleteOpen(true); setPassword(''); setError(''); }}>Delete my account</Button>
          </div>
        </section>
      </div>

      <Modal open={deleteOpen} onClose={busy ? undefined : () => setDeleteOpen(false)} title="Delete my account" subtitle="This is permanent." size="sm">
        <form className="dialog-form" onSubmit={deleteAccount} noValidate>
          <div className="admin-delete-warning" role="note">
            <Icon name="AlertTriangle" size="sm" />
            <div><strong>This is permanent</strong><span>Your account cannot be restored after deletion.</span></div>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="delete-account-password">Your password</label>
            <div className="input-shell"><input id="delete-account-password" type="password" autoComplete="current-password" value={password} onChange={(event) => { setPassword(event.target.value); if (error) setError(''); }} autoFocus /></div>
          </div>
          {error && <div className="form-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{error}</span></div>}
          <div className="dialog-actions">
            <Button variant="secondary" onClick={() => setDeleteOpen(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="danger" icon="Trash2" loading={busy} disabled={!password}>Delete my account</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
