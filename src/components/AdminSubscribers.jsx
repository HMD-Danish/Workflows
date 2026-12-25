import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useToast } from '../lib/context.jsx';
import { cx, errorText, formatDateTime } from '../lib/utils.js';
import { Button, Modal, Spinner } from './ui.jsx';
import { Icon } from './Icon.jsx';
import ReauthDialog from './ReauthDialog.jsx';

export default function AdminSubscribers() {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [preview, setPreview] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [actionBusy, setActionBusy] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), limit: '25' });
      if (query) params.set('search', query);
      setData(await api(`/admin/subscribers?${params.toString()}`));
      setSelected(new Set());
    } catch (failure) {
      setError(errorText(failure, 'Could not load subscribers.'));
    } finally { setLoading(false); }
  }, [page, query]);

  useEffect(() => { load(); }, [load]);

  const rows = data?.rows || [];
  const counts = data?.counts || {};
  const limits = data?.limits || {};
  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));
  const toggleRow = (id) => setSelected((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(rows.map((row) => row.id)));

  const exportCsv = async () => {
    setActionBusy('export'); setError('');
    try {
      const response = await fetch('/api/admin/subscribers.csv', { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Could not export subscribers.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = 'flowteams-subscribers.csv';
      document.body.appendChild(link); link.click(); link.remove();
      URL.revokeObjectURL(url);
      toast('Subscribers exported as CSV.', 'success');
    } catch (failure) {
      const text = errorText(failure, 'Could not export subscribers.');
      setError(text); toast(text, 'error');
    } finally { setActionBusy(''); }
  };

  const openDelete = async () => {
    if (selected.size === 0) return;
    setDialogError(''); setConfirmText(''); setDialogBusy(false);
    setActionBusy('preview');
    try {
      const result = await api('/admin/subscribers/delete/preview', { method: 'POST', body: { ids: [...selected] } });
      setPreview(result);
      setDialogOpen(true);
    } catch (failure) {
      toast(errorText(failure, 'Could not preview the delete.'), 'error');
    } finally { setActionBusy(''); }
  };

  const runDelete = async ({ password, totp }) => {
    setDialogBusy(true); setDialogError('');
    try {
      const result = await api('/admin/subscribers/delete', {
        method: 'POST',
        body: { ids: [...selected], confirm: true, confirmText, password, totp },
      });
      setDialogOpen(false);
      toast(`Deleted ${result.deleted} subscriber(s).`, 'success');
      await load();
    } catch (failure) {
      setDialogError(errorText(failure, 'Could not delete the subscribers.'));
    } finally { setDialogBusy(false); }
  };

  const resendConfirmations = async () => {
    setActionBusy('resend');
    try {
      const result = await api('/admin/subscribers/resend-confirmations', { method: 'POST', body: { ids: [...selected] } });
      toast(result.reason === 'not_configured'
        ? 'Email is not configured, so no confirmation emails were sent.'
        : result.reason === 'daily_cap'
          ? `Daily email limit reached. Sent ${result.sent}, skipped ${result.skipped}.`
          : `Sent ${result.sent} confirmation email(s).`, result.sent > 0 ? 'success' : 'error');
    } catch (failure) {
      toast(errorText(failure, 'Could not resend confirmations.'), 'error');
    } finally { setActionBusy(''); }
  };

  const sendQueue = async () => {
    setActionBusy('queue');
    try {
      const result = await api('/admin/subscribers/send-queue', { method: 'POST' });
      toast(result.reason === 'not_configured'
        ? 'Email is not configured. Queued emails stay saved.'
        : `Sent ${result.sent} queued email(s)${result.remaining ? `; ${result.remaining} still queued` : ''}.`, result.sent > 0 ? 'success' : 'error');
      await load();
    } catch (failure) {
      toast(errorText(failure, 'Could not send queued emails.'), 'error');
    } finally { setActionBusy(''); }
  };

  return (
    <section className="admin-section" aria-labelledby="subscribers-title">
      <div className="admin-section-head">
        <div>
          <h2 id="subscribers-title" className="admin-section-title">Subscribers</h2>
          <p className="admin-section-sub">People who asked for FlowTeams updates. Confirmed subscribers only get update emails.</p>
        </div>
        <Button variant="secondary" icon="Download" loading={actionBusy === 'export'} onClick={exportCsv}>Export CSV</Button>
      </div>

      {error && <div className="form-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{error}</span></div>}

      <div className="admin-metric-grid subscribers-metrics">
        <div className="admin-metric-card glass"><p className="admin-metric-title">Total subscribers</p><p className="admin-metric-value">{counts.total ?? 0}</p></div>
        <div className="admin-metric-card glass"><p className="admin-metric-title">Confirmed</p><p className="admin-metric-value">{counts.confirmed ?? 0}</p></div>
        <div className="admin-metric-card glass"><p className="admin-metric-title">Pending</p><p className="admin-metric-value">{counts.pending ?? 0}</p></div>
        <div className="admin-metric-card glass"><p className="admin-metric-title">Queued emails</p><p className="admin-metric-value">{counts.queue ?? 0}</p></div>
      </div>

      <p className="admin-note">
        <Icon name="Mail" size={14} /> Daily email limit: {limits.dailyCap ?? 100} ({limits.dailyUsed ?? 0} used today), small batches of {limits.batchSize ?? 10}.
        Maximum subscribers: {limits.maxSubscribers ?? 500}. Unconfirmed addresses are deleted after 3 days.
      </p>

      <div className="subscribers-toolbar glass">
        <form className="subscribers-search" onSubmit={(event) => { event.preventDefault(); setPage(1); setQuery(search.trim()); }}>
          <Icon name="Search" size="sm" />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by email" maxLength={120} aria-label="Search subscribers by email" />
          <Button type="submit" variant="secondary" size="sm">Search</Button>
        </form>
        <div className="subscribers-actions">
          <Button variant="secondary" size="sm" icon="Send" disabled={selected.size === 0} loading={actionBusy === 'resend'} onClick={resendConfirmations}>Resend confirmation</Button>
          <Button variant="secondary" size="sm" icon="RefreshCw" loading={actionBusy === 'queue'} onClick={sendQueue}>Send queued emails</Button>
          <Button variant="danger" size="sm" icon="Trash2" disabled={selected.size === 0} loading={actionBusy === 'preview'} onClick={openDelete}>Delete selected ({selected.size})</Button>
        </div>
      </div>

      {loading ? (
        <p className="admin-dash-empty" role="status"><Spinner size={18} /> Loading subscribers…</p>
      ) : rows.length === 0 ? (
        <p className="admin-dash-empty">{query ? 'No subscribers match this search.' : 'No subscribers yet.'}</p>
      ) : (
        <div className="admin-table-wrap glass">
          <table className="admin-table subscribers-table">
            <thead>
              <tr>
                <th><input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select all subscribers" /></th>
                <th>Email</th>
                <th>Status</th>
                <th>Release emails</th>
                <th>Created</th>
                <th>Confirmed</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className={selected.has(row.id) ? 'is-selected' : ''}>
                  <td><input type="checkbox" checked={selected.has(row.id)} onChange={() => toggleRow(row.id)} aria-label={`Select ${row.email}`} /></td>
                  <td className="subscribers-email">{row.email}</td>
                  <td><span className={cx('admin-pill', row.status === 'confirmed' ? 'is-on' : 'is-warn')}>{row.status === 'confirmed' ? 'Confirmed' : 'Pending'}</span></td>
                  <td>{row.notifyReleases ? 'Yes' : 'No'}</td>
                  <td>{formatDateTime(row.createdAt)}</td>
                  <td>{row.confirmedAt ? formatDateTime(row.confirmedAt) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="subscribers-pager">
        <Button variant="secondary" size="sm" icon="ChevronLeft" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</Button>
        <span>Page {data?.page ?? page}</span>
        <Button variant="secondary" size="sm" iconRight="ChevronRight" disabled={!data?.hasMore} onClick={() => setPage((value) => value + 1)}>Next</Button>
      </div>

      <Modal
        open={Boolean(preview) && !dialogOpen}
        onClose={() => setPreview(null)}
        title="Delete subscribers preview"
        subtitle="No rows are deleted by this preview."
        size="md"
        footer={(
          <>
            <Button variant="secondary" onClick={() => setPreview(null)}>Cancel</Button>
            <Button variant="danger" icon="Trash2" onClick={() => setDialogOpen(true)}>Continue to delete</Button>
          </>
        )}
      >
        <p className="admin-sheet-copy"><strong>{preview?.count ?? 0}</strong> subscriber(s) will be deleted permanently. {preview?.note}</p>
        <ul className="subscribers-preview-list">
          {(preview?.rows || []).map((row) => (
            <li key={row.id}><span>{row.email}</span><em>{row.status}</em></li>
          ))}
        </ul>
      </Modal>

      <ReauthDialog
        open={dialogOpen}
        title="Delete subscribers"
        description="This is permanent and cannot be undone."
        confirmLabel={`Delete ${preview?.count ?? 0} subscriber(s)`}
        danger
        busy={dialogBusy}
        error={dialogError}
        onCancel={() => !dialogBusy && setDialogOpen(false)}
        onConfirm={runDelete}
      >
        <div className="admin-delete-warning" role="note">
          <Icon name="AlertTriangle" size="sm" />
          <div><strong>Permanent deletion</strong><span>{preview?.count ?? 0} subscriber(s) will be removed from the updates list.</span></div>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="subscribers-confirm-text">Type DELETE to confirm</label>
          <div className="input-shell"><input id="subscribers-confirm-text" value={confirmText} onChange={(event) => setConfirmText(event.target.value)} placeholder="DELETE" maxLength={10} autoComplete="off" /></div>
        </div>
      </ReauthDialog>
    </section>
  );
}
