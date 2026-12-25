import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { Button, Modal } from './ui.jsx';
import { Icon } from './Icon.jsx';
import ReleaseNotes from './ReleaseNotes.jsx';

export function seenKey(userId) {
  return `ft:seenReleases:${userId || 'anon'}`;
}

export function readSeenReleases(userId) {
  try {
    const parsed = JSON.parse(localStorage.getItem(seenKey(userId)) || '[]');
    return Array.isArray(parsed) ? parsed.filter((value) => typeof value === 'string') : [];
  } catch {
    return [];
  }
}

export function markReleaseSeen(userId, releaseId) {
  if (!userId || !releaseId) return;
  try {
    const current = readSeenReleases(userId);
    if (current.includes(releaseId)) return;
    const next = [...current, releaseId].slice(-100);
    localStorage.setItem(seenKey(userId), JSON.stringify(next));
  } catch { /* storage is optional */ }
}

function busyWithForm() {
  if (typeof document === 'undefined') return false;
  if (document.querySelector('.modal-layer, .fb-layer, .admin-sheet-backdrop, [role="dialog"][aria-modal="true"]')) return true;
  const active = document.activeElement;
  if (active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) return true;
  if (active && active.isContentEditable) return true;
  return false;
}

/**
 * Glass sheet that lists published releases, newest first, with a Got it button.
 */
export function WhatsNewSheet({ open, onClose, onMarkSeen, latestReleaseId = '' }) {
  const [releases, setReleases] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (before = null) => {
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({ limit: '5' });
      if (before) query.set('before', String(before));
      const data = await api(`/releases?${query.toString()}`);
      setReleases((previous) => (before ? [...previous, ...(data.releases || [])] : (data.releases || [])));
      setHasMore(Boolean(data.hasMore));
      setNextBefore(data.nextBefore || null);
      if (!before && data.releases?.[0]?.id) onMarkSeen?.(data.releases[0].id);
    } catch (failure) {
      setError(failure?.message || 'Could not load release notes.');
    } finally {
      setLoading(false);
    }
  }, [onMarkSeen]);

  useEffect(() => {
    if (open) load(null);
  }, [open, load]);

  const gotIt = () => {
    if (latestReleaseId) onMarkSeen?.(latestReleaseId);
    if (releases?.[0]?.id) onMarkSeen?.(releases[0].id);
    onClose?.();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="What's new"
      subtitle="FlowTeams release notes, newest first."
      size="lg"
      footer={<Button variant="primary" icon="Check" onClick={gotIt}>Got it</Button>}
    >
      <div className="whatsnew-sheet">
        {error && <div className="form-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{error}</span></div>}
        {releases.length === 0 && !loading && !error && (
          <p className="whatsnew-empty">No release notes are published yet. New updates will appear here.</p>
        )}
        {releases.map((release) => (
          <div key={release.id} className="whatsnew-release glass">
            <ReleaseNotes release={release} />
          </div>
        ))}
        {hasMore && (
          <div className="whatsnew-more">
            <Button variant="secondary" loading={loading} onClick={() => load(nextBefore)}>Load older releases</Button>
          </div>
        )}
        {loading && !releases.length && <p className="whatsnew-empty" role="status">Loading release notes…</p>}
      </div>
    </Modal>
  );
}

/**
 * Single dismissible popup for the newest unseen release. It waits while a modal or
 * a form field is in use and never shows for the same release twice.
 */
export function WhatsNewPopup({ release, userId, onDismiss }) {
  const [visible, setVisible] = useState(false);
  const dismissed = useRef(false);

  useEffect(() => {
    if (!release) return undefined;
    let cancelled = false;
    const check = () => {
      if (cancelled || dismissed.current) return;
      if (busyWithForm()) return;
      setVisible(true);
      clearInterval(timer);
    };
    const timer = setInterval(check, 700);
    check();
    return () => { cancelled = true; clearInterval(timer); };
  }, [release]);

  if (!release) return null;

  const close = () => {
    dismissed.current = true;
    setVisible(false);
    markReleaseSeen(userId, release.id);
    onDismiss?.();
  };

  return (
    <Modal
      open={visible}
      onClose={close}
      title="What's new"
      subtitle={`FlowTeams v${release.version} is here.`}
      size="md"
      className="whatsnew-popup"
      footer={<Button variant="primary" icon="Check" onClick={close}>Got it</Button>}
    >
      <div className="whatsnew-popup-body">
        <ReleaseNotes release={release} compact />
      </div>
    </Modal>
  );
}
