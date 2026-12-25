import { one, run } from './db.js';
import { audit } from './access.js';
import { requestIp, cleanText } from './security.js';
import { verifyAdminReauth } from './admin.js';
import {
  DEFAULT_MAINTENANCE_TITLE, DEFAULT_MAINTENANCE_MESSAGE, DEFAULT_MAINTENANCE_STATUS,
  MAX_SUBSCRIBERS_DEFAULT, EMAIL_BATCH_SIZE, MAINTENANCE_PAUSE_RETRY_SECONDS,
} from '../shared/maintenance-policy.js';
import { notifyMaintenanceEnded, subscriberCounts } from './subscribers.js';
import { findSystemHealthWorkflow } from './newAccount.js';
import { runWebhook } from './ingest.js';
import { resetOrigin } from './reset.js';
import { dailyEmailCap } from './mailer.js';

const STATE_TTL_MS = 8000;
let cache = { at: 0, ref: null, row: null, hasRow: false };

function killSwitchOn(env) {
  return ['1', 'true', 'yes', 'on'].includes(String(env?.MAINTENANCE_KILL_SWITCH || '').trim().toLowerCase());
}

function baseState() {
  return {
    enabled: false,
    title: DEFAULT_MAINTENANCE_TITLE,
    message: DEFAULT_MAINTENANCE_MESSAGE,
    estimatedEnd: null,
    statusLine: DEFAULT_MAINTENANCE_STATUS,
    webhookMode: 'keep',
    scheduleStart: null,
    scheduleEnd: null,
    maxSubscribers: MAX_SUBSCRIBERS_DEFAULT,
    updatedAt: 0,
    updatedBy: '',
    killSwitch: false,
  };
}

function rowToState(row, now = Date.now()) {
  if (!row) return baseState();
  const scheduleStart = Number(row.schedule_start) || 0;
  const scheduleEnd = Number(row.schedule_end) || 0;
  const inSchedule = scheduleStart > 0 && scheduleEnd > scheduleStart && now >= scheduleStart && now < scheduleEnd;
  const manual = Number(row.enabled) === 1;
  return {
    enabled: manual || inSchedule,
    manualEnabled: manual,
    scheduledNow: inSchedule,
    title: row.title || DEFAULT_MAINTENANCE_TITLE,
    message: row.message || DEFAULT_MAINTENANCE_MESSAGE,
    estimatedEnd: row.estimated_end ? Number(row.estimated_end) : null,
    statusLine: row.status_line || '',
    webhookMode: row.webhook_mode === 'pause' ? 'pause' : 'keep',
    scheduleStart: scheduleStart || null,
    scheduleEnd: scheduleEnd || null,
    maxSubscribers: Number(row.max_subscribers) || MAX_SUBSCRIBERS_DEFAULT,
    updatedAt: Number(row.updated_at) || 0,
    updatedBy: row.updated_by || '',
  };
}

export function invalidateMaintenanceCache() {
  cache = { at: 0, ref: null, row: null, hasRow: false };
}

// Cached, read-only maintenance state. A kill-switch env value turns maintenance off
// without touching the database. The cached row is re-evaluated against the clock on
// every read, so a schedule starts and ends on time. If the database is slow or down,
// the last known row is used; with no known state, maintenance stays off.
export async function getMaintenanceState(env) {
  if (killSwitchOn(env)) return { ...baseState(), enabled: false, killSwitch: true };
  const ref = env?.DB || env;
  if (cache.hasRow && cache.ref === ref && Date.now() - cache.at < STATE_TTL_MS) return rowToState(cache.row, Date.now());
  let row = null;
  try {
    row = await one(env, 'SELECT * FROM maintenance_settings WHERE id = 1');
  } catch {
    if (cache.hasRow) return { ...rowToState(cache.row, Date.now()), stale: true };
    return baseState();
  }
  cache = { at: Date.now(), ref, row, hasRow: true };
  return rowToState(row, Date.now());
}

export function publicMaintenanceState(state) {
  return {
    enabled: Boolean(state.enabled),
    title: state.title,
    message: state.message,
    estimatedEnd: state.estimatedEnd || null,
    statusLine: state.statusLine || '',
    updatedAt: state.updatedAt || 0,
  };
}

export async function postSystemHealthEvent(env, { incidentNumber, title, message, severity = 'Info', source = 'FlowTeams system health' }) {
  try {
    const workflow = await findSystemHealthWorkflow(env);
    if (!workflow) return { ok: false, skipped: true, reason: 'system-health workflow not active' };
    const payload = {
      source,
      incident_number: incidentNumber,
      incident_status: 'Triggered',
      title,
      severity,
      message,
    };
    const result = await runWebhook(env, workflow, { raw: JSON.stringify(payload), source: 'system_health' });
    return { ok: Boolean(result?.ok), skipped: false, alertId: result?.alert?.id || null };
  } catch {
    return { ok: false };
  }
}

async function currentRow(env) {
  const row = await one(env, 'SELECT * FROM maintenance_settings WHERE id = 1');
  if (row) return row;
  return {
    id: 1, enabled: 0, title: DEFAULT_MAINTENANCE_TITLE, message: DEFAULT_MAINTENANCE_MESSAGE,
    estimated_end: null, status_line: DEFAULT_MAINTENANCE_STATUS, webhook_mode: 'keep',
    schedule_start: null, schedule_end: null, max_subscribers: MAX_SUBSCRIBERS_DEFAULT,
    updated_at: 0, updated_by: '',
  };
}

function parseTime(value) {
  if (value === null || value === '' || value === undefined) return null;
  const number = typeof value === 'number' ? value : Date.parse(String(value));
  if (!Number.isFinite(number) || number <= 0) return undefined;
  return Math.round(number);
}

export async function getMaintenanceAdmin({ env }) {
  invalidateMaintenanceCache();
  const state = await getMaintenanceState(env);
  const counts = await subscriberCounts(env);
  return {
    maintenance: publicMaintenanceState(state),
    settings: {
      title: state.title,
      message: state.message,
      estimatedEnd: state.estimatedEnd,
      statusLine: state.statusLine,
      webhookMode: state.webhookMode,
      scheduleStart: state.scheduleStart,
      scheduleEnd: state.scheduleEnd,
      maxSubscribers: state.maxSubscribers,
    },
    active: Boolean(state.enabled),
    manualEnabled: Boolean(state.manualEnabled),
    scheduledNow: Boolean(state.scheduledNow),
    killSwitch: Boolean(state.killSwitch),
    counts,
    limits: {
      dailyEmailCap: dailyEmailCap(env),
      batchSize: EMAIL_BATCH_SIZE,
      pauseRetrySeconds: MAINTENANCE_PAUSE_RETRY_SECONDS,
    },
  };
}

export async function updateMaintenanceAdmin({ env, user, body, request }) {
  const now = Date.now();
  const row = await currentRow(env);
  const before = rowToState(row, now);
  const stateChange = ['enabled', 'scheduleStart', 'scheduleEnd'].some((key) => Object.prototype.hasOwnProperty.call(body || {}, key));
  if (stateChange) await verifyAdminReauth(env, user, body);

  let enabled = Number(row.enabled) === 1;
  if (Object.prototype.hasOwnProperty.call(body || {}, 'enabled')) enabled = body.enabled === true || body.enabled === 1 || body.enabled === 'true';
  let scheduleStart = row.schedule_start ? Number(row.schedule_start) : null;
  let scheduleEnd = row.schedule_end ? Number(row.schedule_end) : null;
  const scheduleTouched = Object.prototype.hasOwnProperty.call(body || {}, 'scheduleStart') || Object.prototype.hasOwnProperty.call(body || {}, 'scheduleEnd');
  if (scheduleTouched) {
    const start = parseTime(body?.scheduleStart);
    const end = parseTime(body?.scheduleEnd);
    if (start === undefined || end === undefined) {
      const error = new Error('Enter a valid schedule start and end time.');
      error.status = 400; error.expose = true; throw error;
    }
    if ((start === null) !== (end === null)) {
      const error = new Error('Set both a schedule start and a schedule end, or clear both.');
      error.status = 400; error.expose = true; throw error;
    }
    if (start !== null && end <= start) {
      const error = new Error('The schedule end must be after the schedule start.');
      error.status = 400; error.expose = true; throw error;
    }
    scheduleStart = start;
    scheduleEnd = end;
    if (start !== null && end !== null) {
      // A schedule controls the switch automatically. Unless the same request turns
      // the manual switch on, the manual override is cleared.
      if (!Object.prototype.hasOwnProperty.call(body || {}, 'enabled')) enabled = false;
    } else if (Object.prototype.hasOwnProperty.call(body || {}, 'enabled') && body.enabled === false) {
      scheduleStart = null;
      scheduleEnd = null;
    }
  } else if (Object.prototype.hasOwnProperty.call(body || {}, 'enabled') && body.enabled === false) {
    // Turning the master switch off also stops a pending automatic schedule.
    scheduleStart = null;
    scheduleEnd = null;
  }

  const title = body?.title !== undefined ? (cleanText(body.title, 80) || DEFAULT_MAINTENANCE_TITLE) : (row.title || DEFAULT_MAINTENANCE_TITLE);
  const message = body?.message !== undefined ? (cleanText(body.message, 500) || DEFAULT_MAINTENANCE_MESSAGE) : (row.message || DEFAULT_MAINTENANCE_MESSAGE);
  const statusLine = body?.statusLine !== undefined ? cleanText(body.statusLine, 120) : (row.status_line || '');
  let estimatedEnd = row.estimated_end ? Number(row.estimated_end) : null;
  if (Object.prototype.hasOwnProperty.call(body || {}, 'estimatedEnd')) {
    const parsed = parseTime(body?.estimatedEnd);
    if (parsed === undefined) {
      const error = new Error('Enter a valid estimated end time.');
      error.status = 400; error.expose = true; throw error;
    }
    estimatedEnd = parsed;
  }
  const webhookMode = body?.webhookMode !== undefined ? (body.webhookMode === 'pause' ? 'pause' : 'keep') : (row.webhook_mode === 'pause' ? 'pause' : 'keep');
  let maxSubscribers = Number(row.max_subscribers) || MAX_SUBSCRIBERS_DEFAULT;
  if (body?.maxSubscribers !== undefined) {
    const value = Number.parseInt(body.maxSubscribers, 10);
    maxSubscribers = Number.isFinite(value) ? Math.min(100000, Math.max(1, value)) : MAX_SUBSCRIBERS_DEFAULT;
  }

  await run(env, `
    INSERT INTO maintenance_settings (id, enabled, title, message, estimated_end, status_line, webhook_mode, schedule_start, schedule_end, max_subscribers, updated_at, updated_by)
    VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      enabled = excluded.enabled, title = excluded.title, message = excluded.message,
      estimated_end = excluded.estimated_end, status_line = excluded.status_line,
      webhook_mode = excluded.webhook_mode, schedule_start = excluded.schedule_start,
      schedule_end = excluded.schedule_end, max_subscribers = excluded.max_subscribers,
      updated_at = excluded.updated_at, updated_by = excluded.updated_by
  `, enabled ? 1 : 0, title, message, estimatedEnd, statusLine, webhookMode, scheduleStart, scheduleEnd, maxSubscribers, now, user?.name || 'admin');
  invalidateMaintenanceCache();

  const afterRow = { ...row, enabled: enabled ? 1 : 0, title, message, estimated_end: estimatedEnd, status_line: statusLine, webhook_mode: webhookMode, schedule_start: scheduleStart, schedule_end: scheduleEnd, max_subscribers: maxSubscribers };
  const after = rowToState(afterRow, now);
  const ip = requestIp(request);
  const actor = { id: user?.id, name: user?.name };

  if (enabled !== before.manualEnabled) {
    await audit(env, null, actor, enabled ? 'admin.maintenance.enabled' : 'admin.maintenance.disabled', 'system', 'maintenance', enabled ? `Maintenance mode turned ON: ${title}` : 'Maintenance mode turned OFF', ip);
  }
  if (scheduleTouched || (!stateChange && (title !== before.title || message !== before.message || statusLine !== before.statusLine || estimatedEnd !== before.estimatedEnd || webhookMode !== before.webhookMode || maxSubscribers !== before.maxSubscribers))) {
    const detailParts = [];
    if (scheduleStart && scheduleEnd) detailParts.push(`schedule ${new Date(scheduleStart).toISOString()} to ${new Date(scheduleEnd).toISOString()}`);
    else if (scheduleTouched) detailParts.push('schedule cleared');
    if (title !== before.title) detailParts.push('title changed');
    if (message !== before.message) detailParts.push('message changed');
    if (statusLine !== before.statusLine) detailParts.push('status line changed');
    if (estimatedEnd !== before.estimatedEnd) detailParts.push('estimated end changed');
    if (webhookMode !== before.webhookMode) detailParts.push(`webhooks: ${webhookMode}`);
    if (maxSubscribers !== before.maxSubscribers) detailParts.push(`max subscribers: ${maxSubscribers}`);
    await audit(env, null, actor, scheduleTouched ? 'admin.maintenance.schedule_updated' : 'admin.maintenance.updated', 'system', 'maintenance', detailParts.join('; ') || 'Maintenance settings updated', ip);
  }

  const effectiveChanged = Boolean(before.enabled) !== Boolean(after.enabled);
  let notified = null;
  if (effectiveChanged) {
    await postSystemHealthEvent(env, {
      incidentNumber: `MAINT-${after.enabled ? 'ON' : 'OFF'}-${now}`,
      title: after.enabled ? 'Maintenance mode is ON' : 'Maintenance mode is OFF',
      severity: 'Info',
      message: after.enabled
        ? `Maintenance mode is ON. ${after.title}: ${after.message}`
        : 'Maintenance mode is OFF. Users can open FlowTeams again.',
    });
    if (!after.enabled) {
      const origin = resetOrigin(env, new URL(request.url).origin);
      notified = await notifyMaintenanceEnded(env, origin);
    }
  }

  return {
    maintenance: publicMaintenanceState(after),
    settings: {
      title: after.title, message: after.message, estimatedEnd: after.estimatedEnd, statusLine: after.statusLine,
      webhookMode: after.webhookMode, scheduleStart: after.scheduleStart, scheduleEnd: after.scheduleEnd, maxSubscribers: after.maxSubscribers,
    },
    active: Boolean(after.enabled),
    manualEnabled: Boolean(after.manualEnabled),
    scheduledNow: Boolean(after.scheduledNow),
    notified,
  };
}

export async function toggleMaintenanceAdmin({ env, user, body, request }) {
  if (typeof body?.enabled !== 'boolean' && body?.enabled !== 0 && body?.enabled !== 1) {
    const error = new Error('Choose whether maintenance mode is on or off.');
    error.status = 400; error.expose = true; throw error;
  }
  return updateMaintenanceAdmin({
    env, user, request,
    body: {
      enabled: body.enabled === true || body.enabled === 1,
      password: body.password,
      totp: body.totp,
    },
  });
}
