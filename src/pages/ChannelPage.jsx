import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { on } from '../lib/bus.js';
import { useApp } from '../lib/auth.jsx';
import { useToast } from '../lib/context.jsx';
import {
  copyText, cx, errorText, prefersReducedMotion,
} from '../lib/utils.js';
import { Icon } from '../components/Icon.jsx';
import { Avatar, Button, IconButton, LogoMark, MenuItem, PopMenu, Spinner } from '../components/ui.jsx';
import AlertCard from '../components/AlertCard.jsx';
import EmojiPicker, { burstEmoji } from '../components/EmojiPicker.jsx';
import StepFlowPanel from '../components/StepFlow.jsx';
import { ManageChannelDialog, SnippetsDialog } from '../components/ChannelDialogs.jsx';
import { WorkflowsHubDialog } from '../components/WorkflowDialogs.jsx';

// ---------------------------------------------------------------------------
// One full alert post: every field is shown at once
// ---------------------------------------------------------------------------

function readLocal(key, fallback = '') {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

function writeLocal(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { /* storage is optional */ }
}

function AlertRow({ alert, isNew, onSubmit, highlighted = false }) {
  const { user } = useApp();
  const { toast } = useToast();
  const [reactions, setReactions] = useState(() => alert.reactions || []);
  const [replies, setReplies] = useState(() => alert.replies || []);
  const [pickerOpen, setPickerOpen] = useState(false);
  const reactBtnRef = useRef(null);
  const [replyOpen, setReplyOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [replyError, setReplyError] = useState('');
  const pendingRef = useRef(new Set());

  useEffect(() => { setReactions(alert.reactions || []); }, [alert.id, alert.reactions]);
  useEffect(() => { setReplies(alert.replies || []); }, [alert.id, alert.replies]);

  const setReaction = async (emoji, active) => {
    const key = `${alert.id}:${emoji}`;
    if (pendingRef.current.has(key)) return;
    pendingRef.current.add(key);
    if (active) burstEmoji(reactBtnRef.current);
    try {
      const result = await api(`/alerts/${alert.id}/reactions`, { method: 'POST', body: { emoji, active } });
      setReactions(result.reactions || []);
    } catch (failure) {
      toast(errorText(failure, 'Your reaction was not saved.'), 'error');
    } finally {
      pendingRef.current.delete(key);
    }
  };

  const toggleEmoji = (emoji) => {
    const existing = reactions.find((item) => item.emoji === emoji);
    const mine = Boolean(existing?.users?.some((person) => person.id === user?.id));
    return setReaction(emoji, !mine);
  };

  const submitReply = async (event) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || replyBusy) return;
    setReplyBusy(true);
    setReplyError('');
    try {
      const result = await api(`/alerts/${alert.id}/replies`, { method: 'POST', body: { text } });
      const reply = result.reply;
      setReplies((items) => (items.some((item) => item.id === reply.id) ? items : [...items, reply]));
      setDraft('');
      setReplyOpen(false);
    } catch (failure) {
      setReplyError(errorText(failure, 'Your reply was not sent.'));
    } finally {
      setReplyBusy(false);
    }
  };

  return (
    <article
      className={cx('alert-row', 'alert-post', 'glass', `status-${alert.status}`, isNew && 'is-new', highlighted && 'is-highlighted')}
      data-testid="alert-row"
      data-status={alert.status}
      data-incident={alert.incidentNumber}
      data-alert-id={alert.id}
    >
      <div className="alert-avatar" aria-hidden="true">
        <Avatar name={alert.workflowName} size="sm" />
      </div>
      <div className="alert-content">
        <AlertCard alert={alert} onSubmit={onSubmit} isNew={isNew} />

        <div className="alert-actions">
          <button
            ref={reactBtnRef}
            type="button"
            className={cx('post-action', pickerOpen && 'is-active')}
            aria-haspopup="dialog"
            aria-expanded={pickerOpen}
            title="React with an emoji"
            onClick={() => setPickerOpen((value) => !value)}
          >
            <Icon name="SmilePlus" size={14} />
            <span>React</span>
          </button>
          {reactions.map((reaction) => {
            const mine = Boolean(reaction.users?.some((person) => person.id === user?.id));
            const names = (reaction.users || []).map((person) => person.name).join(', ');
            return (
              <button
                key={reaction.emoji}
                type="button"
                className={cx('reaction-pill', mine && 'is-mine')}
                aria-pressed={mine}
                aria-label={`${reaction.emoji} ${reaction.count} ${reaction.count === 1 ? 'reaction' : 'reactions'} from ${names}${mine ? '. Click to remove your reaction.' : '. Click to react.'}`}
                title={names ? `${names}` : 'Reaction'}
                onClick={() => toggleEmoji(reaction.emoji)}
              >
                <span className="reaction-emoji" aria-hidden="true">{reaction.emoji}</span>
                <span className="reaction-count">{reaction.count}</span>
              </button>
            );
          })}
          <EmojiPicker
            open={pickerOpen}
            anchorEl={reactBtnRef.current}
            onPick={(emoji) => toggleEmoji(emoji)}
            onRecentPick={(emoji) => toggleEmoji(emoji)}
            onClose={() => setPickerOpen(false)}
          />
          <button
            type="button"
            className="post-action"
            aria-expanded={replyOpen}
            title="Reply to this alert"
            onClick={() => { setReplyOpen((value) => !value); setReplyError(''); }}
          >
            <Icon name="CornerDownRight" size={14} />
            <span>Reply</span>
          </button>
        </div>

        {replyOpen && (
          <form className="alert-reply-form" onSubmit={submitReply}>
            <input
              className="alert-reply-input"
              type="text"
              value={draft}
              onChange={(event) => { setDraft(event.target.value); if (replyError) setReplyError(''); }}
              placeholder="Write a short reply…"
              aria-label="Reply text"
              maxLength={280}
              autoFocus
              disabled={replyBusy}
            />
            <Button type="submit" variant="primary" size="sm" loading={replyBusy} disabled={!draft.trim()}>{replyError ? 'Retry' : 'Send'}</Button>
            {replyError && <span className="alert-reply-error" role="alert">{replyError}</span>}
          </form>
        )}
        {replies.length > 0 && (
          <div className="alert-replies" data-testid="alert-replies">
            {replies.map((reply) => (
              <p key={reply.id} className="alert-reply-line"><strong>{reply.name}</strong> {reply.text}</p>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Channel view
// ---------------------------------------------------------------------------

export default function ChannelPage({ channel, team, refreshBoot, clearUnread, onOpenCreateChannel }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const targetAlertId = searchParams.get('alert') || '';
  const [highlightId, setHighlightId] = useState('');
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [initialized, setInitialized] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [newPill, setNewPill] = useState(0);
  const [newIds, setNewIds] = useState(() => new Set());
  const [workflows, setWorkflows] = useState([]);
  const [workflowsLoading, setWorkflowsLoading] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState(null);
  const [prefsBusy, setPrefsBusy] = useState(false);

  const [hubOpen, setHubOpen] = useState(false);
  const [hubOrigin, setHubOrigin] = useState(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [manageOrigin, setManageOrigin] = useState(null);
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [snippetsOrigin, setSnippetsOrigin] = useState(null);
  const [testFlow, setTestFlow] = useState(null);
  const testFlowSeq = useRef(0);

  const scrollRef = useRef(null);
  const sentinelRef = useRef(null);
  const atBottomRef = useRef(true);
  const loadingOlderRef = useRef(false);
  const hasMoreRef = useRef(false);
  const alertsRef = useRef([]);
  const newPillRef = useRef(0);
  const pendingAdjustRef = useRef(null);
  const liveScrollRef = useRef(false);
  const newIdTimersRef = useRef(new Set());
  const animBudgetRef = useRef({ start: 0, count: 0 });
  const feedReadyRef = useRef('');
  const channelIdRef = useRef(channel.id);
  channelIdRef.current = channel.id;
  hasMoreRef.current = hasMore;

  useEffect(() => () => {
    for (const timer of newIdTimersRef.current) clearTimeout(timer);
    newIdTimersRef.current.clear();
  }, []);
  newPillRef.current = newPill;
  alertsRef.current = alerts;

  const channelId = channel.id;
  const isOwner = Boolean(channel.isOwner || team?.role === 'Owner');
  const activeWorkflow = useMemo(() => workflows.find((workflow) => workflow.active) || null, [workflows]);

  // Load the newest page when the channel opens.
  useEffect(() => {
    let cancelled = false;
    setAlerts([]);
    alertsRef.current = [];
    setNewIds(new Set());
    setNewPill(0);
    setTestFlow(null);
    animBudgetRef.current = { start: 0, count: 0 };
    setError('');
    setLoading(true);
    setInitialized(false);
    setHasMore(false);
    hasMoreRef.current = false;
    setLoadingOlder(false);
    loadingOlderRef.current = false;
    atBottomRef.current = true;
    pendingAdjustRef.current = null;
    clearUnread?.(channelId);
    api(`/channels/${channelId}/alerts?limit=25`)
      .then((data) => {
        if (cancelled) return;
        const list = data.alerts || [];
        alertsRef.current = list;
        setAlerts(list);
        setHasMore(Boolean(data.hasMore));
        setLoading(false);
        setInitialized(true);
      })
      .catch((failure) => {
        if (cancelled) return;
        setError(errorText(failure, 'We could not load alerts for this channel.'));
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [channelId, clearUnread]);

  // Opening a channel scrolls to the newest alert.
  useEffect(() => {
    if (!initialized || loading) return;
    if (feedReadyRef.current === channelId) return;
    feedReadyRef.current = channelId;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
      atBottomRef.current = true;
    }
  }, [initialized, loading, channelId, alerts.length]);

  // Keep scroll position steady when older alerts are prepended.
  useEffect(() => {
    const pending = pendingAdjustRef.current;
    if (!pending) return;
    pendingAdjustRef.current = null;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = pending.prevTop + (el.scrollHeight - pending.prevHeight);
  }, [alerts]);

  const loadOlder = useCallback(async () => {
    const id = channelIdRef.current;
    if (loadingOlderRef.current || !hasMoreRef.current) return;
    const current = alertsRef.current;
    if (current.length === 0) return;
    const before = current[0].id;
    const el = scrollRef.current;
    if (!el) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    const prevHeight = el.scrollHeight;
    const prevTop = el.scrollTop;
    try {
      const data = await api(`/channels/${id}/alerts?limit=25&before=${before}`);
      if (channelIdRef.current !== id) return;
      const incoming = data.alerts || [];
      if (incoming.length > 0) {
        pendingAdjustRef.current = { prevHeight, prevTop };
        setAlerts((items) => {
          const seen = new Set(items.map((item) => item.id));
          const next = [...incoming.filter((item) => !seen.has(item.id)), ...items];
          alertsRef.current = next;
          return next;
        });
      }
      setHasMore(Boolean(data.hasMore));
    } catch (failure) {
      toast(errorText(failure, 'Could not load older alerts.'), 'error');
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [toast]);

  // Load older alerts on scroll via a top sentinel.
  useEffect(() => {
    if (!initialized || loading || !hasMore) return undefined;
    const root = scrollRef.current;
    const target = sentinelRef.current;
    if (!root || !target || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadOlder();
    }, { root, rootMargin: '180px 0px 0px 0px', threshold: 0 });
    observer.observe(target);
    return () => observer.disconnect();
  }, [initialized, loading, hasMore, alerts.length, loadOlder]);

  const scrollToLatest = useCallback((behavior = 'smooth') => {
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: prefersReducedMotion() ? 'auto' : behavior });
    setNewPill(0);
  }, []);

  const markNewIds = useCallback((ids) => {
    const unique = [...new Set(ids)].filter(Boolean);
    if (unique.length === 0) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const budget = animBudgetRef.current;
    if (now - budget.start > 1200) {
      budget.start = now;
      budget.count = 0;
    }
    // Cap animated arrivals during a burst so dozens of alerts never lag.
    const allowed = unique.slice(0, Math.max(0, 6 - budget.count));
    if (allowed.length === 0) return;
    budget.count += allowed.length;
    setNewIds((previous) => {
      const next = new Set(previous);
      allowed.forEach((id) => next.add(id));
      return next;
    });
    for (const id of allowed) {
      const timer = setTimeout(() => {
        newIdTimersRef.current.delete(timer);
        setNewIds((previous) => {
          if (!previous.has(id)) return previous;
          const next = new Set(previous);
          next.delete(id);
          return next;
        });
      }, 1400);
      newIdTimersRef.current.add(timer);
    }
  }, []);

  const receiveAlert = useCallback((alert) => {
    if (!alert || alert.channelId !== channelIdRef.current) return;
    if (alertsRef.current.some((item) => item.id === alert.id)) return;
    const wasAtBottom = atBottomRef.current;
    setAlerts((items) => {
      if (items.some((item) => item.id === alert.id)) return items;
      const next = [...items, alert];
      alertsRef.current = next;
      return next;
    });
    markNewIds([alert.id]);
    if (wasAtBottom) {
      liveScrollRef.current = true;
    } else {
      setNewPill((count) => count + 1);
    }
  }, [markNewIds]);

  // Scroll after React commits the new alert, so the target includes its height.
  useEffect(() => {
    if (!liveScrollRef.current) return;
    liveScrollRef.current = false;
    requestAnimationFrame(() => scrollToLatest('smooth'));
  }, [alerts, scrollToLatest]);

  // Live alerts and workflow changes over WebSocket.
  useEffect(() => on('alert.created', (event) => {
    if (event?.channelId === channelIdRef.current) receiveAlert(event.alert);
  }), [receiveAlert]);

  // Live reactions and replies from everyone in the channel.
  useEffect(() => on('alert.reactions', (event) => {
    if (!event || event.channelId !== channelIdRef.current) return;
    setAlerts((items) => items.map((item) => (item.id === event.alertId ? { ...item, reactions: event.reactions || [] } : item)));
  }), []);

  useEffect(() => {
    const applyReply = (event) => {
      if (!event || event.channelId !== channelIdRef.current || !event.reply) return;
      setAlerts((items) => items.map((item) => {
        if (item.id !== event.alertId) return item;
        const known = item.replies || [];
        if (known.some((reply) => reply.id === event.reply.id)) return item;
        return { ...item, replies: [...known, event.reply] };
      }));
    };
    const offLive = on('alert.reply', applyReply);
    const offLocal = on('alert.reply.local', applyReply);
    return () => { offLive(); offLocal(); };
  }, []);

  // Open from the notification island: jump to that alert and highlight it.
  useEffect(() => {
    if (!initialized || !targetAlertId) return undefined;
    if (!alerts.some((item) => String(item.id) === String(targetAlertId))) return undefined;
    setHighlightId(String(targetAlertId));
    const timer = setTimeout(() => {
      const el = scrollRef.current?.querySelector(`[data-alert-id="${String(targetAlertId).replace(/"/g, '')}"]`);
      el?.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }, 60);
    const clear = setTimeout(() => setHighlightId(''), 3200);
    return () => { clearTimeout(timer); clearTimeout(clear); };
  }, [initialized, targetAlertId, alerts.length]);

  useEffect(() => on('ws.open', async (event) => {
    if (!event?.reconnected) return;
    const id = channelIdRef.current;
    try {
      const data = await api(`/channels/${id}/alerts?limit=25`);
      if (channelIdRef.current !== id) return;
      const seen = new Set(alertsRef.current.map((item) => item.id));
      const fresh = (data.alerts || []).filter((item) => !seen.has(item.id));
      if (fresh.length === 0) return;
      const wasAtBottom = atBottomRef.current;
      setAlerts((items) => {
        const known = new Set(items.map((item) => item.id));
        const next = [...items, ...fresh.filter((item) => !known.has(item.id))];
        alertsRef.current = next;
        return next;
      });
      markNewIds(fresh.map((item) => item.id));
      if (wasAtBottom) liveScrollRef.current = true;
      else setNewPill((count) => count + fresh.length);
    } catch {
      // The next live alert or manual refresh will catch up.
    }
  }), [markNewIds]);

  const loadWorkflows = useCallback(async () => {
    const id = channelIdRef.current;
    setWorkflowsLoading(true);
    try {
      const data = await api(`/workflows?channelId=${encodeURIComponent(id)}`);
      if (channelIdRef.current === id) setWorkflows(data.workflows || []);
    } catch {
      if (channelIdRef.current === id) setWorkflows([]);
    } finally {
      setWorkflowsLoading(false);
    }
  }, []);

  useEffect(() => {
    setWorkflows([]);
    loadWorkflows();
  }, [channelId, loadWorkflows]);

  useEffect(() => on('workflow.changed', (event) => {
    if (event?.channelId === channelIdRef.current) loadWorkflows();
  }), [loadWorkflows]);

  useEffect(() => {
    if (snippetsOpen) loadWorkflows();
  }, [snippetsOpen, loadWorkflows]);

  const onScroll = (event) => {
    const el = event.currentTarget;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < 90;
    atBottomRef.current = nearBottom;
    if (nearBottom && newPillRef.current > 0) setNewPill(0);
  };

  const updatePrefs = async (patch, message) => {
    if (prefsBusy) return false;
    setPrefsBusy(true);
    try {
      await api(`/channels/${channelId}/prefs`, { method: 'POST', body: patch });
      await refreshBoot({ silent: true });
      if (message) toast(message, 'success');
      return true;
    } catch (failure) {
      toast(errorText(failure, 'Could not update this channel.'), 'error');
      return false;
    } finally {
      setPrefsBusy(false);
    }
  };

  const copyChannelLink = async () => {
    const ok = await copyText(`${window.location.origin}/app/channels/${channelId}`);
    toast(ok ? 'Channel link copied to clipboard.' : 'Could not copy the channel link.', ok ? 'success' : 'error');
  };

  const hideChannel = async () => {
    const ok = await updatePrefs({ hidden: true }, 'Channel hidden. Find it under Hidden channels in the sidebar.');
    if (ok) navigate('/app/alerts', { replace: true });
  };
  const archiveChannel = async () => {
    try {
      await api(`/channels/${channelId}`, { method: 'PATCH', body: { archived: !channel.archived } });
      await refreshBoot({ silent: true });
      toast(channel.archived ? 'Channel unarchived.' : 'Channel archived.', 'success');
    } catch (failure) { toast(errorText(failure, 'Could not archive this channel.'), 'error'); }
  };

  const deleteChannel = async () => {
    if (!window.confirm(`Delete #${channel.name} and its workflows and alerts? This cannot be undone.`)) return;
    try {
      await api(`/channels/${channelId}`, { method: 'DELETE' });
      await refreshBoot({ silent: true });
      toast(`#${channel.name} deleted.`, 'success');
      navigate('/app/alerts', { replace: true });
    } catch (failure) { toast(errorText(failure, 'Could not delete this channel.'), 'error'); }
  };


  const openHub = (event) => {
    setHubOrigin(event && Number.isFinite(event.clientX) ? { x: event.clientX, y: event.clientY } : null);
    setHubOpen(true);
  };

  const gotoWorkflowsHome = () => {
    setHubOpen(false);
    navigate('/app/workflows');
  };

  const handleOpenChannelFromWorkflow = (workflow) => {
    setHubOpen(false);
    if (workflow.channelId !== channelId) navigate(`/app/channels/${workflow.channelId}`);
  };

  const handleSendTest = (event) => {
    const triggerEl = event?.currentTarget || null;
    const base = `/channels/${encodeURIComponent(channelId)}/test-alert`;
    const id = ++testFlowSeq.current;
    setTestFlow({
      id,
      triggerEl,
      steps: [
        {
          key: 'request',
          label: 'Test request sent',
          run: (signal) => api(`${base}?stage=request`, { method: 'POST', signal }),
        },
        {
          key: 'workflow',
          label: 'Active workflow checked',
          run: (signal) => api(`${base}?stage=workflow`, { method: 'POST', signal }),
        },
        {
          key: 'alert',
          label: `Alert posted to #${channel.name}`,
          run: async (signal) => {
            const result = await api(`${base}?stage=deliver`, { method: 'POST', signal });
            if (!result?.alert) throw new Error('The API returned no alert.');
            receiveAlert(result.alert);
            toast('Test alert sent to the channel.', 'success');
            return result;
          },
        },
      ],
    });
  };

  const closeTestFlow = (flowId) => {
    setTestFlow((current) => (current?.id === flowId ? null : current));
  };

  const testPanel = testFlow ? (
    <StepFlowPanel
      key={testFlow.id}
      title="Send test alert"
      subtitle="Live results from the test request."
      steps={testFlow.steps}
      triggerEl={testFlow.triggerEl}
      className={snippetsOpen ? 'test-run-report' : 'channel-test-report'}
      closeLabel="Close test results"
      onClose={() => closeTestFlow(testFlow.id)}
    />
  ) : null;

  const handleSubmitCard = useCallback(async (alertId, payload) => {
    try {
      await api(`/alerts/${alertId}/submit`, { method: 'POST', body: payload });
      toast('Your response was submitted.', 'success');
    } catch (failure) {
      toast(errorText(failure, 'Your response could not be submitted.'), 'error');
    }
  }, [toast]);

  const handleChannelDeleted = async () => {
    setManageOpen(false);
    await refreshBoot({ silent: true });
    navigate('/app/alerts', { replace: true });
  };

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  return (
    <section className="channel-view" aria-labelledby="channel-title">
      <header className="channel-header glass">
        <div className="channel-head-main">
          <span className={cx('channel-head-icon', channel.visibility === 'private' && 'is-private')}>
            {channel.visibility === 'private' ? <Icon name="Lock" size={19} /> : <Icon name="Hash" size={20} />}
          </span>
          <div className="channel-head-text">
            <div className="channel-title-row">
              <h1 id="channel-title" className="channel-title">{channel.name}</h1>
              <span className={cx('channel-vis', channel.visibility === 'private' ? 'is-private' : 'is-public')}>
                {channel.visibility === 'private' ? 'Private' : 'Public'}
              </span>
              {channel.muted && <span className="channel-muted"><Icon name="BellOff" size={13} /> Muted</span>}
            </div>
            <p className="channel-desc">
              {channel.description || (channel.visibility === 'private'
                ? 'A private channel for invited team members.'
                : 'Alerts from webhook workflows land here.')}
            </p>
          </div>
        </div>

        <div className="channel-actions">
          <Button variant="secondary" icon='Workflow' onClick={(event) => openHub(event)}>Workflows</Button>
          {isOwner && (
            <>
              <Button
                variant="secondary"
                icon='Code2'
                onClick={(event) => { setSnippetsOrigin({ x: event.clientX, y: event.clientY }); setTestFlow(null); setSnippetsOpen(true); }}
              >
                Snippets
              </Button>
              <Button variant="primary" icon='Send' onClick={handleSendTest}>
                Send test alert
              </Button>
            </>
          )}
          <IconButton
            label="Channel menu"
            className="channel-menu-btn"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={(event) => { setMenuAnchor(event.currentTarget); setMenuOpen((value) => !value); }}
          >
            <Icon name="MoreHorizontal" size={20} />
          </IconButton>
        </div>
      </header>

      {testFlow && !snippetsOpen && testPanel}

      <div className="feed-wrap">
        <div className="feed-scroll" ref={scrollRef} onScroll={onScroll} data-testid="alert-feed">
          <div className="feed-sentinel" ref={sentinelRef} aria-hidden="true" />
          <div className="feed-inner">
            {loadingOlder && (
              <div className="feed-loading-top" role="status"><Spinner size={15} /> Loading older alerts…</div>
            )}
            {loading && (
              <div className="feed-skeletons" aria-label="Loading alerts" role="status">
                {[0, 1, 2].map((index) => (
                  <div key={index} className="alert-skeleton glass" aria-hidden="true">
                    <span className="skeleton-strip" />
                    <span className="skeleton-lines"><i /><i /><i /></span>
                  </div>
                ))}
              </div>
            )}
            {!loading && error && (
              <div className="feed-state glass" role="alert">
                <span className="feed-state-icon"><LogoMark size={38} variant="color" /></span>
                <h2>Alerts could not load</h2>
                <p>{error}</p>
                <Button variant="secondary" onClick={() => { setInitialized(false); setLoading(true); setError(''); api(`/channels/${channelId}/alerts?limit=25`).then((data) => { alertsRef.current = data.alerts || []; setAlerts(data.alerts || []); setHasMore(Boolean(data.hasMore)); setLoading(false); setInitialized(true); }).catch((failure) => { setError(errorText(failure, 'We could not load alerts for this channel.')); setLoading(false); }); }}>
                  Try again
                </Button>
              </div>
            )}
            {!loading && !error && alerts.length === 0 && (
              <div className="feed-state glass">
                <span className="feed-state-icon"><LogoMark size={38} variant="color" /></span>
                <h2>No alerts in #{channel.name} yet</h2>
                <p>
                  Alerts from webhook workflows appear here in real time. Each alert post shows all of its fields and its full card.
                </p>
                <div className="feed-state-actions">
                  {isOwner && activeWorkflow && (
                    <Button variant="primary" icon='Send' onClick={handleSendTest}>Send test alert</Button>
                  )}
                  {isOwner && (
                    <Button variant={activeWorkflow ? 'secondary' : 'primary'} icon='Workflow' onClick={(event) => openHub(event)}>
                      {activeWorkflow ? 'Manage workflows' : 'Set up a workflow'}
                    </Button>
                  )}
                  {!isOwner && (
                    <Button variant="secondary" icon='Bell' onClick={() => openHub()}>View workflows</Button>
                  )}
                </div>
              </div>
            )}
            {!loading && !error && alerts.length > 0 && !hasMore && (
              <div className="feed-start">Beginning of #{channel.name}</div>
            )}
            {!loading && !error && alerts.map((alert) => (
              <AlertRow
                key={alert.id}
                alert={alert}
                isNew={newIds.has(alert.id)}
                onSubmit={(payload) => handleSubmitCard(alert.id, payload)}
                highlighted={String(alert.id) === highlightId}
             />
            ))}
            <div className="feed-bottom-spacer" aria-hidden="true" />
          </div>
        </div>

        {newPill > 0 && (
          <button type="button" className="new-alerts-pill glass" onClick={() => scrollToLatest('smooth')}>
            <Icon name="BellRing" size={15} />
            <span>New alerts</span>
            <span className="new-pill-count">{newPill}</span>
          </button>
        )}
      </div>

      <PopMenu open={menuOpen} anchorEl={menuAnchor} onClose={closeMenu} width={236} label="Channel menu">
        {({ close }) => (
          <>
            <MenuItem icon='Workflow' onClick={() => { close(); setHubOpen(true); }}>Workflows</MenuItem>
            <MenuItem icon='Settings2' onClick={(event) => { close(); setManageOrigin({ x: event.clientX, y: event.clientY }); setManageOpen(true); }}>Manage channel</MenuItem>
            <MenuItem icon='Link2' onClick={() => { close(); copyChannelLink(); }}>Copy link</MenuItem>
            <div className="menu-sep" role="separator" />
            <MenuItem icon='Bell' disabled={prefsBusy} onClick={() => { close(); updatePrefs({ notificationLevel: 'all' }, 'Notifications set to All.'); }}>Notifications: All</MenuItem>
            <MenuItem icon='BellRing' disabled={prefsBusy} onClick={() => { close(); updatePrefs({ notificationLevel: 'mentions' }, 'Notifications set to Mentions.'); }}>Notifications: Mentions</MenuItem>
            <MenuItem
              icon={channel.muted ? 'BellRing' : 'BellOff'}
              disabled={prefsBusy}
              onClick={() => { close(); updatePrefs({ notificationLevel: channel.muted ? 'all' : 'mute' }, channel.muted ? 'Channel unmuted.' : 'Channel muted. New alerts will not mark it unread.'); }}
            >
              {channel.muted ? 'Unmute' : 'Mute'}
            </MenuItem>
            <MenuItem icon='EyeOff' disabled={prefsBusy} onClick={() => { close(); hideChannel(); }}>Hide</MenuItem>
            <MenuItem icon="Archive" onClick={() => { close(); archiveChannel(); }}>{channel.archived ? 'Unarchive' : 'Archive'}</MenuItem>
            {channel.isManager && <MenuItem icon='Trash2' danger onClick={() => { close(); deleteChannel(); }}>Delete channel</MenuItem>}
          </>
        )}
      </PopMenu>

      <WorkflowsHubDialog
        open={hubOpen}
        onClose={() => { setHubOpen(false); loadWorkflows(); }}
        channelId={channelId}
        channelName={channel.name}
        channelTeamId={channel.teamId}
        onNavigateWorkflows={gotoWorkflowsHome}
        onOpenChannel={handleOpenChannelFromWorkflow}
        origin={hubOrigin}
     />

      <ManageChannelDialog
        open={manageOpen}
        onClose={() => { setManageOpen(false); loadWorkflows(); }}
        channel={channel}
        onChanged={() => { loadWorkflows(); }}
        onDeleted={handleChannelDeleted}
        origin={manageOrigin}
     />

      <SnippetsDialog
        open={snippetsOpen}
        onClose={() => { setSnippetsOpen(false); setTestFlow(null); }}
        channel={channel}
        workflows={workflows}
        workflowsLoading={workflowsLoading}
        onSendTest={handleSendTest}
        testPanel={snippetsOpen ? testPanel : null}
        onOpenWorkflows={() => { setSnippetsOpen(false); setTestFlow(null); setHubOpen(true); }}
        origin={snippetsOrigin}
     />
    </section>
  );
}
