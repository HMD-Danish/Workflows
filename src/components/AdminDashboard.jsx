import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useToast } from '../lib/context.jsx';
import { Button, Spinner } from './ui.jsx';
import { Icon } from './Icon.jsx';
import Switch from './ui/Switch.jsx';

export const SYSTEM_TABS = [
  ['overview', 'Overview', 'Activity'],
  ['performance', 'Performance', 'Gauge'],
  ['database', 'Database', 'Database'],
  ['storage', 'Storage', 'HardDrive'],
  ['network', 'Network', 'Globe'],
  ['security', 'Security', 'Shield'],
  ['limits', 'Limits', 'Gauge'],
  ['alerts', 'Alerts', 'AlertTriangle'],
  ['maintenance', 'Maintenance', 'Wrench'],
];

function bytes(value) {
  if (value == null) return 'Not available';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
function num(value, suffix = '') { return value == null ? 'Not available on this plan' : `${value}${suffix}`; }
function time(value) { return value ? new Date(Number(value) || value).toLocaleString() : 'Not available'; }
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

function SparkGrid({ series, cards }) {
  const hasSeries = Boolean(series && series.summaryRows > 0);
  if (!hasSeries) return <p className="admin-dash-empty">No summary rows yet. Rows are written at most once per hour when the app has activity.</p>;
  return <div className="admin-spark-grid">{cards.map((card) => <SparkCard key={card.title} {...card} series={series} />)}</div>;
}

function OverviewSection({ data }) {
  const p = data.performance;
  const statusClass = data.status?.state === 'Healthy' ? 'is-ok' : data.status?.state === 'Degraded' ? 'is-warn' : 'is-bad';
  return (
    <>
      <div className={`admin-status-banner ${statusClass}`} role="status">
        <span className="status-dot" aria-hidden="true" />
        <div><strong>{data.status.state}</strong><p>{data.status.reason}</p></div>
      </div>
      <div className="admin-metric-grid">
        <Card title="Uptime (process)" value={num(data.uptime.processSeconds, ' s')} sub={data.uptime.reason || 'Seconds since the app process started.'} />
        <Card
          title="Availability (outside-in checks)"
          value={data.uptime.available24h == null ? 'No checks yet' : `${data.uptime.available24h}%`}
          sub={data.uptime.available24h == null ? 'Run an outside-in check in the Network tab.' : `${data.uptime.checks24h} check(s) in 24h; ${data.uptime.available7d}% over 7 days (${data.uptime.checks7d} checks).`}
        />
        <Card title="Version" value={data.version} sub={data.deployAt ? `Deployed ${time(data.deployAt)}` : 'Last deploy time is not exposed on this plan.'} />
        <Card title="Current state" value={p.webhook.count24h ? `${p.webhook.count24h} webhook run(s) in 24h` : 'No webhook runs in 24h'} sub="Detailed metrics live on the Performance, Database, Storage, Network, Security, Limits and Alerts tabs." />
      </div>
      <div className="admin-dash-block glass">
        <h3>Last incidents</h3>
        {data.incidents.length === 0 ? <p className="admin-dash-empty">No incidents recorded in the audit log.</p> : (
          <ul className="admin-incident-list">{data.incidents.map((item) => <li key={item.id}><strong>{item.action}</strong><span>{item.target}</span><small>{time(item.createdAt)} · {item.detail}</small></li>)}</ul>
        )}
      </div>
    </>
  );
}

function PerformanceSection({ data }) {
  const p = data.performance;
  return (
    <>
      <div className="admin-metric-grid">
        <Card title="Request rate" unavailable={p.reason} />
        <Card title="Error rate (4xx/5xx)" unavailable={p.reason} />
        <Card title="Response time p50" unavailable={p.reason} />
        <Card title="Response time p95" unavailable={p.reason} />
        <Card title="Response time p99" unavailable={p.reason} />
        <Card title="Slowest routes" unavailable={p.reason} />
        <Card title="Webhook delivery time" value={`p50 ${num(p.webhook.p50Ms, ' ms')} · p95 ${num(p.webhook.p95Ms, ' ms')} · p99 ${num(p.webhook.p99Ms, ' ms')}`} sub={`Measured from the runs table over ${p.webhook.count24h} run(s) in 24h.`} />
        <Card title="Webhook success rate" value={num(p.webhook.successRate, '%')} sub={`${p.webhook.failed24h} failed of ${p.webhook.count24h} run(s) in 24h.`} />
        <Card title="Live connections" unavailable={p.realtimeReason} />
      </div>
      <div className="admin-dash-block glass">
        <h3>Webhook and request trends</h3>
        <SparkGrid series={data.series} cards={[
          { title: 'Webhook delivery p95 (highest per hour)', field: 'webhookP95Ms', format: msFmt },
          { title: 'Webhook error rate', field: 'webhookErrorRate', format: pctFmt },
          { title: 'Webhook runs', field: 'webhookRuns', format: countFmt },
          { title: 'Requests (all API)', field: 'requests', format: countFmt },
          { title: 'Request errors (4xx/5xx)', field: 'errors', format: countFmt },
        ]} />
      </div>
    </>
  );
}

function DatabaseSection({ data }) {
  const db = data.database;
  return (
    <>
      <div className="admin-metric-grid">
        <Card title="Reachable" value={db.reachable ? 'Yes' : 'No'} sub="Live SELECT 1 check on every dashboard load." />
        <Card title="Query latency (SELECT 1)" value={num(db.latencyMs, ' ms')} sub={`Read-query p50 / p95: ${db.p50Ms == null ? '—' : `${db.p50Ms} ms`} / ${db.p95Ms == null ? '—' : `${db.p95Ms} ms`} over ${db.sampleCount ?? 0} timed queries.`} />
        <Card title="Slow queries (this load)" value={db.slowQueries?.length ? `${db.slowQueries.length} at or above ${db.slowThresholdMs} ms` : `None at or above ${db.slowThresholdMs} ms`} sub="Only queries from this dashboard load are timed." />
        <Card title="Failed queries (this load)" value={db.failedQueries == null ? 'Not available' : String(db.failedQueries)} sub="Counted while this dashboard load ran. Historical failure counts are not kept." />
        <Card title="Rows written today" value={`${db.rowsWrittenToday} / ${db.dailyWriteLimit}`} sub="Resets at 00:00 UTC. Daily write limit shared by the app." />
        <Card title="Growth projection" value={db.growth?.available && db.growth.daysLeft != null ? `${db.growth.daysLeft} day(s) left` : 'Not available'} sub={db.growth?.reason || (db.growth?.growthPerDayBytes != null ? `Storage grows about ${bytes(db.growth.growthPerDayBytes)} per day over ${db.growth.sampleDays} day(s) of hourly samples.` : 'No growth estimate yet.')} />
      </div>
      <p className="admin-section-sub">{db.note}</p>
      <div className="admin-dash-split">
        <div className="admin-dash-block glass">
          <h3>Rows per table</h3>
          <ul className="admin-kv-list">{db.rowCounts.map((row) => <li key={row.table}><span>{row.table}</span><strong>{row.rows == null ? 'Not available' : row.rows.toLocaleString()}</strong></li>)}</ul>
        </div>
        <div className="admin-dash-block glass">
          <h3>Top writing routes and jobs today</h3>
          {db.topWriters.length === 0 ? <p className="admin-dash-empty">No writers recorded today yet.</p> : <ul className="admin-kv-list">{db.topWriters.map((row) => <li key={row.name}><span>{row.name}</span><strong>{row.rows}</strong></li>)}</ul>}
        </div>
      </div>
      <div className="admin-dash-split">
        <div className="admin-dash-block glass">
          <h3>Slowest queries on this load</h3>
          {!db.slowQueries?.length ? <p className="admin-dash-empty">No timed query reached {db.slowThresholdMs} ms.</p> : (
            <ul className="admin-kv-list">{db.slowQueries.map((item, index) => <li key={`${item.label}-${index}`}><span>{item.label}</span><strong>{item.ms} ms</strong></li>)}</ul>
          )}
        </div>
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
      </div>
      <div className="admin-dash-block glass">
        <h3>Database trends</h3>
        <SparkGrid series={data.series} cards={[
          { title: 'Rows written (daily total)', field: 'rowsWritten', format: countFmt },
          { title: 'Max DB latency per hour', field: 'dbLatencyMs', format: msFmt },
          { title: 'Database size (last sample)', field: 'storageBytes', format: bytes },
        ]} />
      </div>
    </>
  );
}

function StorageSection({ data }) {
  const st = data.storage;
  const db = data.database;
  const cleanup = st.cleanup || {};
  const retention = st.retention || {};
  const growth = db.growth || {};
  return (
    <>
      <div className="admin-metric-grid">
        <Card
          title="Database size against its limit"
          value={st.usedBytes == null ? null : `${bytes(st.usedBytes)} / ${bytes(st.limitBytes)}`}
          unavailable={st.usedBytes == null ? (st.reason || 'Storage size is not reported by this runtime.') : null}
          sub={st.usedPercent != null ? `${st.usedPercent}% used.` : ''}
        />
        <Card title="Asset storage" unavailable={st.assets?.reason || 'Not available on this plan.'} />
        <Card title="Cleanup kill switch" value={cleanup.killSwitchOn ? 'On (cleanup enabled)' : 'Off (cleanup paused)'} sub="Change it in Admin > System > Data and logs below." />
        <Card title="Last cleanup" value={cleanup.lastRun ? time(cleanup.lastRun.ranAt) : 'No run yet'} sub={cleanup.lastRun ? `${cleanup.lastRun.rowsDeleted} row(s) removed, ${cleanup.lastRun.status}` : (cleanup.nextRunNote || 'No cleanup run recorded.')} />
        <Card title="Retention" value={`Alerts: ${retention.alertDays ?? 30} days`} sub={`Log deletion: older than ${retention.logPeriodDays ?? 30} days${retention.weeklyAuto ? ' (weekly automatic on)' : ''}.`} />
        <Card title="Cleanup write budget" value={cleanup.budget ? `${cleanup.budget.usedToday ?? 0} / ${cleanup.budget.limit ?? 0}` : 'Not available'} sub={cleanup.budget?.percentOfDailyLimit != null ? `${cleanup.budget.percentOfDailyLimit}% of the daily write limit.` : ''} />
        <Card
          title="Growth and projected days left"
          value={growth?.available && growth.daysLeft != null ? `${growth.daysLeft} day(s) left` : 'Not available'}
          sub={growth?.reason || (growth?.growthPerDayBytes != null ? `Grows about ${bytes(growth.growthPerDayBytes)} per day.` : 'No growth estimate yet.')}
        />
      </div>
      <div className="admin-dash-split">
        <div className="admin-dash-block glass">
          <h3>Size per table</h3>
          <p className="admin-dash-empty">{db.perTableBytesReason || 'Per-table storage size is not available on this plan.'}</p>
          <h4 className="admin-subhead">Largest tables by rows</h4>
          <ul className="admin-kv-list">{st.largestTables.map((row) => <li key={row.table}><span>{row.table}</span><strong>{row.rows == null ? 'Not available' : row.rows.toLocaleString()}</strong></li>)}</ul>
        </div>
        <div className="admin-dash-block glass">
          <h3>All table row counts</h3>
          <ul className="admin-kv-list">{db.rowCounts.map((row) => <li key={row.table}><span>{row.table}</span><strong>{row.rows == null ? 'Not available' : row.rows.toLocaleString()}</strong></li>)}</ul>
        </div>
      </div>
    </>
  );
}

function NetworkSection({ data, onRunOutsideIn, checkingOutside, outsideMessage }) {
  const n = data.network;
  return (
    <>
      <div className="admin-metric-grid">
        <Card title="Webhook endpoint" value={n.healthAvailable ? 'Available' : 'Unavailable'} sub={`${n.statusCodes.failedWebhook24h} failed run(s) in 24h.`} />
        <Card
          title="Outside-in availability (24h)"
          value={n.outsideIn.total24h === 0 ? 'No checks yet' : `${n.outsideIn.availability24h}% ok`}
          sub={n.outsideIn.total24h === 0 ? 'Run a check below or connect an external monitor.' : `${n.outsideIn.ok24h} of ${n.outsideIn.total24h} passed in 24h; ${n.outsideIn.ok7d} of ${n.outsideIn.total7d} passed in 7 days.`}
        />
        <Card title="TLS certificate expiry" unavailable={n.tlsReason} />
        <Card title="Blocked IPs" value={n.blockedIps.length ? n.blockedIps.join(', ') : 'None recorded'} sub="Failed webhook attempts are counted, not stored as a block list." />
        <Card title="Rate-limit hits" unavailable={n.rateLimitReason || 'Rate-limit counters are kept in memory per instance and are not aggregated.'} />
        <Card title="Bandwidth" unavailable={n.bandwidthReason} />
      </div>
      <div className="admin-dash-split">
        <div className="admin-dash-block glass">
          <h3>Status codes per route (24h)</h3>
          {n.statusCodesByRoute.length === 0 ? <p className="admin-dash-empty">No webhook runs in the last 24 hours.</p> : (
            <ul className="admin-kv-list">{n.statusCodesByRoute.map((row) => <li key={`${row.route}-${row.statusCode}`}><span>{row.route} · HTTP {row.statusCode}</span><strong>{row.count}</strong></li>)}</ul>
          )}
          <p className="admin-section-sub">{n.statusByRouteReason}</p>
        </div>
        <div className="admin-dash-block glass">
          <h3>Top requesting IPs (30 days)</h3>
          {n.topIps.length === 0 ? <p className="admin-dash-empty">No recorded IPs yet.</p> : <ul className="admin-kv-list">{n.topIps.map((row) => <li key={row.ip}><span>{row.ip}</span><strong>{row.count}</strong></li>)}</ul>}
        </div>
      </div>
      <div className="admin-dash-block glass">
        <h3>Outside-in health check history</h3>
        <div className="admin-tool-row">
          <Button variant="secondary" icon="Activity" loading={checkingOutside} onClick={onRunOutsideIn}>Run outside-in check now</Button>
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
    </>
  );
}

function SecuritySection({ data }) {
  const s = data.security;
  return (
    <>
      <div className="admin-metric-grid">
        <Card title="Sign-in successes (24h)" value={num(s.signinSuccess24h)} />
        <Card title="Sign-in failures (24h)" value={num(s.signinFailed24h)} />
        <Card title="Lockouts (24h)" value={num(s.lockouts24h)} sub="Accounts locked after repeated failed sign-ins." />
        <Card title="Password resets completed (24h)" value={num(s.passwordResets24h)} />
        <Card title="Passkey sign-ins (24h)" value={num(s.passkeySignins24h)} />
        <Card title="Google / GitHub sign-ins (24h)" value={num(s.oauthSignins24h)} />
        <Card title="Blocked requests (24h)" unavailable={s.blockedReason} />
        <Card title="Admin actions (24h)" value={num(s.adminActions24h)} />
        <Card title="Active sessions" value={num(s.activeSessions)} />
        <Card title="Failed webhook attempts (24h)" value={num(s.failedWebhook24h)} sub="Counts 401, 403, 413 and 429 webhook responses." />
        <Card title="New accounts (24h)" value={num(s.newAccounts24h)} />
      </div>
      <div className="admin-dash-block glass">
        <h3>Alerts per channel (24h)</h3>
        {s.alertsPerChannel24h.length === 0 ? <p className="admin-dash-empty">No alerts in the last 24 hours.</p> : <ul className="admin-kv-list">{s.alertsPerChannel24h.map((row) => <li key={row.channelId}><span>{row.channelId}</span><strong>{row.count}</strong></li>)}</ul>}
      </div>
    </>
  );
}

function LimitsSection({ data }) {
  return (
    <>
      <p className="admin-section-sub">{data.limits.resetNote} Warning at 70%, low-usage mode at 90%.</p>
      <div className="admin-metric-grid">
        {data.limits.meters.map((meter) => (
          <Card
            key={meter.key}
            title={meter.label}
            value={meter.limit == null ? 'Unlimited' : `${meter.used ?? meter.value ?? 0} / ${meter.limit}${meter.unit === 'bytes' ? ` (${bytes(meter.limit)})` : meter.unit === 'seconds' ? ' s' : ''}`}
            sub={`${meter.note ? `${meter.note} ` : ''}${meter.percent != null ? `${meter.percent}% used. ` : ''}${meter.resetLabel || ''}`}
          >
            <div className="admin-meter-track" aria-hidden="true"><span style={{ width: `${Math.min(100, meter.percent || 0)}%` }} className={meter.percent >= 90 ? 'is-bad' : meter.percent >= 70 ? 'is-warn' : ''} /></div>
          </Card>
        ))}
      </div>
    </>
  );
}

function AlertsSection({ data, setData, toast, checking, setChecking, health, setHealth, exportReport }) {
  const [draft, setDraft] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [evalMessage, setEvalMessage] = useState('');

  useEffect(() => {
    if (!data?.alerts?.rules || dirty) return;
    setDraft(Object.fromEntries(data.alerts.rules.map((rule) => [rule.key, {
      enabled: rule.enabled, threshold: rule.threshold, cooldownMinutes: rule.cooldownMinutes, severity: rule.severity,
    }])));
  }, [data?.alerts, dirty]);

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
      setData((prev) => (prev ? { ...prev, alerts: { ...prev.alerts, ...result.view } } : prev));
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
      if (result?.view) setData((prev) => (prev ? { ...prev, alerts: { ...prev.alerts, ...result.view } } : prev));
      const actionText = result?.action === 'none' ? 'No state change.' : result?.action === 'triggered' ? `Incident opened: ${result.incidentNumber}.` : result?.action === 'updated' ? `Incident updated: ${result.incidentNumber}.` : `Recovery posted: ${result.incidentNumber}.`;
      setEvalMessage(`${actionText} Evaluated ${new Date(result.evaluatedAt).toLocaleTimeString()}.`);
      toast(result?.action === 'none' ? 'Evaluation complete. No state change.' : `Alert evaluation: ${result.action}.`, 'success');
    } catch (failure) {
      setSaveError(failure?.message || 'Could not evaluate the alert rules.');
    } finally { setEvaluating(false); }
  };

  return (
    <>
      <div className="admin-dash-block glass">
        <h3>Alert rules and thresholds</h3>
        <p className="admin-section-sub">{data.alerts.note}</p>
        {saveError && <div className="form-error" role="alert">{saveError}</div>}
        <div className="admin-rule-list">
          {data.alerts.rules.map((rule) => {
            const value = draft?.[rule.key] || rule;
            const valueText = rule.value == null ? 'Not available' : `${rule.value}${rule.unit === '%' ? '%' : ` ${rule.unit}`}`;
            return (
              <div className={`admin-rule-row is-${rule.status}`} key={rule.key}>
                <div className="admin-rule-enable">
                  <span><strong>{rule.label}</strong><small>{rule.description}</small></span>
                  <Switch checked={Boolean(value.enabled)} onChange={(next) => updateRule(rule.key, 'enabled', next)} ariaLabel={`Enable ${rule.label}`} tone="success" />
                </div>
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
                  Current: {valueText} · Saved threshold: {value.threshold}{rule.unit === '%' ? '%' : ` ${rule.unit}`} · Severity: {rule.severity}
                  {rule.reason ? ` · ${rule.reason}` : ''}
                  {rule.lastFiredAt ? ` · Last fired ${time(rule.lastFiredAt)}` : ''}
                </p>
              </div>
            );
          })}
        </div>
        <div className="admin-tool-row">
          <Button variant="primary" icon="Save" loading={saving} onClick={saveRules} disabled={!dirty}>Save rules</Button>
          <Button variant="secondary" icon="Play" loading={evaluating} onClick={evaluateNow}>Evaluate now</Button>
          <Button variant="secondary" icon="Check" onClick={resetDraft} disabled={!dirty || saving}>Discard changes</Button>
        </div>
        {evalMessage && <p className="admin-section-sub" role="status">{evalMessage}</p>}
      </div>
      <div className="admin-dash-split">
        <div className="admin-dash-block glass">
          <h3>Grouped incident</h3>
          {data.alerts.incident ? (
            <p className="admin-section-sub"><strong>Open:</strong> {data.alerts.incident.incidentNumber} · opened {time(data.alerts.incident.openedAt)} · breached rules: {(data.alerts.incident.rules || []).join(', ') || 'none'}</p>
          ) : <p className="admin-dash-empty">No open incident.</p>}
          {data.alerts.lastRecovery ? (
            <p className="admin-section-sub">Last RECOVERY: {data.alerts.lastRecovery.incidentNumber} · {time(data.alerts.lastRecovery.at)} · recovered rules: {(data.alerts.lastRecovery.rules || []).join(', ') || 'none'}</p>
          ) : <p className="admin-section-sub">No RECOVERY posted yet.</p>}
          <p className="admin-section-sub">Fired incidents in recent history: {data.alerts.firedCount ?? 0} · Recovered: {data.alerts.recoveredCount ?? 0}.</p>
        </div>
        <div className="admin-dash-block glass">
          <h3>Recent fired and recovered incidents</h3>
          {(data.alerts.recentIncidents || []).length === 0 ? <p className="admin-dash-empty">No alert or lockout incidents recorded yet.</p> : (
            <ul className="admin-incident-list">{data.alerts.recentIncidents.map((item) => <li key={item.id}><strong>{item.action}</strong><small>{time(item.createdAt)} · {item.detail}</small></li>)}</ul>
          )}
        </div>
      </div>
      <div className="admin-dash-block glass">
        <h3>Tools</h3>
        <div className="admin-tool-row">
          <Button variant="secondary" icon="Activity" loading={checking} onClick={async () => {
            setChecking(true);
            try {
              const response = await fetch('/api/health', { headers: { Accept: 'application/json' } });
              const json = await response.json().catch(() => ({}));
              setHealth({ status: response.status, ...json, checkedAt: new Date().toISOString() });
              toast(response.ok ? 'Health check passed.' : 'Health check failed.', response.ok ? 'success' : 'error');
            } catch (failure) { toast(failure?.message || 'Health check failed.', 'error'); }
            finally { setChecking(false); }
          }}>Run health check now</Button>
          <Button variant="secondary" icon="Download" onClick={exportReport}>Export report (JSON)</Button>
        </div>
        {health && <p className="admin-section-sub" role="status">Health check: HTTP {health.status} · database {health.db} · version {health.version} · {new Date(health.checkedAt).toLocaleTimeString()}. This check writes nothing.</p>}
      </div>
    </>
  );
}

export default function AdminDashboard({ section = 'overview' }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const active = SYSTEM_TABS.some(([key]) => key === section) ? section : 'overview';
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [checking, setChecking] = useState(false);
  const [health, setHealth] = useState(null);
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
      setError(failure?.message || 'Could not load this system page.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load, active]);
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

  const runOutsideIn = async () => {
    setCheckingOutside(true); setOutsideMessage('');
    try {
      const result = await api('/admin/health-checks/run', { method: 'POST' });
      const outsideIn = result.outsideIn;
      setData((prev) => (prev ? {
        ...prev,
        network: { ...prev.network, outsideIn },
        uptime: { ...prev.uptime, available24h: outsideIn.availability24h, available7d: outsideIn.availability7d, checks24h: outsideIn.total24h, checks7d: outsideIn.total7d },
      } : prev));
      const check = result.check;
      setOutsideMessage(`${check?.ok ? 'Check passed' : 'Check failed'}: HTTP ${check?.statusCode || '—'} in ${check?.latencyMs == null ? 'unknown' : `${check.latencyMs} ms`} at ${time(check?.checkedAt)}. ${check?.detail || ''}`);
      toast(check?.ok ? 'Outside-in check passed.' : 'Outside-in check failed.', check?.ok ? 'success' : 'error');
    } catch (failure) {
      setOutsideMessage(failure?.message || 'Could not run the outside-in check.');
      toast(failure?.message || 'Could not run the outside-in check.', 'error');
    } finally { setCheckingOutside(false); }
  };

  const exportReport = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `flowteams-monitoring-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    link.click(); URL.revokeObjectURL(url);
  };

  const label = (SYSTEM_TABS.find(([key]) => key === active) || SYSTEM_TABS[0])[1];

  return (
    <section className="admin-dashboard" aria-labelledby="admin-dashboard-title">
      <div className="admin-dashboard-head">
        <div>
          <h2 id="admin-dashboard-title" className="admin-section-title">System · {label}</h2>
          <p className="admin-section-sub">Real measurements only. This page is read-only and cached, refreshed every 30 seconds while visible; no database writes.</p>
        </div>
        <div className="admin-dashboard-actions">
          <span className="admin-last-updated">{updatedAt ? `Last updated ${updatedAt.toLocaleTimeString()}` : 'Loading…'}</span>
          <Button variant="secondary" icon={paused ? 'Play' : 'Pause'} onClick={() => setPaused((v) => !v)}>{paused ? 'Resume' : 'Pause'}</Button>
          <Button variant="secondary" icon="RefreshCw" loading={loading} onClick={() => load()}>Refresh</Button>
        </div>
      </div>
      <nav className="admin-dash-tabs" aria-label="System sections">
        {SYSTEM_TABS.map(([key, tabLabel, iconName]) => (
          <button
            key={key}
            type="button"
            className={active === key ? 'is-active' : ''}
            aria-current={active === key ? 'page' : undefined}
            onClick={() => navigate(`/app/settings/admin/system/${key}`)}
          >
            <Icon name={iconName} size="sm" /> {tabLabel}
          </button>
        ))}
      </nav>
      {error && <div className="form-error" role="alert">{error}<Button variant="secondary" size="sm" onClick={() => load()}>Try again</Button></div>}
      {loading && !data && <div className="admin-dash-empty" role="status"><Spinner size={18} /> Loading {label.toLowerCase()} measurements…</div>}
      {data && (
        <div className="admin-dash-panel" data-section={active}>
          {active === 'overview' && <OverviewSection data={data} />}
          {active === 'performance' && <PerformanceSection data={data} />}
          {active === 'database' && <DatabaseSection data={data} />}
          {active === 'storage' && <StorageSection data={data} />}
          {active === 'network' && <NetworkSection data={data} onRunOutsideIn={runOutsideIn} checkingOutside={checkingOutside} outsideMessage={outsideMessage} />}
          {active === 'security' && <SecuritySection data={data} />}
          {active === 'limits' && <LimitsSection data={data} />}
          {active === 'alerts' && <AlertsSection data={data} setData={setData} toast={toast} checking={checking} setChecking={setChecking} health={health} setHealth={setHealth} exportReport={exportReport} />}
        </div>
      )}
    </section>
  );
}
