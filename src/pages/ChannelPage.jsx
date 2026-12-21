import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell, BellOff, BellRing, Check, Code2, Copy, CornerDownRight, EyeOff, Hash, Link2, Lock,
  MoreHorizontal, Send, Settings2, SmilePlus, Workflow as WorkflowIcon, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { on } from '../lib/bus.js';
import { useApp } from '../lib/auth.jsx';
import { useToast } from '../lib/context.jsx';
import {
  copyText, cx, errorText, formatDateTime, formatRelative, prefersReducedMotion, statusLabel, truncateMiddle,
} from '../lib/utils.js';
import { Avatar, Button, IconButton, LogoMark, MenuItem, PopMenu, RunSteps, Spinner } from '../components/ui.jsx';
import AdaptiveCardView from '../components/AdaptiveCardView.jsx';
import { ManageChannelDialog, SnippetsDialog } from '../components/ChannelDialogs.jsx';
import { WorkflowsHubDialog } from '../components/WorkflowDialogs.jsx';

// ---------------------------------------------------------------------------
// One full alert post: every field is shown at once
// ---------------------------------------------------------------------------

// SF-style status symbols: warning triangle, half-filled clock, filled check circle.
function StatusSymbol({ status }) {
  if (status === 'resolved') {
    return (
      <svg className="status-symbol" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <circle cx="8" cy="8" r="7" fill="currentColor" />
        <path d="M4.7 8.2 6.9 10.4 11.4 5.8" fill="none" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (status === 'acknowledged') {
    return (
      <svg className="status-symbol" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <circle cx="8" cy="8" r="6.1" fill="none" stroke="currentColor" strokeWidth="1.6" opacity=".45" />
        <path d="M8 1.9a6.1 6.1 0 0 1 0 12.2z" fill="currentColor" />
        <circle cx="8" cy="8" r="1.35" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg className="status-symbol" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M8 1.3 2 13.7a.9.9 0 0 0 .8 1.3h10.4a.9.9 0 0 0 .8-1.3z" fill="currentColor" />
      <path d="M8 5.5v4" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
      <circle cx="8" cy="12.1" r=".95" fill="#fff" />
    </svg>
  );
}

function collectCardStrings(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    node.forEach((item) => collectCardStrings(item, out));
    return out;
  }
  for (const key of ['text', 'title', 'value', 'label']) {
    if (typeof node[key] === 'string') out.push(node[key]);
  }
  for (const key of ['body', 'items', 'columns', 'cells', 'rows', 'facts', 'actions', 'card', 'choices']) {
    if (node[key] && typeof node[key] === 'object') collectCardStrings(node[key], out);
  }
  return out;
}

function readLocal(key, fallback = '') {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

function writeLocal(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { /* storage is optional */ }
}

function AlertRow({ alert, isNew, onSubmit }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  const reactKey = `ft:react:${alert.id}`;
  const replyKey = `ft:reply:${alert.id}`;
  const [reacted, setReacted] = useState(() => readLocal(reactKey) === '1');
  const [replyOpen, setReplyOpen] = useState(false);
  const [reply, setReply] = useState(() => readLocal(replyKey));
  const [draft, setDraft] = useState('');

  useEffect(() => () => clearTimeout(timer.current), []);

  const copyIncident = async (event) => {
    event.stopPropagation();
    const ok = await copyText(alert.incidentNumber);
    if (!ok) {
      toast('Could not copy the incident number.', 'error');
      return;
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1700);
  };

  const toggleReaction = () => {
    const next = !reacted;
    setReacted(next);
    writeLocal(reactKey, next ? '1' : '');
  };

  const submitReply = (event) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setReply(text);
    writeLocal(replyKey, text);
    setDraft('');
    setReplyOpen(false);
  };

  const severity = alert.severity || '';
  const details = alert.details || '';
  const shownId = truncateMiddle(alert.incidentNumber, 20);
  const hasCard = alert.card && typeof alert.card === 'object';
  const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const cardText = hasCard ? norm(collectCardStrings(alert.card).join(' ')) : '';
  const detailsClean = norm(details).replace(/…$/, '');
  // Show the summary line only when the card does not already contain the same words.
  const showDetails = Boolean(details) && !(cardText && detailsClean && cardText.includes(detailsClean));

  return (
    <article
      className={cx('alert-row', 'alert-post', 'glass', `status-${alert.status}`, isNew && 'is-new')}
      data-testid="alert-row"
      data-status={alert.status}
      data-incident={alert.incidentNumber}
      data-alert-id={alert.id}
    >
      <div className="alert-avatar" aria-hidden="true">
        <Avatar name={alert.workflowName} size="sm" />
      </div>
      <div className="alert-content">
        <div className="alert-post-head">
          <span className="alert-sender"><strong>{alert.workflowName}</strong> via Workflows</span>
          <time className="alert-time" dateTime={new Date(alert.createdAt).toISOString()} title={formatDateTime(alert.createdAt)}>
            {formatRelative(alert.createdAt)}
          </time>
          {severity && <span className="alert-severity">{severity}</span>}
        </div>

        <div className={cx('alert-card', `status-${alert.status}`)}>
          <div className="alert-card-head">
            <h3 className="alert-title">{alert.title}</h3>
            <span className={cx('status-badge', `status-${alert.status}`)}>
              <StatusSymbol status={alert.status} />
              {statusLabel(alert.status)}
            </span>
          </div>
          {showDetails && <p className="alert-details">{details}</p>}
          <div className="alert-card-body">
            {hasCard ? (
              <AdaptiveCardView card={alert.card} dedupeTitle={alert.title} onSubmit={onSubmit} ariaLabel={`Alert card: ${alert.title}`} />
            ) : (
              <p className="alert-no-card">This alert has no card content. See Details in Workflows for the original payload.</p>
            )}
          </div>
          <div className="alert-foot">
            <button
              type="button"
              className={cx('incident-btn', copied && 'is-copied')}
              onClick={copyIncident}
              title={`Tap to copy incident number: ${alert.incidentNumber}`}
              aria-label={`Copy incident number ${alert.incidentNumber}`}
            >
              <span className="incident-text">{shownId}</span>
              <span className="incident-copy-icon" aria-hidden="true">
                {copied ? <Check size={11} /> : <Copy size={10} />}
              </span>
            </button>
            <span className="alert-foot-note">Alerts via Workflows</span>
          </div>
        </div>

        <div className="alert-actions">
          <button
            type="button"
            className={cx('post-action', reacted && 'is-active')}
            aria-pressed={reacted}
            title="Add a thumbs up reaction"
            onClick={toggleReaction}
          >
            <SmilePlus size={14} aria-hidden="true" />
            <span>React</span>
          </button>
          {reacted && <span className="reaction-chip" role="status">👍 1</span>}
          <button
            type="button"
            className="post-action"
            aria-expanded={replyOpen}
            title="Reply to this alert"
            onClick={() => setReplyOpen((value) => !value)}
          >
            <CornerDownRight size={14} aria-hidden="true" />
            <span>Reply</span>
          </button>
        </div>

        {replyOpen && (
          <form className="alert-reply-form" onSubmit={submitReply}>
            <input
              className="alert-reply-input"
              type="text"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Write a short reply…"
              aria-label="Reply text"
              maxLength={280}
              autoFocus
            />
            <Button type="submit" variant="primary" size="sm" disabled={!draft.trim()}>Send</Button>
          </form>
        )}
        {!replyOpen && reply && (
          <p className="alert-reply-line"><strong>You</strong> {reply}</p>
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
  const [sendingTest, setSendingTest] = useState(false);
  const [testRun, setTestRun] = useState(null);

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
    setTestRun(null);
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

  const handleSendTest = async () => {
    if (sendingTest) return;
    if (!activeWorkflow) {
      toast('This channel has no active workflow. Set one up or turn it on first.', 'info');
      setHubOpen(true);
      setSnippetsOpen(false);
      return;
    }
    setSendingTest(true);
    setTestRun({ phase: 'running', alert: false, error: '' });
    try {
      const result = await api(`/channels/${channelId}/test-alert`, { method: 'POST' });
      if (result.alert) receiveAlert(result.alert);
      setTestRun({ phase: 'ok', alert: Boolean(result.alert), error: '' });
      toast('Test alert sent to the channel.', 'success');
    } catch (failure) {
      const message = errorText(failure, 'Could not send the test alert.');
      setTestRun({ phase: 'error', alert: false, error: message });
      toast(message, 'error');
    } finally {
      setSendingTest(false);
    }
  };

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
            {channel.visibility === 'private' ? <Lock size={19} aria-hidden="true" /> : <Hash size={20} aria-hidden="true" />}
          </span>
          <div className="channel-head-text">
            <div className="channel-title-row">
              <h1 id="channel-title" className="channel-title">{channel.name}</h1>
              <span className={cx('channel-vis', channel.visibility === 'private' ? 'is-private' : 'is-public')}>
                {channel.visibility === 'private' ? 'Private' : 'Public'}
              </span>
              {channel.muted && <span className="channel-muted"><BellOff size={13} aria-hidden="true" /> Muted</span>}
            </div>
            <p className="channel-desc">
              {channel.description || (channel.visibility === 'private'
                ? 'A private channel for invited team members.'
                : 'Alerts from webhook workflows land here.')}
            </p>
          </div>
        </div>

        <div className="channel-actions">
          {isOwner && (
            <>
              <Button
                variant="secondary"
                icon={Code2}
                onClick={(event) => { setSnippetsOrigin({ x: event.clientX, y: event.clientY }); setTestRun(null); setSnippetsOpen(true); }}
              >
                Snippets
              </Button>
              <Button variant="primary" icon={Send} loading={sendingTest} onClick={handleSendTest}>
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
            <MoreHorizontal size={20} />
          </IconButton>
        </div>
      </header>

      {testRun && !snippetsOpen && (() => {
        const running = testRun.phase === 'running';
        const ok = testRun.phase === 'ok';
        const steps = [
          { key: 'request', label: 'Test request sent', state: running ? 'run' : 'ok' },
          {
            key: 'workflow',
            label: 'Active workflow checked',
            state: running ? 'wait' : ok ? 'ok' : 'fail',
            detail: testRun.error || '',
          },
          {
            key: 'alert',
            label: `Alert posted to #${channel.name}`,
            state: running ? 'wait' : ok && testRun.alert ? 'ok' : 'wait',
          },
        ];
        return (
          <section className="run-report channel-test-report glass" role="status" aria-live="polite">
            <div className="run-report-head">
              <div>
                <p className="run-report-title">Send test alert</p>
                <p className="run-report-sub">Live results from the test request.</p>
              </div>
              <IconButton label="Close test results" className="run-report-close" onClick={() => setTestRun(null)}>
                <X size={16} />
              </IconButton>
            </div>
            <RunSteps label="Test alert steps" steps={steps} />
          </section>
        );
      })()}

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
                    <Button variant="primary" icon={Send} loading={sendingTest} onClick={handleSendTest}>Send test alert</Button>
                  )}
                  {isOwner && (
                    <Button variant={activeWorkflow ? 'secondary' : 'primary'} icon={WorkflowIcon} onClick={(event) => openHub(event)}>
                      {activeWorkflow ? 'Manage workflows' : 'Set up a workflow'}
                    </Button>
                  )}
                  {!isOwner && (
                    <Button variant="secondary" icon={Bell} onClick={() => openHub()}>View workflows</Button>
                  )}
                </div>
              </div>
            )}
            {!loading && !error && alerts.map((alert) => (
              <AlertRow
                key={alert.id}
                alert={alert}
                isNew={newIds.has(alert.id)}
                onSubmit={(payload) => handleSubmitCard(alert.id, payload)}
              />
            ))}
            {!loading && !error && alerts.length > 0 && !hasMore && (
              <div className="feed-start">Beginning of #{channel.name}</div>
            )}
            <div className="feed-bottom-spacer" aria-hidden="true" />
          </div>
        </div>

        {newPill > 0 && (
          <button type="button" className="new-alerts-pill glass" onClick={() => scrollToLatest('smooth')}>
            <BellRing size={15} aria-hidden="true" />
            <span>New alerts</span>
            <span className="new-pill-count">{newPill}</span>
          </button>
        )}
      </div>

      <PopMenu open={menuOpen} anchorEl={menuAnchor} onClose={closeMenu} width={236} label="Channel menu">
        {({ close }) => (
          <>
            <MenuItem icon={WorkflowIcon} onClick={() => { close(); setHubOpen(true); }}>Workflows</MenuItem>
            <MenuItem icon={Settings2} onClick={(event) => { close(); setManageOrigin({ x: event.clientX, y: event.clientY }); setManageOpen(true); }}>Manage channel</MenuItem>
            <MenuItem icon={Link2} onClick={() => { close(); copyChannelLink(); }}>Copy link</MenuItem>
            <div className="menu-sep" role="separator" />
            <MenuItem
              icon={channel.muted ? BellRing : BellOff}
              disabled={prefsBusy}
              onClick={() => { close(); updatePrefs({ muted: !channel.muted }, channel.muted ? 'Channel unmuted.' : 'Channel muted. New alerts will not mark it unread.'); }}
            >
              {channel.muted ? 'Unmute' : 'Mute'}
            </MenuItem>
            <MenuItem icon={EyeOff} disabled={prefsBusy} onClick={() => { close(); hideChannel(); }}>Hide</MenuItem>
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
        onClose={() => setSnippetsOpen(false)}
        channel={channel}
        workflows={workflows}
        workflowsLoading={workflowsLoading}
        onSendTest={handleSendTest}
        sendingTest={sendingTest}
        testRun={testRun}
        onOpenWorkflows={() => { setSnippetsOpen(false); setHubOpen(true); }}
        origin={snippetsOrigin}
      />
    </section>
  );
}
