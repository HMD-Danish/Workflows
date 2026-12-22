import { db } from './db.js';
import { snapshotBudget } from './budget.js';
import { storageInfo } from './cleanup.js';
import { safeEqual } from './security.js';
import {
  hourKeyFor, dayKeyFor, buildMonitoringSeries, projectStorageGrowth,
  SUMMARY_RETENTION_DAYS, HEALTH_CHECK_RETENTION_DAYS,
} from '../shared/monitoring-series.js';

const FLUSH_MS = 5 * 60 * 1000;
const PRUNE_MS = 24 * 60 * 60 * 1000;
const MAX_DURATION_SAMPLES = 1000;
let current = null;
let lastPruneAt = 0;
let lastReportAt = 0;

function emptyBucket(hourKey) {
  return {
    hourKey,
    requests: 0,
    errors: 0,
    webhookRuns: 0,
    webhookFailed: 0,
    webhookDurations: [],
    alerts: 0,
    dbLatencyMs: null,
    checksTotal: 0,
    checksOk: 0,
    lastFlushAt: 0,
  };
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]);
}

function bucketFor(now) {
  const key = hourKeyFor(now);
  if (!current) {
    current = emptyBucket(key);
  } else if (current.hourKey !== key) {
    // Write the finished hour before starting a new one (one row per hour at most).
    try { flushHourlySummary({ force: true, now }); } catch { /* never break requests */ }
    lastPruneAt = 0;
    current = emptyBucket(key);
  }
  return current;
}

export function noteHttpRequest(statusCode, now = Date.now()) {
  try {
    const bucket = bucketFor(now);
    bucket.requests += 1;
    if (Number(statusCode) >= 400) bucket.errors += 1;
  } catch { /* ignore */ }
}

export function noteWebhookRun(statusCode, durationMs, now = Date.now()) {
  try {
    const bucket = bucketFor(now);
    bucket.webhookRuns += 1;
    if (Number(statusCode) >= 400) bucket.webhookFailed += 1;
    const ms = Number(durationMs);
    if (Number.isFinite(ms) && ms >= 0) {
      bucket.webhookDurations.push(Math.round(ms));
      if (bucket.webhookDurations.length > MAX_DURATION_SAMPLES) bucket.webhookDurations.shift();
    }
  } catch { /* ignore */ }
}

export function noteAlertCreated(count = 1, now = Date.now()) {
  try {
    const bucket = bucketFor(now);
    bucket.alerts += Math.max(0, Number(count) || 0);
  } catch { /* ignore */ }
}

export function noteDbLatency(ms, now = Date.now()) {
  try {
    const value = Number(ms);
    if (!Number.isFinite(value) || value < 0) return;
    const bucket = bucketFor(now);
    bucket.dbLatencyMs = bucket.dbLatencyMs == null ? value : Math.max(bucket.dbLatencyMs, value);
  } catch { /* ignore */ }
}

export function noteHealthCheckResult(ok, now = Date.now()) {
  try {
    const bucket = bucketFor(now);
    bucket.checksTotal += 1;
    if (ok) bucket.checksOk += 1;
  } catch { /* ignore */ }
}

function pruneOldRows(now) {
  if (now - lastPruneAt < PRUNE_MS) return;
  lastPruneAt = now;
  try {
    db.prepare('DELETE FROM metric_summaries WHERE hour_key < ?').run(hourKeyFor(now - SUMMARY_RETENTION_DAYS * 86400000));
  } catch { /* ignore */ }
  try {
    db.prepare('DELETE FROM health_checks WHERE checked_at < ?').run(now - HEALTH_CHECK_RETENTION_DAYS * 86400000);
  } catch { /* ignore */ }
}

// Upsert the current in-memory hour into metric_summaries. Writes ONLY when there is
// data and the throttle allows it, or when forced (hour change / shutdown).
export function flushHourlySummary({ force = false, now = Date.now() } = {}) {
  if (!current) return { wrote: false };
  const bucket = current;
  const hasData = bucket.requests > 0 || bucket.errors > 0 || bucket.webhookRuns > 0 || bucket.alerts > 0
    || bucket.checksTotal > 0 || bucket.dbLatencyMs != null;
  if (!hasData) return { wrote: false };
  if (!force && now - bucket.lastFlushAt < FLUSH_MS) return { wrote: false };

  let rowsWritten = null;
  try { rowsWritten = snapshotBudget(now).rowsWritten; } catch { rowsWritten = null; }
  let storageBytes = null;
  try {
    const storage = storageInfo();
    if (storage.available && storage.usedBytes != null) storageBytes = storage.usedBytes;
  } catch { storageBytes = null; }
  const p95 = percentile(bucket.webhookDurations, 95);

  try {
    db.prepare(`
      INSERT INTO metric_summaries
        (hour_key, updated_at, requests, errors, webhook_runs, webhook_failed, webhook_p95_ms, alerts, rows_written, db_latency_ms, checks_total, checks_ok, storage_bytes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(hour_key) DO UPDATE SET
        updated_at = excluded.updated_at,
        requests = metric_summaries.requests + excluded.requests,
        errors = metric_summaries.errors + excluded.errors,
        webhook_runs = metric_summaries.webhook_runs + excluded.webhook_runs,
        webhook_failed = metric_summaries.webhook_failed + excluded.webhook_failed,
        webhook_p95_ms = CASE
          WHEN excluded.webhook_p95_ms IS NULL THEN metric_summaries.webhook_p95_ms
          WHEN metric_summaries.webhook_p95_ms IS NULL THEN excluded.webhook_p95_ms
          ELSE MAX(metric_summaries.webhook_p95_ms, excluded.webhook_p95_ms) END,
        alerts = metric_summaries.alerts + excluded.alerts,
        rows_written = CASE
          WHEN excluded.rows_written IS NULL THEN metric_summaries.rows_written
          WHEN metric_summaries.rows_written IS NULL THEN excluded.rows_written
          ELSE MAX(metric_summaries.rows_written, excluded.rows_written) END,
        db_latency_ms = CASE
          WHEN excluded.db_latency_ms IS NULL THEN metric_summaries.db_latency_ms
          WHEN metric_summaries.db_latency_ms IS NULL THEN excluded.db_latency_ms
          ELSE MAX(metric_summaries.db_latency_ms, excluded.db_latency_ms) END,
        checks_total = metric_summaries.checks_total + excluded.checks_total,
        checks_ok = metric_summaries.checks_ok + excluded.checks_ok,
        storage_bytes = COALESCE(excluded.storage_bytes, metric_summaries.storage_bytes)
    `).run(
      bucket.hourKey, now, bucket.requests, bucket.errors, bucket.webhookRuns, bucket.webhookFailed, p95,
      bucket.alerts, rowsWritten, bucket.dbLatencyMs, bucket.checksTotal, bucket.checksOk, storageBytes,
    );
  } catch {
    return { wrote: false };
  }

  bucket.lastFlushAt = now;
  bucket.requests = 0;
  bucket.errors = 0;
  bucket.webhookRuns = 0;
  bucket.webhookFailed = 0;
  bucket.webhookDurations = [];
  bucket.alerts = 0;
  bucket.dbLatencyMs = null;
  bucket.checksTotal = 0;
  bucket.checksOk = 0;
  pruneOldRows(now);
  return { wrote: true };
}

export function getMonitoringSeries(now = Date.now()) {
  const since = hourKeyFor(now - SUMMARY_RETENTION_DAYS * 86400000);
  let rows = [];
  try {
    rows = db.prepare('SELECT * FROM metric_summaries WHERE hour_key >= ? ORDER BY hour_key ASC').all(since);
  } catch { rows = []; }
  return buildMonitoringSeries(rows, now);
}

export function getStorageProjection(now = Date.now()) {
  let rows = [];
  try {
    rows = db.prepare('SELECT hour_key, storage_bytes FROM metric_summaries WHERE hour_key >= ? ORDER BY hour_key ASC').all(hourKeyFor(now - 7 * 86400000));
  } catch { rows = []; }
  let limitBytes = null;
  try {
    const storage = storageInfo();
    if (storage.available) limitBytes = storage.limitBytes;
  } catch { limitBytes = null; }
  return projectStorageGrowth(rows, limitBytes, now);
}

// ---------------------------------------------------------------------------
// Outside-in health check history
// ---------------------------------------------------------------------------

function publicCheck(row) {
  return {
    id: row.id,
    checkedAt: row.checked_at,
    ok: Boolean(row.ok),
    statusCode: row.status_code,
    latencyMs: row.latency_ms,
    source: row.source,
    detail: row.detail,
  };
}

export function recordHealthCheck({ ok, statusCode = 0, latencyMs = null, source = 'admin', detail = '' }, now = Date.now()) {
  const ms = Number.isFinite(Number(latencyMs)) ? Math.round(Number(latencyMs)) : null;
  const result = db.prepare(`
    INSERT INTO health_checks (checked_at, ok, status_code, latency_ms, source, detail)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(now, ok ? 1 : 0, Number(statusCode) || 0, ms, String(source || 'admin').slice(0, 30), String(detail || '').slice(0, 200));
  noteHealthCheckResult(Boolean(ok), now);
  try { db.prepare('DELETE FROM health_checks WHERE checked_at < ?').run(now - HEALTH_CHECK_RETENTION_DAYS * 86400000); } catch { /* ignore */ }
  try { flushHourlySummary({ force: false, now }); } catch { /* ignore */ }
  const row = db.prepare('SELECT * FROM health_checks WHERE id = ?').get(Number(result.lastInsertRowid));
  return row ? publicCheck(row) : { id: 0, checkedAt: now, ok: Boolean(ok), statusCode: Number(statusCode) || 0, latencyMs: ms, source, detail };
}

export async function runOutsideInCheck(baseUrl, now = Date.now()) {
  const origin = String(baseUrl || '').replace(/\/+$/, '');
  const url = `${origin}/api/health`;
  const started = performance.now();
  let statusCode = 0;
  let ok = false;
  let detail = '';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal })
      .finally(() => clearTimeout(timer));
    statusCode = response.status;
    const json = await response.json().catch(() => null);
    ok = response.ok && json?.status === 'ok' && json?.db === 'ok';
    detail = ok
      ? 'Health endpoint returned status ok and database ok.'
      : `Health endpoint returned HTTP ${statusCode}${json?.status ? ` (${json.status}${json.db ? `, db ${json.db}` : ''})` : ''}.`;
  } catch {
    detail = 'Health request failed before a response was received.';
  }
  const latencyMs = Math.round((performance.now() - started) * 100) / 100;
  return recordHealthCheck({ ok, statusCode, latencyMs, source: 'outside-in', detail }, now);
}

export function getHealthHistory(now = Date.now()) {
  const d1 = now - 86400000;
  const d7 = now - HEALTH_CHECK_RETENTION_DAYS * 86400000;
  let checks = [];
  let totals24 = { total: 0, ok: 0 };
  let totals7 = { total: 0, ok: 0 };
  try {
    checks = db.prepare('SELECT * FROM health_checks ORDER BY id DESC LIMIT 30').all().map(publicCheck);
    totals24 = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(ok), 0) AS ok FROM health_checks WHERE checked_at >= ?').get(d1) || totals24;
    totals7 = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(ok), 0) AS ok FROM health_checks WHERE checked_at >= ?').get(d7) || totals7;
  } catch { /* tables not ready yet */ }
  const pct = (ok, total) => (total > 0 ? Math.round((ok / total) * 1000) / 10 : null);
  return {
    checks,
    total24h: Number(totals24.total) || 0,
    ok24h: Number(totals24.ok) || 0,
    availability24h: pct(Number(totals24.ok) || 0, Number(totals24.total) || 0),
    total7d: Number(totals7.total) || 0,
    ok7d: Number(totals7.ok) || 0,
    availability7d: pct(Number(totals7.ok) || 0, Number(totals7.total) || 0),
    lastCheck: checks[0] || null,
    retentionDays: HEALTH_CHECK_RETENTION_DAYS,
    note: 'Checks come from Admin > System "Run outside-in check now" and from an external monitor that posts to /api/health/report with HEALTH_REPORT_TOKEN. The public /api/health endpoint itself writes nothing.',
  };
}

// External monitor report: POST /api/health/report with header x-health-token.
// At most one row every 5 minutes per server process so a noisy monitor cannot spam writes.
export function reportExternalHealthCheck({ token, body, now = Date.now() }) {
  const configured = String(process.env.HEALTH_REPORT_TOKEN || '');
  if (!configured || !token || !safeEqual(String(token), configured)) {
    return { status: 404, body: { error: 'This API route does not exist.' } };
  }
  if (now - lastReportAt < FLUSH_MS) {
    return { status: 202, body: { ok: true, recorded: false, reason: 'A check was recorded in the last 5 minutes.' } };
  }
  lastReportAt = now;
  const ok = body?.ok === true || body?.ok === 'true' || body?.ok === 1;
  const statusCode = Number(body?.status || body?.statusCode) || 0;
  const latencyMs = Number(body?.latencyMs);
  const detail = String(body?.detail || '').slice(0, 200) || (ok ? 'Reported healthy by external monitor.' : 'Reported unhealthy by external monitor.');
  const check = recordHealthCheck({ ok, statusCode, latencyMs: Number.isFinite(latencyMs) ? latencyMs : null, source: 'external', detail }, now);
  return { status: 202, body: { ok: true, recorded: true, check } };
}

export { dayKeyFor, hourKeyFor };
