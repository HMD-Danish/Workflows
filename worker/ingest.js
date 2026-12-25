import { one, run, parseJson, hashSecret, encryptSecret } from './db.js';
import { normalizeAlertPayload } from './cards.js';
import { broadcastChannel } from './realtime.js';
import { newToken, safeEqual } from './security.js';
import { isLowWrite, noteD1Result } from './budget.js';
import { runDailyCleanup } from './cleanup.js';
import { maybeRunWeeklyLogCleanup } from './logs.js';
import { audit } from './access.js';
import { noteWebhookRun, noteAlertCreated } from './metrics.js';

export const MAX_WEBHOOK_BYTES = 256 * 1024;
export const MAX_WEBHOOK_DEPTH = 20;
export const MAX_WEBHOOK_NODES = 1000;
export const WEBHOOK_HEADER = 'x-flowteams-token';
export const SIGNATURE_HEADER = 'x-flowteams-signature';

export function parseIpList(value) {
  try {
    const parsed = Array.isArray(value) ? value : JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()) : [];
  } catch {
    return [];
  }
}

export function ipInAllowList(ip, allowList) {
  const value = String(ip || '').trim();
  if (!value) return false;
  const ipv4ToInt = (text) => {
    const parts = String(text).split('.');
    if (parts.length !== 4) return null;
    let out = 0;
    for (const part of parts) {
      const n = Number(part);
      if (!Number.isInteger(n) || n < 0 || n > 255) return null;
      out = (out * 256) + n;
    }
    return out >>> 0;
  };
  for (const entry of allowList) {
    if (entry === value) return true;
    if (entry.includes('/')) {
      const [base, bitsText] = entry.split('/');
      const bits = Number(bitsText);
      const a = ipv4ToInt(base);
      const b = ipv4ToInt(value);
      if (a == null || b == null || !Number.isInteger(bits) || bits < 0 || bits > 32) continue;
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
      if ((a & mask) === (b & mask)) return true;
    }
  }
  return false;
}

// JSON shape limits: depth and total field count. Stops deeply nested or huge payloads.
export function validateWebhookJson(payload) {
  let nodes = 0;
  const stack = [[payload, 0]];
  while (stack.length) {
    const [value, depth] = stack.pop();
    if (depth > MAX_WEBHOOK_DEPTH) return 'The payload is nested too deeply.';
    if (value === null || typeof value !== 'object') {
      nodes += 1;
      if (nodes > MAX_WEBHOOK_NODES) return 'The payload has too many fields.';
      continue;
    }
    if (Array.isArray(value)) {
      if (value.length > 200) return 'The payload has too many array items.';
      nodes += 1;
      if (nodes > MAX_WEBHOOK_NODES) return 'The payload has too many fields.';
      for (const item of value) stack.push([item, depth + 1]);
    } else {
      const entries = Object.entries(value);
      if (entries.length > 200) return 'The payload has too many fields.';
      nodes += 1;
      if (nodes > MAX_WEBHOOK_NODES) return 'The payload has too many fields.';
      for (const [key, child] of entries) {
        if (key.length > 200) return 'A field name is too long.';
        stack.push([child, depth + 1]);
      }
    }
  }
  return '';
}

// Rate limits, IP counters and failed-login counters live in memory. A database
// security event is written only when a threshold is actually crossed.
const MAX_RATE_KEYS = 5000;
const webhookIpBuckets = new Map();
const webhookAbuse = new Map();
const loginFailures = new Map();
const authBuckets = new Map();
const webhookRateBuckets = new Map();

async function logSecurityEvent(env, action, detail, ip = '') {
  try {
    await audit(env, null, null, action, 'ip', '', detail, ip);
  } catch { /* security logging must never block the response */ }
}

// Per-IP webhook rate limit and abuse lockout (in-memory).
export async function checkWebhookIpRate(env, ip) {
  const limit = 600;
  const windowMs = 60000;
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;
  let bucket = webhookIpBuckets.get(ip);
  if (!bucket || bucket.windowStart !== windowStart) bucket = { windowStart, count: 0, eventSent: false };
  bucket.count += 1;
  webhookIpBuckets.set(ip, bucket);
  if (bucket.count > limit && !bucket.eventSent) {
    bucket.eventSent = true;
    await logSecurityEvent(env, 'security.webhook_ip_rate_limited', 'Webhook IP rate limit reached', ip);
  }
  if (webhookIpBuckets.size > MAX_RATE_KEYS) {
    for (const [key, value] of webhookIpBuckets) if (value.windowStart !== windowStart) webhookIpBuckets.delete(key);
  }
  return { allowed: bucket.count <= limit, retryAfter: Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000)) };
}

export async function webhookIpLocked(env, ip) {
  const rec = webhookAbuse.get(ip);
  if (!rec) return false;
  const now = Date.now();
  if (rec.lockedUntil && rec.lockedUntil > now) return true;
  if (rec.windowStart + 15 * 60 * 1000 < now) webhookAbuse.delete(ip);
  return false;
}

export async function noteWebhookAbuse(env, ip) {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  let rec = webhookAbuse.get(ip);
  if (!rec || rec.windowStart !== windowStart) rec = { windowStart, count: 0, lockedUntil: 0, eventSent: false };
  rec.count += 1;
  if (rec.count >= 30) {
    rec.lockedUntil = now + windowMs;
    if (!rec.eventSent) {
      rec.eventSent = true;
      await logSecurityEvent(env, 'security.webhook_locked', 'Webhook failure threshold reached; address temporarily locked', ip);
    }
  }
  webhookAbuse.set(ip, rec);
  if (webhookAbuse.size > MAX_RATE_KEYS) {
    for (const [key, value] of webhookAbuse) if (value.windowStart !== windowStart && !(value.lockedUntil > now)) webhookAbuse.delete(key);
  }
}

// Secrets: the database holds only a SHA-256 hash for verification (and an encrypted copy for Owner display).
export async function verifyWebhookSecret(workflow, provided) {
  const stored = String(workflow?.secret_hash || '');
  if (!/^[0-9a-f]{64}$/.test(stored)) return false;
  return safeEqual(await hashSecret(provided), stored);
}

export async function verifyWebhookHeader(workflow, headerValue) {
  if (!workflow?.require_header) return true;
  const stored = String(workflow.header_secret_hash || '');
  if (!/^[0-9a-f]{64}$/.test(stored)) return false;
  return safeEqual(await hashSecret(headerValue), stored);
}

export async function newWebhookSecret(env) {
  const secret = newToken(36);
  return { secret, stored: await encryptSecret(env, secret), hash: await hashSecret(secret) };
}

export async function newHeaderSecret() {
  const secret = newToken(32);
  return { secret, hash: await hashSecret(secret) };
}

async function loginKey(ip, email) {
  return `loginfail:${(await hashSecret(`${ip}|${email}`)).slice(0, 40)}`;
}

// Failed sign-in counts are shared in D1 (auth_rate) so the lockout holds across Worker isolates.
export async function checkLoginFailures(env, ip, email) {
  const key = await loginKey(ip, email);
  const row = await one(env, 'SELECT window_start, count FROM auth_rate WHERE key = ?', key);
  if (!row) return 0;
  if (Date.now() - Number(row.window_start) > 15 * 60 * 1000) return 0;
  return Number(row.count) || 0;
}

export async function noteLoginFailure(env, ip, email) {
  const key = await loginKey(ip, email);
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  await run(env, `
    INSERT INTO auth_rate (key, window_start, count) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET
      count = CASE WHEN auth_rate.window_start = excluded.window_start THEN auth_rate.count + 1 ELSE 1 END,
      window_start = excluded.window_start
  `, key, windowStart);
  const row = await one(env, 'SELECT count FROM auth_rate WHERE key = ?', key);
  const count = Math.max(1, Number(row?.count) || 1);
  if (count === 5) {
    await logSecurityEvent(env, 'security.login_locked', 'Failed sign-in threshold reached; sign-in temporarily locked', ip);
  }
}

export async function clearLoginFailures(env, ip, email) {
  await run(env, 'DELETE FROM auth_rate WHERE key = ?', await loginKey(ip, email));
}

export async function checkWebhookRate(env, workflowId) {
  const configured = Number(env.WEBHOOK_RATE_LIMIT);
  const limit = Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 120;
  const now = Date.now();
  const windowStart = Math.floor(now / 60000) * 60000;
  // Shared counter in D1 so the limit holds across Worker isolates and regions.
  await run(env, `
    INSERT INTO webhook_rate (workflow_id, window_start, count) VALUES (?, ?, 1)
    ON CONFLICT(workflow_id) DO UPDATE SET
      count = CASE WHEN webhook_rate.window_start = excluded.window_start THEN webhook_rate.count + 1 ELSE 1 END,
      window_start = excluded.window_start
  `, workflowId, windowStart);
  const row = await one(env, 'SELECT count, window_start FROM webhook_rate WHERE workflow_id = ?', workflowId);
  const count = Math.max(1, Number(row?.count) || 1);
  if (count === limit + 1) {
    await logSecurityEvent(env, 'security.webhook_rate_limited', 'Workflow webhook rate limit reached', '');
  }
  // Occasional old-window cleanup: one bounded delete when the map/table could grow.
  if (count === 1 && Math.floor(now / 60000) % 60 === 0) {
    await run(env, 'DELETE FROM webhook_rate WHERE window_start < ?', now - 2 * 60000).catch(() => {});
  }
  return {
    allowed: count <= limit,
    limit,
    remaining: Math.max(0, limit - count),
    retryAfter: Math.max(1, Math.ceil((windowStart + 60000 - now) / 1000)),
  };
}

export async function checkAuthRate(env, ip, action, limit = 100, windowMs = 15 * 60 * 1000) {
  const key = `${action}:${ip || 'unknown'}`;
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;
  let bucket = authBuckets.get(key);
  if (!bucket || bucket.windowStart !== windowStart) bucket = { windowStart, count: 0, eventSent: false };
  bucket.count += 1;
  authBuckets.set(key, bucket);
  if (bucket.count > limit && !bucket.eventSent) {
    bucket.eventSent = true;
    await logSecurityEvent(env, 'security.auth_rate_limited', `Rate limit reached for ${action}`, ip);
  }
  if (authBuckets.size > MAX_RATE_KEYS) {
    for (const [entryKey, value] of authBuckets) if (value.windowStart !== windowStart) authBuckets.delete(entryKey);
  }
  return { allowed: bucket.count <= limit };
}

export function serializeAlertRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    channelId: row.channel_id,
    workflowId: row.workflow_id,
    workflowName: row.workflow_name,
    incidentNumber: row.incident_number,
    status: row.status,
    title: row.title,
    severity: row.severity,
    details: row.details,
    format: row.format,
    card: parseJson(row.card, null),
    createdAt: row.created_at,
  };
}

export function serializeRunRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    workflowId: row.workflow_id,
    alertId: row.alert_id,
    source: row.source,
    method: row.method,
    statusCode: row.status_code,
    payload: row.payload,
    card: parseJson(row.rendered_card, null),
    error: row.error || '',
    durationMs: row.duration_ms,
    createdAt: row.created_at,
  };
}

const failureSamples = new Map();

export async function recordRun(env, workflowId, { alertId = null, source = 'webhook', method = 'POST', statusCode, payload = '', renderedCard = null, error = '', durationMs = 0 }) {
  noteWebhookRun(statusCode, durationMs);
  if (await isLowWrite(env)) return 0;
  if (Number(statusCode) >= 400) {
    const key = `${workflowId}|${statusCode}|${String(error || '').slice(0, 80)}`;
    const now = Date.now();
    const last = failureSamples.get(key) || 0;
    if (now - last < 60 * 1000) return 0;
    failureSamples.set(key, now);
    if (failureSamples.size > 2000) failureSamples.clear();
  }
  const result = await run(env, `
    INSERT INTO runs (workflow_id, alert_id, source, method, status_code, payload, rendered_card, error, duration_ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
  workflowId,
  alertId,
  source,
  method,
  statusCode,
  String(payload ?? '').slice(0, MAX_WEBHOOK_BYTES + 1024),
  renderedCard ? JSON.stringify(renderedCard) : null,
  error ? String(error).slice(0, 1000) : null,
  Math.max(0, Math.round(durationMs)),
  Date.now());
  return Number(result?.meta?.last_row_id || 0);
}

export function serializeWorkflow(workflow, { includeUrl = null } = {}) {
  if (!workflow) return null;
  const out = {
    id: workflow.id,
    teamId: workflow.team_id,
    channelId: workflow.channel_id,
    name: workflow.name,
    active: !!workflow.active,
    createdBy: workflow.created_by,
    createdAt: workflow.created_at,
    updatedAt: workflow.updated_at,
    lastRunAt: workflow.last_run_at || null,
    teamName: workflow.team_name || '',
    channelName: workflow.channel_name || '',
    channelVisibility: workflow.channel_visibility || '',
    canManage: !!includeUrl?.canManage,
    requireSignature: !!workflow.require_signature,
    ipAllowlist: parseIpList(workflow.ip_allowlist),
  };
  if (includeUrl?.url) out.url = includeUrl.url;
  return out;
}

function alertFingerprint(workflowId, summary) {
  const text = `${workflowId}|${summary.incidentNumber || ''}|${summary.title}|${summary.severity}|${summary.status}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ code, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

const alertCounters = new Map();

async function flushAlertCounters(env, now = Date.now(), { force = false } = {}) {
  const currentWindow = Math.floor(now / 60000) * 60000;
  const stale = [];
  for (const [key, rec] of alertCounters) {
    if (force || rec.windowStart < currentWindow) {
      if (rec.count >= 2) stale.push(rec);
      alertCounters.delete(key);
    }
  }
  if (!stale.length) return 0;
  const sql = `
    INSERT INTO alert_counters (workflow_id, fingerprint, window_start, count, alert_id, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(workflow_id, fingerprint, window_start) DO UPDATE SET
      count = alert_counters.count + excluded.count,
      alert_id = excluded.alert_id,
      updated_at = excluded.updated_at
  `;
  const statements = stale.map((rec) => env.DB.prepare(sql).bind(rec.workflowId, rec.fingerprint, rec.windowStart, rec.count, rec.alertId, now));
  const results = await env.DB.batch(statements);
  let written = 0;
  for (const result of results || []) written += Number(result?.meta?.rows_written ?? result?.meta?.changes ?? 1);
  await noteD1Result(env, sql, { meta: { rows_written: written } });
  return stale.length;
}

async function noteAlertCounter(env, workflowId, summary, alertId, now) {
  const fingerprint = alertFingerprint(workflowId, summary);
  const windowStart = Math.floor(now / 60000) * 60000;
  const key = `${workflowId}|${fingerprint}|${windowStart}`;
  const existing = alertCounters.get(key);
  if (existing) {
    existing.count += 1;
    existing.alertId = alertId;
  } else {
    alertCounters.set(key, { workflowId, fingerprint, windowStart, count: 1, alertId });
  }
  await flushAlertCounters(env, now);
  if (alertCounters.size > 5000) {
    for (const [entryKey, rec] of alertCounters) if (rec.windowStart < windowStart) alertCounters.delete(entryKey);
  }
}

/**
 * Store a valid alert and its successful run record, update the workflow, then notify live clients.
 */
export async function deliverAlert(env, workflow, rawPayload, parsedPayload, source = 'webhook') {
  const started = Date.now();
  const summary = normalizeAlertPayload(parsedPayload, workflow.name);
  const createdAt = Date.now();
  const incidentNumber = summary.incidentNumber || `ALT-${String(createdAt).slice(-6)}-${newToken(3).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4)}`;
  const inserted = await run(env, `
    INSERT INTO alerts (channel_id, workflow_id, workflow_name, incident_number, status, title, severity, details, format, payload, card, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
  workflow.channel_id,
  workflow.id,
  workflow.name,
  incidentNumber,
  summary.status,
  summary.title,
  summary.severity,
  summary.details,
  summary.format,
  String(rawPayload ?? ''),
  JSON.stringify(summary.card),
  createdAt);
  const alertId = Number(inserted?.meta?.last_row_id || 0);
  noteAlertCreated(1, createdAt);
  const runId = await recordRun(env, workflow.id, {
    alertId,
    source,
    method: 'POST',
    statusCode: 202,
    payload: rawPayload,
    renderedCard: summary.card,
    error: '',
    durationMs: Date.now() - started,
  });
  await run(env, 'UPDATE workflows SET last_run_at = ? WHERE id = ? AND (last_run_at IS NULL OR last_run_at <= ?)', createdAt, workflow.id, createdAt - 60000);
  await noteAlertCounter(env, workflow.id, summary, alertId, createdAt);
  if (source !== 'system_health') {
    try { await runDailyCleanup(env, createdAt, { trigger: 'auto' }); } catch { /* cleanup must not break alert delivery */ }
    try { await maybeRunWeeklyLogCleanup(env, createdAt); } catch { /* weekly log cleanup must not break alert delivery */ }
  }
  const row = await one(env, 'SELECT * FROM alerts WHERE id = ?', alertId);
  const alert = serializeAlertRow(row);
  await broadcastChannel(env, workflow.channel_id, {
    type: 'alert.created',
    teamId: workflow.team_id,
    channelId: workflow.channel_id,
    alert,
  });
  await broadcastChannel(env, workflow.channel_id, {
    type: 'workflow.run',
    teamId: workflow.team_id,
    channelId: workflow.channel_id,
    workflowId: workflow.id,
    lastRunAt: createdAt,
  });
  return {
    code: 202,
    ok: true,
    alert,
    runId,
    incidentNumber,
    status: alert.status,
    message: 'Alert received.',
  };
}

/**
 * Process one webhook-style delivery. Used by the public endpoint, test alerts, Run now and Resubmit.
 */
export async function runWebhook(env, workflow, { raw = '', source = 'webhook', method = 'POST' } = {}) {
  const started = Date.now();
  const rawText = String(raw ?? '');

  const fail = async (code, message, { errorForRun = message, payloadForRun = rawText } = {}) => {
    const runId = await recordRun(env, workflow.id, {
      source,
      method,
      statusCode: code,
      payload: payloadForRun,
      error: errorForRun,
      durationMs: Date.now() - started,
    });
    return { code, ok: false, runId, error: message };
  };

  if (!workflow.active) {
    return fail(403, 'This workflow is turned off.');
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    return fail(400, 'The request body is empty. Send a JSON object.');
  }

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return fail(400, 'The request body is not valid JSON.');
  }
  if (parsed === null) {
    return fail(400, 'The JSON body cannot be null.');
  }
  const shapeProblem = validateWebhookJson(parsed);
  if (shapeProblem) {
    return fail(400, shapeProblem);
  }

  try {
    return await deliverAlert(env, workflow, rawText, parsed, source);
  } catch (error) {
    return fail(400, 'The payload could not be turned into an alert.', { errorForRun: error?.message || 'Card rendering failed.' });
  }
}

export function buildTestPayload(workflowName, channelName) {
  const stamp = new Date().toISOString();
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  return {
    source: 'FlowTeams test alert',
    incident_number: `TEST-${suffix}`,
    incident_status: 'Triggered',
    title: `${workflowName} is connected`,
    severity: 'Info',
    message: `This is a test alert for #${channelName}. Your webhook workflow is working.`,
    sent_at: stamp,
  };
}
