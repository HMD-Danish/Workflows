import { one, run, parseJson, hashSecret, encryptSecret } from './db.js';
import { normalizeAlertPayload } from './cards.js';
import { broadcastChannel } from './realtime.js';
import { newToken, safeEqual } from './security.js';

export const MAX_WEBHOOK_BYTES = 256 * 1024;
export const MAX_WEBHOOK_DEPTH = 20;
export const MAX_WEBHOOK_NODES = 1000;
export const WEBHOOK_HEADER = 'x-flowteams-token';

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

// Per-IP webhook rate limit and abuse lockout, stored in the auth_rate table.
export async function checkWebhookIpRate(env, ip) {
  return checkAuthRate(env, ip, 'hook-ip', 600, 60000);
}

export async function webhookIpLocked(env, ip) {
  const row = await one(env, 'SELECT window_start, count FROM auth_rate WHERE key = ?', `hookfail:${ip || 'unknown'}`);
  if (!row) return false;
  if (Date.now() - (row.window_start || 0) > 15 * 60 * 1000) return false;
  return (row.count || 0) >= 30;
}

export async function noteWebhookAbuse(env, ip) {
  const key = `hookfail:${ip || 'unknown'}`;
  const windowStart = Math.floor(Date.now() / (15 * 60 * 1000)) * (15 * 60 * 1000);
  await run(env, `
    INSERT INTO auth_rate (key, window_start, count) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET
      window_start = excluded.window_start,
      count = CASE WHEN auth_rate.window_start = excluded.window_start THEN auth_rate.count + 1 ELSE 1 END
  `, key, windowStart);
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

export async function checkLoginFailures(env, ip, email) {
  const key = `loginfail:${(await hashSecret(`${ip}|${email}`)).slice(0, 40)}`;
  const row = await one(env, 'SELECT window_start, count FROM auth_rate WHERE key = ?', key);
  if (!row) return 0;
  if (Date.now() - (row.window_start || 0) > 15 * 60 * 1000) return 0;
  return row.count || 0;
}

export async function noteLoginFailure(env, ip, email) {
  const key = `loginfail:${(await hashSecret(`${ip}|${email}`)).slice(0, 40)}`;
  const windowStart = Math.floor(Date.now() / (15 * 60 * 1000)) * (15 * 60 * 1000);
  await run(env, `
    INSERT INTO auth_rate (key, window_start, count) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET
      window_start = excluded.window_start,
      count = CASE WHEN auth_rate.window_start = excluded.window_start THEN auth_rate.count + 1 ELSE 1 END
  `, key, windowStart);
}

export async function clearLoginFailures(env, ip, email) {
  const key = `loginfail:${(await hashSecret(`${ip}|${email}`)).slice(0, 40)}`;
  await run(env, 'DELETE FROM auth_rate WHERE key = ?', key);
}

export async function checkWebhookRate(env, workflowId) {
  const configured = Number(env.WEBHOOK_RATE_LIMIT);
  const limit = Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 120;
  const now = Date.now();
  const windowStart = Math.floor(now / 60000) * 60000;
  await run(env, `
    INSERT INTO webhook_rate (workflow_id, window_start, count) VALUES (?, ?, 1)
    ON CONFLICT(workflow_id) DO UPDATE SET
      window_start = excluded.window_start,
      count = CASE WHEN webhook_rate.window_start = excluded.window_start THEN webhook_rate.count + 1 ELSE 1 END
  `, workflowId, windowStart);
  const row = await one(env, 'SELECT window_start, count FROM webhook_rate WHERE workflow_id = ?', workflowId);
  const count = row?.count ?? 1;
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
  await run(env, `
    INSERT INTO auth_rate (key, window_start, count) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET
      window_start = excluded.window_start,
      count = CASE WHEN auth_rate.window_start = excluded.window_start THEN auth_rate.count + 1 ELSE 1 END
  `, key, windowStart);
  const row = await one(env, 'SELECT count FROM auth_rate WHERE key = ?', key);
  return { allowed: (row?.count ?? 1) <= limit };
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

export async function recordRun(env, workflowId, { alertId = null, source = 'webhook', method = 'POST', statusCode, payload = '', renderedCard = null, error = '', durationMs = 0 }) {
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
  };
  if (includeUrl?.url) out.url = includeUrl.url;
  return out;
}

/**
 * Store a valid alert and its successful run record, update the workflow, then notify live clients.
 */
export async function deliverAlert(env, workflow, rawPayload, parsedPayload, source = 'webhook') {
  const started = Date.now();
  const summary = normalizeAlertPayload(parsedPayload, workflow.name);
  const createdAt = Date.now();
  const inserted = await run(env, `
    INSERT INTO alerts (channel_id, workflow_id, workflow_name, incident_number, status, title, severity, details, format, payload, card, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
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
  createdAt);
  const alertId = Number(inserted?.meta?.last_row_id || 0);
  let incidentNumber = summary.incidentNumber;
  if (!incidentNumber) {
    incidentNumber = `ALT-${String(alertId).padStart(6, '0')}`;
    await run(env, 'UPDATE alerts SET incident_number = ? WHERE id = ?', incidentNumber, alertId);
  }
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
  await run(env, 'UPDATE workflows SET last_run_at = ? WHERE id = ?', createdAt, workflow.id);
  // Automatic retention: old alerts, runs and their card submissions are removed.
  const configuredRetention = Number(env.ALERT_RETENTION_DAYS);
  const keepDays = Number.isFinite(configuredRetention) && configuredRetention > 0 ? configuredRetention : 30;
  const cutoff = createdAt - keepDays * 86400000;
  await run(env, 'DELETE FROM alerts WHERE created_at < ?', cutoff);
  await run(env, 'DELETE FROM runs WHERE created_at < ?', cutoff);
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
