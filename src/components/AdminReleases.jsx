import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import Switch from './ui/Switch.jsx';
import { useToast } from '../lib/context.jsx';
import { cx, errorText, formatDateTime } from '../lib/utils.js';
import { Button, Modal, Spinner } from './ui.jsx';
import { Icon } from './Icon.jsx';
import ReauthDialog from './ReauthDialog.jsx';
import ReleaseNotes from './ReleaseNotes.jsx';
import { RELEASE_CATEGORIES, lintReleaseLine, lintReleaseItems } from '../../shared/release-policy.js';

function emptyItems() {
  return [];
}

function statusLabel(release) {
  if (release.status === 'published') return release.hidden ? 'Hidden' : 'Published';
  return 'Draft';
}

function statusClass(release) {
  if (release.status === 'published') return release.hidden ? 'is-warn' : 'is-on';
  if (release.status === 'approved') return 'is-admin';
  return 'is-member';
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function ReleaseEditor({ draft, onClose, onSaved, availableNextVersion, onPublishSaved }) {
  const { toast } = useToast();
  const [form, setForm] = useState(() => ({ ...draft }));
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const isSaved = Boolean(form.id) && form.status !== 'new' && !form.isNew;

  const setField = (key, value) => setForm((previous) => ({ ...previous, [key]: value }));
  const items = form.items || [];

  const addItem = (category) => setForm((previous) => ({ ...previous, items: [...(previous.items || []), { category, text: '', description: '', userFacingConfirmed: false }] }));
  const updateItem = (index, key, value) => setForm((previous) => ({
    ...previous,
    items: (previous.items || []).map((item, itemIndex) => (itemIndex === index
      ? { ...item, [key]: value, ...(key === 'text' || key === 'description' ? { userFacingConfirmed: false } : {}) }
      : item)),
  }));
  const removeItem = (index) => setForm((previous) => ({ ...previous, items: (previous.items || []).filter((_, itemIndex) => itemIndex !== index) }));
  const moveItem = (index, direction) => setForm((previous) => {
    const list = [...(previous.items || [])];
    const category = list[index]?.category;
    let target = -1;
    for (let i = index + direction; i >= 0 && i < list.length; i += direction) {
      if (list[i]?.category === category) { target = i; break; }
    }
    if (target < 0) return previous;
    [list[index], list[target]] = [list[target], list[index]];
    return { ...previous, items: list };
  });

  const flaggedTerms = (item) => [...new Set([...lintReleaseLine(item?.text), ...lintReleaseLine(item?.description)])];
  const unconfirmedLint = items
    .map((item, index) => ({ item, index, terms: flaggedTerms(item) }))
    .filter(({ item, terms }) => terms.length > 0 && !item.userFacingConfirmed);
  const lintBlock = () => {
    if (unconfirmedLint.length === 0) return false;
    const first = unconfirmedLint[0];
    setError(`Line ${first.index + 1} mentions “${first.terms[0]}”, which may be an admin-only or internal topic. Edit the line or tick “This line is user-facing” before publishing.`);
    toast('Some release lines mention internal topics. Edit them or confirm they are user-facing.', 'error');
    return true;
  };

  const payload = () => ({
    version: String(form.version || '').trim(),
    title: String(form.title || '').trim(),
    date: form.date || todayIso(),
    needsMaintenance: Boolean(form.needsMaintenance),
    items: items
      .map((item) => ({ category: item.category, text: String(item.text || '').trim(), description: String(item.description || '') }))
      .filter((item) => item.text),
  });

  const save = async (silent = false) => {
    setSaving('save'); setError('');
    try {
      const body = payload();
      if (body.items.length === 0) throw new Error('Add at least one release item with a short line.');
      let result;
      if (form.id && !form.isNew) {
        result = await api(`/admin/releases/${form.id}`, { method: 'PATCH', body });
      } else {
        result = await api('/admin/releases', { method: 'POST', body: { ...body, correctionOf: form.correctionOf || undefined } });
      }
      const release = result.release;
      setForm({ ...release, isNew: false });
      if (!silent) toast(`Saved draft v${release.version}.`, 'success');
      await onSaved?.();
      return release;
    } catch (failure) {
      const text = errorText(failure, 'Could not save the release draft.');
      setError(text);
      if (!silent) toast(text, 'error');
      return null;
    } finally { setSaving(''); }
  };

  const approve = async () => {
    if (lintBlock()) return;
    const saved = await save(true);
    if (!saved) return;
    setSaving('approve');
    try {
      const result = await api(`/admin/releases/${saved.id}/approve`, { method: 'POST', body: {} });
      setForm({ ...result.release, isNew: false });
      toast(`Approved v${result.release.version}. It is not visible to users until you publish.`, 'success');
      await onSaved?.();
    } catch (failure) {
      toast(errorText(failure, 'Could not approve the release.'), 'error');
    } finally { setSaving(''); }
  };

  const startPublish = async () => {
    if (lintBlock()) return;
    const saved = await save(true);
    if (!saved) return;
    let ready = saved;
    if (ready.status === 'draft') {
      setSaving('publish');
      try {
        const result = await api(`/admin/releases/${saved.id}/approve`, { method: 'POST', body: {} });
        ready = result.release;
        setForm({ ...ready, isNew: false });
        await onSaved?.();
      } catch (failure) {
        toast(errorText(failure, 'Could not approve the release.'), 'error');
        setSaving('');
        return;
      } finally { setSaving(''); }
    }
    onPublishSaved?.(ready);
  };

  return (
    <div className="release-editor">
      {error && <div className="form-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{error}</span></div>}
      {form.correctionOf && (
        <div className="maintenance-warning" role="note"><Icon name="Info" size="sm" /><span>This is a correction draft. The published release stays unchanged; publish this new version to show the correction.</span></div>
      )}
      <div className="release-editor-grid">
        <div className="release-editor-fields">
          <div className="admin-form-grid">
            <label className="admin-field">
              <span>Version</span>
              <input value={form.version || ''} onChange={(event) => setField('version', event.target.value)} placeholder={availableNextVersion || '1.2.0'} maxLength={20} />
            </label>
            <label className="admin-field">
              <span>Date</span>
              <input type="date" value={form.date || todayIso()} onChange={(event) => setField('date', event.target.value)} />
            </label>
            <label className="admin-field admin-field-wide">
              <span>Title</span>
              <input value={form.title || ''} onChange={(event) => setField('title', event.target.value)} placeholder="Short release title" maxLength={120} />
            </label>
          </div>
          <label className="maintenance-opt release-needs-maint">
            <input type="checkbox" checked={Boolean(form.needsMaintenance)} onChange={(event) => setField('needsMaintenance', event.target.checked)} />
            <span>Needs maintenance mode when this release is deployed</span>
          </label>

          {RELEASE_CATEGORIES.map(({ key, label }) => {
            const indexed = items.map((item, index) => ({ item, index })).filter(({ item }) => item.category === key);
            return (
              <section key={key} className={`release-editor-group is-${key}`}>
                <div className="release-editor-group-head">
                  <h4>{label}</h4>
                  <Button variant="secondary" size="sm" icon="Plus" onClick={() => addItem(key)}>Add item</Button>
                </div>
                {indexed.length === 0 && <p className="admin-section-sub">No {label.toLowerCase()} items yet.</p>}
                {indexed.map(({ item, index }, position) => {
                  const terms = flaggedTerms(item);
                  return (
                  <div key={index} className={cx('release-item-row glass', terms.length > 0 && 'has-lint')}>
                    {terms.length > 0 && (
                      <div className="release-lint-warning" role="alert">
                        <Icon name="AlertTriangle" size="sm" />
                        <div>
                          <span>This line mentions “{terms.join('”, “')}”, which may be an admin-only or internal topic. Release notes must describe only what users can see or use. Edit the line or confirm it is user-facing before publishing.</span>
                          <label className="release-lint-confirm">
                            <input type="checkbox" checked={Boolean(item.userFacingConfirmed)} onChange={(event) => updateItem(index, 'userFacingConfirmed', event.target.checked)} />
                            <span>This line is user-facing</span>
                          </label>
                        </div>
                      </div>
                    )}
                    <div className="release-item-row-top">
                      <input
                        className="release-item-line" value={item.text || ''} maxLength={200}
                        onChange={(event) => updateItem(index, 'text', event.target.value)}
                        placeholder="Short plain-language line" aria-label={`${label} item line`}
                      />
                      <div className="release-item-buttons">
                        <button type="button" className="icon-btn" onClick={() => moveItem(index, -1)} disabled={position === 0} aria-label="Move item up" title="Move up"><Icon name="ArrowUp" size="sm" /></button>
                        <button type="button" className="icon-btn" onClick={() => moveItem(index, 1)} disabled={position === indexed.length - 1} aria-label="Move item down" title="Move down"><Icon name="ArrowDown" size="sm" /></button>
                        <button type="button" className="icon-btn is-danger" onClick={() => removeItem(index)} aria-label="Remove item" title="Remove item"><Icon name="Trash2" size="sm" /></button>
                      </div>
                    </div>
                    <textarea
                      rows={2} value={item.description || ''} maxLength={2000}
                      onChange={(event) => updateItem(index, 'description', event.target.value)}
                      placeholder="Optional longer description. Safe Markdown: **bold**, *italic*, `code`, [link](https://...)."
                      aria-label={`${label} item description`}
                    />
                  </div>
                  );
                })}
              </section>
            );
          })}
        </div>
        <aside className="release-editor-preview" aria-label="Live preview">
          <p className="admin-section-sub"><Icon name="Eye" size={14} /> Live preview — what users see</p>
          <div className="release-preview-card glass">
            <ReleaseNotes release={{ ...form, items: items.filter((item) => String(item.text || '').trim()) }} />
          </div>
        </aside>
      </div>

      <div className="admin-sheet-actions release-editor-actions">
        <Button variant="secondary" onClick={onClose} disabled={Boolean(saving)}>Close</Button>
        <Button variant="secondary" icon="Save" loading={saving === 'save'} onClick={() => save(false)}>Save as draft</Button>
        {(form.status === 'draft' || form.isNew || !form.status) && (
          <Button variant="secondary" icon="Check" loading={saving === 'approve'} onClick={approve}>Approve</Button>
        )}
        {(form.status === 'draft' || form.status === 'approved' || form.isNew || !form.status) && (
          <Button variant="primary" icon="Rocket" loading={saving === 'publish'} onClick={startPublish}>Approve and publish…</Button>
        )}
      </div>
    </div>
  );
}

export default function AdminReleases() {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState(null);
  const [authAction, setAuthAction] = useState(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [confirmInput, setConfirmInput] = useState('');
  const [emailSubscribers, setEmailSubscribers] = useState(false);
  const [postSystemHealth, setPostSystemHealth] = useState(false);
  const [confirmUserFacing, setConfirmUserFacing] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      setData(await api('/admin/releases'));
    } catch (failure) {
      setError(errorText(failure, 'Could not load releases.'));
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const releases = data?.releases || [];
  const nextVersion = data?.nextVersion || '1.0.0';

  const openNew = () => setEditor({
    isNew: true, version: nextVersion, title: '', date: todayIso(), needsMaintenance: false, items: emptyItems(), status: 'draft', correctionOf: '',
  });
  const openEdit = (release) => setEditor({ ...release, isNew: false });

  const openAuth = (action, release, extra = {}) => {
    setAuthAction({ action, release, ...extra });
    setDialogError(''); setDialogBusy(false); setConfirmInput('');
    setEmailSubscribers(false); setPostSystemHealth(false); setConfirmUserFacing(false);
  };

  const refresh = async () => { await load(); };

  const runAuthAction = async ({ password, totp }) => {
    if (!authAction) return;
    const { action, release } = authAction;
    setDialogBusy(true); setDialogError('');
    try {
      if (action === 'publish') {
        if (confirmInput.trim() !== release.version) {
          throw new Error(`Type the release version ${release.version} to confirm publishing.`);
        }
        const flagged = lintReleaseItems(release.items || []);
        if (flagged.length > 0 && !confirmUserFacing) {
          throw new Error('Tick the confirmation box to publish lines that may mention admin-only or internal topics.');
        }
        const result = await api(`/admin/releases/${release.id}/publish`, {
          method: 'POST',
          body: { password, totp, confirmVersion: release.version, emailSubscribers, postSystemHealth, ...(flagged.length > 0 ? { confirmUserFacing: true } : {}) },
        });
        const emailed = result.emailed;
        const emailText = emailed ? ` Emailed ${emailed.sent || 0} subscriber(s)${emailed.remaining ? `; ${emailed.remaining} queued` : ''}.` : '';
        toast(`Published v${release.version}.${emailText}`, 'success');
      } else if (action === 'unpublish') {
        await api(`/admin/releases/${release.id}/unpublish`, { method: 'POST', body: { password, totp } });
        toast(`Unpublished v${release.version}. It is hidden from users.`, 'success');
      } else if (action === 'delete') {
        if (confirmInput.trim() !== release.version) {
          throw new Error(`Type the release version ${release.version} to delete it.`);
        }
        await api(`/admin/releases/${release.id}`, { method: 'DELETE', body: { password, totp, confirm: true, confirmVersion: release.version } });
        toast(`Deleted v${release.version}.`, 'success');
      }
      setAuthAction(null);
      await refresh();
    } catch (failure) {
      setDialogError(errorText(failure, 'That action could not be completed.'));
    } finally { setDialogBusy(false); }
  };

  const createCorrection = async (release) => {
    try {
      const result = await api(`/admin/releases/${release.id}/correction`, { method: 'POST', body: {} });
      await refresh();
      setEditor({ ...result.release, isNew: false });
      toast(`Created correction draft v${result.release.version}.`, 'success');
    } catch (failure) {
      toast(errorText(failure, 'Could not create a correction.'), 'error');
    }
  };

  const approveFromList = async (release) => {
    try {
      const result = await api(`/admin/releases/${release.id}/approve`, { method: 'POST', body: {} });
      toast(`Approved v${result.release.version}.`, 'success');
      await refresh();
    } catch (failure) {
      toast(errorText(failure, 'Could not approve the release.'), 'error');
    }
  };

  const sorted = useMemo(() => releases, [releases]);

  return (
    <section className="admin-section" aria-labelledby="releases-title">
      <div className="admin-section-head">
        <div>
          <h2 id="releases-title" className="admin-section-title">Releases</h2>
          <p className="admin-section-sub">Write What&apos;s new notes. Drafts and approved releases stay hidden from users until you publish.</p>
        </div>
        <Button variant="primary" icon="Plus" onClick={openNew}>New release</Button>
      </div>

      {error && <div className="form-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{error}</span></div>}

      {loading ? (
        <p className="admin-dash-empty" role="status"><Spinner size={18} /> Loading releases…</p>
      ) : sorted.length === 0 ? (
        <p className="admin-dash-empty">No releases yet. Use New release to write the first one.</p>
      ) : (
        <div className="admin-table-wrap glass">
          <table className="admin-table releases-table">
            <thead>
              <tr><th>Version</th><th>Title</th><th>Date</th><th>Author</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {sorted.map((release) => (
                <tr key={release.id}>
                  <td><strong>v{release.version}</strong></td>
                  <td>
                    <span className="releases-title-cell">{release.title}</span>
                    {release.correctionOf && <span className="admin-pill is-member">Correction</span>}
                    {release.needsMaintenance && <span className="admin-pill is-warn">Needs maintenance</span>}
                  </td>
                  <td>{release.date}</td>
                  <td>{release.authorName || '—'}</td>
                  <td><span className={cx('admin-pill', statusClass(release))}>{statusLabel(release)}</span></td>
                  <td>
                    <div className="releases-row-actions">
                      {release.status !== 'published' && (
                        <Button variant="secondary" size="sm" icon="Pencil" onClick={() => openEdit(release)}>Edit</Button>
                      )}
                      {release.status === 'draft' && (
                        <Button variant="secondary" size="sm" icon="Check" onClick={() => approveFromList(release)}>Approve</Button>
                      )}
                      {(release.status === 'draft' || release.status === 'approved') && (
                        <Button variant="primary" size="sm" icon="Rocket" onClick={() => openAuth('publish', release)}>Publish…</Button>
                      )}
                      {release.status === 'published' && !release.hidden && (
                        <>
                          <Button variant="secondary" size="sm" icon="Power" onClick={() => openAuth('unpublish', release)}>Hide…</Button>
                          <Button variant="secondary" size="sm" icon="Pencil" onClick={() => createCorrection(release)}>Create correction</Button>
                        </>
                      )}
                      {release.status === 'published' && release.hidden && (
                        <Button variant="primary" size="sm" icon="Rocket" onClick={() => openAuth('publish', release)}>Publish again…</Button>
                      )}
                      <Button variant="danger" size="sm" icon="Trash2" onClick={() => openAuth('delete', release)}>Delete…</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editor && (
        <Modal
          open
          onClose={() => setEditor(null)}
          title={editor.isNew ? 'New release' : editor.status === 'published' ? `Correction v${editor.version}` : `Edit v${editor.version}`}
          subtitle={editor.isNew ? `Suggested version: ${nextVersion}` : `Author: ${editor.authorName || 'you'}`}
          size="xl"
          className="release-editor-modal"
        >
          <ReleaseEditor
            draft={editor}
            availableNextVersion={nextVersion}
            onClose={() => setEditor(null)}
            onSaved={refresh}
            onPublishSaved={(release) => { setEditor(null); openAuth('publish', release); }}
          />
        </Modal>
      )}

      {authAction && (
        <ReauthDialog
          open
          title={authAction.action === 'publish' ? `Publish v${authAction.release.version}` : authAction.action === 'unpublish' ? `Hide v${authAction.release.version}` : `Delete v${authAction.release.version}`}
          description={authAction.action === 'publish'
            ? 'Publishing makes this release visible to all users.'
            : authAction.action === 'unpublish'
              ? 'The release stays stored but users no longer see it.'
              : 'This permanently deletes the release and its items.'}
          confirmLabel={authAction.action === 'publish' ? 'Publish release' : authAction.action === 'unpublish' ? 'Hide release' : 'Delete release'}
          danger={authAction.action !== 'publish'}
          holdConfirm
          busy={dialogBusy}
          error={dialogError}
          onCancel={() => !dialogBusy && setAuthAction(null)}
          onConfirm={runAuthAction}
        >
          {authAction.action === 'publish' && (
            <>
              <div className="field">
                <label className="field-label" htmlFor="publish-confirm">Type <strong>{authAction.release.version}</strong> to confirm publishing</label>
                <div className="input-shell"><input id="publish-confirm" value={confirmInput} onChange={(event) => setConfirmInput(event.target.value)} placeholder={authAction.release.version} autoComplete="off" /></div>
              </div>
              {(() => {
                const flagged = lintReleaseItems(authAction.release.items || []);
                if (flagged.length === 0) return null;
                const terms = [...new Set(flagged.flatMap((entry) => entry.terms))];
                return (
                  <div className="release-lint-warning" role="alert">
                    <Icon name="AlertTriangle" size="sm" />
                    <div>
                      <span>This release mentions “{terms.join('”, “')}”, which may be admin-only or internal topics. Confirm that every line describes only what users can see or use.</span>
                      <label className="release-lint-confirm">
                        <input type="checkbox" checked={confirmUserFacing} onChange={(event) => setConfirmUserFacing(event.target.checked)} />
                        <span>These lines are user-facing</span>
                      </label>
                    </div>
                  </div>
                );
              })()}
              <div className="maintenance-opt maintenance-opt-switch"><span>Also email subscribers (opted in to release emails)</span><Switch checked={emailSubscribers} onChange={setEmailSubscribers} ariaLabel="Also email subscribers" tone="success" /></div>
              <div className="maintenance-opt maintenance-opt-switch"><span>Also post to the system-health channel</span><Switch checked={postSystemHealth} onChange={setPostSystemHealth} ariaLabel="Also post to the system-health channel" tone="success" /></div>
            </>
          )}
          {(authAction.action === 'unpublish' || authAction.action === 'delete') && (
            <div className="field">
              <label className="field-label" htmlFor="release-confirm">Type <strong>{authAction.release.version}</strong> to confirm</label>
              <div className="input-shell"><input id="release-confirm" value={confirmInput} onChange={(event) => setConfirmInput(event.target.value)} placeholder={authAction.release.version} autoComplete="off" /></div>
            </div>
          )}
        </ReauthDialog>
      )}
    </section>
  );
}
