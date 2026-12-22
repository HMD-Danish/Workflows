import React, { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, Check, Database, Download, Gauge, Globe, HardDrive, Pause, Play, RefreshCw, Save, Shield } from 'lucide-react';
import { api } from '../lib/api.js';
import { useToast } from '../lib/context.jsx';
import { Button, Spinner } from './ui.jsx';

const TABS = [
  ['overview', 'Overview', Activity],
  ['performance', 'Performance', Gauge],
  ['database', 'Database', Database],
  ['storage', 'Storage', HardDrive],
  ['network', 'Network', Globe],
  ['security', 'Security', Shield],
  ['limits', 'Limits', Gauge],
  ['alerts', 'Alerts', AlertTriangle],
];

function bytes(value) {
  if (value == null) return 'Not available';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
function num(value, suffix = '') { return value == null ? 'Not available on this plan' : `${value}${suffix}`; }
function time(value) { return value ? new Date(Number(value)).toLocaleString() : 'Not available'; }
function countFmt(value) { return value == null ? '—' : Number(value).toLocaleString(); }
function msFmt(value) { return value == null ? '—' : `${Math.round(value)} ms`; }
function pctFmt(value) { return value == null ? '—' : `${value}%`; }

function Sparkline({ values, label }) {
  const valid = values.filter((value) => value != null && Number.isFinite(Number(value)));
  if (!valid.length) return <p className="admin-spark-empty">No data in this range yet</p>;
  const numbers = values.map((value) => (value == null || !Number.isFinite(Number(value)) ? null : Number(value)));
  const max = Math.max(...valid.map(Number));
  const min = Math.min(...valid.map(Number));
  const span = max - min || 1;
  const width = 160;
  const height = 36;
  const pad = 3;
  const points = numbers.map((value, index) => {
    if (value == null) return null;
    const x = pad + (index / Math.max(1, numbers.length - 1)) * (width - pad * 2);
    const y = height - pad - ((value - min) / span) * (height - pad * 2);
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  });
  const segments = [];
  let run = [];
  for (const point of points) {
    if (point) run.push(point);
    else if (run.length) { segments.push(run); run = []; }
  }
  if (run.length) segments.push(run);
  return (
    <svg className="admin-spark" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} preserveAspectRatio="none">
      {segments.map((segment, index) => (segment.length > 1
        ? <polyline key={index} points={segment.map((point) => point.join(',')).join(' ')} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        : <circle key={index} cx={segment[0][0]} cy={segment[0][1]} r="1.8" fill="currentColor" />))}
    </svg>
  );
}

function SparkCard({ title, series, field, format }) {
  const hourly = (series?.hourly24 || []).map((point) => (point.present ? point[field] : null));
  const daily = (series?.daily7 || []).map((point) => (point.present ? point[field] : null));
  const latest = [...(series?.hourly24 || [])].reverse().find((point) => point.present && point[field] != null);
  return (
    <div className="glass admin-spark-card">
      <p className="admin-metric-title">{title}</p>
      <p className="admin-metric-value">{latest ? format(latest[field]) : 'No data yet'}</p>
      <div className="admin-spark-row">
        <div><span>24 h</span><Sparkline values={hourly} label={`${title} over the last 24 hours`} /></div>
        <div><span>7 d</span><Sparkline values={daily} label={`${title} over the last 7 days`} /></div>
      </div>
    </div>
  );
}

function Card({ title, value, sub, unavailable, children }) {
  return (
    <div className="glass admin-metric-card">
      <p className="admin-metric-title">{title}</p>
      {unavailable ? (
        <p className="admin-metric-unavailable">Not available on this plan{typeof unavailable === 'string' ? ` — ${unavailable}` : ''}</p>
      ) : (
        <p className="admin-metric-value">{value}</p>
      )}
      {sub && <p className="admin-metric-sub">{sub}</p>}
      {children}
    </div>
  );
}

export default function AdminDashboard() {
  const { toast } = useToast();
  const [tab, setTab] = useState('overview');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [checking, setChecking] = useState(false);
  const [health, setHealth] = useState(null);
  const [draft, setDraft] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [evalMessage, setEvalMessage] = useState('');
  const [checkingOutside, setCheckingOutside] = useState(false);
  const [outsideMessage, setOutsideMessage] = useState('');

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const next = await api('/admin/dashboard');
      setData(next);
      setUpdatedAt(new Date());
      setError('');
    } catch (failure) {
      setError(failure?.message || 'Could not load the dashboard.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!data?.alerts?.rules || dirty) return;
    setDraft(Object.fromEntries(data.alerts.rules.map((rule) => [rule.key, {
      enabled: rule.enabled, threshold: rule.threshold, cooldownMinutes: rule.cooldownMinutes, severity: rule.severity,
    }])));
  }, [data?.alerts, dirty]);
  useEffect(() => {
    const onVis = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  useEffect(() => {
    if (paused || !visible) return undefined;
    const timer = window.setInterval(() => load(true), 30000);
    return () => window.clearInterval(timer);
  }, [paused, visible, load]);

  const updateRule = (key, field, value) => {
    setDraft((prev) => ({ ...prev, [key]: { ...(prev?.[key] || {}), [field]: value } }));
    setDirty(true);
  };
  const resetDraft = () => {
    if (!data?.alerts?.rules) return;
    setDraft(Object.fromEntries(data.alerts.rules.map((rule) => [rule.key, {
      enabled: rule.enabled, threshold: rule.threshold, cooldownMinutes: rule.cooldownMinutes, severity: rule.severity,
    }])));
    setDirty(false);
    setSaveError('');
  };
  const saveRules = async () => {
    if (!draft) return;
    setSaving(true); setSaveError('');
    try {
      const result = await api('/admin/alerts/rules', { method: 'PATCH', body: { rules: draft } });
      setData((prev) => (prev ? { ...prev, alerts: result.view } : prev));
      setDraft(Object.fromEntries(result.view.rules.map((rule) => [rule.key, {
        enabled: rule.enabled, threshold: rule.threshold, cooldownMinutes: rule.cooldownMinutes, severity: rule.severity,
      }])));
      setDirty(false);
      toast(result.changed?.length ? `Saved ${result.changed.length} rule change(s).` : 'Alert rules saved.', 'success');
    } catch (failure) {
      setSaveError(failure?.message || 'Could not save the alert rules.');
    } finally { setSaving(false); }
  };
  const evaluateNow = async () => {
    setEvaluating(true); setSaveError('');
    try {
      const result = await api('/admin/alerts/evaluate', { method: 'POST' });
      if (result?.view) setData((prev) => (prev ? { ...prev, alerts: result.view } : prev));
      const delivery = result?.delivery;
      const healthText = delivery
        ? `system-health: ${delivery.systemHealth?.posted ? 'posted' : delivery.systemHealth?.skipped ? `skipped (${delivery.systemHealth.reason})` : 'failed'}; external destinations: ${delivery.delivered}/${delivery.destinationsConfigured} delivered.`
        : '';
      const actionText = result?.action === 'none'
        ? 'No state change.'
        : result?.action === 'triggered'
          ? `Incident opened: ${result.incidentNumber}.`
          : result?.action === 'updated'
            ? `Incident updated: ${result.incidentNumber}.`
            : `Recovery posted: ${result.incidentNumber}.`;
      setEvalMessage(`${actionText}${healthText ? ` ${healthText}` : ''} Evaluated ${new Date(result.evaluatedAt).toLocaleTimeString()}.`);
      toast(result?.action === 'none' ? 'Evaluation complete. No state change.' : `Alert evaluation: ${result.action}.`, 'success');
    } catch (failure) {
      setSaveError(failure?.message || 'Could not evaluate the alert rules.');
    } finally { setEvaluating(false); }
  };

  const runOutsideIn = async () => {
    setCheckingOutside(true); setOutsideMessage('');
    try {
      const result = await api('/admin/health-checks/run', { method: 'POST' });
      const outsideIn = result.outsideIn;
      setData((prev) => (prev ? {
        ...prev,
        network: { ...prev.network, outsideIn },
        uptime: {
          ...prev.uptime,
          available24h: outsideIn.availability24h,
          available7d: outsideIn.availability7d,
          checks24h: outsideIn.total24h,
          checks7d: outsideIn.total7d,
        },
      } : prev));
      const check = result.check;
      setOutsideMessage(`${check?.ok ? 'Check passed' : 'Check failed'}: HTTP ${check?.statusCode || '—'} in ${check?.latencyMs == null ? 'unknown' : `${check.latencyMs} ms`} at ${time(check?.checkedAt)}. ${check?.detail || ''}`);
      toast(check?.ok ? 'Outside-in check passed.' : 'Outside-in check failed.', check?.ok ? 'success' : 'error');
    } catch (failure) {
      setOutsideMessage(failure?.message || 'Could not run the outside-in check.');
      toast(failure?.message || 'Could not run the outside-in check.', 'error');
    } finally { setCheckingOutside(false); }
  };

  const runHealthCheck = async () => {
    setChecking(true);
    try {
      const response = await fetch('/api/health', { headers: { Accept: 'application/json' } });
      const json = await response.json().catch(() => ({}));
      setHealth({ status: response.status, ...json, checkedAt: new Date().toISOString() });
      toast(response.ok ? 'Health check passed.' : 'Health check failed.', response.ok ? 'success' : 'error');
    } catch (failure) { toast(failure?.message || 'Health check failed.', 'error'); }
    finally { setChecking(false); }
  };
  const exportReport = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `flowteams-monitoring-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    link.click(); URL.revokeObjectURL(url);
  };

  const p = data?.performance; const db = data?.database; const st = data?.storage; const n = data?.network; const s = data?.security;
  const series = data?.series;
  const hasSeries = Boolean(series && series.summaryRows > 0);
  const statusClass = data?.status?.state === 'Healthy' ? 'is-ok' : data?.status?.state === 'Degraded' ? 'is-warn' : 'is-bad';

  return (
    <section className="admin-dashboard" aria-labelledby="admin-dashboard-title">
      <div className="admin-dashboard-head">
        <div>
          <h2 id="admin-dashboard-title" className="admin-section-title">Live monitoring</h2>
          <p className="admin-section-sub">Real measurements only. Read-only view, refreshed every 30 seconds while visible; no database writes.</p>
        </div>
        <div className="admin-dashboard-actions">
          <span className="admin-last-updated">{updatedAt ? `Last updated ${updatedAt.toLocaleTimeString()}` : 'Loading…'}</span>
          <Button variant="secondary" icon={paused ? Play : Pause} onClick={() => setPaused((v) => !v)}>{paused ? 'Resume' : 'Pause'}</Button>
          <Button variant="secondary" icon={RefreshCw} loading={loading} onClick={() => load()}>Refresh</Button>
        </div>
      </div>
      <div className="admin-dash-tabs" role="tablist" aria-label="Monitoring sections">
        {TABS.map(([key, label, Icon]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'is-active' : ''} onClick={() => setTab(key)}><Icon size={16} aria-hidden="true" /> {label}</button>
        ))}
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      {loading && !data && <div className="admin-dash-empty"><Spinner size={18} /> Loading live measurements…</div>}
      {data && (
        <div className="admin-dash-panel" role="tabpanel">
          {tab === 'overview' && (
            <>
              <div className={`admin-status-banner ${statusClass}`} role="status">
                <span className="status-dot" aria-hidden="true" />
                <div><strong>{data.status.state}</strong><p>{data.status.reason}</p></div>
              </div>
              <div className="admin-metric-grid">
                <Card title="Uptime (process)" value={num(data.uptime.processSeconds, ' s')} sub={data.uptime.reason || 'Seconds since this app process started.'} />
                <Card
                  title="Availability (outside-in checks)"
                  value={data.uptime.available24h == null ? 'No checks yet' : `${data.uptime.available24h}%`}
                  sub={data.uptime.available24h == null ? 'Run an outside-in check in the Network tab or connect an external monitor.' : `${data.uptime.checks24h} check(s) in 24h; ${data.uptime.available7d}% over 7 days (${data.uptime.checks7d} checks).`}
                />
                <Card title="Version" value={data.version} sub={data.deployAt ? `Deployed ${time(data.deployAt)}` : 'Last deploy time is not exposed on this plan.'} />
                <Card title="Webhook success 24h" value={num(p.webhook.successRate, '%')} sub={`${p.webhook.count24h} run(s), ${p.webhook.failed24h} failed`} />
                <Card title="Active sessions" value={num(s.activeSessions)} />
                <Card title="Rows written today" value={`${db.rowsWrittenToday} / ${db.dailyWriteLimit}`} sub="Resets at 00:00 UTC." />
              </div>
              <div className="admin-dash-block glass">
                <h3>Hourly summaries (24 hours and 7 days)</h3>
                <p className="admin-section-sub">{series.note}</p>
                {!hasSeries ? <p className="admin-dash-empty">No summary rows yet. Rows are written at most once per hour when the app has activity.</p> : (
                  <div className="admin-spark-grid">
                    <SparkCard title="Alerts created" series={series} field="alerts" format={countFmt} />
                    <SparkCard title="Webhook runs" series={series} field="webhookRuns" format={countFmt} />
                    <SparkCard title="Webhook error rate" series={series} field="webhookErrorRate" format={pctFmt} />
                    <SparkCard title="Rows written (daily total)" series={series} field="rowsWritten" format={countFmt} />
                  </div>
                )}
              </div>
              <div className="admin-dash-block glass">
                <h3>Last 10 incidents</h3>
                {data.incidents.length === 0 ? <p className="admin-dash-empty">No incidents recorded in the audit log.</p> : (
                  <ul className="admin-incident-list">{data.incidents.map((item) => <li key={item.id}><strong>{item.action}</strong><span>{item.target}</span><small>{time(item.createdAt)} · {item.detail}</small></li>)}</ul>
                )}
              </div>
            </>
          )}
          {tab === 'performance' && (
            <>
              <div className="admin-metric-grid">
              <Card title="Request rate" unavailable={p.reason} />
              <Card title="Error rate (4xx/5xx)" unavailable={p.reason} />
              <Card title="Response time p50 / p95 / p99" unavailable={p.reason} />
              <Card title="Slowest routes" unavailable={p.reason} />
              <Card title="Webhook delivery time" value={`p50 ${num(p.webhook.p50Ms, ' ms')} · p95 ${num(p.webhook.p95Ms, ' ms')} · p99 ${num(p.webhook.p99Ms, ' ms')}`} sub={`Success rate ${num(p.webhook.successRate, '%')} over ${p.webhook.count24h} run(s) in 24h.`} />
              <Card title="Live-update connections" unavailable={p.realtimeReason} />
              <Card title="CPU and memory" unavailable={p.cpuReason} />
              </div>
              <div className="admin-dash-block glass">
                <h3>Webhook trends</h3>
                {!hasSeries ? <p className="admin-dash-empty">No summary rows yet. Rows are written at most once per hour when the app has activity.</p> : (
                  <div className="admin-spark-grid">
                    <SparkCard title="Webhook delivery p95 (highest per hour)" series={series} field="webhookP95Ms" format={msFmt} />
                    <SparkCard title="Webhook error rate" series={series} field="webhookErrorRate" format={pctFmt} />
                    <SparkCard title="Webhook runs" series={series} field="webhookRuns" format={countFmt} />
                  </div>
                )}
              </div>
            </>
          )}
          {tab === 'database' && (
            <>
              <div className="admin-metric-grid">
                <Card title="Reachable" value={db.reachable ? 'Yes' : 'No'} sub="Live SELECT 1 check on every dashboard load." />
                <Card title="Ping latency (SELECT 1)" value={num(db.latencyMs, ' ms')} />
                <Card
                  title="Query p50 / p95 (this load)"
                  value={`${db.p50Ms == null ? '—' : `${db.p50Ms} ms`} / ${db.p95Ms == null ? '—' : `${db.p95Ms} ms`}`}
                  sub={`${db.sampleCount ?? 0} read queries timed on this load.`}
                />
                <Card
                  title="Slow queries (this load)"
                  value={db.slowQueries?.length ? `${db.slowQueries.length} at or above ${db.slowThresholdMs} ms` : `None at or above ${db.slowThresholdMs} ms`}
                  sub="Only queries from this dashboard load are timed."
                />
                <Card
                  title="Failed queries (this load)"
                  value={db.failedQueries == null ? 'Not available' : String(db.failedQueries)}
                  sub="Counted while this dashboard load ran. Historical failure counts are not kept."
                />
                <Card title="Rows written today" value={`${db.rowsWrittenToday} / ${db.dailyWriteLimit}`} sub="Daily write limit shared by the app." />
                <Card
                  title="Growth projection"
                  value={db.growth?.available && db.growth.daysLeft != null ? `${db.growth.daysLeft} day(s) left` : 'Not available'}
                  sub={db.growth?.reason || (db.growth?.growthPerDayBytes != null ? `Storage grows about ${bytes(db.growth.growthPerDayBytes)} per day over ${db.growth.sampleDays} day(s) of hourly samples.` : 'No growth estimate yet.')}
                />
              </div>
              <p className="admin-section-sub">{db.note}</p>
              <div className="admin-dash-split">
                <div className="admin-dash-block glass">
                  <h3>Storage engine (live SQLite values)</h3>
                  <ul className="admin-kv-list">
                    {[
                      ['Connection', db.connection || 'Not available'],
                      ['SQLite version', db.sqliteVersion ?? 'Not available'],
                      ['Journal mode', db.journalMode ?? 'Not available'],
                      ['Page size', db.pageSize == null ? 'Not available' : `${db.pageSize} bytes`],
                      ['Page count', db.pageCount == null ? 'Not available' : Number(db.pageCount).toLocaleString()],
                      ['Free pages', db.freelistPages == null ? 'Not available' : Number(db.freelistPages).toLocaleString()],
                      ['Indexes', db.indexCount == null ? 'Not available' : Number(db.indexCount).toLocaleString()],
                    ].map(([label, text]) => <li key={label}><span>{label}</span><strong>{text}</strong></li>)}
                  </ul>
                </div>
                <div className="admin-dash-block glass">
                  <h3>Slowest queries on this load</h3>
                  {!db.slowQueries?.length ? <p className="admin-dash-empty">No timed query reached {db.slowThresholdMs} ms.</p> : (
                    <ul className="admin-kv-list">{db.slowQueries.map((item, index) => <li key={`${item.label}-${index}`}><span>{item.label}</span><strong>{item.ms} ms</strong></li>)}</ul>
                  )}
                </div>
              </div>
              <div className="admin-dash-block glass">
                <h3>Database trends</h3>
                {!hasSeries ? <p className="admin-dash-empty">No summary rows yet. Rows are written at most once per hour when the app has activity.</p> : (
                  <div className="admin-spark-grid">
                    <SparkCard title="Rows written (daily total)" series={series} field="rowsWritten" format={countFmt} />
                    <SparkCard title="Max DB latency per hour" series={series} field="dbLatencyMs" format={msFmt} />
                    <SparkCard title="Database size (last sample)" series={series} field="storageBytes" format={bytes} />
                  </div>
                )}
              </div>
              <div className="admin-dash-split">
                <div className="admin-dash-block glass"><h3>Table row counts</h3><ul className="admin-kv-list">{db.rowCounts.map((row) => <li key={row.table}><span>{row.table}</span><strong>{row.rows == null ? 'Not available' : row.rows.toLocaleString()}</strong></li>)}</ul></div>
                <div className="admin-dash-block glass"><h3>Top writing routes and jobs today</h3>{db.topWriters.length === 0 ? <p className="admin-dash-empty">No writers recorded today yet.</p> : <ul className="admin-kv-list">{db.topWriters.map((row) => <li key={row.name}><span>{row.name}</span><strong>{row.rows}</strong></li>)}</ul>}</div>
              </div>
            </>
          )}
          {tab === 'storage' && (
            <>
              <div className="admin-metric-grid">
                <Card title="Database size" unavailable={st.reason || 'Storage size is not reported by this runtime.'} />
                <Card title="File or asset storage" unavailable={st.reason || 'Not available on this plan.'} />
                <Card title="Cleanup kill switch" value={st.cleanup.killSwitchOn ? 'On (cleanup enabled)' : 'Off (cleanup paused)'} sub="Change it in Retention and cleanup below." />
                <Card title="Last cleanup" value={st.cleanup.lastRun ? time(st.cleanup.lastRun.ranAt) : 'No run yet'} sub={st.cleanup.lastRun ? `${st.cleanup.lastRun.rowsDeleted} row(s) removed, ${st.cleanup.lastRun.status}` : 'Next run is scheduled in the cleanup panel below.'} />
              </div>
              <div className="admin-dash-block glass"><h3>Largest tables by rows</h3><ul className="admin-kv-list">{st.largestTables.map((row) => <li key={row.table}><span>{row.table}</span><strong>{row.rows == null ? 'Not available' : row.rows.toLocaleString()}</strong></li>)}</ul></div>
            </>
          )}
          {tab === 'network' && (
            <>
              <div className="admin-metric-grid">
              <Card title="Webhook endpoint" value="Available" sub={`${n.statusCodes.failedWebhook24h} failed run(s) in 24h.`} />
              <Card
                title="Outside-in checks (24h)"
                value={n.outsideIn.total24h === 0 ? 'No checks yet' : `${n.outsideIn.availability24h}% ok`}
                sub={n.outsideIn.total24h === 0 ? 'Run a check below or connect an external monitor.' : `${n.outsideIn.ok24h} of ${n.outsideIn.total24h} passed in 24h; ${n.outsideIn.ok7d} of ${n.outsideIn.total7d} passed in 7 days.`}
              />
              <Card title="TLS certificate expiry" unavailable={n.tlsReason} />
              <Card title="Blocked IPs" value={n.blockedIps.length ? n.blockedIps.join(', ') : 'None recorded'} sub="Kept in security-alerts and audits for 30 days." />
              <Card title="Failed webhook statuses (401/403/413/429)" value={num(n.statusCodes.failedWebhook401_403_413_429)} />
              <Card title="Rate-limit hits" unavailable="Rate-limit counters are kept in memory per instance and are not aggregated." />
              <Card title="Bandwidth" unavailable={n.bandwidthReason} />
              <Card title="Top requesting IPs (30 days)" value="">
                {n.topIps.length === 0 ? <p className="admin-metric-unavailable">No recorded IPs yet.</p> : <ul className="admin-kv-list">{n.topIps.map((row) => <li key={row.ip}><span>{row.ip}</span><strong>{row.count}</strong></li>)}</ul>}
              </Card>
              </div>
              <div className="admin-dash-block glass">
                <h3>Outside-in health check history</h3>
                <div className="admin-tool-row">
                  <Button variant="secondary" icon={Activity} loading={checkingOutside} onClick={runOutsideIn}>Run outside-in check now</Button>
                </div>
                {outsideMessage && <p className="admin-section-sub" role="status">{outsideMessage}</p>}
                <p className="admin-section-sub">{n.outsideIn.note} Results are kept for {n.outsideIn.retentionDays} days.</p>
                {n.outsideIn.checks.length === 0 ? <p className="admin-dash-empty">No health checks recorded yet.</p> : (
                  <ul className="admin-incident-list">
                    {n.outsideIn.checks.slice(0, 12).map((item) => (
                      <li key={item.id}>
                        <strong>{item.ok ? 'OK' : 'Failed'} · HTTP {item.statusCode || '—'} · {item.latencyMs == null ? 'no latency' : `${item.latencyMs} ms`}</strong>
                        <small>{time(item.checkedAt)} · {item.source} · {item.detail}</small>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="admin-dash-block glass">
                <h3>Trends</h3>
                {!hasSeries ? <p className="admin-dash-empty">No summary rows yet. Rows are written at most once per hour when the app has activity.</p> : (
                  <div className="admin-spark-grid">
                    <SparkCard title="Health checks recorded" series={series} field="checksTotal" format={countFmt} />
                    <SparkCard title="Requests" series={series} field="requests" format={countFmt} />
                    <SparkCard title="Request errors (4xx/5xx)" series={series} field="errors" format={countFmt} />
                  </div>
                )}
              </div>
            </>
          )}
          {tab === 'security' && (
            <>
              <div className="admin-metric-grid">
                <Card title="New accounts (24h)" value={num(s.newAccounts24h)} />
                <Card title="Sign-in successes / failures (24h)" value={`${num(s.signinSuccess24h)} / ${num(s.signinFailed24h)}`} />
                <Card title="Password resets (24h)" value={num(s.passwordResets24h)} />
                <Card title="Active sessions" value={num(s.activeSessions)} />
                <Card title="Failed webhook attempts (24h)" value={num(s.failedWebhook24h)} sub="Counts 401, 403, 413 and 429 webhook responses." />
                <Card title="Retry queue" unavailable={s.retryReason} />
                <Card
                  title="Notification delivery per destination"
                  value={s.destinations ? `${s.destinations.configured} external destination(s) configured` : 'Not available'}
                  sub={s.lastAlertDelivery
                    ? `Last grouped alert (${s.lastAlertDelivery.action}) ${time(s.lastAlertDelivery.at)}: system-health ${s.lastAlertDelivery.systemHealth?.posted ? 'posted' : s.lastAlertDelivery.systemHealth?.skipped ? 'skipped' : 'failed'}, external ${s.lastAlertDelivery.delivered}/${s.lastAlertDelivery.destinationsConfigured} delivered.`
                    : (s.destinations?.note || 'No grouped alert delivered yet.')}
                />
                <Card title="Feedback" value={s.feedbackCount == null ? 'Not available' : `${s.feedbackCount} response(s)`} sub={s.feedbackAvgRating == null ? 'No ratings yet.' : `Average rating ${s.feedbackAvgRating} / 5.`} />
              </div>
              <div className="admin-dash-block glass"><h3>Alerts per channel (24h)</h3>{s.alertsPerChannel24h.length === 0 ? <p className="admin-dash-empty">No alerts in the last 24 hours.</p> : <ul className="admin-kv-list">{s.alertsPerChannel24h.map((row) => <li key={row.channelId}><span>{row.channelId}</span><strong>{row.count}</strong></li>)}</ul>}</div>
            </>
          )}
          {tab === 'limits' && (
            <>
              <p className="admin-section-sub">{data.limits.resetNote} Warning at 70%, low-usage mode at 90%.</p>
              <div className="admin-metric-grid">
                {data.limits.meters.map((meter) => (
                  <Card key={meter.id} title={meter.label} value={meter.limit == null ? 'Unlimited' : `${meter.value} / ${meter.limit}${meter.unit === 'bytes' ? ` (${bytes(meter.limit)})` : meter.unit === 'seconds' ? ' s' : ''}`} sub={meter.note || (meter.percent != null ? `${meter.percent}% used` : '')}>
                    <div className="admin-meter-track" aria-hidden="true"><span style={{ width: `${Math.min(100, meter.percent || 0)}%` }} className={meter.percent >= 90 ? 'is-bad' : meter.percent >= 70 ? 'is-warn' : ''} /></div>
                  </Card>
                ))}
              </div>
            </>
          )}
          {tab === 'alerts' && (
            <>
              <div className="admin-dash-block glass">
                <h3>Alert rules</h3>
                <p className="admin-section-sub">{data.alerts.note}</p>
                {saveError && <div className="form-error" role="alert">{saveError}</div>}
                <div className="admin-rule-list">
                  {data.alerts.rules.map((rule) => {
                    const value = draft?.[rule.key] || rule;
                    const valueText = rule.value == null ? 'Not available' : `${rule.value}${rule.unit === '%' ? '%' : ` ${rule.unit}`}`;
                    const thresholdText = `${value.threshold}${rule.unit === '%' ? '%' : ` ${rule.unit}`}`;
                    return (
                      <div className={`admin-rule-row is-${rule.status}`} key={rule.key}>
                        <label className="admin-rule-enable">
                          <input type="checkbox" checked={Boolean(value.enabled)} onChange={(event) => updateRule(rule.key, 'enabled', event.target.checked)} />
                          <span><strong>{rule.label}</strong><small>{rule.description}</small></span>
                        </label>
                        <div className="admin-rule-fields">
                          <label>Threshold
                            <span className="admin-rule-input">
                              <input type="number" min={rule.min} max={rule.max} step={rule.step} value={value.threshold} onChange={(event) => updateRule(rule.key, 'threshold', event.target.value)} />
                              <em>{rule.unit}</em>
                            </span>
                          </label>
                          <label>Cooldown (minutes)
                            <input type="number" min={5} max={1440} step={5} value={value.cooldownMinutes} onChange={(event) => updateRule(rule.key, 'cooldownMinutes', event.target.value)} />
                          </label>
                          <label>Severity
                            <select value={value.severity} onChange={(event) => updateRule(rule.key, 'severity', event.target.value)}>
                              {(data.alerts.severities || []).map((item) => <option key={item} value={item}>{item}</option>)}
                            </select>
                          </label>
                        </div>
                        <p className={`admin-rule-status is-${rule.status}`}>
                          <span className={`admin-rule-pill is-${rule.status}`}>{rule.status === 'breached' ? 'Breached' : rule.status === 'unavailable' ? 'Not available on this plan' : 'Within threshold'}</span>
                          Current: {valueText} · Saved threshold: {thresholdText} · Severity: {rule.severity}
                          {rule.reason ? ` · ${rule.reason}` : ''}
                          {rule.lastFiredAt ? ` · Last fired ${time(rule.lastFiredAt)}` : ''}
                          {rule.cooldownUntil && rule.cooldownUntil > Date.now() ? ` · Cooldown until ${time(rule.cooldownUntil)}` : ''}
                        </p>
                      </div>
                    );
                  })}
                </div>
                <div className="admin-tool-row">
                  <Button variant="primary" icon={Save} loading={saving} onClick={saveRules} disabled={!dirty}>Save rules</Button>
                  <Button variant="secondary" icon={Play} loading={evaluating} onClick={evaluateNow}>Evaluate now</Button>
                  <Button variant="secondary" icon={Check} onClick={resetDraft} disabled={!dirty || saving}>Discard changes</Button>
                </div>
                {evalMessage && <p className="admin-section-sub" role="status">{evalMessage}</p>}
              </div>
              <div className="admin-dash-split">
                <div className="admin-dash-block glass">
                  <h3>Grouped incident</h3>
                  {data.alerts.incident ? (
                    <p className="admin-section-sub">
                      <strong>Open:</strong> {data.alerts.incident.incidentNumber} · opened {time(data.alerts.incident.openedAt)} · breached rules: {(data.alerts.incident.rules || []).join(', ') || 'none'}
                    </p>
                  ) : <p className="admin-dash-empty">No open incident.</p>}
                  {data.alerts.lastRecovery ? (
                    <p className="admin-section-sub">Last RECOVERY: {data.alerts.lastRecovery.incidentNumber} · {time(data.alerts.lastRecovery.at)} · recovered rules: {(data.alerts.lastRecovery.rules || []).join(', ') || 'none'}</p>
                  ) : <p className="admin-section-sub">No RECOVERY posted yet.</p>}
                </div>
                <div className="admin-dash-block glass">
                  <h3>Incident delivery</h3>
                  <p className="admin-section-sub">External destinations configured: {data.alerts.destinations?.configured ?? 0} of max {data.alerts.destinations?.max ?? 5}. {data.alerts.destinations?.note}</p>
                  {data.alerts.lastDelivery ? (
                    <p className="admin-section-sub">Last delivery: {data.alerts.lastDelivery.action} {data.alerts.lastDelivery.incidentNumber} · {time(data.alerts.lastDelivery.at)} · system-health {data.alerts.lastDelivery.systemHealth?.posted ? 'posted' : data.alerts.lastDelivery.systemHealth?.skipped ? `skipped (${data.alerts.lastDelivery.systemHealth.reason})` : 'failed'} · external {data.alerts.lastDelivery.delivered}/{data.alerts.lastDelivery.destinationsConfigured} delivered{data.alerts.lastDelivery.failed ? `, ${data.alerts.lastDelivery.failed} failed` : ''}.</p>
                  ) : <p className="admin-section-sub">No grouped alert has been posted yet.</p>}
                </div>
              </div>
              <div className="admin-dash-block glass">
                <h3>Tools</h3>
                <div className="admin-tool-row">
                  <Button variant="secondary" icon={Activity} loading={checking} onClick={runHealthCheck}>Run health check now</Button>
                  <Button variant="secondary" icon={Download} onClick={exportReport}>Export report (JSON)</Button>
                </div>
                {health && <p className="admin-section-sub" role="status">Health check: HTTP {health.status} · database {health.db} · version {health.version} · {new Date(health.checkedAt).toLocaleTimeString()}. This check writes nothing.</p>}
                <p className="admin-section-sub">Clear test data and cleanup dry run are available in the Retention and cleanup section below.</p>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
