import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useToast } from '../lib/context.jsx';
import { Button, Modal, Spinner } from '../components/ui.jsx';
import { Icon } from '../components/Icon.jsx';
import StatusMark from '../components/ui/StatusMark.jsx';
import { cx, errorText, formatRelative, prefersReducedMotion } from '../lib/utils.js';

const STATUS_COPY = {
  ok: 'All systems working',
  degraded: 'Degraded',
  maintenance: 'Maintenance',
};

function greetingFor(hour) {
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function longDate(date) {
  try {
    return date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  } catch {
    return '';
  }
}

function clockTime(timestamp) {
  try {
    return new Date(timestamp).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', seconds: '2-digit' });
  } catch {
    return '';
  }
}

function useHomeEntrance() {
  const [first] = useState(() => {
    try {
      if (sessionStorage.getItem('ft:homeEntered')) return false;
      sessionStorage.setItem('ft:homeEntered', '1');
      return true;
    } catch {
      return true;
    }
  });
  return first;
}

function CountUp({ value, duration = 900 }) {
  const numeric = typeof value === 'number' && Number.isFinite(value);
  const reduced = prefersReducedMotion();
  const [display, setDisplay] = useState(numeric ? (reduced ? value : 0) : value);
  const done = useRef(false);

  useEffect(() => {
    if (!numeric) { setDisplay(value); return undefined; }
    if (done.current || prefersReducedMotion()) { done.current = true; setDisplay(value); return undefined; }
    let frame = 0;
    const start = performance.now();
    const tick = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - ((1 - progress) ** 3);
      setDisplay(Math.round(value * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
      else done.current = true;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, numeric, duration]);

  if (!numeric) return <>{value ?? 'Not available'}</>;
  return <>{Number(display).toLocaleString()}</>;
}

function Metric({ label, value, suffix = '' }) {
  return (
    <div className="home-metric">
      <span className="home-metric-label">{label}</span>
      <strong className="home-metric-value">
        {value === null || value === undefined ? 'Not available' : <CountUp value={value} />}
        {suffix && value !== null && value !== undefined ? <small>{suffix}</small> : null}
      </strong>
    </div>
  );
}

function Sparkline({ points = [] }) {
  const values = Array.isArray(points) && points.length > 0 ? points : [0, 0, 0, 0, 0, 0, 0];
  const max = Math.max(1, ...values.map((value) => Number(value) || 0));
  const width = 140;
  const height = 40;
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const coords = values.map((value, index) => {
    const x = Math.round(index * step * 100) / 100;
    const y = Math.round((height - 4 - ((Number(value) || 0) / max) * (height - 10)) * 100) / 100;
    return `${x},${y}`;
  }).join(' ');
  return (
    <svg className="home-spark" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Alerts over the last 7 days">
      <defs>
        <linearGradient id="homeSparkFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--teal)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--teal)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${height} ${coords} ${width},${height}`} fill="url(#homeSparkFill)" className="home-spark-area" />
      <polyline points={coords} fill="none" stroke="var(--teal)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" pathLength="1" className="home-spark-line" />
    </svg>
  );
}

function CardIcon({ name }) {
  return (
    <span className="home-icon-tile" aria-hidden="true">
      <Icon name={name} size="md" />
    </span>
  );
}

function CardHead({ icon, title, aside }) {
  return (
    <div className="home-card-head">
      <CardIcon name={icon} />
      <h2 className="home-card-title">{title}</h2>
      {aside ? <div className="home-card-aside">{aside}</div> : null}
    </div>
  );
}

export default function HomePage({ user, onOpenWhatsNew, onCreateChannel, onRefreshTeams }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState(null);
  const [testOpen, setTestOpen] = useState(false);
  const [testingId, setTestingId] = useState('');
  const [testError, setTestError] = useState('');
  const inFlight = useRef(false);
  const rootRef = useRef(null);
  const tiltRef = useRef(null);
  const firstLoad = useHomeEntrance();

  const load = useCallback(async ({ silent = false } = {}) => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (!silent) setLoading(true);
    try {
      // The query key keeps the browser cache separate per signed-in user, so a
      // second account on the same browser can never see the first account's data.
      const next = await api(`/home/dashboard?user=${encodeURIComponent(user?.id || 'me')}`);
      setData(next);
      setUpdatedAt(Date.now());
      setError('');
    } catch (failure) {
      if (!silent) setError(errorText(failure, 'Could not load your Home dashboard.'));
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') load({ silent: true });
    }, 30000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load({ silent: true });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  // Pointer tilt and specular edge, Home only and never with reduced motion.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    let frame = 0;
    let lastEvent = null;
    const reset = () => {
      if (!tiltRef.current) return;
      tiltRef.current.classList.remove('is-hot');
      tiltRef.current.style.removeProperty('--rx');
      tiltRef.current.style.removeProperty('--ry');
      tiltRef.current = null;
    };
    const canTilt = () => !prefersReducedMotion()
      && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches !== false;
    const apply = () => {
      frame = 0;
      const card = tiltRef.current;
      if (!card || !lastEvent) return;
      const rect = card.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const x = Math.max(0, Math.min(1, (lastEvent.clientX - rect.left) / rect.width));
      const y = Math.max(0, Math.min(1, (lastEvent.clientY - rect.top) / rect.height));
      card.style.setProperty('--mx', `${Math.round(lastEvent.clientX - rect.left)}px`);
      card.style.setProperty('--my', `${Math.round(lastEvent.clientY - rect.top)}px`);
      if (canTilt()) {
        card.style.setProperty('--rx', `${((0.5 - y) * 5).toFixed(2)}deg`);
        card.style.setProperty('--ry', `${((x - 0.5) * 6).toFixed(2)}deg`);
      }
    };
    const onMove = (event) => {
      if (event.pointerType === 'touch') return;
      const target = event.target instanceof Element ? event.target : null;
      const card = target?.closest('.home-card') || null;
      if (card !== tiltRef.current) {
        reset();
        if (card) { tiltRef.current = card; card.classList.add('is-hot'); }
      }
      lastEvent = event;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const onLeave = () => { reset(); };
    root.addEventListener('pointermove', onMove);
    root.addEventListener('pointerleave', onLeave);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerleave', onLeave);
      reset();
    };
  }, [Boolean(data)]);

  const openLatestAlert = () => {
    const latest = data?.alerts?.latest?.[0];
    if (latest?.channelId) navigate(`/app/channels/${latest.channelId}`);
  };

  const sendTest = async (workflow) => {
    if (!workflow || testingId) return;
    setTestingId(workflow.id);
    setTestError('');
    try {
      await api(`/workflows/${encodeURIComponent(workflow.id)}/run`, { method: 'POST', body: {} });
      toast(`Test alert sent to #${workflow.channelName || 'channel'}.`, 'success');
      setTestOpen(false);
      load({ silent: true });
      onRefreshTeams?.();
    } catch (failure) {
      setTestError(errorText(failure, 'Could not send the test alert.'));
    } finally {
      setTestingId('');
    }
  };

  const now = new Date();
  const firstName = String(user?.name || '').trim() || 'there';
  const systemStatus = data?.system?.status || '';
  const statusLabel = STATUS_COPY[systemStatus] || 'Not available';
  const alerts = data?.alerts;
  const workflows = data?.workflows;
  const channels = data?.channels;
  const webhook = data?.webhook;
  const latestRelease = data?.whatsNew?.release || null;
  const canTest = workflows?.canTest || [];
  const admin = user?.role === 'admin' ? data?.admin : null;
  const adminCards = admin ? [
    { key: 'users', label: 'Users', value: admin.users, to: '/app/settings/admin/users', icon: 'Users' },
    { key: 'teams', label: 'Teams', value: admin.teams, to: '/app/settings/admin/overview', icon: 'Layers' },
    { key: 'channels', label: 'Channels', value: admin.channels, to: '/app/settings/admin/overview', icon: 'Hash' },
    { key: 'workflows', label: 'Workflows', value: admin.workflows, to: '/app/settings/admin/workflows', icon: 'Workflow' },
    { key: 'releases', label: 'Draft releases', value: admin.drafts, to: '/app/settings/admin/releases', icon: 'Megaphone' },
    { key: 'subscribers', label: 'Subscribers', value: admin.subscribers, to: '/app/settings/admin/subscribers', icon: 'Mail' },
    { key: 'maintenance', label: 'Maintenance', value: admin.maintenanceOn == null ? null : (admin.maintenanceOn ? 'On' : 'Off'), to: '/app/settings/admin/system/maintenance', icon: 'Wrench' },
  ] : [];

  let order = 0;
  const nextIndex = () => { order += 1; return order; };
  const stagger = (index) => ({ '--home-i': firstLoad ? index : 0 });

  if (loading && !data) {
    return (
      <div className="page home-dashboard is-loading" ref={rootRef} aria-busy="true">
        <div className="home-blobs" aria-hidden="true"><span /><span /><span /></div>
        <div className="home-inner">
          <div className="home-head">
            <div className="home-skeleton home-skeleton-title" />
            <div className="home-skeleton home-skeleton-sub" />
          </div>
          <div className="home-grid" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map((item) => <div key={item} className="home-skeleton home-skeleton-card" />)}
          </div>
          <p className="home-loading-text" role="status"><Spinner size={16} /> Loading your dashboard…</p>
        </div>
      </div>
    );
  }

  return (
    <div className={cx('page home-dashboard', firstLoad && 'is-entrance')} ref={rootRef} data-home-root>
      <div className="home-blobs" aria-hidden="true"><span /><span /><span /></div>
      <div className="home-inner">
        <header className={cx('home-head', firstLoad && 'home-reveal')} style={stagger(0)}>
          <div className="home-head-main">
            <p className="home-greeting">{greetingFor(now.getHours())}</p>
            <h1 className="home-welcome">Welcome, {firstName}</h1>
            <p className="home-date">{longDate(now)}</p>
          </div>
          <div className="home-head-side">
            <span className={cx('home-status-chip', `is-${systemStatus || 'unknown'}`)} role="status">
              <StatusMark
                status={systemStatus === 'ok' ? 'done' : systemStatus === 'degraded' ? 'failed' : systemStatus === 'maintenance' ? 'cancelled' : 'pending'}
                label={statusLabel}
                size={16}
                fontSize={13}
                strike={false}
              />
            </span>
            <span className="home-updated" aria-live="polite">
              {updatedAt ? `Last updated ${clockTime(updatedAt)}` : 'Waiting for data'}
            </span>
          </div>
        </header>

        {error && !data ? (
          <div className="home-error home-card" role="alert">
            <CardIcon name="AlertTriangle" />
            <div>
              <strong>We could not load your dashboard</strong>
              <p>{error}</p>
            </div>
            <Button variant="secondary" icon="RefreshCw" onClick={() => load()}>Try again</Button>
          </div>
        ) : null}

        <section className="home-quick" aria-label="Quick actions">
          <Button variant="primary" icon="Plus" className="home-action-btn" onClick={onCreateChannel}>New channel</Button>
          <Button variant="secondary" icon="Workflow" className="home-action-btn" onClick={() => navigate('/app/workflows?new=1')}>New workflow</Button>
          <Button variant="secondary" icon="Send" className="home-action-btn" onClick={() => { setTestError(''); setTestOpen(true); }}>Send test alert</Button>
          <Button variant="secondary" icon="Bell" className="home-action-btn" onClick={openLatestAlert} disabled={!data?.alerts?.latest?.length}>Open latest alert</Button>
        </section>

        <div className="home-grid">
          {/* Alerts */}
          <section className="home-card home-card-alerts liquid-tilt" aria-labelledby="home-alerts-title" style={stagger(nextIndex())}>
            <CardHead icon="Bell" title={<span id="home-alerts-title">Alerts</span>} aside={<Button variant="secondary" size="sm" onClick={() => navigate('/app/alerts')}>Open alerts</Button>} />
            {alerts ? (
              <>
                <div className="home-metrics">
                  <Metric label="Today" value={alerts.today} />
                  <Metric label="Last 24 hours" value={alerts.last24h} />
                  <Metric label="Last 7 days" value={alerts.last7d} />
                </div>
                <div className="home-spark-wrap">
                  <Sparkline points={alerts.sparkline} />
                  <ul className="home-status-counts" aria-label="Alerts by status">
                    <li><span className="home-dot is-triggered" aria-hidden="true" /> Triggered <strong><CountUp value={alerts.byStatus?.triggered ?? 0} /></strong></li>
                    <li><span className="home-dot is-acknowledged" aria-hidden="true" /> Acknowledged <strong><CountUp value={alerts.byStatus?.acknowledged ?? 0} /></strong></li>
                    <li><span className="home-dot is-resolved" aria-hidden="true" /> Resolved <strong><CountUp value={alerts.byStatus?.resolved ?? 0} /></strong></li>
                  </ul>
                </div>
                <h3 className="home-subtitle">Latest alerts</h3>
                {alerts.latest?.length ? (
                  <ul className="home-list home-alert-list">
                    {alerts.latest.map((alert) => (
                      <li key={alert.id}>
                        <button type="button" className="home-row-btn" onClick={() => navigate(`/app/channels/${alert.channelId}`)}>
                          <span className={cx('home-dot', `is-${alert.status || 'triggered'}`)} aria-hidden="true" />
                          <span className="home-row-title">{alert.title}</span>
                          <span className="home-row-meta">{formatRelative(alert.createdAt)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="home-empty">No alerts yet. When a workflow sends an alert, it shows here.</p>
                )}
              </>
            ) : <p className="home-empty">Not available</p>}
          </section>

          {/* Workflows */}
          <section className="home-card home-card-workflows liquid-tilt" aria-labelledby="home-workflows-title" style={stagger(nextIndex())}>
            <CardHead icon="Workflow" title={<span id="home-workflows-title">Workflows</span>} aside={<Button variant="secondary" size="sm" onClick={() => navigate('/app/workflows')}>Open workflows</Button>} />
            {workflows ? (
              <>
                <div className="home-metrics">
                  <Metric label="Total" value={workflows.total} />
                  <Metric label="Active" value={workflows.active} />
                  <Metric label="Turned off" value={workflows.off} />
                  <Metric label="Failed in 24 hours" value={workflows.failed24h} />
                </div>
                <h3 className="home-subtitle">Most recent</h3>
                {workflows.recent?.length ? (
                  <ul className="home-list">
                    {workflows.recent.map((workflow) => (
                      <li key={workflow.id} className="home-wf-row">
                        <StatusMark
                          status={workflow.status === 'failed' ? 'failed' : workflow.status === 'off' ? 'cancelled' : 'done'}
                          size={16}
                          strike={false}
                        />
                        <span className="home-row-title">{workflow.name}<small>{workflow.channelName ? `#${workflow.channelName}` : ''}</small></span>
                        <span className="home-row-meta">{workflow.status === 'failed' ? 'Failed' : workflow.status === 'off' ? 'Off' : 'Active'}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="home-empty">No workflows yet. Create one to start receiving alerts.</p>
                )}
                <div className="home-card-foot">
                  <Button variant="secondary" size="sm" icon="Send" onClick={() => { setTestError(''); setTestOpen(true); }} disabled={!canTest.length}>Send test alert</Button>
                </div>
              </>
            ) : <p className="home-empty">Not available</p>}
          </section>

          {/* Channels and teams */}
          <section className="home-card home-card-channels liquid-tilt" aria-labelledby="home-channels-title" style={stagger(nextIndex())}>
            <CardHead icon="Hash" title={<span id="home-channels-title">Channels and teams</span>} />
            {channels ? (
              <>
                <div className="home-metrics">
                  <Metric label="Teams" value={channels.teams} />
                  <Metric label="Channels" value={channels.channels} />
                </div>
                <h3 className="home-subtitle">Busiest channel this week</h3>
                {channels.busiest ? (
                  <button type="button" className="home-busiest" onClick={() => navigate(`/app/channels/${channels.busiest.id}`)}>
                    <span className="home-row-title">#{channels.busiest.name}</span>
                    <span className="home-busiest-count"><CountUp value={channels.busiest.count} /> alert{channels.busiest.count === 1 ? '' : 's'}</span>
                  </button>
                ) : (
                  <p className="home-empty">No alerts this week yet. Your busiest channel will show here.</p>
                )}
              </>
            ) : <p className="home-empty">Not available</p>}
          </section>

          {/* Webhook health */}
          <section className="home-card home-card-health liquid-tilt" aria-labelledby="home-health-title" style={stagger(nextIndex())}>
            <CardHead icon="Activity" title={<span id="home-health-title">Webhook health</span>} />
            {webhook ? (
              <>
                <div className="home-metrics">
                  <Metric label="Success rate · 24 hours" value={webhook.successRate} suffix={webhook.successRate === null ? '' : '%'} />
                  <Metric label="Failures · 24 hours" value={webhook.failed24h} />
                </div>
                <div className="home-health-last">
                  <span className="home-metric-label">Last successful delivery</span>
                  <strong>{webhook.lastSuccessAt ? formatRelative(webhook.lastSuccessAt) : 'Not available'}</strong>
                </div>
                {webhook.total24h === 0 && <p className="home-empty">No webhook runs in the last 24 hours.</p>}
              </>
            ) : <p className="home-empty">Not available</p>}
          </section>

          {/* Recent activity */}
          <section className="home-card home-card-activity liquid-tilt" aria-labelledby="home-activity-title" style={stagger(nextIndex())}>
            <CardHead icon="Clock" title={<span id="home-activity-title">Recent activity</span>} />
            {data?.activity?.length ? (
              <ol className="home-timeline">
                {data.activity.map((item) => (
                  <li key={item.id} className={`is-${item.type}`}>
                    <span className="home-timeline-dot" aria-hidden="true" />
                    <span className="home-timeline-text">{item.text}</span>
                    <span className="home-row-meta">{formatRelative(item.time)}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="home-empty">No recent activity yet. New alerts, workflow changes and releases show here.</p>
            )}
          </section>

          {/* What's new */}
          <section className="home-card home-card-news liquid-tilt" aria-labelledby="home-news-title" style={stagger(nextIndex())}>
            <CardHead icon="Sparkles" title={<span id="home-news-title">What&apos;s new</span>} />
            {latestRelease ? (
              <>
                <p className="home-news-version">Version {latestRelease.version}</p>
                <h3 className="home-news-title">{latestRelease.title}</h3>
                <div className="home-card-foot">
                  <Button variant="secondary" size="sm" icon="Sparkles" onClick={onOpenWhatsNew}>See all</Button>
                </div>
              </>
            ) : (
              <>
                <p className="home-empty">No release notes are published yet. New updates will appear here.</p>
                <div className="home-card-foot">
                  <Button variant="secondary" size="sm" icon="Sparkles" onClick={onOpenWhatsNew}>See all</Button>
                </div>
              </>
            )}
          </section>
        </div>

        {adminCards.length > 0 && (
          <section className="home-admin" aria-labelledby="home-admin-title">
            <div className="home-admin-head">
              <span className="home-admin-eyebrow"><Icon name="ShieldCheck" size={14} /> Admin</span>
              <h2 id="home-admin-title">Admin summary</h2>
            </div>
            <div className="home-admin-grid">
              {adminCards.map((card, index) => (
                <button
                  key={card.key}
                  type="button"
                  className="home-admin-card liquid-tilt"
                  style={stagger(index + 6)}
                  onClick={() => navigate(card.to)}
                >
                  <span className="home-admin-icon" aria-hidden="true"><Icon name={card.icon} size="sm" /></span>
                  <span className="home-admin-label">{card.label}</span>
                  <strong className="home-admin-value">{card.value === null || card.value === undefined ? 'Not available' : (typeof card.value === 'number' ? <CountUp value={card.value} /> : card.value)}</strong>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      <Modal
        open={testOpen}
        onClose={() => { if (!testingId) setTestOpen(false); }}
        title="Send test alert"
        subtitle="Send a test alert from an active workflow you own."
        size="sm"
        footer={<Button variant="secondary" onClick={() => setTestOpen(false)} disabled={Boolean(testingId)}>Close</Button>}
      >
        <div className="home-test-dialog">
          {testError && <div className="form-error" role="alert"><Icon name="AlertTriangle" size="sm" /><span>{testError}</span></div>}
          {canTest.length === 0 ? (
            <p className="home-empty">No active workflow you own is ready. Create a workflow or turn one on first.</p>
          ) : (
            <ul className="home-test-list">
              {canTest.map((workflow) => (
                <li key={workflow.id}>
                  <span className="home-test-text"><strong>{workflow.name}</strong><small>#{workflow.channelName}</small></span>
                  <Button variant="primary" size="sm" icon="Send" loading={testingId === workflow.id} disabled={Boolean(testingId)} onClick={() => sendTest(workflow)}>Send</Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>
    </div>
  );
}
