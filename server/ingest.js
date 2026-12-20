import { db, parseJson, hashSecret, encryptSecret } from './db.js';
import { normalizeAlertPayload } from './cards.js';
import { broadcastChannel } from './realtime.js';
import { newToken, safeEqual } from './security.js';

export const MAX_WEBHOOK_BYTES = 256 * 1024;
export const MAX_WEBHOOK_DEPTH = 20;
export const MAX_WEBHOOK_NODES = 1000;
export const WEBHOOK_HEADER = 'x-flowteams-token';
const MAX_RATE_KEYS = 5000;
const buckets = new Map();
const ipBuckets = new Map();
const webhookAbuse = new Map();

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

// Per-IP webhook rate limit and abuse lockout (in-memory).
export function checkWebhookIpRate(ip) {
  const limit = 600;
  const windowMs = 60000;
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;
  let bucket = ipBuckets.get(ip);
  if (!bucket || bucket.windowStart !== windowStart) bucket = { windowStart, count: 0 };
  bucket.count += 1;
  ipBuckets.set(ip, bucket);
  if (ipBuckets.size > MAX_RATE_KEYS) {
    for (const [key, value] of ipBuckets) if (value.windowStart !== windowStart) ipBuckets.delete(key);
  }
  return { allowed: bucket.count <= limit, retryAfter: Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000)) };
}

export function webhookIpLocked(ip) {
  const rec = webhookAbuse.get(ip);
  if (!rec) return false;
  const now = Date.now();
  if (rec.lockedUntil && rec.lockedUntil > now) return true;
  if (rec.windowStart + 15 * 60 * 1000 < now) webhookAbuse.delete(ip);
  return false;
}

export function noteWebhookAbuse(ip) {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  let rec = webhookAbuse.get(ip);
  if (!rec || rec.windowStart !== windowStart) rec = { windowStart, count: 0, lockedUntil: 0 };
  rec.count += 1;
  if (rec.count >= 30) rec.lockedUntil = now + windowMs;
  webhookAbuse.set(ip, rec);
  if (webhookAbuse.size > MAX_RATE_KEYS) {
    for (const [key, value] of webhookAbuse) if (value.windowStart !== windowStart && !(value.lockedUntil > now)) webhookAbuse.delete(key);
  }
}

// Secrets: the database holds only a SHA-256 hash for verification (and an encrypted copy for Owner display).
export function verifyWebhookSecret(workflow, provided) {
  const stored = String(workflow?.secret_hash || '');
  if (!/^[0-9a-f]{64}$/.test(stored)) return false;
  return safeEqual(hashSecret(provided), stored);
}

export function verifyWebhookHeader(workflow, headerValue) {
  if (!workflow?.require_header) return true;
  const stored = String(workflow.header_secret_hash || '');
  if (!/^[0-9a-f]{64}$/.test(stored)) return false;
  return safeEqual(hashSecret(headerValue), stored);
}

export function newWebhookSecret() {
  const secret = newToken(36);
  return { secret, stored: encryptSecret(secret), hash: hashSecret(secret) };
}

export function newHeaderSecret() {
  const secret = newToken(32);
  return { secret, hash: hashSecret(secret) };
}

function rateLimitPerMinute() {
  const configured = Number(process.env.WEBHOOK_RATE_LIMIT);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 120;
}

export function checkWebhookRate(workflowId) {
  const limit = rateLimitPerMinute();
  const now = Date.now();
  const windowStart = Math.floor(now / 60000) * 60000;
  let bucket = buckets.get(workflowId);
  if (!bucket || bucket.windowStart !== windowStart) {
    bucket = { windowStart, count: 0 };
  }
  bucket.count += 1;
  buckets.set(workflowId, bucket);
  if (buckets.size > MAX_RATE_KEYS) {
    for (const [key, value] of buckets) {
      if (value.windowStart !== windowStart) buckets.delete(key);
    }
  }
  return {
    allowed: bucket.count <= limit,
    limit,
    remaining: Math.max(0, limit - bucket.count),
    retryAfter: Math.max(1, Math.ceil((windowStart + 60000 - now) / 1000)),
  };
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

export function recordRun(workflowId, { alertId = null, source = 'webhook', method = 'POST', statusCode, payload = '', renderedCard = null, error = '', durationMs = 0 }) {
  const result = db.prepare(`
    INSERT INTO runs (workflow_id, alert_id, source, method, status_code, payload, rendered_card, error, duration_ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    workflowId,
    alertId,
    source,
    method,
    statusCode,
    String(payload ?? '').slice(0, MAX_WEBHOOK_BYTES + 1024),
    renderedCard ? JSON.stringify(renderedCard) : null,
    error ? String(error).slice(0, 1000) : null,
    Math.max(0, Math.round(durationMs)),
    Date.now(),
  );
  return Number(result.lastInsertRowid);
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
  };
  if (includeUrl?.url) out.url = includeUrl.url;
  return out;
}

/**
 * Store a valid alert and its successful run record, update the workflow, then notify live clients.
 */
export function deliverAlert(workflow, rawPayload, parsedPayload, source = 'webhook') {
  const started = Date.now();
  const summary = normalizeAlertPayload(parsedPayload, workflow.name);
  const createdAt = Date.now();

  const deliver = db.transaction(() => {
    // Automatic retention: old alerts, runs and their card submissions are removed.
    const configured = Number(process.env.ALERT_RETENTION_DAYS);
    const keepDays = Number.isFinite(configured) && configured > 0 ? configured : 30;
    const cutoff = createdAt - keepDays * 86400000;
    db.prepare('DELETE FROM alerts WHERE created_at < ?').run(cutoff);
    db.prepare('DELETE FROM runs WHERE created_at < ?').run(cutoff);
    const inserted = db.prepare(`
      INSERT INTO alerts (channel_id, workflow_id, workflow_name, incident_number, status, title, severity, details, format, payload, card, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      workflow.channel_id,
      workflow.id,
      workflow.name,
      summary.incidentNumber || '',
      summary.status,
      summary.title,
      summary.severity,
      summary.details,
      summary.format,
      String(rawPayload ?? ''),
      JSON.stringify(summary.card),
      createdAt,
    );
    const alertId = Number(inserted.lastInsertRowid);
    let incidentNumber = summary.incidentNumber;
    if (!incidentNumber) {
      incidentNumber = `ALT-${String(alertId).padStart(6, '0')}`;
      db.prepare('UPDATE alerts SET incident_number = ? WHERE id = ?').run(incidentNumber, alertId);
    }
    const runId = recordRun(workflow.id, {
      alertId,
      source,
      method: 'POST',
      statusCode: 202,
      payload: rawPayload,
      renderedCard: summary.card,
      error: '',
      durationMs: Date.now() - started,
    });
    db.prepare('UPDATE workflows SET last_run_at = ? WHERE id = ?').run(createdAt, workflow.id);
    return { alertId, runId, incidentNumber };
  });

  const result = deliver();
  const row = db.prepare('SELECT * FROM alerts WHERE id = ?').get(result.alertId);
  const alert = serializeAlertRow(row);
  broadcastChannel(workflow.channel_id, {
    type: 'alert.created',
    teamId: workflow.team_id,
    channelId: workflow.channel_id,
    alert,
  });
  broadcastChannel(workflow.channel_id, {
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
    runId: result.runId,
    incidentNumber: result.incidentNumber,
    status: alert.status,
    message: 'Alert received.',
  };
}

/**
 * Process one webhook-style delivery. Used by the public endpoint, test alerts, Run now and Resubmit.
 */
export function runWebhook(workflow, { raw = '', source = 'webhook', method = 'POST' } = {}) {
  const started = Date.now();
  const rawText = String(raw ?? '');

  const fail = (code, message, { errorForRun = message, payloadForRun = rawText } = {}) => {
    const runId = recordRun(workflow.id, {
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
    return deliverAlert(workflow, rawText, parsed, source);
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
