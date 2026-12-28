import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { on, emit } from '../lib/bus.js';
import { useToast } from '../lib/context.jsx';
import { cx, errorText, prefersReducedMotion } from '../lib/utils.js';
import { Icon } from './Icon.jsx';

const AUTO_DISMISS_MS = 6000;
const BURST_GAP_MS = 3000;
const MAX_LINES = 6;

// Remove URLs and token-like strings so no webhook URL or secret shows in a notification.
export function notifySafeText(value) {
  let text = String(value ?? '');
  text = text.replace(/https?:\/\/\S+/gi, '[link]');
  text = text.replace(/\/api\/hooks\/\S+/gi, '[link]');
  text = text.replace(/\b[a-z0-9_-]{28,}\b/gi, '[hidden]');
  return text;
}

export function cardTextLines(card) {
  const lines = [];
  const push = (value) => {
    const text = notifySafeText(value).replace(/\s+/g, ' ').trim();
    if (text && !lines.includes(text)) lines.push(text);
  };
  const walk = (node, depth = 0) => {
    if (!node || depth > 8 || lines.length >= MAX_LINES) return;
    if (typeof node === 'string') { push(node); return; }
    if (Array.isArray(node)) { node.forEach((item) => walk(item, depth + 1)); return; }
    if (typeof node !== 'object') return;
    if (node.type === 'TextBlock' || node.type === 'FactSet' || node.type === 'Column' || node.type === 'ColumnSet' || node.type === 'Container' || node.type === 'ActionSet' || node.type === 'Table' || node.type === 'RichTextBlock') {
      if (node.text) push(node.text);
      if (Array.isArray(node.facts)) {
        for (const fact of node.facts) {
          if (lines.length >= MAX_LINES) break;
          if (fact?.title || fact?.value) push(`${fact.title || ''} ${fact.value || ''}`.trim());
        }
      }
      if (Array.isArray(node.cells)) node.cells.forEach((cell) => walk(cell, depth + 1));
      if (Array.isArray(node.columns)) node.columns.forEach((col) => walk(col, depth + 1));
      if (Array.isArray(node.items)) node.items.forEach((item) => walk(item, depth + 1));
      if (node.inlines) walk(node.inlines, depth + 1);
    } else if (node.type === 'RichTextBlock' && Array.isArray(node.inlines)) {
      walk(node.inlines, depth + 1);
    } else if (Array.isArray(node.body)) {
      node.body.forEach((item) => walk(item, depth + 1));
    } else if (Array.isArray(node.actions)) {
      // Actions stay in the channel view, not in the notification preview.
    } else if (typeof node.text === 'string') {
      push(node.text);
    }
  };
  if (card && typeof card === 'object') walk(card.body || card);
  return lines.slice(0, MAX_LINES);
}

function alertLines(alert) {
  const fromCard = cardTextLines(alert.card);
  if (fromCard.length > 0) return fromCard;
  const text = [alert.title, alert.details].filter(Boolean).map(notifySafeText).join('\n');
  return text.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, MAX_LINES);
}

function anySheetOpen() {
  return Boolean(document.querySelector('.modal-layer, .fb-layer, .admin-sheet-backdrop'));
}

function TimeLabel({ createdAt }) {
  const date = createdAt ? new Date(Number(createdAt)) : null;
  const valid = date && !Number.isNaN(date.getTime());
  if (!valid) return null;
  const now = Date.now();
  const diff = Math.max(0, Math.round((now - date.getTime()) / 1000));
  const label = diff < 45 ? 'just now' : diff < 3600 ? `${Math.round(diff / 60)} min ago` : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return <span title={date.toLocaleString()}>{label}</span>;
}

/**
 * Top-centre notification island (Dynamic Island-style pill) for new alert posts.
 * Compact -> expanded morph on hover, click or keyboard focus.
 * Reply posts to the alert's thread through the reply API.
 */
export default function AlertIsland({
  user, channels, activeChannelId, maintenanceEnabled, notificationsEnabled, onMuteChannel,
}) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [queue, setQueue] = useState([]);
  const [index, setIndex] = useState(0);
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replyState, setReplyState] = useState('idle'); // idle | sending | sent | error
  const [replyError, setReplyError] = useState('');

  const queueRef = useRef([]);
  const bufferRef = useRef([]);
  const lastShownRef = useRef(0);
  const burstTimerRef = useRef(null);
  const activeChannelRef = useRef(activeChannelId);
  const channelsRef = useRef(channels);
  const enabledRef = useRef(notificationsEnabled && !maintenanceEnabled);
  const mountedRef = useRef(true);

  activeChannelRef.current = activeChannelId;
  channelsRef.current = channels;
  enabledRef.current = notificationsEnabled && !maintenanceEnabled;
  queueRef.current = queue;

  const current = queue[Math.min(index, Math.max(0, queue.length - 1))] || null;
  const expanded = Boolean(current) && (pinned || hovered || focused || replyOpen || replyState === 'sending' || replyState === 'sent' || replyState === 'error');
  const paused = hovered || focused || replyOpen || replyState === 'sending' || pinned;

  const setQueueBoth = useCallback((updater) => {
    setQueue((previous) => {
      const next = typeof updater === 'function' ? updater(previous) : updater;
      queueRef.current = next;
      return next;
    });
  }, []);

  const dismissCurrent = useCallback(() => {
    setQueueBoth((previous) => {
      const next = previous.slice(1);
      if (next.length === 0) {
        setIndex(0);
      } else {
        setIndex(0);
      }
      return next;
    });
    setPinned(false);
    setReplyOpen(false);
    setReplyText('');
    setReplyState('idle');
    setReplyError('');
  }, [setQueueBoth]);

  const dismissChannel = useCallback((channelId) => {
    setQueueBoth((previous) => previous.filter((item) => item.channelId !== channelId));
    setIndex(0);
  }, [setQueueBoth]);

  const eligible = useCallback((alert) => {
    if (!alert || !alert.id || !enabledRef.current) return null;
    if (alert.channelId === activeChannelRef.current) return null; // viewing this channel already
    if (maintenanceEnabled) return null;
    if (anySheetOpen()) return null;
    const channel = channelsRef.current.find((item) => item.id === alert.channelId);
    if (!channel || channel.hidden) return null;
    if (channel.muted || channel.notificationLevel === 'mute') return null;
    return channel;
  }, [maintenanceEnabled]);

  const showDesktop = useCallback((alert, channel) => {
    if (typeof document === 'undefined' || !document.hidden) return;
    if (typeof Notification === 'undefined') return;
    if (Notification.permission !== 'granted') return;
    try {
      const lines = alertLines(alert);
      const title = `${notifySafeText(alert.workflowName || 'Alert')} · #${channel?.name || 'channel'}`;
      const body = lines.slice(0, 3).join('\n') || notifySafeText(alert.title || 'New alert');
      const notification = new Notification(title, { body, tag: `flowteams-alert-${alert.id}`, renotify: false });
      notification.onclick = () => {
        try { window.focus(); } catch { /* ignore */ }
        navigate(`/app/channels/${alert.channelId}?alert=${alert.id}`);
        notification.close();
      };
    } catch { /* system notifications are optional */ }
  }, [navigate]);

  const flush = useCallback(() => {
    if (burstTimerRef.current) { clearTimeout(burstTimerRef.current); burstTimerRef.current = null; }
    const pending = bufferRef.current;
    if (pending.length === 0) return;
    bufferRef.current = [];
    lastShownRef.current = Date.now();
    setQueueBoth((previous) => {
      const known = new Set(previous.map((item) => item.id));
      const fresh = pending.filter((item) => !known.has(item.id));
      return [...previous, ...fresh];
    });
    setIndex(0);
    const channel = pending[0].__channel;
    if (channel) showDesktop(pending[0], channel);
  }, [setQueueBoth, showDesktop]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
    };
  }, []);

  useEffect(() => on('alert.created', (event) => {
    const alert = event?.alert;
    const channel = eligible(alert);
    if (!channel) return;
    if (alert.channelId === activeChannelRef.current) return;
    const item = { ...alert, __channel: channel };
    bufferRef.current.push(item);
    // At most one pill flush per 3 seconds; the rest are grouped into the same pill.
    if (!burstTimerRef.current) {
      const wait = Math.max(0, BURST_GAP_MS - (Date.now() - lastShownRef.current));
      if (wait === 0) flush();
      else burstTimerRef.current = setTimeout(flush, wait);
    }
  }), [eligible, flush]);

  // Opening a channel hides any queued alert for that channel at once.
  useEffect(() => {
    if (!activeChannelId) return;
    bufferRef.current = bufferRef.current.filter((item) => item.channelId !== activeChannelId);
    setQueueBoth((previous) => previous.filter((item) => item.channelId !== activeChannelId));
    setIndex(0);
  }, [activeChannelId, setQueueBoth]);

  // Auto-dismiss after 6 seconds unless hovered, focused or typing a reply.
  useEffect(() => {
    if (!current || paused) return undefined;
    const timer = setTimeout(() => {
      if (mountedRef.current) dismissCurrent();
    }, AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [current, paused, dismissCurrent, queue.length]);

  // Close the reply box if the alert changes.
  useEffect(() => {
    setReplyOpen(false);
    setReplyText('');
    setReplyState('idle');
    setReplyError('');
  }, [current?.id]);

  const openAlert = () => {
    if (!current) return;
    const id = current.id;
    const channelId = current.channelId;
    dismissCurrent();
    navigate(`/app/channels/${channelId}?alert=${id}`);
  };

  const muteChannel = async () => {
    if (!current) return;
    const channel = current.__channel || channelsRef.current.find((item) => item.id === current.channelId);
    const channelId = current.channelId;
    dismissChannel(channelId);
    if (onMuteChannel) { onMuteChannel(channelId); return; }
    try {
      await api(`/channels/${channelId}/prefs`, { method: 'POST', body: { notificationLevel: 'mute' } });
      toast(`#${channel?.name || 'Channel'} muted.`, 'success');
    } catch (failure) {
      toast(errorText(failure, 'Could not mute this channel.'), 'error');
    }
  };

  const sendReply = async () => {
    if (!current || replyState === 'sending') return;
    const text = replyText.trim();
    if (!text) return;
    setReplyState('sending');
    setReplyError('');
    try {
      const result = await api(`/alerts/${current.id}/replies`, { method: 'POST', body: { text } });
      emit('alert.reply.local', { channelId: current.channelId, alertId: current.id, reply: result.reply });
      setReplyText('');
      setReplyState('sent');
      const shownId = current.id;
      setTimeout(() => {
        if (!mountedRef.current) return;
        setReplyState((state) => (state === 'sent' ? 'idle' : state));
        setReplyOpen(false);
        if (queueRef.current[0]?.id === shownId) dismissCurrent();
      }, 1200);
    } catch (failure) {
      setReplyState('error');
      setReplyError(errorText(failure, 'The reply was not sent.'));
    }
  };

  const onPillKeyDown = (event) => {
    if (!current) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (replyOpen) { setReplyOpen(false); setReplyText(''); setReplyState('idle'); setReplyError(''); }
      else dismissCurrent();
    } else if (event.key === 'ArrowRight' && queue.length > 1) {
      event.preventDefault();
      setIndex((value) => (value + 1) % queue.length);
    } else if (event.key === 'ArrowLeft' && queue.length > 1) {
      event.preventDefault();
      setIndex((value) => (value - 1 + queue.length) % queue.length);
    }
  };

  const lines = useMemo(() => (current ? alertLines(current) : []), [current]);
  const firstLine = useMemo(() => {
    if (!current) return '';
    return alertLines(current)[0] || notifySafeText(current.title || 'New alert');
  }, [current]);
  const channelName = current?.__channel?.name || channelsRef.current.find((item) => item.id === current?.channelId)?.name || 'channel';

  if (!current) return null;

  const statusLabel = current.status || 'triggered';
  const severity = current.severity || '';

  return (
    <div className="alert-island-layer" aria-live="polite" aria-atomic="false">
      <section
        className={cx('alert-island glass', expanded && 'is-expanded', `status-${statusLabel}`)}
        role="status"
        aria-label={`New alert${queue.length > 1 ? `, ${queue.length} new alerts` : ''}`}
        data-testid="alert-island"
        tabIndex={0}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
        onClick={(event) => {
          if (event.target.closest('button, input, a')) return;
          setPinned((value) => !value);
        }}
        onKeyDown={onPillKeyDown}
      >
        <div className="alert-island-compact">
          <span className={cx('alert-island-dot', `severity-${severity.toLowerCase()}`)} aria-hidden="true" />
          <span className="alert-island-workflow">{notifySafeText(current.workflowName || 'Workflow')}</span>
          <span className="alert-island-sep" aria-hidden="true">·</span>
          <span className="alert-island-channel">#{channelName}</span>
          {!expanded && <span className="alert-island-first">{firstLine}</span>}
          {queue.length > 1 && (
            <span className="alert-island-counter" aria-label={`${queue.length} new alerts`}>
              <button
                type="button"
                className="island-step"
                aria-label="Previous alert"
                onClick={() => setIndex((value) => (value - 1 + queue.length) % queue.length)}
              >
                <Icon name="ChevronLeft" size={13} />
              </button>
              <span>{index + 1} of {queue.length}</span>
              <button
                type="button"
                className="island-step"
                aria-label="Next alert"
                onClick={() => setIndex((value) => (value + 1) % queue.length)}
              >
                <Icon name="ChevronRight" size={13} />
              </button>
            </span>
          )}
          {queue.length === 1 && <span className="alert-island-new">1 new alert</span>}
        </div>

        {expanded && (
          <div className="alert-island-expanded">
            <header className="island-head">
              <div className="island-head-title">
                <span className={cx('alert-island-dot', `severity-${severity.toLowerCase()}`)} aria-hidden="true" />
                <strong>#{channelName}</strong>
                <span className="island-dot-sep" aria-hidden="true">·</span>
                <span>{notifySafeText(current.workflowName || 'Workflow')}</span>
              </div>
              <div className="island-meta">
                <TimeLabel createdAt={current.createdAt} />
                <span className={cx('island-status', `is-${statusLabel}`)}>{statusLabel}</span>
                {severity && <span className={cx('island-severity', `severity-${severity.toLowerCase()}`)}>{notifySafeText(severity)}</span>}
              </div>
            </header>

            <div className="island-lines">
              {lines.map((line, position) => <p key={`${position}-${line.slice(0, 24)}`}>{line}</p>)}
              {lines.length === 0 && <p>{notifySafeText(current.title || 'New alert')}</p>}
            </div>

            {replyOpen ? (
              <form
                className="island-reply"
                onSubmit={(event) => { event.preventDefault(); sendReply(); }}
              >
                {replyState === 'sent' ? (
                  <span className="island-reply-sent" role="status"><Icon name="Check" size={15} /> Reply sent</span>
                ) : (
                  <>
                    <input
                      type="text"
                      className="island-reply-input"
                      value={replyText}
                      maxLength={280}
                      placeholder="Write a reply…"
                      aria-label="Reply text"
                      autoFocus
                      disabled={replyState === 'sending'}
                      onChange={(event) => { setReplyText(event.target.value); if (replyState === 'error') { setReplyState('idle'); setReplyError(''); } }}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          event.stopPropagation();
                          setReplyOpen(false);
                          setReplyText('');
                          setReplyState('idle');
                          setReplyError('');
                        }
                      }}
                    />
                    {replyState === 'error' ? (
                      <button type="button" className="island-btn is-primary" onClick={sendReply}>
                        <Icon name="RotateCw" size={13} /> Retry
                      </button>
                    ) : (
                      <button type="submit" className="island-btn is-primary" disabled={!replyText.trim() || replyState === 'sending'}>
                        <Icon name="Send" size={13} /> {replyState === 'sending' ? 'Sending…' : 'Send'}
                      </button>
                    )}
                  </>
                )}
                {replyState === 'error' && <span className="island-reply-error" role="alert">{replyError}</span>}
              </form>
            ) : (
              <div className="island-actions">
                <button type="button" className="island-btn is-primary" onClick={openAlert}><Icon name="ExternalLink" size={13} /> Open</button>
                <button type="button" className="island-btn" onClick={() => { setReplyOpen(true); setReplyState('idle'); setReplyError(''); }}><Icon name="Reply" size={13} /> Reply</button>
                <button type="button" className="island-btn" onClick={muteChannel}><Icon name="VolumeX" size={13} /> Mute channel</button>
                <button type="button" className="island-btn" onClick={dismissCurrent}><Icon name="X" size={13} /> Dismiss</button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
