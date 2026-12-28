import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { useUnsavedChanges } from '../lib/unsaved.js';
import { useToast } from '../lib/context.jsx';
import { cx, errorText } from '../lib/utils.js';
import { Button, LogoMark, Modal, Spinner } from './ui.jsx';
import Switch from './ui/Switch.jsx';
import HoldButton from './ui/HoldButton.jsx';
import { Icon } from './Icon.jsx';
import { friendlyCountdown } from './MaintenanceScreen.jsx';
import { DEFAULT_MAINTENANCE_MESSAGE, DEFAULT_MAINTENANCE_TITLE } from '../../shared/maintenance-policy.js';

function msToLocalInput(ms) {
  if (!ms) return '';
  const date = new Date(Number(ms));
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function localInputToMs(value) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function MaintenancePreview({ title, message, statusLine, estimatedEnd }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const countdown = estimatedEnd ? friendlyCountdown(Number(estimatedEnd) - now) : '';
  return (
    <div className="maintenance-preview" aria-label="Maintenance screen preview">
      <div className="maintenance-preview-stage">
        <span className="maintenance-preview-blob b1" aria-hidden="true" />
        <span className="maintenance-preview-blob b2" aria-hidden="true" />
        <span className="maintenance-preview-blob b3" aria-hidden="true" />
        <div className="maintenance-preview-card glass">
          <LogoMark size={34} variant="color" />
          <p className="maintenance-eyebrow">FlowTeams maintenance</p>
          <h3>{title || DEFAULT_MAINTENANCE_TITLE}</h3>
          <p className="maintenance-message">{message || DEFAULT_MAINTENANCE_MESSAGE}</p>
          {statusLine && <p className="maintenance-status"><span className="maintenance-pulse" aria-hidden="true" />{statusLine}</p>}
          {countdown && <p className="maintenance-countdown"><Icon name="Clock" size="sm" /> {countdown}</p>}
          <div className="maintenance-preview-form">
            <span className="maintenance-preview-input">you@example.com</span>
            <span className="maintenance-preview-button">Notify me</span>
          </div>
          <p className="maintenance-privacy">Your email is used only for FlowTeams updates.</p>
        </div>
      </div>
    </div>
  );
}

export default function AdminMaintenance() {
  const { toast } = useToast();
  const [view, setView] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [toggleBusy, setToggleBusy] = useState(false);
  const [form, setForm] = useState({
    title: DEFAULT_MAINTENANCE_TITLE, message: DEFAULT_MAINTENANCE_MESSAGE, estimatedEnd: '',
    statusLine: '', webhookMode: 'keep', maxSubscribers: 500,
    scheduleStart: '', scheduleEnd: '',
  });
  const [dialog, setDialog] = useState(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [dirty, setDirty] = useState(false);
  useUnsavedChanges(dirty, 'admin-maintenance');

  const applyView = useCallback((data) => {
    setView(data);
    setDirty(false);
    const settings = data?.settings || {};
    setForm({
      title: settings.title || DEFAULT_MAINTENANCE_TITLE,
      message: settings.message || DEFAULT_MAINTENANCE_MESSAGE,
      estimatedEnd: msToLocalInput(settings.estimatedEnd),
      statusLine: settings.statusLine || '',
      webhookMode: settings.webhookMode === 'pause' ? 'pause' : 'keep',
      maxSubscribers: settings.maxSubscribers || 500,
      scheduleStart: msToLocalInput(settings.scheduleStart),
      scheduleEnd: msToLocalInput(settings.scheduleEnd),
    });
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      applyView(await api('/admin/maintenance'));
    } catch (failure) {
      setError(errorText(failure, 'Could not load maintenance settings.'));
    } finally {
      setLoading(false);
    }
  }, [applyView]);

  useEffect(() => { load(); }, [load]);

  const active = Boolean(view?.active);
  const scheduledNow = Boolean(view?.scheduledNow);
  const setField = (key, value) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setDirty(true);
  };

  const saveSettings = async () => {
    setSaving(true);
    setError('');
    try {
      const data = await api('/admin/maintenance', {
        method: 'PATCH',
        body: {
          title: form.title, message: form.message, statusLine: form.statusLine,
          estimatedEnd: localInputToMs(form.estimatedEnd), webhookMode: form.webhookMode,
          maxSubscribers: Number(form.maxSubscribers) || 500,
        },
      });
      await load();
      toast(data?.active ? 'Maintenance details saved. Maintenance is still ON.' : 'Maintenance details saved.', 'success');
    } catch (failure) {
      const text = errorText(failure, 'Could not save maintenance settings.');
      setError(text); toast(text, 'error');
    } finally { setSaving(false); }
  };

  const openDialog = (kind, extra = {}) => {
    setDialog({ kind, ...extra });
    setDialogError('');
    setDialogBusy(false);
  };

  const runToggle = async (enabled, fromDialog = false) => {
    if (fromDialog) { setDialogBusy(true); setDialogError(''); } else { setToggleBusy(true); setError(''); }
    try {
      const data = await api('/admin/maintenance/toggle', { method: 'POST', body: { enabled } });
      if (fromDialog) setDialog(null);
      await load();
      const notified = data?.notified;
      if (!enabled && notified) {
        toast(`Maintenance is off. Emailed ${notified.sent || 0} subscriber(s)${notified.remaining ? `; ${notified.remaining} still queued` : ''}.`, 'success');
      } else {
        toast(enabled ? 'Maintenance mode is ON. Users now see the maintenance page.' : 'Maintenance mode is OFF.', 'success');
      }
    } catch (failure) {
      const text = errorText(failure, 'Could not change maintenance mode.');
      if (fromDialog) setDialogError(text);
      else { setError(text); toast(text, 'error'); }
    } finally {
      if (fromDialog) setDialogBusy(false); else setToggleBusy(false);
    }
  };

  const saveSchedule = async () => {
    setDialogBusy(true); setDialogError('');
    try {
      const start = localInputToMs(form.scheduleStart);
      const end = localInputToMs(form.scheduleEnd);
      await api('/admin/maintenance', {
        method: 'PATCH',
        body: { scheduleStart: start, scheduleEnd: end },
      });
      setDialog(null);
      await load();
      toast(start && end ? 'Maintenance schedule saved.' : 'Maintenance schedule cleared.', 'success');
    } catch (failure) {
      setDialogError(errorText(failure, 'Could not save the maintenance schedule.'));
    } finally { setDialogBusy(false); }
  };

  const previewEstimate = useMemo(() => localInputToMs(form.estimatedEnd), [form.estimatedEnd]);
  const scheduleDirty = useMemo(() => {
    const savedStart = msToLocalInput(view?.settings?.scheduleStart);
    const savedEnd = msToLocalInput(view?.settings?.scheduleEnd);
    return savedStart !== form.scheduleStart || savedEnd !== form.scheduleEnd;
  }, [view, form.scheduleStart, form.scheduleEnd]);

  if (loading) return <section className="admin-section"><p className="admin-dash-empty" role="status"><Spinner size={18} /> Loading maintenance settings…</p></section>;

  return (
    <section className="admin-section maintenance-admin" aria-labelledby="maintenance-admin-title">
      <div className="admin-section-head">
        <div>
          <h2 id="maintenance-admin-title" className="admin-section-title">Maintenance</h2>
          <p className="admin-section-sub">Show a full-page maintenance screen to users and new visitors. Admins keep full access.</p>
        </div>
        <span className={cx('admin-pill', active ? 'is-warn' : 'is-on')}><Icon name={active ? 'Wrench' : 'CheckCircle2'} size="sm" /> {active ? 'Maintenance ON' : 'Maintenance OFF'}</span>
      </div>

      {error && <div className="form-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{error}</span></div>}
      {scheduledNow && <div className="maintenance-warning" role="note"><Icon name="Clock" size="sm" /><span>A scheduled maintenance window is active right now.</span></div>}
      {view?.killSwitch && <div className="maintenance-warning" role="note"><Icon name="Power" size="sm" /><span>The maintenance kill switch is on in the server settings. Maintenance stays off even if it is on here.</span></div>}

      <div className="maintenance-admin-grid">
        <div className="admin-card glass">
          <div className="maintenance-switch-row">
            <div>
              <strong>Maintenance mode</strong>
              <span>When ON, signed-out and normal users see the maintenance page instead of FlowTeams. Turning it off is one click.</span>
            </div>
            <Switch
              checked={active}
              onChange={() => (active ? runToggle(false) : openDialog('enable'))}
              ariaLabel={`Maintenance mode: ${active ? 'On' : 'Off'}`}
              disabled={saving || toggleBusy}
              tone="danger"
            />
          </div>
          <div className="maintenance-switch-actions">
            {active ? (
              <Button variant="primary" icon="Power" loading={toggleBusy} onClick={() => runToggle(false)}>Turn off maintenance</Button>
            ) : (
              <HoldButton
                size="md"
                holdTime={900}
                doneLabel="Continue"
                icon={<Icon name="Wrench" size={16} />}
                backgroundColor="var(--glass-strong)"
                fillColor="var(--teal)"
                textColor="var(--text)"
                fillTextColor="var(--white)"
                disabled={saving || toggleBusy}
                onHold={() => openDialog('enable')}
              >
                Turn on maintenance
              </HoldButton>
            )}
            <span className="maintenance-admin-note"><Icon name="Lock" size={14} /> Only signed-in admins can change this. Every change is logged.</span>
          </div>
        </div>

        <div className="admin-card glass">
          <h3 className="maintenance-card-title">Preview</h3>
          <MaintenancePreview title={form.title} message={form.message} statusLine={form.statusLine} estimatedEnd={previewEstimate} />
        </div>
      </div>

      <form className="admin-card glass maintenance-form-card" onSubmit={(event) => { event.preventDefault(); saveSettings(); }}>
        <h3 className="maintenance-card-title">Screen content</h3>
        <div className="admin-form-grid">
          <label className="admin-field">
            <span>Title</span>
            <input value={form.title} onChange={(event) => setField('title', event.target.value)} maxLength={80} placeholder={DEFAULT_MAINTENANCE_TITLE} />
          </label>
          <label className="admin-field">
            <span>Status line</span>
            <input value={form.statusLine} onChange={(event) => setField('statusLine', event.target.value)} maxLength={120} placeholder="We are making FlowTeams better." />
          </label>
          <label className="admin-field admin-field-wide">
            <span>Message</span>
            <textarea rows={3} value={form.message} onChange={(event) => setField('message', event.target.value)} maxLength={500} placeholder={DEFAULT_MAINTENANCE_MESSAGE} />
          </label>
          <label className="admin-field">
            <span>Estimated end time (optional)</span>
            <input type="datetime-local" value={form.estimatedEnd} onChange={(event) => setField('estimatedEnd', event.target.value)} />
          </label>
          <label className="admin-field">
            <span>Maximum subscribers</span>
            <input type="number" min="1" max="100000" value={form.maxSubscribers} onChange={(event) => setField('maxSubscribers', event.target.value)} />
          </label>
        </div>

        <fieldset className="maintenance-webhooks">
          <legend>Webhook alerts during maintenance</legend>
          <label className={cx('maintenance-radio', form.webhookMode === 'keep' && 'is-selected')}>
            <input type="radio" name="webhook-mode" checked={form.webhookMode === 'keep'} onChange={() => setField('webhookMode', 'keep')} />
            <span><strong>Keep receiving webhook alerts</strong><small>Alerts keep arriving and users see them when maintenance ends.</small></span>
          </label>
          <label className={cx('maintenance-radio maintenance-radio-warn', form.webhookMode === 'pause' && 'is-selected')}>
            <input type="radio" name="webhook-mode" checked={form.webhookMode === 'pause'} onChange={() => setField('webhookMode', 'pause')} />
            <span><strong>Pause webhooks</strong><small>Returns 503 with Retry-After so Splunk On-Call retries later.</small></span>
          </label>
          {form.webhookMode === 'pause' && (
            <div className="maintenance-warning" role="alert">
              <Icon name="AlertTriangle" size="sm" />
              <span>Warning: webhooks sent while paused are not stored in FlowTeams. Senders that retry will deliver again later, but any alert that gives up during maintenance will be missed.</span>
            </div>
          )}
        </fieldset>

        <div className="admin-sheet-actions">
          <Button type="submit" variant="primary" icon="Save" loading={saving}>Save changes</Button>
        </div>
      </form>

      <div className="admin-card glass maintenance-form-card">
        <h3 className="maintenance-card-title">Optional schedule</h3>
        <p className="admin-section-sub">Maintenance turns on at the start time and off at the end time automatically. Saving a schedule clears the manual switch.</p>
        <div className="admin-form-grid">
          <label className="admin-field">
            <span>Start</span>
            <input type="datetime-local" value={form.scheduleStart} onChange={(event) => setField('scheduleStart', event.target.value)} />
          </label>
          <label className="admin-field">
            <span>End</span>
            <input type="datetime-local" value={form.scheduleEnd} onChange={(event) => setField('scheduleEnd', event.target.value)} />
          </label>
        </div>
        <div className="admin-sheet-actions">
          <Button variant="secondary" icon="Clock" disabled={!scheduleDirty} onClick={() => openDialog('schedule')}>Save schedule…</Button>
          {!scheduleDirty && <span className="maintenance-admin-note">Schedule matches the saved values.</span>}
        </div>
      </div>

      <p className="admin-note">
        <Icon name="Info" size={14} /> Health checks keep returning OK during maintenance. The API returns 503 with a JSON maintenance message to non-admin sessions.
        Email limit: {view?.limits?.dailyEmailCap ?? 100} emails per day, small batches of {view?.limits?.batchSize ?? 10}.
        Current subscribers: {view?.counts?.total ?? 0} ({view?.counts?.confirmed ?? 0} confirmed, {view?.counts?.pending ?? 0} pending).
      </p>

      <Modal
        open={dialog?.kind === 'enable'}
        onClose={dialogBusy ? undefined : () => { setDialog(null); setDialogError(''); }}
        title="Turn on maintenance mode?"
        subtitle="Users will see the maintenance page."
        size="sm"
        footer={(
          <>
            <Button variant="secondary" onClick={() => { setDialog(null); setDialogError(''); }} disabled={dialogBusy}>Cancel</Button>
            <HoldButton size="md" holdTime={900} doneLabel="On" backgroundColor="var(--glass-strong)" fillColor="var(--teal)" textColor="var(--text)" fillTextColor="var(--white)" disabled={dialogBusy} onHold={() => runToggle(true, true)}>Turn on</HoldButton>
          </>
        )}
      >
        <p className="confirm-text maintenance-confirm-note">Signed-out and normal users will see the maintenance page instead of FlowTeams. Admins keep full access.</p>
        {form.webhookMode === 'pause' && (
          <div className="maintenance-warning maintenance-confirm-note" role="alert">
            <Icon name="AlertTriangle" size="sm" />
            <span>Pause webhooks is selected. Alerts sent while webhooks are paused that do not retry will be missed.</span>
          </div>
        )}
        {dialogError && <div className="form-error maintenance-confirm-note" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{dialogError}</span></div>}
      </Modal>

      <Modal
        open={dialog?.kind === 'schedule'}
        onClose={dialogBusy ? undefined : () => { setDialog(null); setDialogError(''); }}
        title="Save maintenance schedule?"
        subtitle="The schedule can turn maintenance on and off automatically."
        size="sm"
        footer={(
          <>
            <Button variant="secondary" onClick={() => { setDialog(null); setDialogError(''); }} disabled={dialogBusy}>Cancel</Button>
            <Button variant="primary" icon="Clock" loading={dialogBusy} onClick={saveSchedule}>Save schedule</Button>
          </>
        )}
      >
        <div className="admin-delete-warning" role="note">
          <Icon name="Clock" size="sm" />
          <div>
            <strong>{form.scheduleStart && form.scheduleEnd ? 'Schedule will be saved' : 'Schedule will be cleared'}</strong>
            <span>{form.scheduleStart && form.scheduleEnd ? `${new Date(form.scheduleStart).toLocaleString()} to ${new Date(form.scheduleEnd).toLocaleString()}` : 'No automatic maintenance window will run.'}</span>
          </div>
        </div>
        {dialogError && <div className="form-error maintenance-confirm-note" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{dialogError}</span></div>}
      </Modal>
    </section>
  );
}
