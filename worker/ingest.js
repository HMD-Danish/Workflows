import { one, run, parseJson } from './db.js';
import { normalizeAlertPayload } from './cards.js';
import { broadcastChannel } from './realtime.js';

export const MAX_WEBHOOK_BYTES = 256 * 1024;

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
