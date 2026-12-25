import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useApp } from '../lib/auth.jsx';
import AdminDashboard, { SYSTEM_TABS } from '../components/AdminDashboard.jsx';
import { BulkDeleteBar, CheckCell, DeleteDialog, DataPanel, SelectAllCell } from '../components/AdminDelete.jsx';
import AdminMaintenance from '../components/AdminMaintenance.jsx';
import AdminSubscribers from '../components/AdminSubscribers.jsx';
import AdminReleases from '../components/AdminReleases.jsx';
import { useToast } from '../lib/context.jsx';
import { useDropletTabs } from '../lib/motion.js';
import { cx, errorText, formatDateTime } from '../lib/utils.js';
import { Avatar, Button, CopyButton, MenuItem, PopMenu, Segmented, Spinner } from '../components/ui.jsx';
import { Icon } from '../components/Icon.jsx';

const TABS = [
  { key: 'overview', label: 'Overview', icon: 'LayoutDashboard' },
  { key: 'system', label: 'System', icon: 'Gauge' },
  { key: 'users', label: 'Users', icon: 'Users' },
  { key: 'workflows', label: 'Workflows', icon: 'Workflow' },
  { key: 'feedback', label: 'Feedback', icon: 'MessageSquare' },
  { key: 'data', label: 'Delete data', icon: 'Trash2' },
  { key: 'audit', label: 'Audit log', icon: 'ScrollText' },
  { key: 'subscribers', label: 'Subscribers', icon: 'Mail' },
  { key: 'releases', label: 'Releases', icon: 'Megaphone' },
  { key: 'security', label: 'Security', icon: 'ShieldCheck' },
];

const ROLE_LABEL = { admin: 'Admin', user: 'Member' };

function Sheet({ open, onClose, title, subtitle, children }) {
  const panelRef = useRef(null);
  const previousFocus = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    previousFocus.current = document.activeElement;
    const timer = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 0);
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose?.();
        return;
      }
      if (event.key === 'Tab' && panelRef.current) {
        const focusable = [...panelRef.current.querySelectorAll(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        )].filter((node) => node.offsetParent !== null || node === document.activeElement);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
      if (previousFocus.current && typeof previousFocus.current.focus === 'function') {
        try { previousFocus.current.focus({ preventScroll: true }); } catch { /* ignore */ }
      }
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      className="admin-sheet-backdrop"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}
    >
      <div ref={panelRef} className="admin-sheet glass" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <div className="admin-sheet-grab" aria-hidden="true" />
        <div className="admin-sheet-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="admin-sheet-close" onClick={onClose} aria-label="Close" title="Close">
            <Icon name="X" size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function DoneMark({ label = 'Done' }) {
  return (
    <span className="admin-done" role="status">
      <span className="admin-check" aria-hidden="true"><Icon name="Check" size={22} /></span>
      <span>{label}</span>
    </span>
  );
}

function formatDuration(ms) {
  const value = Number(ms) || 0;
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;
  return `${value} ms`;
}

// ---------------------------------------------------------------------------
// Data and logs: Delete logs by time period (Admin > System)
// ---------------------------------------------------------------------------

function LogsCleanupCard() {
  const { toast } = useToast();
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [periodDays, setPeriodDays] = useState(30);
  const [selectedTypes, setSelectedTypes] = useState(null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const customRange = Boolean(fromDate && toDate);
  const [saving, setSaving] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [sheetError, setSheetError] = useState('');
  const [result, setResult] = useState(null);

  const applyOverview = useCallback((next, syncSelection = false) => {
    setOverview(next);
    if (next?.settings?.types) {
      setSelectedTypes((previous) => (syncSelection || previous === null ? next.settings.types : previous));
    }
  }, []);

  const load = useCallback(async (period) => {
    setError('');
    try {
      const resultData = await api(`/admin/logs?periodDays=${encodeURIComponent(period)}`);
      applyOverview(resultData);
    } catch (failure) {
      setError(errorText(failure, 'Could not load log counts.'));
    } finally {
      setLoading(false);
    }
  }, [applyOverview]);

  useEffect(() => { load(periodDays); }, [periodDays, load]);

  const types = Array.isArray(overview?.types) ? overview.types : [];
  const activeSelection = Array.isArray(selectedTypes) ? selectedTypes : [];
  const settings = overview?.settings || {};
  const killSwitch = Boolean(settings.killSwitch);
  const weeklyAuto = Boolean(settings.weeklyAuto);
  const selectedRows = types.filter((type) => activeSelection.includes(type.key)).reduce((sum, type) => sum + Number(type.count || 0), 0);
  const cutoff = overview?.cutoff ? formatDateTime(overview.cutoff) : '';
  const lastRunAt = overview?.state?.lastRunAt || null;
  const lastResult = overview?.state?.lastResult || null;

  const toggleType = (key) => {
    setSelectedTypes((previous) => {
      const current = Array.isArray(previous) ? previous : [];
      return current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
    });
  };

  const saveSettings = async (patch, message) => {
    setSaving(true);
    setError('');
    try {
      const next = await api('/admin/logs/settings', { method: 'PATCH', body: patch });
      applyOverview(next, Boolean(patch.types) || Boolean(patch.periodDays));
      if (message) toast(message, 'success');
    } catch (failure) {
      const text = errorText(failure, 'Could not save the log deletion settings.');
      setError(text);
      toast(text, 'error');
    } finally {
      setSaving(false);
    }
  };

  const customTimes = () => ({
    from: new Date(`${fromDate}T00:00:00`).getTime(),
    to: new Date(`${toDate}T23:59:59.999`).getTime(),
  });

  const openPreview = async () => {
    setPreviewing(true);
    setError('');
    try {
      if (customRange) {
        const times = customTimes();
        const data = await api('/admin/delete/preview', { method: 'POST', body: { type: 'logs', types: activeSelection, ...times } });
        setPreview({
          totalRows: data.total,
          types: data.rows.map((row) => ({ key: row.key, label: row.label, count: row.count, description: '', present: true, tables: [] })),
          cutoff: times.to,
          note: data.note,
          dateRange: { from: times.from, to: times.to },
          custom: true,
        });
      } else {
        const data = await api('/admin/logs/preview', { method: 'POST', body: { periodDays, types: activeSelection } });
        setPreview(data);
      }
      setPreviewOpen(true);
    } catch (failure) {
      const text = errorText(failure, 'Could not preview the log deletion.');
      setError(text);
      toast(text, 'error');
    } finally {
      setPreviewing(false);
    }
  };

  const askDelete = (fromPreview) => {
    const source = fromPreview || preview;
    const count = fromPreview ? Number(source?.totalRows || 0) : selectedRows;
    setPendingDelete({
      periodDays,
      types: [...activeSelection],
      totalRows: count,
      dateRange: source?.dateRange || null,
      custom: Boolean(source?.custom),
      from: source?.custom ? source.dateRange?.from : null,
      to: source?.custom ? source.dateRange?.to : null,
    });
    setPreviewOpen(false);
    setPassword('');
    setConfirmed(false);
    setSheetError('');
    setConfirmOpen(true);
  };

  const runDelete = async () => {
    if (!pendingDelete || deleting) return;
    if (!password) { setSheetError('Enter your password to confirm.'); return; }
    if (!confirmed) { setSheetError('Tick the confirmation box to continue.'); return; }
    setDeleting(true);
    setSheetError('');
    try {
      let nextResult;
      if (pendingDelete.custom) {
        const data = await api('/admin/delete', {
          method: 'POST',
          body: { type: 'logs', from: pendingDelete.from, to: pendingDelete.to, types: pendingDelete.types, password, confirm: true },
        });
        nextResult = {
          rowsDeleted: Number(data.deleted || 0), durationMs: 0, periodDays: pendingDelete.periodDays, customRange: true,
          remaining: Number(data.remaining || 0), stoppedByBudget: Number(data.remaining || 0) > 0, rowsDeletedByType: [], dateRange: pendingDelete.dateRange,
        };
        setResult(nextResult);
      } else {
        const data = await api('/admin/logs/delete', {
          method: 'POST',
          body: { periodDays: pendingDelete.periodDays, types: pendingDelete.types, password, confirm: true },
        });
        nextResult = data.result;
        setResult(nextResult);
        applyOverview(data.overview);
      }
      setConfirmOpen(false);
      setPassword('');
      setConfirmed(false);
      toast(`Deleted ${Number(nextResult?.rowsDeleted || 0).toLocaleString()} log row(s).`, 'success');
      await load(pendingDelete.periodDays);
    } catch (failure) {
      setSheetError(errorText(failure, 'Could not delete the logs.'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <div className="ret-heading logs-heading">
        <p className="sys-eyebrow">Data and logs</p>
        <h2>Delete logs</h2>
        <p className="sys-reset">Remove old log rows by time period. Only the fixed allow-list of log types can be deleted. Users, teams, channels, workflows, alerts, feedback, the admin audit log and settings are never touched.</p>
      </div>
      <section className="ret-card glass logs-card" aria-label="Delete logs">
        <div className="ret-card-head">
          <div>
            <p className="sys-eyebrow">Delete logs</p>
            <h3>Old log rows</h3>
          </div>
          <span className="ret-badge">{activeSelection.length} of {types.length} types</span>
        </div>
        {error && <LoadError message={error} onRetry={() => load(periodDays)} />}
        <div className="logs-period">
          <span className="logs-period-label">Delete logs older than</span>
          <Segmented
            label="Log deletion period"
            value={periodDays}
            onChange={(value) => { setPeriodDays(Number(value)); setFromDate(''); setToDate(''); setResult(null); }}
            options={[
              { value: 30, label: '30 days' },
              { value: 60, label: '60 days' },
              { value: 90, label: '90 days' },
            ]}
          />
          <span className="logs-period-label">or custom range</span>
          <label className="logs-date"><span>From</span><input type="date" value={fromDate} onChange={(event) => { setFromDate(event.target.value); setResult(null); }} aria-label="Custom range start date" /></label>
          <label className="logs-date"><span>To</span><input type="date" value={toDate} onChange={(event) => { setToDate(event.target.value); setResult(null); }} aria-label="Custom range end date" /></label>
        </div>
        {loading && !overview ? (
          <div className="admin-loading" role="status"><Spinner size={17} /> Loading log counts…</div>
        ) : (
          <>
          <div className="logs-select-all">
            <label className="admin-select-all">
              <input
                type="checkbox"
                checked={types.length > 0 && activeSelection.length === types.length}
                onChange={(event) => setSelectedTypes(event.target.checked ? types.map((type) => type.key) : [])}
                disabled={deleting}
                aria-label="Select all log types on this page"
              />
              <span aria-hidden="true"><Icon name="Check" size={12} /></span>
              <em>Select all on this page</em>
            </label>
          </div>
          <div className="logs-types" role="group" aria-label="Log types">
            {types.map((type) => {
              const checked = activeSelection.includes(type.key);
              return (
                <label key={type.key} className={cx('logs-type', checked && 'is-checked', !type.present && 'is-empty')}>
                  <input type="checkbox" checked={checked} onChange={() => toggleType(type.key)} disabled={deleting} />
                  <span className="logs-type-check" aria-hidden="true"><Icon name="Check" size={13} /></span>
                  <span className="logs-type-icon" aria-hidden="true"><Icon name={type.icon || 'ScrollText'} size={16} /></span>
                  <span className="logs-type-text">
                    <strong>{type.label}</strong>
                    <small>{type.description}</small>
                  </span>
                  <span className="logs-type-count" aria-label={`${Number(type.count || 0)} rows`}>{Number(type.count || 0).toLocaleString()}</span>
                </label>
              );
            })}
          </div>
          </>
        )}
        <p className="logs-cutoff"><Icon name="Clock" size={14} /> {customRange ? <>Rows in the custom range are eligible. Rows outside it stay.</> : <>Rows older than <strong>{cutoff}</strong> are eligible. Newer rows stay.</>}</p>
        <div className="ret-actions logs-actions">
          <Button variant="secondary" icon="Search" onClick={openPreview} loading={previewing} disabled={!activeSelection.length || deleting || saving}>
            Preview
          </Button>
          <Button
            variant="danger"
            icon="Trash2"
            onClick={() => askDelete(null)}
            disabled={!activeSelection.length || selectedRows === 0 || killSwitch || deleting || saving}
          >
            Delete logs
          </Button>
        </div>
        {killSwitch && (
          <p className="ret-export-note is-warning"><Icon name="ShieldCheck" size={14} /> The kill switch is on. Manual and weekly log deletion are paused; Preview still works.</p>
        )}
        <div className="logs-toggles">
          <div className="ret-toggle-row">
            <div>
              <strong>Run automatically every week</strong>
              <span>Runs the same period and selected log types every week. If the daily write budget stops a run, it continues the next day.</span>
            </div>
            <button
              type="button"
              className={cx('admin-toggle ret-toggle', weeklyAuto && !killSwitch && 'is-on')}
              role="switch"
              aria-checked={weeklyAuto && !killSwitch}
              aria-label="Run log deletion automatically every week"
              disabled={saving || killSwitch}
              onClick={() => saveSettings({ weeklyAuto: !weeklyAuto, periodDays, types: activeSelection }, weeklyAuto ? 'Weekly log deletion off' : 'Weekly log deletion on')}
            >
              <span className="admin-toggle-knob" aria-hidden="true" />
            </button>
          </div>
          <div className="ret-toggle-row">
            <div>
              <strong>Kill switch</strong>
              <span>Immediately stops manual and automatic log deletion. Logs and all protected data stay untouched.</span>
            </div>
            <button
              type="button"
              className={cx('admin-toggle ret-toggle ret-toggle-danger', killSwitch && 'is-on')}
              role="switch"
              aria-checked={killSwitch}
              aria-label="Delete logs kill switch"
              disabled={saving}
              onClick={() => saveSettings({ killSwitch: !killSwitch }, killSwitch ? 'Delete logs kill switch off' : 'Delete logs kill switch on')}
            >
              <span className="admin-toggle-knob" aria-hidden="true" />
            </button>
          </div>
        </div>
        <p className="logs-last-run"><Icon name="History" size={14} /> Last run: <strong>{lastRunAt ? formatDateTime(lastRunAt) : 'Never'}</strong>{lastResult ? ` · ${Number(lastResult.rowsDeleted || 0).toLocaleString()} row(s) deleted for ${lastResult.periodDays}-day period` : ''}</p>
        {result && (
          <div className={cx('ret-run-result logs-result', result.stoppedByBudget && 'is-skipped')} role="status">
            <span className="logs-result-check" aria-hidden="true"><Icon name="Check" size={16} /></span>
            <div>
              <strong>Deleted {Number(result.rowsDeleted || 0).toLocaleString()} log row(s) in {formatDuration(result.durationMs)}</strong>
              <span>
                Range: {result.customRange ? 'custom date range' : `older than ${result.periodDays} days`}. {result.stoppedByBudget
                  ? `Stopped at the daily write budget. ${Number(result.remaining || 0).toLocaleString()} row(s) are left and continue on the next run or after the UTC reset.`
                  : `Remaining eligible rows: ${Number(result.remaining || 0).toLocaleString()}.`}
              </span>
              {(result.rowsDeletedByType || []).filter((item) => item.rowsDeleted > 0).map((item) => (
                <small key={item.key}>{item.label}: {Number(item.rowsDeleted || 0).toLocaleString()} deleted</small>
              ))}
            </div>
          </div>
        )}
        <p className="logs-last-run"><Icon name="Lock" size={14} /> Never deleted: users, teams, channels, workflows, alerts, feedback, admin audit entries and settings.</p>
      </section>

      <Sheet
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title="Delete logs preview"
        subtitle="No rows are deleted by this preview."
      >
        {preview && (
          <div className="ret-sheet">
            <div className="ret-preview-stats logs-preview-stats">
              <div><strong>{Number(preview.totalRows || 0).toLocaleString()}</strong><span>rows would be deleted</span></div>
              <div><strong>{preview.dateRange ? `${formatDateTime(preview.dateRange.from)} – ${formatDateTime(preview.dateRange.to)}` : 'No rows'}</strong><span>date range of rows</span></div>
              <div><strong>{formatDateTime(preview.cutoff)}</strong><span>older-than cutoff</span></div>
            </div>
            <p className="ret-sheet-note"><Icon name="ShieldCheck" size={15} /> {preview.note}</p>
            <div className="ret-preview-list" role="table" aria-label="Rows per log type">
              {(preview.types || []).map((type) => (
                <div className={cx('ret-preview-row', type.count === 0 && 'is-empty')} role="row" key={type.key}>
                  <span role="cell"><strong>{type.label}</strong><small>{type.tables?.filter((t) => !t.present).map((t) => `${t.table} not present`).join(' · ') || type.description}</small></span>
                  <span role="cell" className="ret-preview-count">{Number(type.count || 0).toLocaleString()}</span>
                </div>
              ))}
            </div>
            <p className="ret-sheet-note"><Icon name="Lock" size={15} /> Users, teams, channels, workflows, alerts, feedback, admin audit entries and settings are never deleted.</p>
            <div className="ret-actions ret-sheet-actions">
              <Button variant="danger" icon="Trash2" disabled={killSwitch || preview.totalRows === 0} onClick={() => askDelete(preview)}>
                Delete {Number(preview.totalRows || 0).toLocaleString()} row(s)
              </Button>
              <Button variant="secondary" onClick={() => setPreviewOpen(false)}>Close</Button>
            </div>
          </div>
        )}
      </Sheet>

      <Sheet
        open={confirmOpen}
        onClose={deleting ? undefined : () => setConfirmOpen(false)}
        title="Delete logs"
        subtitle={pendingDelete ? `Older than ${pendingDelete.periodDays} days · ${Number(pendingDelete.totalRows || 0).toLocaleString()} row(s)` : ''}
      >
        {pendingDelete && (
          <div className="admin-sheet-body">
            <div className="admin-delete-warning" role="note">
              <Icon name="AlertTriangle" size="sm" />
              <div>
                <strong>This is permanent</strong>
                <span>
                  {Number(pendingDelete.totalRows || 0).toLocaleString()} log row(s) older than {pendingDelete.periodDays} days will be deleted in small batches within a transaction.
                  {pendingDelete.dateRange ? ` Date range: ${formatDateTime(pendingDelete.dateRange.from)} – ${formatDateTime(pendingDelete.dateRange.to)}.` : ''}
                </span>
              </div>
            </div>
            <p className="admin-sheet-copy">Selected types: {(pendingDelete.types || []).map((key) => types.find((type) => type.key === key)?.label || key).join(', ')}. Users, teams, channels, workflows, alerts, feedback, admin audit entries and settings are never deleted.</p>
            <label className="admin-field">
              <span>Your password</span>
              <input
                type="password"
                value={password}
                onChange={(event) => { setPassword(event.target.value); if (sheetError) setSheetError(''); }}
                autoComplete="current-password"
                placeholder="Enter your password to confirm"
                disabled={deleting}
                maxLength={200}
              />
            </label>
            <label className="logs-confirm-check">
              <input type="checkbox" checked={confirmed} onChange={(event) => { setConfirmed(event.target.checked); if (sheetError) setSheetError(''); }} disabled={deleting} />
              <span className="logs-type-check" aria-hidden="true"><Icon name="Check" size={13} /></span>
              <span>I understand this permanently deletes these log rows.</span>
            </label>
            {sheetError && <div className="admin-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{sheetError}</span></div>}
            <div className="admin-sheet-actions">
              <Button variant="secondary" onClick={() => setConfirmOpen(false)} disabled={deleting}>Cancel</Button>
              <Button variant="danger" icon="Trash2" loading={deleting} disabled={!password || !confirmed} onClick={runDelete}>Delete logs</Button>
            </div>
          </div>
        )}
      </Sheet>
    </>
  );
}

function EmptyRow({ colSpan, children }) {
  return (
    <tr className="admin-empty-row">
      <td colSpan={colSpan}>{children}</td>
    </tr>
  );
}

function LoadError({ message, onRetry }) {
  return (
    <div className="admin-error" role="alert">
      <Icon name="AlertTriangle" size="sm" />
      <span>{message}</span>
      {onRetry && <Button variant="secondary" size="sm" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

function OverviewPanel() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api('/admin/overview'));
    } catch (failure) {
      setError(errorText(failure, 'Could not load the overview.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loading && !data) {
    return <div className="admin-loading" role="status"><Spinner size={18} /> Loading overview…</div>;
  }
  if (error && !data) return <LoadError message={error} onRetry={load} />;

  const cards = [
    { key: 'users', label: 'Users', value: data.users, hint: `${data.admins} admin${data.admins === 1 ? '' : 's'} · ${data.disabledUsers} disabled` },
    { key: 'teams', label: 'Teams', value: data.teams, hint: 'Across all accounts' },
    { key: 'channels', label: 'Channels', value: data.channels, hint: 'Public and private' },
    { key: 'workflows', label: 'Workflows', value: data.workflows, hint: 'Incoming webhooks' },
    { key: 'alertsToday', label: 'Alerts today', value: data.alertsToday, hint: 'Since 00:00 UTC' },
    { key: 'webhookFailures', label: 'Webhook failures', value: data.webhookFailures, hint: 'Rejected or failed runs' },
  ];

  return (
    <div className="admin-overview">
      <div className="admin-overview-head">
        <p className="admin-note"><Icon name="ShieldCheck" size={15} /> Overview counts only. It shows no private message or alert content.</p>
        <Button variant="secondary" size="sm" icon='RefreshCw' onClick={load} loading={loading}>Refresh</Button>
      </div>
      {error && <LoadError message={error} onRetry={load} />}
      <div className="admin-stat-grid">
        {cards.map((card) => (
          <section key={card.key} className="admin-stat glass liquid-tilt" aria-label={card.label}>
            <span className="admin-stat-label">{card.label}</span>
            <strong className="admin-stat-value">{Number(card.value || 0).toLocaleString()}</strong>
            <span className="admin-stat-hint">{card.hint}</span>
          </section>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// System usage meter
// ---------------------------------------------------------------------------

function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${Math.round(value)} B`;
}

function RetentionRing({ percent, label, main, sub, tone = 'blue' }) {
  const clamped = Math.min(100, Math.max(0, Number(percent) || 0));
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamped / 100);
  return (
    <div className={cx('ret-ring-wrap', `tone-${tone}`)}>
      <svg className="ret-ring" viewBox="0 0 108 108" role="img" aria-label={`${label}: ${Number.isFinite(Number(percent)) ? `${clamped.toFixed(1)}%` : 'not available'}`}>
        <circle className="ret-ring-track" cx="54" cy="54" r={radius} />
        <circle className="ret-ring-fill" cx="54" cy="54" r={radius} strokeDasharray={circumference} strokeDashoffset={offset} />
      </svg>
      <div className="ret-ring-center">
        <strong>{main}</strong>
        <span>{sub}</span>
      </div>
    </div>
  );
}

function SystemPanel() {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState(null);
  const [pop, setPop] = useState('');
  const popTimer = useRef(null);

  const showPop = useCallback((message) => {
    setPop(message);
    if (popTimer.current) clearTimeout(popTimer.current);
    popTimer.current = setTimeout(() => setPop(''), 2600);
  }, []);
  useEffect(() => () => { if (popTimer.current) clearTimeout(popTimer.current); }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const system = await api('/admin/system');
      setData(system);
      setDraft(system.cleanup?.settings || {});
    } catch (failure) {
      setError(errorText(failure, 'Could not load the write budget.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const applyOverview = (overview) => {
    setData((prev) => ({ ...(prev || {}), cleanup: overview }));
    setDraft(overview?.settings || {});
  };

  const saveSettings = async (patch, successMessage) => {
    setSaving(true);
    setError('');
    try {
      const nextSettings = { ...draft, ...patch };
      const result = await api('/admin/cleanup/settings', { method: 'PATCH', body: { settings: nextSettings } });
      applyOverview(result.overview);
      showPop(successMessage || 'Retention saved');
      toast(successMessage || 'Retention settings saved.', 'success');
    } catch (failure) {
      const message = errorText(failure, 'Could not save retention settings.');
      setError(message);
      toast(message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const openPreview = async () => {
    setPreviewing(true);
    setRunResult(null);
    setError('');
    try {
      const result = await api('/admin/cleanup/preview', { method: 'POST', body: {} });
      setPreview(result);
      setSheetOpen(true);
    } catch (failure) {
      const message = errorText(failure, 'Could not run the dry-run preview.');
      setError(message);
      toast(message, 'error');
    } finally {
      setPreviewing(false);
    }
  };

  const runNow = async () => {
    setRunning(true);
    setError('');
    try {
      const result = await api('/admin/cleanup/run', { method: 'POST', body: {} });
      setRunResult(result.result);
      applyOverview(result.overview);
      if (result.result?.ran) {
        const msg = `Cleanup deleted ${Number(result.result.totalDeleted || 0).toLocaleString()} row(s).`;
        showPop('Cleanup complete');
        toast(msg, 'success');
      } else {
        toast(result.result?.reason || 'Cleanup did not run.', 'info');
      }
    } catch (failure) {
      const message = errorText(failure, 'Could not run cleanup.');
      setError(message);
      toast(message, 'error');
    } finally {
      setRunning(false);
    }
  };

  if (loading && !data) {
    return <div className="admin-loading" role="status"><Spinner size={18} /> Loading system usage…</div>;
  }
  if (error && !data) return <LoadError message={error} onRetry={load} />;

  const percent = Math.min(100, Math.max(0, Number(data.percent) || 0));
  const radius = 46;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - percent / 100);
  const mode = data.mode || 'normal';
  const modeLabel = mode === 'paused' ? 'Paused' : mode === 'low' ? 'Low-write mode' : mode === 'warning' ? 'Warning' : 'Normal';
  const warningText = mode === 'paused'
    ? 'The daily write budget is full. Webhooks return 503 with Retry-After and alert delivery resumes after the UTC reset.'
    : mode === 'low'
      ? 'Low-write mode is on. Run-history detail, routine audit sampling and retry scans are paused; sign-in, alerts and webhooks keep working.'
      : 'Writes are above 70% of the daily allowance. Non-essential writes pause automatically at 90%.';
  const topWriters = Array.isArray(data.topWriters) ? data.topWriters : [];
  const maxWriter = Math.max(1, ...topWriters.map((item) => Number(item.rows) || 0));
  const cleanup = data.cleanup || {};
  const settings = cleanup.settings || draft;
  const meta = cleanup.settingsMeta || {};
  const defs = meta.defs || {};
  const storage = cleanup.storage || {};
  const cleanupBudget = cleanup.cleanupBudget || {};
  const recentRuns = Array.isArray(cleanup.recentRuns) ? cleanup.recentRuns : [];
  const exportsList = Array.isArray(cleanup.exports) ? cleanup.exports : [];
  const storageAvailable = Boolean(storage.available && storage.usedBytes != null);
  const storagePercent = storageAvailable ? Math.min(100, Math.max(0, Number(storage.percent) || 0)) : null;
  const budgetPercent = Math.min(100, Math.max(0, Number(cleanupBudget.percentUsed) || 0));
  const behind = cleanup.lastState?.lastStatus === 'behind' || runResult?.behind;
  const disabled = settings.enabled === false;
  const freebuff = data.freebuff || {};
  const freebuffMeters = Array.isArray(freebuff.meters) ? freebuff.meters : [];
  const meterValue = (item) => {
    if (!item.measured) return 'Not measured';
    if (item.unit === 'bytes') return `${formatBytes(item.used)} of ${formatBytes(item.limit)}`;
    if (item.unit === 'seconds') return `${Number(item.used || 0).toFixed(1)}s of ${Number(item.limit || 0).toFixed(0)}s`;
    return `${Number(item.used || 0).toLocaleString()} of ${Number(item.limit || 0).toLocaleString()}`;
  };
  const meterStatus = (status) => status === 'paused' ? 'Paused' : status === 'low' ? 'Low-usage mode' : status === 'warning' ? 'Warning' : status === 'unavailable' ? 'Not measured' : 'Normal';

  return (
    <div className="admin-overview admin-system">
      <div className="admin-overview-head">
        <p className="admin-note"><Icon name="Gauge" size={15} /> Rows written today, the daily allowance and the tables that wrote them. This view is read-only.</p>
        <Button variant="secondary" size="sm" icon='RefreshCw' onClick={load} loading={loading}>Refresh</Button>
      </div>
      {error && <LoadError message={error} onRetry={load} />}
      <section className={cx('sys-meter glass', data.warning && 'is-warning', mode === 'low' && 'is-low', mode === 'paused' && 'is-paused')} aria-label="Database write budget">
        <div className="sys-ring-wrap">
          <svg className="sys-ring" viewBox="0 0 120 120" role="img" aria-label={`${percent}% of the daily database write budget used`}>
            <circle className="sys-ring-track" cx="60" cy="60" r={radius} />
            <circle
              className="sys-ring-fill"
              cx="60"
              cy="60"
              r={radius}
              strokeDasharray={circumference}
              strokeDashoffset={offset}
           />
          </svg>
          <div className="sys-ring-center">
            <strong>{Number(data.rowsWritten || 0).toLocaleString()}</strong>
            <span>of {Number(data.limit || 0).toLocaleString()}</span>
            <em>{modeLabel}</em>
          </div>
        </div>
        <div className="sys-meter-body">
          <p className="sys-eyebrow">Database write budget · {percent.toFixed(1)}%</p>
          <h2>Rows written today</h2>
          <p className="sys-reset">Resets {formatDateTime(new Date(data.resetsAt).getTime())} (00:00 UTC). Counter updates at most every 5 minutes.</p>
          {data.warning && (
            <div className={cx('sys-warning', mode === 'paused' && 'is-paused')} role="status">
              <Icon name="AlertTriangle" size="sm" />
              <div>
                <strong>{mode === 'paused' ? 'Daily write budget reached' : mode === 'low' ? 'Low-write mode is active' : 'Write budget warning'}</strong>
                <span>{warningText}</span>
              </div>
            </div>
          )}
          <div className="sys-writers">
            <h3>Top writers</h3>
            {topWriters.length === 0 ? (
              <p className="sys-empty">No database writes counted today yet.</p>
            ) : (
              <ol>
                {topWriters.map((item) => (
                  <li key={item.name}>
                    <span className="sys-writer-name">{item.name}</span>
                    <span className="sys-writer-bar" aria-hidden="true"><i style={{ width: `${Math.max(4, Math.round(((Number(item.rows) || 0) / maxWriter) * 100))}%` }} /></span>
                    <span className="sys-writer-rows">{Number(item.rows || 0).toLocaleString()}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </section>

      <section className={cx('sys-freebuff glass', freebuff.warning && 'is-warning', freebuff.lowUsage && 'is-low', freebuff.paused && 'is-paused')} aria-label="Freebuff hosting allowance usage">
        <div className="sys-freebuff-head">
          <div>
            <p className="sys-eyebrow">Freebuff hosting allowances</p>
            <h2>Today and this month</h2>
            <p className="sys-reset">Warning at 70% and low-usage mode at 90%. Alerts, sign-in and webhooks keep working; non-essential work pauses. While paused, webhooks return 503 with Retry-After so the sender retries after the reset.</p>
          </div>
          <span className={cx('ret-badge', freebuff.lowUsage && 'is-warn')}>{meterStatus(freebuff.mode || 'normal')}</span>
        </div>
        {freebuff.warning && (
          <div className={cx('sys-warning', freebuff.lowUsage && 'is-paused')} role="status">
            <Icon name="AlertTriangle" size="sm" />
            <div>
              <strong>{freebuff.paused ? 'Hosting allowance paused' : freebuff.lowUsage ? 'Low-usage mode is active' : 'Hosting usage warning'}</strong>
              <span>{freebuff.paused ? 'Non-essential work is paused until the next UTC reset. Alerts, sign-in and webhooks keep working; webhooks return 503 with Retry-After when the write budget is full.' : 'Usage is above 70% of a daily allowance. Non-essential work will pause at 90%; alerts, sign-in and webhooks stay available.'}</span>
            </div>
          </div>
        )}
        <div className="usage-grid">
          {freebuffMeters.map((item) => {
            const pct = item.percent == null ? null : Math.min(100, Math.max(0, item.percent));
            return (
              <div className={cx('usage-meter', item.status === 'warning' && 'is-warning', (item.status === 'low' || item.status === 'paused') && 'is-low')} key={item.key}>
                <div className="usage-meter-top">
                  <strong>{item.label}</strong>
                  <span>{pct == null ? '—' : `${item.percent.toFixed(1)}%`}</span>
                </div>
                <div className="usage-bar" aria-hidden="true"><i style={{ width: `${pct == null ? 0 : Math.max(2, pct)}%` }} /></div>
                <div className="usage-meter-bottom">
                  <span>{meterValue(item)}</span>
                  <em>{meterStatus(item.status)}</em>
                </div>
                {item.note && <small>{item.note}</small>}
              </div>
            );
          })}
        </div>
        <p className="sys-reset">{freebuff.note || 'Counts may lag the Freebuff dashboard. Daily counters reset at 00:00 UTC.'}</p>
      </section>

      <div className="ret-heading">
        <p className="sys-eyebrow">Data retention</p>
        <h2>Safe automatic cleanup</h2>
        <p className="sys-reset">Deletes only old rows on the hardcoded cleanable list. Protected accounts, teams, channels, workflows, secrets, feedback, new-account records and admin/role audit entries are never deleted.</p>
      </div>
      {behind && (
        <div className="ret-alert" role="status">
          <Icon name="AlertTriangle" size="sm" />
          <div>
            <strong>Cleanup cannot keep up yet</strong>
            <span>{runResult?.stoppedReason || 'Storage is still above target. Cleanup stops at its daily write budget and continues on the next UTC day.'}</span>
          </div>
        </div>
      )}

      <div className="ret-grid">
        <section className={cx('ret-card glass', disabled && 'is-off')} aria-label="Cleanup usage">
          <div className="ret-card-head">
            <div>
              <p className="sys-eyebrow">Usage</p>
              <h3>Storage and cleanup write budget</h3>
            </div>
            <button
              type="button"
              className={cx('admin-toggle ret-toggle', settings.enabled !== false && 'is-on')}
              role="switch"
              aria-checked={settings.enabled !== false}
              aria-label="Automatic cleanup kill switch"
              disabled={saving}
              onClick={() => saveSettings({ enabled: settings.enabled === false }, settings.enabled === false ? 'Cleanup turned on' : 'Cleanup turned off')}
            >
              <span className="admin-toggle-knob" aria-hidden="true" />
            </button>
          </div>
          <p className="ret-switch-label">Automatic cleanup is <strong>{disabled ? 'off' : 'on'}</strong>. {disabled ? 'The kill switch is active; no rows will be deleted.' : 'The kill switch turns the daily job off immediately.'}</p>
          <div className="ret-rings">
            <div className="ret-ring-item">
              <RetentionRing
                percent={storagePercent ?? 0}
                label="Database storage used"
                main={storageAvailable ? `${storagePercent.toFixed(0)}%` : '—'}
                sub={storageAvailable ? `${formatBytes(storage.usedBytes)} / ${formatBytes(storage.limitBytes)}` : 'not available'}
                tone={storageAvailable && storagePercent >= 80 ? 'amber' : 'blue'}
             />
              <div>
                <strong>Database storage</strong>
                <span>{storageAvailable ? `Limit ${formatBytes(storage.limitBytes)} total. At 80% cleanup removes the oldest cleanable rows until below 70%.` : 'This runtime does not report storage size. Cleanup still follows retention periods and its write budget.'}</span>
              </div>
            </div>
            <div className="ret-ring-item">
              <RetentionRing
                percent={budgetPercent}
                label="Cleanup write budget used"
                main={`${Number(cleanupBudget.usedToday || 0).toLocaleString()}`}
                sub={`of ${Number(cleanupBudget.limit || 0).toLocaleString()} (${cleanupBudget.percentOfDailyLimit ?? 5}% cap)`}
                tone={budgetPercent >= 100 ? 'red' : budgetPercent >= 80 ? 'amber' : 'green'}
             />
              <div>
                <strong>Cleanup write budget</strong>
                <span>Cleanup stops when this budget is reached (5% of the daily write limit) and continues the next UTC day. It counts deletes and their index writes.</span>
              </div>
            </div>
          </div>
          {pop && (
            <div className="ret-success" role="status">
              <span className="ret-check"><Icon name="Check" size={15} /></span>
              {pop}
            </div>
          )}
          <div className="ret-actions">
            <Button variant="secondary" size="sm" icon='Eye' onClick={openPreview} loading={previewing} disabled={running}>Dry-run preview</Button>
            <Button variant="primary" size="sm" icon='Play' onClick={runNow} loading={running} disabled={disabled || previewing}>Run cleanup now</Button>
            <a className="ret-link-btn" href="/api/admin/cleanup/export" download>
              <Icon name="Download" size={14} /> Deleted-alert export
            </a>
          </div>
          <p className={cx('ret-export-note', !cleanup.canStoreExports && 'is-warning')}>
            {cleanup.canStoreExports
              ? `Deleted-alert summaries are exported as compact JSON before bulk deletion and kept for ${settings.exportDays ?? 7} days.`
              : 'Storage is nearly full: deleted alerts cannot be exported. Alert deletion is permanent.'}
          </p>
        </section>

        <section className="ret-card glass" aria-label="Retention periods">
          <div className="ret-card-head">
            <div>
              <p className="sys-eyebrow">Retention periods</p>
              <h3>What cleanup may remove</h3>
            </div>
            <span className="ret-badge">{(meta.rules || cleanup.rules || []).length} rules</span>
          </div>
          <form className="ret-form" onSubmit={(event) => { event.preventDefault(); saveSettings({}, 'Retention saved'); }}>
            <div className="ret-fields">
              {Object.entries(defs).map(([key, def]) => (
                <label key={key} className="ret-field">
                  <span>{def.label}</span>
                  <span className="ret-input-wrap">
                    <input
                      type="number"
                      min={def.min}
                      max={def.max}
                      step={def.step || 1}
                      value={draft[key] ?? def.default}
                      onChange={(event) => setDraft((prev) => ({ ...prev, [key]: event.target.value }))}
                      disabled={saving}
                      aria-label={`${def.label} (${def.unit})`}
                   />
                    <em>{def.unit}</em>
                  </span>
                  <small>Min {def.min}, max {def.max}. Zero is not allowed.</small>
                </label>
              ))}
            </div>
            <div className="ret-toggle-row">
              <div>
                <strong>Allow deleting alerts newer than 24 hours</strong>
                <span>Off by default. When on, alerts follow the alert retention period directly, even below 24 hours; the newest 200 per channel and new-account alerts still stay protected.</span>
              </div>
              <button
                type="button"
                className={cx('admin-toggle ret-toggle', settings.allowRecentAlerts && 'is-on')}
                role="switch"
                aria-checked={Boolean(settings.allowRecentAlerts)}
                aria-label="Allow deleting alerts newer than 24 hours"
                disabled={saving}
                onClick={() => saveSettings({ allowRecentAlerts: !settings.allowRecentAlerts }, settings.allowRecentAlerts ? '24-hour alert protection on' : 'Recent alert deletion allowed')}
              >
                <span className="admin-toggle-knob" aria-hidden="true" />
              </button>
            </div>
            <div className="ret-actions">
              <Button type="submit" variant="primary" size="sm" icon='Check' loading={saving}>Save retention</Button>
              <span className="ret-hardcoded"><Icon name="Lock" size={13} /> The cleanable table list is hardcoded and cannot be edited here.</span>
            </div>
          </form>
          <div className="ret-protected">
            <h4><Icon name="ShieldCheck" size={15} /> Never deleted</h4>
            <p>Accounts, users, teams, channels, memberships, roles, workflows, webhook signatures, settings, secrets, feedback, new-account records, and the audit log of admin actions and role changes. New tables are protected by default; only tables on the explicit cleanable list are touched.</p>
          </div>
        </section>
      </div>

      <LogsCleanupCard />

      <section className="ret-card glass ret-log-card" aria-label="Cleanup log">
        <div className="ret-card-head">
          <div>
            <p className="sys-eyebrow">Cleanup log</p>
            <h3>Recent runs</h3>
          </div>
          <span className="ret-badge">{recentRuns.length} recent entries</span>
        </div>
        {recentRuns.length === 0 ? (
          <p className="sys-empty">No cleanup run has been logged yet. Use Dry-run preview to see what would be removed.</p>
        ) : (
          <div className="ret-log-list" role="table" aria-label="Recent cleanup runs">
            <div className="ret-log-row ret-log-head" role="row">
              <span role="columnheader">Time</span>
              <span role="columnheader">Rule</span>
              <span role="columnheader">Rows</span>
              <span role="columnheader">Reason</span>
              <span role="columnheader">Status</span>
            </div>
            {recentRuns.slice(0, 10).map((run) => (
              <div className="ret-log-row" role="row" key={run.id}>
                <span role="cell">{formatDateTime(run.ranAt)}</span>
                <span role="cell" className="ret-log-rule">{run.rule}</span>
                <span role="cell" className="ret-log-rows">{Number(run.rowsDeleted || 0).toLocaleString()}</span>
                <span role="cell" className="ret-log-reason" title={run.reason}>{run.reason || '—'}</span>
                <span role="cell"><em className={cx('ret-status', run.status === 'behind' || run.status === 'error' ? 'is-warn' : 'is-ok')}>{run.status || 'ok'}</em></span>
              </div>
            ))}
          </div>
        )}
        {exportsList.length > 0 && (
          <p className="ret-export-note">Latest deleted-alert export: {exportsList[0].rows} summaries, {formatBytes(exportsList[0].bytes)} (kept {settings.exportDays ?? 7} days).</p>
        )}
      </section>

      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Cleanup dry-run preview"
        subtitle="No rows are deleted by this preview. Counts use the current retention settings."
      >
        {preview && (
          <div className="ret-sheet">
            {preview.permanentWarning ? (
              <div className="ret-alert" role="status">
                <Icon name="AlertTriangle" size="sm" />
                <div><strong>Alert deletion is permanent</strong><span>Storage is nearly full, so a compact export cannot be kept. Deleted alerts cannot be restored.</span></div>
              </div>
            ) : (
              <p className="ret-sheet-note"><Icon name="ShieldCheck" size={15} /> {preview.permanentNote}</p>
            )}
            <div className="ret-preview-stats">
              <div><strong>{Number(preview.totalRows || 0).toLocaleString()}</strong><span>eligible rows</span></div>
              <div><strong>{Number(preview.cleanupBudget?.remainingToday || 0).toLocaleString()}</strong><span>cleanup writes left today</span></div>
              <div><strong>{Number(preview.estimatedWrites || 0).toLocaleString()}</strong><span>estimated write cost</span></div>
            </div>
            <p className="ret-sheet-note"><Icon name="ShieldCheck" size={15} /> {preview.recentAlertNote} Newest {preview.keepNewestAlertsPerChannel} alerts per channel stay. Cleanup runs in batches of at most 200, stops at its write budget, and continues the next day.</p>
            <div className="ret-preview-list" role="table" aria-label="Dry-run cleanup rules">
              {(preview.rules || []).map((rule) => (
                <div className={cx('ret-preview-row', rule.rows === 0 && 'is-empty')} role="row" key={rule.rule}>
                  <span role="cell"><strong>{rule.label}</strong><small>{rule.reason}{!rule.present ? ' · table not present' : ''}</small></span>
                  <span role="cell" className="ret-preview-count">{Number(rule.rows || 0).toLocaleString()}</span>
                </div>
              ))}
            </div>
            {runResult && (
              <div className={cx('ret-run-result', !runResult.ran && 'is-skipped')} role="status">
                <strong>{runResult.ran ? `Cleanup finished: ${Number(runResult.totalDeleted || 0).toLocaleString()} row(s) deleted` : 'Cleanup did not run'}</strong>
                <span>{runResult.ran ? `${runResult.reason}; ${runResult.writesUsed}/${runResult.cleanupBudget} cleanup writes used${runResult.stoppedReason ? `; ${runResult.stoppedReason}` : ''}.` : (runResult.reason || '')}</span>
                {runResult.ran && (runResult.rules || []).filter((rule) => rule.rowsDeleted > 0).map((rule) => (
                  <small key={rule.rule}>{rule.label}: {Number(rule.rowsDeleted || 0).toLocaleString()} deleted</small>
                ))}
              </div>
            )}
            <div className="ret-actions ret-sheet-actions">
              <Button variant="primary" size="sm" icon='Play' onClick={runNow} loading={running} disabled={disabled}>{disabled ? 'Cleanup is off' : 'Run cleanup now'}</Button>
              <Button variant="secondary" size="sm" onClick={() => setSheetOpen(false)}>Close</Button>
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

function UsersPanel() {
  const { refreshBoot, user: me } = useApp();
  const { toast } = useToast();
  const [q, setQ] = useState('');
  const [data, setData] = useState({ users: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sheet, setSheet] = useState(null);
  const [roleChoice, setRoleChoice] = useState('user');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [sheetError, setSheetError] = useState('');
  const [done, setDone] = useState(false);
  const [resetUrl, setResetUrl] = useState('');
  const [rowMenu, setRowMenu] = useState(null);
  const [rowMenuAnchor, setRowMenuAnchor] = useState(null);
  const [deleteEmail, setDeleteEmail] = useState('');
  const [meltId, setMeltId] = useState('');
  const [selected, setSelected] = useState([]);
  const [deleteDialog, setDeleteDialog] = useState(null);

  const load = useCallback(async (search) => {
    setError('');
    try {
      const result = await api(`/admin/users?limit=100&q=${encodeURIComponent(search)}`);
      setData(result);
      setSelected([]);
    } catch (failure) {
      setError(errorText(failure, 'Could not load users.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { load(q.trim()); }, 220);
    return () => clearTimeout(timer);
  }, [q, load]);

  const openSheet = (kind, target) => {
    setSheet({ kind, target });
    setRoleChoice(target.role === 'admin' ? 'admin' : 'user');
    setPassword('');
    setDeleteEmail('');
    setSheetError('');
    setDone(false);
    setResetUrl('');
  };

  const closeSheet = () => {
    if (busy) return;
    setSheet(null);
    setDone(false);
    setDeleteEmail('');
  };

  const submit = async () => {
    if (!sheet) return;
    if (!password) {
      setSheetError('Enter your password to confirm this change.');
      return;
    }
    setBusy(true);
    setSheetError('');
    try {
      const { kind, target } = sheet;
      if (kind === 'delete') {
        if (deleteEmail.trim().toLowerCase() !== String(target.email).trim().toLowerCase()) {
          setSheetError('Type the user\'s email exactly to confirm deletion.');
          setBusy(false);
          return;
        }
        await api(`/admin/users/${target.id}`, { method: 'DELETE', body: { confirmEmail: deleteEmail.trim(), password } });
        setDone(true);
        setMeltId(target.id);
        toast(`${target.name} was deleted.`, 'success');
        // Let the row melt away, then remove it from the table and close the sheet.
        setTimeout(() => {
          setData((previous) => ({
            ...previous,
            users: previous.users.filter((item) => item.id !== target.id),
            total: Math.max(0, Number(previous.total || 0) - 1),
          }));
        }, 560);
        setTimeout(() => {
          setSheet(null);
          setDone(false);
          setMeltId('');
          load(q.trim());
        }, 1250);
        return;
      }
      if (kind === 'reset-link') {
        const result = await api(`/admin/users/${target.id}/reset-link`, { method: 'POST', body: { password } });
        setResetUrl(result.url);
        setDone(true);
        toast('One-time reset link created. It expires in 30 minutes and works once.', 'success');
        return;
      }
      if (kind === 'role') {
        await api(`/admin/users/${target.id}`, { method: 'PATCH', body: { action: 'role', role: roleChoice, password } });
      } else {
        await api(`/admin/users/${target.id}`, { method: 'PATCH', body: { action: kind, password } });
      }
      setDone(true);
      const messages = {
        role: `${target.name} is now ${ROLE_LABEL[roleChoice]}. Their next sign-in uses the new role.`,
        disable: `${target.name} is disabled and signed out.`,
        enable: `${target.name} is enabled again.`,
        signout: `${target.name} was signed out on all browsers.`,
      };
      toast(messages[kind], 'success');
      await load(q.trim());
      if (target.id === me?.id && kind === 'signout') refreshBoot().catch(() => {});
      setTimeout(() => { setSheet(null); setDone(false); }, 950);
    } catch (failure) {
      setSheetError(errorText(failure, 'That change could not be saved.'));
    } finally {
      setBusy(false);
    }
  };

  const sheetTitles = {
    role: ['Change role', sheet?.target ? `${sheet.target.name} · ${sheet.target.email}` : ''],
    disable: ['Disable account', sheet?.target ? `Disable ${sheet.target.name}?` : ''],
    enable: ['Enable account', sheet?.target ? `Enable ${sheet.target.name}?` : ''],
    signout: ['Force sign-out', sheet?.target ? `Sign out ${sheet.target.name} everywhere?` : ''],
    'reset-link': ['Create reset link', sheet?.target ? `${sheet.target.name} · ${sheet.target.email}` : ''],
    delete: ['Delete user', sheet?.target ? `${sheet.target.name} · ${sheet.target.email}` : ''],
  };
  const sheetLabels = { role: 'Save role', disable: 'Disable account', enable: 'Enable account', signout: 'Force sign-out', 'reset-link': 'Create reset link', delete: 'Delete user' };
  const sheetDescriptions = {
    disable: 'The account cannot sign in, and all active sessions end. Teams and data stay in place.',
    enable: 'The account can sign in again.',
    signout: 'All active sessions for this account end now.',
    role: 'Role changes need your password. The user must sign in again to get the new role.',
    'reset-link': 'Create a one-time password reset link. It expires in 30 minutes, works once, and signs out every session when used. This is the fallback when email is not configured.',
    delete: 'This permanently deletes the account and cannot be undone.',
  };
  const deleteEmailOk = Boolean(sheet?.target) && deleteEmail.trim().toLowerCase() === String(sheet.target.email).trim().toLowerCase();

  return (
    <div className="admin-panel-inner">
      <div className="admin-toolbar">
        <label className="admin-search">
          <Icon name="Search" size={16} />
          <input
            type="search"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Search by name or email"
            aria-label="Search users"
            maxLength={100}
         />
        </label>
        <span className="admin-count">{data.total} user{data.total === 1 ? '' : 's'}</span>
      </div>
      <BulkDeleteBar
        count={selected.length}
        onClear={() => setSelected([])}
        onDelete={() => setDeleteDialog({ type: 'users', ids: selected, title: 'Delete selected users' })}
        note="Your password and a typed confirmation are required. The last admin, your own account and sole owners of shared teams are blocked."
      />
      {error && <LoadError message={error} onRetry={() => load(q.trim())} />}
      <div className="admin-table-wrap glass">
        <table className="admin-table">
          <thead>
            <tr>
              <th className="admin-col-check">
                <SelectAllCell
                  checked={data.users.length > 0 && data.users.every((row) => selected.includes(row.id))}
                  onChange={(checked) => setSelected(checked ? data.users.map((row) => row.id) : [])}
                  count={data.users.length}
                />
              </th>
              <th>User</th>
              <th>Role</th>
              <th>Status</th>
              <th>2FA</th>
              <th>Teams</th>
              <th className="admin-col-actions">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && data.users.length === 0 ? (
              <EmptyRow colSpan={7}><span className="admin-loading"><Spinner size={17} /> Loading users…</span></EmptyRow>
            ) : data.users.length === 0 ? (
              <EmptyRow colSpan={7}>No users match this search.</EmptyRow>
            ) : data.users.map((row) => (
              <tr key={row.id} className={cx(meltId === row.id && 'is-melting')}>
                <td className="admin-col-check">
                  <CheckCell
                    checked={selected.includes(row.id)}
                    onChange={(checked) => setSelected((prev) => (checked ? [...new Set([...prev, row.id])] : prev.filter((id) => id !== row.id)))}
                    label={`Select ${row.name}`}
                  />
                </td>
                <td>
                  <div className="admin-user-cell">
                    <strong>{row.name}</strong>
                    <span>{row.email}</span>
                  </div>
                </td>
                <td><span className={cx('admin-pill', row.role === 'admin' ? 'is-admin' : 'is-member')}>{ROLE_LABEL[row.role]}</span></td>
                <td><span className={cx('admin-pill', row.disabled ? 'is-off' : 'is-on')}>{row.disabled ? 'Disabled' : 'Active'}</span></td>
                <td>{row.twoFactorEnabled ? <span className="admin-pill is-on">On</span> : <span className="admin-muted">Off</span>}</td>
                <td>{row.teamCount}</td>
                <td className="admin-col-actions">
                  <button
                    type="button"
                    className="admin-row-menu-btn"
                    aria-label={`Actions for ${row.name}`}
                    aria-haspopup="menu"
                    aria-expanded={rowMenu?.id === row.id}
                    title={`Actions for ${row.name}`}
                    onClick={(event) => {
                      if (rowMenu?.id === row.id) { setRowMenu(null); setRowMenuAnchor(null); return; }
                      setRowMenu(row);
                      setRowMenuAnchor(event.currentTarget);
                    }}
                  >
                    <Icon name="MoreHorizontal" size={18} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PopMenu
        open={Boolean(rowMenu)}
        anchorEl={rowMenuAnchor}
        onClose={() => { setRowMenu(null); setRowMenuAnchor(null); }}
        width={236}
        label={rowMenu ? `Actions for ${rowMenu.name}` : 'User actions'}
      >
        {({ close }) => rowMenu && (
          <>
            <div className="menu-title">{rowMenu.name}</div>
            <MenuItem icon="KeyRound" onClick={() => { close(); openSheet('role', rowMenu); }}>Change role</MenuItem>
            {rowMenu.disabled ? (
              <MenuItem icon="UserCheck" onClick={() => { close(); openSheet('enable', rowMenu); }}>Enable account</MenuItem>
            ) : (
              <MenuItem icon="UserX" onClick={() => { close(); openSheet('disable', rowMenu); }}>Disable account</MenuItem>
            )}
            <MenuItem icon="Power" onClick={() => { close(); openSheet('signout', rowMenu); }}>Sign out everywhere</MenuItem>
            <MenuItem icon="KeyRound" onClick={() => { close(); openSheet('reset-link', rowMenu); }}>Create reset link</MenuItem>
            <div className="menu-sep" role="separator" />
            <MenuItem icon="Trash2" danger onClick={() => { close(); openSheet('delete', rowMenu); }}>Delete user</MenuItem>
          </>
        )}
      </PopMenu>
      <DeleteDialog
        open={Boolean(deleteDialog)}
        request={deleteDialog}
        onClose={() => setDeleteDialog(null)}
        onDone={() => { setDeleteDialog(null); load(q.trim()); }}
        exportHref="/api/admin/feedback.csv"
      />
      <p className="admin-note"><Icon name="Lock" size={14} /> Role changes, disabling, sign-out and deleting a user need your password again. An admin cannot delete themselves or the last remaining admin.</p>

      <Sheet
        open={Boolean(sheet)}
        onClose={closeSheet}
        title={sheetTitles[sheet?.kind]?.[0] || ''}
        subtitle={sheetTitles[sheet?.kind]?.[1] || ''}
      >
        {sheet && sheet.kind === 'delete' ? (
          <div className="admin-sheet-body">
            <div className="admin-delete-user">
              <Avatar name={sheet.target.name} size="md" />
              <div>
                <strong>{sheet.target.name}</strong>
                <span>{sheet.target.email}</span>
              </div>
            </div>
            <div className="admin-delete-warning" role="note">
              <Icon name="AlertTriangle" size="sm" />
              <div>
                <strong>This is permanent</strong>
                <span>The account cannot be restored after deletion.</span>
              </div>
            </div>
            <div className="admin-delete-removals">
              <strong>What will be removed</strong>
              <ul>
                <li><Icon name="Check" size={14} /> User account and profile</li>
                <li><Icon name="Check" size={14} /> All active sessions, signed out at once</li>
                <li><Icon name="Check" size={14} /> Team and channel memberships</li>
                <li><Icon name="Check" size={14} /> Personal settings, 2FA and reset tokens</li>
                <li><Icon name="Check" size={14} /> Teams where this user is the only member, with their channels, workflows and alerts</li>
              </ul>
            </div>
            <p className="admin-sheet-copy">Feedback already submitted stays, with the email anonymised. The audit log entry (who deleted whom, when) is kept. If this user is the only Owner of a team with other members, deletion is blocked until ownership is transferred.</p>
            <label className="admin-field">
              <span>Type <strong>{sheet.target.email}</strong> to confirm</span>
              <input
                type="email"
                value={deleteEmail}
                onChange={(event) => { setDeleteEmail(event.target.value); if (sheetError) setSheetError(''); }}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck="false"
                placeholder="Type the user's email"
                disabled={busy || done}
                maxLength={320}
              />
            </label>
            <label className="admin-field">
              <span>Your password</span>
              <input
                type="password"
                value={password}
                onChange={(event) => { setPassword(event.target.value); if (sheetError) setSheetError(''); }}
                autoComplete="current-password"
                placeholder="Enter your password to confirm"
                disabled={busy || done}
                maxLength={200}
              />
            </label>
            {sheetError && <div className="admin-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{sheetError}</span></div>}
            <div className="admin-sheet-actions">
              {done ? <DoneMark label="User deleted" /> : (
                <>
                  <Button variant="secondary" onClick={closeSheet} disabled={busy}>Cancel</Button>
                  <Button variant="danger" icon="Trash2" loading={busy} disabled={!deleteEmailOk || !password} onClick={submit}>
                    Delete user
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : sheet && (
          <div className="admin-sheet-body">
            <p className="admin-sheet-copy">{sheetDescriptions[sheet.kind]}</p>
            {sheet.kind === 'role' && (
              <div className="admin-role-pick" role="radiogroup" aria-label="Role">
                {['user', 'admin'].map((role) => (
                  <button
                    key={role}
                    type="button"
                    role="radio"
                    aria-checked={roleChoice === role}
                    className={cx('admin-role-option', roleChoice === role && 'is-active')}
                    onClick={() => setRoleChoice(role)}
                    disabled={busy || done}
                  >
                    <strong>{ROLE_LABEL[role]}</strong>
                    <span>{role === 'admin' ? 'Can open the Admin area and manage the whole workspace.' : 'Uses teams, channels and workflows.'}</span>
                    <span className="admin-role-radio" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
            <label className="admin-field">
              <span>Your password</span>
              <input
                type="password"
                value={password}
                onChange={(event) => { setPassword(event.target.value); if (sheetError) setSheetError(''); }}
                autoComplete="current-password"
                placeholder="Enter your password to confirm"
                disabled={busy || done}
                maxLength={200}
             />
            </label>
            {sheetError && <div className="admin-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{sheetError}</span></div>}
            {resetUrl && (
              <div className="admin-reset-link">
                <label className="admin-field">
                  <span>One-time reset link (expires in 30 minutes)</span>
                  <div className="input-shell"><input type="text" readOnly value={resetUrl} onFocus={(event) => event.target.select()} /></div>
                </label>
                <CopyButton value={resetUrl} label="Copy reset link" />
                <p className="field-note">This link is shown only now. It is not stored in plain text and no email was sent.</p>
              </div>
            )}
            <div className="admin-sheet-actions">
              {done ? <DoneMark label="Saved" /> : (
                <>
                  <Button variant="secondary" onClick={closeSheet} disabled={busy}>Cancel</Button>
                  <Button variant={sheet.kind === 'disable' || sheet.kind === 'signout' ? 'danger' : 'primary'} loading={busy} onClick={submit}>
                    {sheetLabels[sheet.kind]}
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Workflows
// ---------------------------------------------------------------------------

function WorkflowsPanel() {
  const { toast } = useToast();
  const [q, setQ] = useState('');
  const [data, setData] = useState({ workflows: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [sheet, setSheet] = useState(null);
  const [password, setPassword] = useState('');
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetError, setSheetError] = useState('');
  const [done, setDone] = useState(false);
  const [selected, setSelected] = useState([]);
  const [deleteDialog, setDeleteDialog] = useState(null);

  const load = useCallback(async (search) => {
    setError('');
    try {
      setData(await api(`/admin/workflows?limit=100&q=${encodeURIComponent(search)}`));
      setSelected([]);
    } catch (failure) {
      setError(errorText(failure, 'Could not load workflows.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { load(q.trim()); }, 220);
    return () => clearTimeout(timer);
  }, [q, load]);

  const toggle = async (workflow) => {
    setBusyId(workflow.id);
    setError('');
    try {
      const result = await api(`/admin/workflows/${workflow.id}/toggle`, { method: 'POST', body: {} });
      toast(`Workflow "${workflow.name}" is now ${result.workflow.active ? 'on' : 'off'}.`, 'success');
      await load(q.trim());
    } catch (failure) {
      setError(errorText(failure, 'Could not change the workflow.'));
    } finally {
      setBusyId('');
    }
  };

  const openRegenerate = (workflow) => {
    setSheet(workflow);
    setPassword('');
    setSheetError('');
    setDone(false);
  };

  const regenerate = async () => {
    if (!password) {
      setSheetError('Enter your password to regenerate the URL.');
      return;
    }
    setSheetBusy(true);
    setSheetError('');
    try {
      const result = await api(`/admin/workflows/${sheet.id}/regenerate`, { method: 'POST', body: { password } });
      setDone(true);
      toast(`A new webhook URL is active. It ends in ${result.workflow.secretLast4}.`, 'success');
      await load(q.trim());
      setTimeout(() => { setSheet(null); setDone(false); }, 950);
    } catch (failure) {
      setSheetError(errorText(failure, 'Could not regenerate the URL.'));
    } finally {
      setSheetBusy(false);
    }
  };

  return (
    <div className="admin-panel-inner">
      <div className="admin-toolbar">
        <label className="admin-search">
          <Icon name="Search" size={16} />
          <input
            type="search"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Search workflows, teams or channels"
            aria-label="Search workflows"
            maxLength={100}
         />
        </label>
        <span className="admin-count">{data.total} workflow{data.total === 1 ? '' : 's'}</span>
      </div>
      <BulkDeleteBar
        count={selected.length}
        onClear={() => setSelected([])}
        onDelete={() => setDeleteDialog({ type: 'workflows', ids: selected, title: 'Delete selected workflows' })}
        note="Your password and a typed confirmation are required. Deleting a workflow stops its webhook URL at once."
      />
      {error && <LoadError message={error} onRetry={() => load(q.trim())} />}
      <div className="admin-table-wrap glass">
        <table className="admin-table">
          <thead>
            <tr>
              <th className="admin-col-check">
                <SelectAllCell
                  checked={data.workflows.length > 0 && data.workflows.every((row) => selected.includes(row.id))}
                  onChange={(checked) => setSelected(checked ? data.workflows.map((row) => row.id) : [])}
                  count={data.workflows.length}
                />
              </th>
              <th>Workflow</th>
              <th>Team / channel</th>
              <th>Status</th>
              <th>Webhook URL ends in</th>
              <th>Alerts</th>
              <th className="admin-col-actions">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && data.workflows.length === 0 ? (
              <EmptyRow colSpan={7}><span className="admin-loading"><Spinner size={17} /> Loading workflows…</span></EmptyRow>
            ) : data.workflows.length === 0 ? (
              <EmptyRow colSpan={7}>No workflows match this search.</EmptyRow>
            ) : data.workflows.map((workflow) => (
              <tr key={workflow.id}>
                <td className="admin-col-check">
                  <CheckCell
                    checked={selected.includes(workflow.id)}
                    onChange={(checked) => setSelected((prev) => (checked ? [...new Set([...prev, workflow.id])] : prev.filter((id) => id !== workflow.id)))}
                    label={`Select ${workflow.name}`}
                  />
                </td>
                <td>
                  <div className="admin-user-cell">
                    <strong>{workflow.name}</strong>
                    <span>{workflow.requireHeader ? 'Header secret required' : 'URL secret only'}</span>
                  </div>
                </td>
                <td>
                  <div className="admin-user-cell">
                    <strong>{workflow.teamName}</strong>
                    <span>{workflow.channelName} · {workflow.channelVisibility === 'private' ? 'Private' : 'Public'}</span>
                  </div>
                </td>
                <td>
                  <button
                    type="button"
                    className={cx('admin-toggle', workflow.active && 'is-on')}
                    role="switch"
                    aria-checked={workflow.active}
                    aria-label={`Turn ${workflow.name} ${workflow.active ? 'off' : 'on'}`}
                    onClick={() => toggle(workflow)}
                    disabled={busyId === workflow.id}
                  >
                    <span className="admin-toggle-knob" aria-hidden="true" />
                  </button>
                  <span className="admin-toggle-label">{workflow.active ? 'On' : 'Off'}</span>
                </td>
                <td><code className="admin-secret-tail">•••• {workflow.secretLast4 || '????'}</code></td>
                <td>{workflow.alertCount}</td>
                <td className="admin-col-actions">
                  <div className="admin-row-actions">
                    <button type="button" className="admin-action-btn is-danger" onClick={() => openRegenerate(workflow)}>
                      <Icon name="RefreshCw" size={14} /> Regenerate URL
                    </button>
                    <button type="button" className="admin-action-btn is-danger" onClick={() => setDeleteDialog({ type: 'workflows', ids: [workflow.id], title: `Delete workflow "${workflow.name}"` })}>
                      <Icon name="Trash2" size={14} /> Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="admin-note"><Icon name="Lock" size={14} /> FlowTeams never shows full webhook URLs or signatures in the Admin area. Only the last 4 characters appear. A regenerated URL replaces the old URL at once.</p>

      <Sheet
        open={Boolean(sheet)}
        onClose={() => { if (!sheetBusy) { setSheet(null); setDone(false); } }}
        title="Regenerate webhook URL"
        subtitle={sheet ? `${sheet.name} · ${sheet.teamName}` : ''}
      >
        {sheet && (
          <div className="admin-sheet-body">
            <p className="admin-sheet-copy">The old URL stops working at once. The current URL ends in <code className="admin-secret-tail">•••• {sheet.secretLast4 || '????'}</code>. Team owners can copy the new URL from their workflow page.</p>
            <label className="admin-field">
              <span>Your password</span>
              <input
                type="password"
                value={password}
                onChange={(event) => { setPassword(event.target.value); if (sheetError) setSheetError(''); }}
                autoComplete="current-password"
                placeholder="Enter your password to confirm"
                disabled={sheetBusy || done}
                maxLength={200}
             />
            </label>
            {sheetError && <div className="admin-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{sheetError}</span></div>}
            <div className="admin-sheet-actions">
              {done ? <DoneMark label="New URL active" /> : (
                <>
                  <Button variant="secondary" onClick={() => { setSheet(null); setDone(false); }} disabled={sheetBusy}>Cancel</Button>
                  <Button variant="danger" loading={sheetBusy} onClick={regenerate}>Regenerate URL</Button>
                </>
              )}
            </div>
          </div>
        )}
      </Sheet>
      <DeleteDialog
        open={Boolean(deleteDialog)}
        request={deleteDialog}
        onClose={() => setDeleteDialog(null)}
        onDone={() => { setDeleteDialog(null); load(q.trim()); }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

function FeedbackPanel() {
  const [rating, setRating] = useState('');
  const [q, setQ] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [data, setData] = useState({ feedback: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [selected, setSelected] = useState([]);
  const [deleteDialog, setDeleteDialog] = useState(null);

  const queryString = useCallback(() => {
    const params = new URLSearchParams();
    if (rating) params.set('rating', rating);
    if (q.trim()) params.set('q', q.trim());
    if (fromDate) params.set('from', String(new Date(`${fromDate}T00:00:00`).getTime()));
    if (toDate) params.set('to', String(new Date(`${toDate}T23:59:59.999`).getTime()));
    return params.toString();
  }, [rating, q, fromDate, toDate]);

  const load = useCallback(async (qs) => {
    setError('');
    try {
      setData(await api(`/admin/feedback?limit=100&${qs}`));
      setSelected([]);
    } catch (failure) {
      setError(errorText(failure, 'Could not load feedback.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { load(queryString()); }, 250);
    return () => clearTimeout(timer);
  }, [queryString, load]);

  const exportCsv = async () => {
    setExporting(true);
    setError('');
    try {
      const qs = queryString();
      const response = await fetch(`/api/admin/feedback.csv${qs ? `?${qs}` : ''}`, { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Could not export feedback.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `flowteams-feedback-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (failure) {
      setError(errorText(failure, 'Could not export feedback.'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="admin-panel-inner">
      <div className="admin-toolbar admin-toolbar-wrap">
        <label className="admin-search">
          <Icon name="Search" size={16} />
          <input
            type="search"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Search email or comment"
            aria-label="Search feedback"
            maxLength={100}
         />
        </label>
        <label className="admin-filter">
          <span>Rating</span>
          <select value={rating} onChange={(event) => setRating(event.target.value)} aria-label="Filter by rating">
            <option value="">All</option>
            {[5, 4, 3, 2, 1].map((value) => <option key={value} value={value}>{value} star{value === 1 ? '' : 's'}</option>)}
          </select>
        </label>
        <label className="admin-filter">
          <span>From</span>
          <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} aria-label="From date" />
        </label>
        <label className="admin-filter">
          <span>To</span>
          <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} aria-label="To date" />
        </label>
        <div className="admin-toolbar-end">
          <span className="admin-count">{data.total} entr{data.total === 1 ? 'y' : 'ies'}</span>
          <Button variant="secondary" size="sm" icon='Download' loading={exporting} onClick={exportCsv}>Export CSV</Button>
        </div>
      </div>
      <BulkDeleteBar
        count={selected.length}
        onClear={() => setSelected([])}
        onDelete={() => setDeleteDialog({ type: 'feedback', ids: selected, title: 'Delete selected feedback' })}
        note="Feedback is deleted permanently. Export the CSV first if you need a copy."
      />
      {error && <LoadError message={error} onRetry={() => load(queryString())} />}
      <div className="admin-table-wrap glass">
        <table className="admin-table">
          <thead>
            <tr>
              <th className="admin-col-check">
                <SelectAllCell
                  checked={data.feedback.length > 0 && data.feedback.every((row) => selected.includes(row.id))}
                  onChange={(checked) => setSelected(checked ? data.feedback.map((row) => row.id) : [])}
                  count={data.feedback.length}
                />
              </th>
              <th>Rating</th>
              <th>Email</th>
              <th>Comment</th>
              <th>Time</th>
              <th>Delivery</th>
              <th className="admin-col-actions">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && data.feedback.length === 0 ? (
              <EmptyRow colSpan={7}><span className="admin-loading"><Spinner size={17} /> Loading feedback…</span></EmptyRow>
            ) : data.feedback.length === 0 ? (
              <EmptyRow colSpan={7}>No feedback matches these filters.</EmptyRow>
            ) : data.feedback.map((entry) => (
              <tr key={entry.id}>
                <td className="admin-col-check">
                  <CheckCell
                    checked={selected.includes(entry.id)}
                    onChange={(checked) => setSelected((prev) => (checked ? [...new Set([...prev, entry.id])] : prev.filter((id) => id !== entry.id)))}
                    label={`Select feedback ${entry.id}`}
                  />
                </td>
                <td>
                  <span className="admin-stars" aria-label={`${entry.rating} out of 5 stars`}>
                    <Icon name="Star" size={14} />
                    <strong>{entry.rating}/5</strong>
                  </span>
                </td>
                <td>{entry.email}</td>
                <td className="admin-comment-cell">{entry.comment || <span className="admin-muted">No comment</span>}</td>
                <td className="admin-nowrap">{formatDateTime(entry.createdAt)}</td>
                <td><span className={cx('admin-pill', entry.delivered ? 'is-on' : 'is-warn')}>{entry.delivered ? 'Delivered' : 'Not delivered'}</span></td>
                <td className="admin-col-actions">
                  <button type="button" className="admin-action-btn is-danger" onClick={() => setDeleteDialog({ type: 'feedback', ids: [entry.id], title: 'Delete feedback' })}>
                    <Icon name="Trash2" size={14} /> Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <DeleteDialog
        open={Boolean(deleteDialog)}
        request={deleteDialog}
        onClose={() => setDeleteDialog(null)}
        onDone={() => { setDeleteDialog(null); load(queryString()); }}
        exportHref={`/api/admin/feedback.csv${queryString() ? `?${queryString()}` : ''}`}
      />
      <p className="admin-note"><Icon name="ShieldCheck" size={14} /> Viewing and exporting feedback is recorded in the audit log. Use this content only to follow up on feedback.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

const AUDIT_CATEGORIES = [
  { key: 'all', label: 'All' },
  { key: 'signin', label: 'Sign-ins' },
  { key: 'role', label: 'Role changes' },
  { key: 'delete', label: 'Deletes' },
  { key: 'url', label: 'URL regenerations' },
  { key: 'admin', label: 'Admin actions' },
];

function AuditPanel() {
  const [category, setCategory] = useState('all');
  const [q, setQ] = useState('');
  const [data, setData] = useState({ entries: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (cat, search) => {
    setError('');
    try {
      const params = new URLSearchParams({ limit: '200', category: cat });
      if (search.trim()) params.set('q', search.trim());
      setData(await api(`/admin/audit?${params.toString()}`));
    } catch (failure) {
      setError(errorText(failure, 'Could not load the audit log.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { load(category, q); }, 200);
    return () => clearTimeout(timer);
  }, [category, q, load]);

  return (
    <div className="admin-panel-inner">
      <div className="admin-toolbar admin-toolbar-wrap">
        <div className="admin-chips" role="group" aria-label="Audit filters">
          {AUDIT_CATEGORIES.map((item) => (
            <button
              key={item.key}
              type="button"
              className={cx('admin-chip', category === item.key && 'is-active')}
              aria-pressed={category === item.key}
              onClick={() => setCategory(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <label className="admin-search">
          <Icon name="Search" size={16} />
          <input
            type="search"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Search actor, action or detail"
            aria-label="Search the audit log"
            maxLength={100}
         />
        </label>
        <span className="admin-count">{data.total} entr{data.total === 1 ? 'y' : 'ies'}</span>
      </div>
      {error && <LoadError message={error} onRetry={() => load(category, q)} />}
      <div className="admin-table-wrap glass">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Target</th>
              <th>Detail</th>
              <th>IP</th>
            </tr>
          </thead>
          <tbody>
            {loading && data.entries.length === 0 ? (
              <EmptyRow colSpan={6}><span className="admin-loading"><Spinner size={17} /> Loading audit entries…</span></EmptyRow>
            ) : data.entries.length === 0 ? (
              <EmptyRow colSpan={6}>No audit entries match these filters.</EmptyRow>
            ) : data.entries.map((entry) => (
              <tr key={entry.id}>
                <td className="admin-nowrap">{formatDateTime(entry.createdAt)}</td>
                <td>{entry.actorName || 'System'}</td>
                <td><code className="admin-action-code">{entry.action}</code></td>
                <td>{entry.targetType}{entry.targetId ? ` · ${entry.targetId}` : ''}</td>
                <td className="admin-comment-cell">{entry.detail}</td>
                <td className="admin-nowrap admin-muted">{entry.ip || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="admin-note"><Icon name="Clock" size={14} /> The audit log records sign-ins, role changes, deletes, URL regenerations and admin actions.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Security (TOTP 2FA)
// ---------------------------------------------------------------------------

function SecurityPanel() {
  const { refreshBoot } = useApp();
  const { toast } = useToast();
  const [status, setStatus] = useState(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const load = useCallback(async () => {
    try {
      setStatus(await api('/admin/2fa/status'));
    } catch (failure) {
      setError(errorText(failure, 'Could not load the two-factor status.'));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const startSetup = async (event) => {
    event.preventDefault();
    if (!password) { setError('Enter your password to start setup.'); return; }
    setBusy('setup');
    setError('');
    setDone('');
    try {
      const result = await api('/admin/2fa/setup', { method: 'POST', body: { password } });
      setSetup(result);
      setPassword('');
      setCode('');
      toast('Scan or add the key in your authenticator app, then enter its 6-digit code.', 'success');
    } catch (failure) {
      setError(errorText(failure, 'Could not start two-factor setup.'));
    } finally {
      setBusy('');
    }
  };

  const enable = async (event) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) { setError('Enter the 6-digit code from your authenticator app.'); return; }
    setBusy('enable');
    setError('');
    try {
      await api('/admin/2fa/enable', { method: 'POST', body: { code: code.trim() } });
      setStatus({ enabled: true });
      setSetup(null);
      setCode('');
      setDone('Two-factor authentication is on. You will enter a code at your next sign-in.');
      toast('Two-factor authentication is on.', 'success');
      await refreshBoot();
    } catch (failure) {
      setError(errorText(failure, 'Could not turn on two-factor authentication.'));
    } finally {
      setBusy('');
    }
  };

  const disable = async (event) => {
    event.preventDefault();
    if (!password) { setError('Enter your password.'); return; }
    if (!/^\d{6}$/.test(code.trim())) { setError('Enter the current 6-digit code from your authenticator app.'); return; }
    setBusy('disable');
    setError('');
    try {
      await api('/admin/2fa/disable', { method: 'POST', body: { password, code: code.trim() } });
      setStatus({ enabled: false });
      setPassword('');
      setCode('');
      setDone('Two-factor authentication is off.');
      toast('Two-factor authentication is off.', 'success');
      await refreshBoot();
    } catch (failure) {
      setError(errorText(failure, 'Could not turn off two-factor authentication.'));
    } finally {
      setBusy('');
    }
  };

  if (!status && !error) {
    return <div className="admin-loading" role="status"><Spinner size={18} /> Loading security…</div>;
  }

  return (
    <div className="admin-security">
      <section className="admin-security-card glass">
        <div className="admin-security-head">
          <span className="admin-security-icon"><Icon name="ShieldCheck" size={22} /></span>
          <div>
            <h2>Two-factor authentication</h2>
            <p>Use a 6-digit code from an authenticator app when you sign in as admin.</p>
          </div>
          <span className={cx('admin-pill', status?.enabled ? 'is-on' : 'is-warn')}>{status?.enabled ? 'On' : 'Off'}</span>
        </div>
        {done && (
          <div className="admin-success" role="status">
            <DoneMark label={done} />
          </div>
        )}
        {error && <div className="admin-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{error}</span></div>}

        {!status?.enabled && !setup && (
          <form className="admin-form" onSubmit={startSetup} noValidate>
            <p className="admin-sheet-copy">Two-factor authentication is strongly recommended for admins. Start setup with your password, then add the key to your authenticator app.</p>
            <label className="admin-field">
              <span>Your password</span>
              <input
                type="password"
                value={password}
                onChange={(event) => { setPassword(event.target.value); if (error) setError(''); }}
                autoComplete="current-password"
                placeholder="Enter your password"
                disabled={busy === 'setup'}
                maxLength={200}
             />
            </label>
            <div className="admin-sheet-actions">
              <Button type="submit" variant="primary" loading={busy === 'setup'} icon='KeyRound'>Set up 2FA</Button>
            </div>
          </form>
        )}

        {setup && (
          <form className="admin-form" onSubmit={enable} noValidate>
            <p className="admin-sheet-copy">Add this secret key to your authenticator app (manual entry). Keep it private.</p>
            <div className="admin-secret-box">
              <span>Secret key</span>
              <code className="admin-secret">{setup.secret}</code>
              <a className="admin-secret-link" href={setup.otpauthUrl}>Open in your authenticator app</a>
            </div>
            <label className="admin-field">
              <span>6-digit code</span>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                placeholder="123456"
                value={code}
                onChange={(event) => { setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 6)); if (error) setError(''); }}
                disabled={busy === 'enable'}
                maxLength={6}
             />
            </label>
            <div className="admin-sheet-actions">
              <Button type="button" variant="secondary" onClick={() => { setSetup(null); setCode(''); setError(''); }} disabled={busy === 'enable'}>Cancel</Button>
              <Button type="submit" variant="primary" loading={busy === 'enable'}>Turn on 2FA</Button>
            </div>
          </form>
        )}

        {status?.enabled && (
          <form className="admin-form" onSubmit={disable} noValidate>
            <p className="admin-sheet-copy">Two-factor authentication is on for your admin account. To turn it off, confirm your password and a current code.</p>
            <div className="admin-form-grid">
              <label className="admin-field">
                <span>Your password</span>
                <input
                  type="password"
                  value={password}
                  onChange={(event) => { setPassword(event.target.value); if (error) setError(''); }}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  disabled={busy === 'disable'}
                  maxLength={200}
               />
              </label>
              <label className="admin-field">
                <span>Current 6-digit code</span>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]*"
                  placeholder="123456"
                  value={code}
                  onChange={(event) => { setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 6)); if (error) setError(''); }}
                  disabled={busy === 'disable'}
                  maxLength={6}
               />
              </label>
            </div>
            <div className="admin-sheet-actions">
              <Button type="submit" variant="danger" loading={busy === 'disable'}>Turn off 2FA</Button>
            </div>
          </form>
        )}
      </section>
      <p className="admin-note"><Icon name="Lock" size={14} /> Admin routes are rate limited. People who are not admins get a generic permission error and see no admin data.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function AdminPage() {
  const { user } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  if (user?.role !== 'admin') return <Navigate to="/app/settings" replace />;

  const path = location.pathname.replace(/\/+$/, '');
  const systemMatch = path.match(/^\/app\/settings\/admin\/system\/([a-z-]+)$/);
  const sectionMatch = path.match(/^\/app\/settings\/admin\/system$/);
  const tabMatch = path.match(/^\/app\/settings\/admin\/([a-z-]+)$/);
  let tab = 'overview';
  if (systemMatch || sectionMatch) tab = 'system';
  else if (tabMatch && TABS.some((item) => item.key === tabMatch[1] && item.key !== 'system')) tab = tabMatch[1];
  else if (params.get('tab') && TABS.some((item) => item.key === params.get('tab'))) tab = params.get('tab');
  const systemSection = systemMatch && SYSTEM_TABS.some(([key]) => key === systemMatch[1]) ? systemMatch[1] : 'overview';
  const adminTabsRef = useDropletTabs(tab);

  const goTab = (key) => {
    if (key === 'overview') navigate('/app/settings/admin');
    else if (key === 'system') navigate(`/app/settings/admin/system/${systemSection}`);
    else navigate(`/app/settings/admin/${key}`);
  };

  return (
    <div className="admin-page">
      <header className="admin-head glass">
        <span className="admin-head-icon"><Icon name="ShieldCheck" size={24} /></span>
        <div className="admin-head-text">
          <p className="admin-eyebrow">Settings</p>
          <h1>Admin</h1>
          <p>Manage users, workflows, feedback and security. Access to private content is logged.</p>
        </div>
      </header>

      <nav ref={adminTabsRef} className="admin-tabs glass droplet-tabs" role="tablist" aria-label="Admin sections">
        {TABS.map(({ key, label, icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={cx('admin-tab', tab === key && 'is-active')}
            onClick={() => goTab(key)}
          >
            <Icon name={icon} size="sm" />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <div className="admin-panel" role="tabpanel">
        {tab === 'overview' && <OverviewPanel />}
        {tab === 'system' && (systemSection === 'maintenance' ? <AdminMaintenance /> : <><AdminDashboard section={systemSection} /><SystemPanel /></>) }
        {tab === 'users' && <UsersPanel />}
        {tab === 'workflows' && <WorkflowsPanel />}
        {tab === 'feedback' && <FeedbackPanel />}
        {tab === 'subscribers' && <AdminSubscribers />}
        {tab === 'releases' && <AdminReleases />}
        {tab === 'data' && <DataPanel />}
        {tab === 'audit' && <AuditPanel />}
        {tab === 'security' && <SecurityPanel />}
      </div>
    </div>
  );
}
