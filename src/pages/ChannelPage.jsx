import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell, BellOff, BellRing, Check, ChevronDown, Code2, Copy, EyeOff, Globe, Hash, Link2, Lock,
  MoreHorizontal, Send, Settings2, Workflow as WorkflowIcon, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { on } from '../lib/bus.js';
import { useApp } from '../lib/auth.jsx';
import { useToast } from '../lib/context.jsx';
import {
  copyText, cx, errorText, formatDateTime, formatRelative, prefersReducedMotion, statusLabel, truncateMiddle,
} from '../lib/utils.js';
import { Button, IconButton, MenuItem, PopMenu, Spinner } from '../components/ui.jsx';
import AdaptiveCardView from '../components/AdaptiveCardView.jsx';
import { ManageChannelDialog, SnippetsDialog } from '../components/ChannelDialogs.jsx';
import { WorkflowsHubDialog } from '../components/WorkflowDialogs.jsx';

// ---------------------------------------------------------------------------
// One compact alert row
// ---------------------------------------------------------------------------

function AlertRow({ alert, isNew, onSubmit }) {
  const { toast } = useToast();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);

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

  const severity = alert.severity || '';
  const details = alert.details || '';
  const shownId = truncateMiddle(alert.incidentNumber, 20);

  return (
    <article
      className={cx('alert-row glass', `status-${alert.status}`, expanded && 'is-expanded', isNew && 'is-new')}
      data-testid="alert-row"
      data-status={alert.status}
      data-incident={alert.incidentNumber}
      data-alert-id={alert.id}
    >
      <span className="alert-strip" aria-hidden="true" />
      <div className="alert-content">
        <div className="alert-topline">
          <button
            type="button"
            className={cx('incident-btn', copied && 'is-copied')}
            onClick={copyIncident}
            title={`Tap to copy incident number: ${alert.incidentNumber}`}
            aria-label={`Copy incident number ${alert.incidentNumber}`}
          >
            <span className="incident-text">{shownId}</span>
            <span className="incident-copy-icon" aria-hidden="true">
              {copied ? <Check size={13} /> : <Copy size={12} />}
            </span>
          </button>
          <span className={cx('status-badge', `status-${alert.status}`)}>{statusLabel(alert.status)}</span>
          {severity && <span className="severity-chip">{severity}</span>}
          <time className="alert-time" dateTime={new Date(alert.createdAt).toISOString()} title={formatDateTime(alert.createdAt)}>
            {formatRelative(alert.createdAt)}
          </time>
        </div>

        <button
          type="button"
          className="alert-toggle"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} alert ${alert.incidentNumber}: ${alert.title}`}
        >
          <span className="alert-title">{alert.title}</span>
          {details && <span className="alert-details">{details}</span>}
          <span className="alert-foot">
            <span className="alert-sender">
              <WorkflowIcon size={12} aria-hidden="true" />
              <span><strong>{alert.workflowName}</strong> via Workflows</span>
            </span>
            <span className="alert-expand">
              {expanded ? 'Hide card' : 'Show card'}
              <ChevronDown size={15} className={cx('alert-chevron', expanded && 'is-open')} aria-hidden="true" />
            </span>
          </span>
        </button>

        {expanded && (
          <div className="alert-expanded">
            <AdaptiveCardView card={alert.card} onSubmit={onSubmit} ariaLabel={`Alert card: ${alert.title}`} />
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

  const scrollRef = useRef(null);
  const sentinelRef = useRef(null);
  const atBottomRef = useRef(true);
  const loadingOlderRef = useRef(false);
  const hasMoreRef = useRef(false);
  const alertsRef = useRef([]);
  const newPillRef = useRef(0);
  const pendingAdjustRef = useRef(null);
  const feedReadyRef = useRef('');
  const channelIdRef = useRef(channel.id);
  channelIdRef.current = channel.id;
  hasMoreRef.current = hasMore;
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
    setNewIds((previous) => {
      const next = new Set(previous);
      next.add(alert.id);
      return next;
    });
    if (wasAtBottom) {
      requestAnimationFrame(() => scrollToLatest('smooth'));
    } else {
      setNewPill((count) => count + 1);
    }
  }, [scrollToLatest]);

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
      setNewIds((previous) => {
        const next = new Set(previous);
        fresh.forEach((item) => next.add(item.id));
        return next;
      });
      if (wasAtBottom) requestAnimationFrame(() => scrollToLatest('smooth'));
      else setNewPill((count) => count + fresh.length);
    } catch {
      // The next live alert or manual refresh will catch up.
    }
  }), [scrollToLatest]);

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
    try {
      const result = await api(`/channels/${channelId}/test-alert`, { method: 'POST' });
      if (result.alert) receiveAlert(result.alert);
      toast('Test alert sent to the channel.', 'success');
    } catch (failure) {
      toast(errorText(failure, 'Could not send the test alert.'), 'error');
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
                onClick={(event) => { setSnippetsOrigin({ x: event.clientX, y: event.clientY }); setSnippetsOpen(true); }}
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
                <span className="feed-state-icon"><Bell size={24} aria-hidden="true" /></span>
                <h2>Alerts could not load</h2>
                <p>{error}</p>
                <Button variant="secondary" onClick={() => { setInitialized(false); setLoading(true); setError(''); api(`/channels/${channelId}/alerts?limit=25`).then((data) => { alertsRef.current = data.alerts || []; setAlerts(data.alerts || []); setHasMore(Boolean(data.hasMore)); setLoading(false); setInitialized(true); }).catch((failure) => { setError(errorText(failure, 'We could not load alerts for this channel.')); setLoading(false); }); }}>
                  Try again
                </Button>
              </div>
            )}
            {!loading && !error && alerts.length === 0 && (
              <div className="feed-state glass">
                <span className="feed-state-icon"><Bell size={26} aria-hidden="true" /></span>
                <h2>No alerts in #{channel.name} yet</h2>
                <p>
                  Alerts from webhook workflows appear here in real time. Each one shows a compact summary first — open it to see the full card.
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
        onOpenWorkflows={() => { setSnippetsOpen(false); setHubOpen(true); }}
        origin={snippetsOrigin}
      />
    </section>
  );
}
