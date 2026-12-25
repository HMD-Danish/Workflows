import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useToast } from '../lib/context.jsx';
import { cx, errorText, formatDateTime } from '../lib/utils.js';
import { Button, Spinner } from './ui.jsx';
import { Icon } from './Icon.jsx';

export function CheckCell({ checked, onChange, label }) {
  return (
    <label className="admin-check" title={label || 'Select row'}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} aria-label={label || 'Select row'} />
      <span aria-hidden="true"><Icon name="Check" size={12} /></span>
    </label>
  );
}

export function SelectAllCell({ checked, onChange, count, disabled }) {
  return (
    <label className="admin-select-all" title="Select all on this page">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} disabled={disabled || count === 0} aria-label="Select all on this page" />
      <span aria-hidden="true"><Icon name="Check" size={12} /></span>
      <em>Select all on this page</em>
    </label>
  );
}

export function BulkDeleteBar({ count, onClear, onDelete, busy, note }) {
  if (!count) return null;
  return (
    <div className="admin-bulk-bar glass" role="status">
      <span><Icon name="Trash2" size={15} /> <strong>{count}</strong> selected</span>
      {note && <small>{note}</small>}
      <Button variant="secondary" size="sm" onClick={onClear} disabled={busy}>Clear</Button>
      <Button variant="danger" size="sm" icon="Trash2" loading={busy} onClick={onDelete}>Delete</Button>
    </div>
  );
}

/** Mandatory preview, then password (+ typed name / phrase) confirmation, then batched delete. */
export function DeleteDialog({ open, request, onClose, onDone, exportHref }) {
  const { toast } = useToast();
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const loadPreview = useCallback(async () => {
    if (!open || !request) return;
    setLoading(true); setError(''); setPreview(null); setResult(null);
    setPassword(''); setConfirmName(''); setConfirmText(''); setConfirmed(false);
    try {
      const data = await api('/admin/delete/preview', { method: 'POST', body: request });
      setPreview(data);
    } catch (failure) {
      setError(errorText(failure, 'Could not preview this deletion.'));
    } finally { setLoading(false); }
  }, [open, request]);

  useEffect(() => { loadPreview(); }, [loadPreview]);

  if (!open || !request) return null;
  const total = Number(preview?.total || 0);
  const needName = Boolean(preview?.requireName);
  const single = total === 1;
  const expectedName = preview?.rows?.[0]?.label || '';
  const nameOk = !needName || (single ? confirmName.trim().toLowerCase() === String(expectedName).toLowerCase() : confirmText.trim().toUpperCase() === `DELETE ${total}`);
  const specialOk = !preview?.special || confirmText.trim().toUpperCase() === preview.special;
  const canDelete = Boolean(preview) && total > 0 && password && confirmed && nameOk && specialOk && !busy;

  const run = async () => {
    if (!canDelete) return;
    setBusy(true); setError('');
    try {
      const body = {
        ...request,
        password,
        confirmName: single && needName ? confirmName.trim() : undefined,
        confirmText: confirmText.trim() || undefined,
        confirm: true,
      };
      const data = await api('/admin/delete', { method: 'POST', body });
      setResult(data);
      toast(data.message || `Deleted ${data.deleted} item(s).`, 'success');
      onDone?.(data);
    } catch (failure) {
      setError(errorText(failure, 'Could not delete the selected items.'));
    } finally { setBusy(false); }
  };

  return (
    <div className="admin-sheet-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose?.(); }}>
      <div className="admin-sheet glass admin-delete-dialog" role="dialog" aria-modal="true" aria-label={request.title || 'Delete'}>
        <div className="admin-sheet-head">
          <div>
            <h2>{request.title || 'Delete'}</h2>
            <p>Preview first. No rows change until you confirm.</p>
          </div>
          <button type="button" className="admin-sheet-close" onClick={onClose} disabled={busy} aria-label="Close"><Icon name="X" size={18} /></button>
        </div>
        <div className="admin-sheet-body">
          {loading && <div className="admin-loading" role="status"><Spinner size={17} /> Building preview…</div>}
          {error && <div className="admin-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{error}</span></div>}
          {preview && !result && (
            <>
              <div className="ret-preview-stats">
                <div><strong>{total.toLocaleString()}</strong><span>row(s) will be removed</span></div>
                <div><strong>Permanent</strong><span>no undo</span></div>
              </div>
              <ul className="delete-preview-list">
                {(preview.rows || []).map((row, index) => (
                  <li key={`${row.label}-${index}`}><span>{row.label}</span><strong>{row.count}</strong></li>
                ))}
              </ul>
              <p className="ret-sheet-note"><Icon name="ShieldCheck" size={15} /> {preview.note}</p>
              <p className="ret-sheet-note"><Icon name="AlertTriangle" size={15} /> {preview.undoNote} The admin audit log can never be deleted or edited; every deletion is recorded there.</p>
              {exportHref && total > 0 && (
                <p className="ret-sheet-note"><a className="filter-export-link" href={exportHref} download><Icon name="Download" size={14} /> Export first (CSV)</a></p>
              )}
              {preview.needsPassword && (
                <label className="admin-field">
                  <span>Your password</span>
                  <input type="password" autoComplete="current-password" value={password} onChange={(event) => { setPassword(event.target.value); if (error) setError(''); }} placeholder="Enter your password to confirm" disabled={busy} maxLength={200} />
                </label>
              )}
              {needName && total > 0 && (
                single ? (
                  <label className="admin-field">
                    <span>Type <strong>{expectedName}</strong> to confirm</span>
                    <input type="text" value={confirmName} onChange={(event) => setConfirmName(event.target.value)} autoComplete="off" spellCheck="false" disabled={busy} placeholder={`Type "${expectedName}"`} />
                  </label>
                ) : (
                  <label className="admin-field">
                    <span>Type <strong>DELETE {total}</strong> to confirm {total} items</span>
                    <input type="text" value={confirmText} onChange={(event) => setConfirmText(event.target.value)} autoComplete="off" spellCheck="false" disabled={busy} placeholder={`DELETE ${total}`} />
                  </label>
                )
              )}
              {preview.special && (
                <label className="admin-field">
                  <span>Type <strong>{preview.special}</strong> to confirm</span>
                  <input type="text" value={confirmText} onChange={(event) => setConfirmText(event.target.value)} autoComplete="off" spellCheck="false" disabled={busy} placeholder={preview.special} />
                </label>
              )}
              <label className="logs-confirm-check">
                <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} disabled={busy} />
                <span className="logs-type-check" aria-hidden="true"><Icon name="Check" size={13} /></span>
                <span>I understand this deletion is permanent and is recorded in the audit log.</span>
              </label>
            </>
          )}
          {result && (
            <div className="ret-run-result is-ok" role="status">
              <span className="logs-result-check" aria-hidden="true"><Icon name="Check" size={16} /></span>
              <div>
                <strong>{result.message}</strong>
                <span>{result.detail}</span>
              </div>
            </div>
          )}
          <div className="admin-sheet-actions">
            {result ? (
              <Button variant="primary" onClick={onClose}>Done</Button>
            ) : (
              <>
                <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
                <Button variant="danger" icon="Trash2" loading={busy} disabled={!canDelete} onClick={run}>Delete permanently</Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const DATA_TYPES = [
  ['alerts', 'Alerts', 'Trash2'],
  ['channels', 'Channels', 'Hash'],
  ['teams', 'Teams', 'Users'],
  ['reset-links', 'Reset links', 'KeyRound'],
  ['sessions', 'Sessions', 'Monitor'],
  ['test-data', 'Test data', 'FlaskConical'],
];

export function DataPanel() {
  const { toast } = useToast();
  const [type, setType] = useState('alerts');
  const [olderThanDays, setOlderThanDays] = useState('');
  const [data, setData] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState([]);
  const [dialog, setDialog] = useState(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const params = new URLSearchParams({ limit: '100' });
      if (type === 'alerts' && olderThanDays) params.set('olderThanDays', olderThanDays);
      const result = await api(`/admin/data/${type}?${params.toString()}`);
      setData(result);
      setSelected([]);
    } catch (failure) {
      setError(errorText(failure, 'Could not load this list.'));
    } finally { setLoading(false); }
  }, [type, olderThanDays]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  const allIds = data.items.map((item) => item.id);
  const allChecked = allIds.length > 0 && allIds.every((id) => selected.includes(id));
  const toggleAll = (checked) => setSelected(checked ? allIds : []);
  const toggle = (id, checked) => setSelected((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((item) => item !== id)));

  const filtersFor = () => {
    if (type === 'alerts' && olderThanDays) return { olderThanDays: Number(olderThanDays) };
    return undefined;
  };

  const requestFor = (ids, title) => {
    if (type === 'alerts' && ids.length === 0) return { type, filters: filtersFor(), title: title || 'Delete alerts' };
    if (type === 'test-data') return { type, title: 'Delete ZZ-TEST test data' };
    const names = data.items.filter((item) => ids.includes(item.id)).map((item) => item.label);
    return { type, ids, title: title || `Delete ${type.replace('-', ' ')}`, names };
  };

  return (
    <div className="admin-panel-inner">
      <div className="admin-chips" role="tablist" aria-label="Data types">
        {DATA_TYPES.map(([key, label, icon]) => (
          <button key={key} type="button" role="tab" aria-selected={type === key} className={cx('admin-chip', type === key && 'is-active')} onClick={() => setType(key)}>
            <Icon name={icon} size="sm" /> {label}
          </button>
        ))}
      </div>
      <div className="admin-toolbar admin-toolbar-wrap">
        {type === 'alerts' && (
          <label className="admin-filter">
            <span>Older than</span>
            <select value={olderThanDays} onChange={(event) => setOlderThanDays(event.target.value)} aria-label="Alert age filter">
              <option value="">Any date</option>
              <option value="7">7 days</option>
              <option value="30">30 days</option>
              <option value="60">60 days</option>
              <option value="90">90 days</option>
            </select>
          </label>
        )}
        <span className="admin-count">{data.total} item{data.total === 1 ? '' : 's'}</span>
        <div className="admin-toolbar-end">
          {type === 'test-data' ? (
            <Button variant="danger" icon="Trash2" disabled={data.total === 0} onClick={() => setDialog({ request: requestFor([], 'Delete ZZ-TEST test data') })}>Delete all ZZ-TEST data</Button>
          ) : (
            <>
              {type === 'alerts' && (
                <Button variant="secondary" icon="Trash2" disabled={data.total === 0} onClick={() => setDialog({ request: requestFor([], 'Delete all alerts matching the filter') })}>Delete all matching</Button>
              )}
              <Button variant="secondary" icon="RefreshCw" onClick={() => load()}>Refresh</Button>
            </>
          )}
        </div>
      </div>
      <BulkDeleteBar
        count={selected.length}
        onClear={() => setSelected([])}
        onDelete={() => setDialog({ request: requestFor(selected) })}
        note={type === 'teams' || type === 'channels' ? 'Typed confirmation and your password are required.' : 'Your password is required.'}
      />
      {error && <div className="admin-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{error}</span><Button variant="secondary" size="sm" onClick={load}>Try again</Button></div>}
      <div className="admin-table-wrap glass">
        <table className="admin-table">
          <thead>
            <tr>
              {type !== 'test-data' && (
                <th className="admin-col-check">
                  <SelectAllCell checked={allChecked} onChange={toggleAll} count={allIds.length} disabled={loading} />
                </th>
              )}
              <th>{type === 'sessions' ? 'Account' : type === 'reset-links' ? 'Account' : 'Item'}</th>
              <th>Details</th>
              <th>Time</th>
              <th className="admin-col-actions">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && data.items.length === 0 ? (
              <tr className="admin-empty-row"><td colSpan={5}><span className="admin-loading"><Spinner size={17} /> Loading…</span></td></tr>
            ) : data.items.length === 0 ? (
              <tr className="admin-empty-row"><td colSpan={5}>Nothing to show.</td></tr>
            ) : data.items.map((item) => (
              <tr key={item.id}>
                {type !== 'test-data' && (
                  <td className="admin-col-check"><CheckCell checked={selected.includes(item.id)} onChange={(checked) => toggle(item.id, checked)} label={`Select ${item.label}`} /></td>
                )}
                <td><div className="admin-user-cell"><strong>{item.kind ? `${item.kind}: ` : ''}{item.label}</strong>{item.meta && <span>{item.meta}</span>}</div></td>
                <td className="admin-nowrap">{item.lastActive ? `Last active ${formatDateTime(item.lastActive)}` : ''}</td>
                <td className="admin-nowrap">{formatDateTime(item.createdAt)}</td>
                <td className="admin-col-actions">
                  <button type="button" className="admin-action-btn is-danger" onClick={() => setDialog({ request: requestFor([item.id], `Delete ${type.replace('-', ' ')}`) })}>
                    <Icon name="Trash2" size={14} /> Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="admin-note"><Icon name="Lock" size={14} /> Every deletion needs a preview, your password and a typed confirmation. Deletes run in small batches inside the daily write budget. The audit log records who deleted what, how many and when. Deletion is permanent; no 7-day undo is offered because a soft-delete copy would add extra writes.</p>
      <DeleteDialog
        open={Boolean(dialog)}
        request={dialog?.request}
        onClose={() => { setDialog(null); }}
        onDone={() => { load(); }}
      />
      {toast ? null : null}
    </div>
  );
}
