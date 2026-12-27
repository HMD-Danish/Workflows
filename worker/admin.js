import { one, many, run } from './db.js';
import { decryptSecret } from './db.js';
import { audit } from './access.js';
import { verifyPassword, requestIp } from './security.js';
import { newWebhookSecret } from './ingest.js';
import { generateTotpSecret, verifyTotp, otpauthUrl } from './totp.js';
import { budgetSnapshot } from './budget.js';
import { buildFreebuffUsage } from '../shared/freebuff-limits.js';
import { cleanupOverview, getCleanupExports, previewCleanup, runCleanupNow, saveCleanupSettings } from './cleanup.js';
import { resetLinkFor, notifySecurityAlert, emailConfigured } from './reset.js';
import { decryptTotp } from './account.js';
import { getAlertRulesView, saveAlertRules, evaluateAlertRules } from './alertRules.js';
import { noteDbLatency, getMonitoringSeries, getStorageProjection, getHealthHistory, runOutsideInCheck } from './metrics.js';
import {
  LOG_PERIODS, LOG_TYPES, getLogSettings, getLogOverview, logRunDetail, previewLogCleanup, runLogCleanupNow, saveLogSettings,
} from './logs.js';

const feedbackAuditAt = new Map();
function shouldAuditFeedback(actorId, kind) {
  const key = `${actorId}|${kind}`;
  const now = Date.now();
  if (now - (feedbackAuditAt.get(key) || 0) < 60 * 60 * 1000) return false;
  feedbackAuditAt.set(key, now);
  return true;
}

function adminError(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

async function adminRow(env, user) {
  const row = await one(env, 'SELECT * FROM users WHERE id = ?', user.id);
  if (!row || row.role !== 'admin' || row.disabled) throw adminError(403, 'You do not have permission to do that.');
  return row;
}

async function verifyAdminPassword(env, user, body) {
  const row = await adminRow(env, user);
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!password || password.length > 200 || !(await verifyPassword(password, row.password_hash))) {
    throw adminError(403, 'Your password is incorrect.');
  }
  return row;
}

// Re-authentication for sensitive admin actions: password plus the current TOTP code
// when two-factor authentication is on.
export async function verifyAdminReauth(env, user, body) {
  const admin = await verifyAdminPassword(env, user, body);
  if (admin.totp_enabled) {
    const code = typeof body?.totp === 'string' ? body.totp.trim() : (typeof body?.code === 'string' ? body.code.trim() : '');
    const secret = await decryptTotp(env, admin.totp_secret);
    if (!(await verifyTotp(secret, code))) throw adminError(400, 'The authenticator code is incorrect.');
  }
  return admin;
}

function clampInt(value, min, max, fallback) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function likeValue(value) {
  return `%${String(value).toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
}

async function enabledAdminCount(env) {
  const row = await one(env, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0");
  return row?.n ?? 0;
}

function publicAdminUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role === 'admin' ? 'admin' : 'user',
    disabled: !!row.disabled,
    twoFactorEnabled: !!row.totp_enabled,
    teamCount: row.teamCount ?? 0,
    createdAt: row.created_at ?? row.createdAt,
  };
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export async function getOverview({ env, user }) {
  await adminRow(env, user);
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  const count = async (sql, ...params) => (await one(env, sql, ...params))?.n ?? 0;
  return {
    users: await count('SELECT COUNT(*) AS n FROM users'),
    teams: await count('SELECT COUNT(*) AS n FROM teams'),
    channels: await count('SELECT COUNT(*) AS n FROM channels'),
    workflows: await count('SELECT COUNT(*) AS n FROM workflows'),
    alertsToday: await count('SELECT COUNT(*) AS n FROM alerts WHERE created_at >= ?', todayStart.getTime()),
    webhookFailures: await count("SELECT COUNT(*) AS n FROM runs WHERE source = 'webhook' AND status_code >= 400"),
    admins: await count("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0"),
    disabledUsers: await count('SELECT COUNT(*) AS n FROM users WHERE disabled = 1'),
  };
}

// ---------------------------------------------------------------------------
// System usage (read-only)
// ---------------------------------------------------------------------------

export async function getSystem({ env, user }) {
  await adminRow(env, user);
  const snapshot = await budgetSnapshot(env);
  const cleanup = await cleanupOverview(env);
  return {
    ...snapshot,
    cleanup,
    freebuff: buildFreebuffUsage({ usage: snapshot.usage, writeLimit: snapshot.limit, storage: cleanup.storage, env }),
  };
}

// ---------------------------------------------------------------------------
// Data retention and safe automatic cleanup (Admin > System)
// ---------------------------------------------------------------------------

export async function getCleanup({ env, user }) {
  await adminRow(env, user);
  return cleanupOverview(env);
}

export async function previewCleanupAdmin({ env, user }) {
  await adminRow(env, user);
  return previewCleanup(env, Date.now());
}

export async function runCleanupAdmin({ request, env, user }) {
  const admin = await adminRow(env, user);
  const result = await runCleanupNow(env, Date.now(), { trigger: 'manual' });
  if (result.ran) {
    const detail = `Manual cleanup deleted ${result.totalDeleted} row(s) in ${result.mode} mode; used ${result.writesUsed}/${result.cleanupBudget} cleanup write(s)${result.stoppedReason ? `; ${result.stoppedReason}` : ''}`;
    await audit(env, null, admin, 'admin.cleanup.run', 'system', 'cleanup', detail, requestIp(request));
  }
  return { result, overview: await cleanupOverview(env) };
}

export async function updateCleanupSettingsAdmin({ request, env, user, body }) {
  const admin = await adminRow(env, user);
  const source = body && typeof body === 'object' && body.settings && typeof body.settings === 'object' ? body.settings : (body || {});
  const { before, settings } = await saveCleanupSettings(env, source);
  const changed = Object.keys(settings).filter((key) => before[key] !== settings[key]);
  const nonSwitchChanges = changed.filter((key) => key !== 'enabled');
  const action = nonSwitchChanges.length === 0 && before.enabled !== settings.enabled ? 'admin.cleanup.kill_switch' : 'admin.cleanup.settings_updated';
  const detail = `${settings.enabled ? 'Automatic cleanup on' : 'Automatic cleanup off'}; ${changed.length ? `changed ${changed.join(', ')}` : 'no changes'}`;
  await audit(env, null, admin, action, 'system', 'cleanup', detail, requestIp(request));
  return { settings, overview: await cleanupOverview(env) };
}

export async function exportCleanupAdmin({ env, user }) {
  await adminRow(env, user);
  return getCleanupExports(env);
}

// ---------------------------------------------------------------------------
// Alert rules and grouped incidents (Admin > System > Alerts)
// ---------------------------------------------------------------------------

export async function updateAlertRulesAdmin({ request, env, user, body }) {
  const admin = await adminRow(env, user);
  const { before, rules } = await saveAlertRules(env, body || {});
  const changed = Object.keys(rules).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(rules[key]));
  const detail = changed.length
    ? `Updated alert rules: ${changed.map((key) => `${key} (threshold ${rules[key].threshold}, cooldown ${rules[key].cooldownMinutes} min, severity ${rules[key].severity}, ${rules[key].enabled ? 'on' : 'off'})`).join('; ')}`
    : 'Alert rules saved with no changes';
  await audit(env, null, admin, 'admin.alert_rules.updated', 'system', 'alert_rules', detail, requestIp(request));
  return { rules, changed, view: await getAlertRulesView(env) };
}

export async function evaluateAlertRulesAdmin({ request, env, user }) {
  const admin = await adminRow(env, user);
  const result = await evaluateAlertRules(env, { trigger: 'manual' });
  const detail = result.action === 'none'
    ? `Manual alert evaluation: no state change (${result.breachedRules.length} breached rule(s))`
    : `Manual alert evaluation: ${result.action} ${result.incidentNumber || ''}`.trim();
  await audit(env, null, admin, 'admin.alert_rules.evaluated', 'system', 'alert_rules', detail, requestIp(request));
  return result;
}

// Run one real HTTP check against the public /api/health URL and store the result.
export async function runHealthCheckAdmin({ env, user, request }) {
  await adminRow(env, user);
  const configured = env?.HEALTH_CHECK_URL || env?.APP_ORIGIN || env?.PUBLIC_URL || '';
  const baseUrl = String(configured || new URL(request.url).origin).replace(/\/+$/, '');
  const check = await runOutsideInCheck(env, baseUrl);
  return { check, outsideIn: await getHealthHistory(env) };
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export async function listUsers({ request, env, user }) {
  await adminRow(env, user);
  const url = new URL(request.url);
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 100);
  const limit = clampInt(url.searchParams.get('limit'), 1, 100, 50);
  const offset = clampInt(url.searchParams.get('offset'), 0, 100000, 0);
  let where = '';
  const params = [];
  if (q) {
    where = "WHERE lower(u.email) LIKE ? ESCAPE '\\' OR lower(u.name) LIKE ? ESCAPE '\\'";
    params.push(likeValue(q), likeValue(q));
  }
  const total = (await one(env, `SELECT COUNT(*) AS n FROM users u ${where}`, ...params))?.n ?? 0;
  const rows = await many(env, `
    SELECT u.*, (SELECT COUNT(*) FROM team_members tm WHERE tm.user_id = u.id) AS teamCount
    FROM users u ${where} ORDER BY u.created_at DESC LIMIT ? OFFSET ?
  `, ...params, limit, offset);
  return { users: rows.map(publicAdminUser), total, limit, offset, emailConfigured: emailConfigured(env) };
}

export async function deleteUser({ request, env, params, user, body }) {
  const admin = await verifyAdminPassword(env, user, body);
  const target = await one(env, 'SELECT * FROM users WHERE id = ?', String(params.id || ''));
  if (!target) throw adminError(404, 'User not found.');
  const ip = requestIp(request);
  if (target.role === 'admin' && !target.disabled && (await enabledAdminCount(env)) <= 1) {
    throw adminError(400, 'You cannot delete the last remaining admin.');
  }
  if (target.id === admin.id) throw adminError(400, 'You cannot delete your own account.');
  const confirmEmail = typeof body?.confirmEmail === 'string' ? body.confirmEmail.trim().toLowerCase() : '';
  if (!confirmEmail || confirmEmail !== String(target.email).trim().toLowerCase()) {
    throw adminError(400, `Type the user's email (${target.email}) to confirm deletion.`);
  }
  const ownedTeams = (await many(env, `
    SELECT t.id, t.name, (SELECT COUNT(*) FROM team_members m2 WHERE m2.team_id = t.id) AS members
    FROM teams t JOIN team_members tm ON tm.team_id = t.id
    WHERE tm.user_id = ? AND tm.role = 'Owner'
  `, target.id)).filter((team) => Number(team.members) > 1);
  if (ownedTeams.length) {
    const names = ownedTeams.map((team) => team.name).join(', ');
    throw adminError(409, `Transfer ownership first. This user is the only Owner of ${names}, which still has other members.`);
  }
  const soloTeams = await many(env, `
    SELECT t.id, t.name FROM teams t JOIN team_members tm ON tm.team_id = t.id
    WHERE tm.user_id = ? AND (SELECT COUNT(*) FROM team_members m2 WHERE m2.team_id = t.id) = 1
  `, target.id);
  const feedbackRow = await one(env, 'SELECT COUNT(*) AS n FROM feedback WHERE lower(email) = lower(?)', target.email);
  const feedbackCount = feedbackRow?.n ?? 0;
  // One D1 batch is a transaction: solo teams, anonymised feedback, tokens, sessions,
  // memberships, personal settings and the account itself are removed together.
  const statements = [
    ...soloTeams.map((team) => env.DB.prepare('DELETE FROM teams WHERE id = ?').bind(team.id)),
    env.DB.prepare('UPDATE feedback SET email = ? WHERE lower(email) = lower(?)').bind('deleted-user@deleted.invalid', target.email),
    env.DB.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').bind(target.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id),
    env.DB.prepare('DELETE FROM channel_prefs WHERE user_id = ?').bind(target.id),
    env.DB.prepare('DELETE FROM channel_members WHERE user_id = ?').bind(target.id),
    env.DB.prepare('DELETE FROM team_members WHERE user_id = ?').bind(target.id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(target.id),
  ];
  await env.DB.batch(statements);
  await audit(env, null, admin, 'admin.user.deleted', 'user', target.id, `Deleted user ${target.name} <${target.email}>; removed ${soloTeams.length} solo team(s); anonymised ${feedbackCount} feedback email(s)`, ip);
  await notifySecurityAlert(env, 'user_deleted', 'An admin deleted a user account. The account, sessions, memberships and personal settings were removed. Feedback was kept with an anonymised email.', `SEC-USER-DELETED-${target.id}`);
  return {
    ok: true,
    user: { id: target.id, name: target.name, email: target.email },
    teamsDeleted: soloTeams.length,
    feedbackAnonymised: feedbackCount,
  };
}

// ---------------------------------------------------------------------------
// Data and logs: Delete logs by time period (Admin > System)
// ---------------------------------------------------------------------------

function logSelection(source = {}) {
  const hasPeriod = source.periodDays !== undefined && source.periodDays !== null && source.periodDays !== '';
  const periodDays = hasPeriod ? Number(source.periodDays) : 30;
  if (!LOG_PERIODS.includes(periodDays)) throw adminError(400, 'Choose 30, 60 or 90 days.');
  let types;
  if (Object.prototype.hasOwnProperty.call(source, 'types')) {
    if (!Array.isArray(source.types)) throw adminError(400, 'Choose at least one log type.');
    types = requireLogTypes(source.types);
  } else {
    types = null;
  }
  return { periodDays, types };
}

function requireLogTypes(value) {
  const allowed = new Set(LOG_TYPES.map((type) => type.key));
  const out = [];
  for (const key of Array.isArray(value) ? value : []) {
    if (allowed.has(key) && !out.includes(key)) out.push(key);
  }
  return out;
}

async function logSelectionWithDefaults(env, source = {}) {
  const settings = await getLogSettings(env);
  const selection = logSelection(source);
  if (source.periodDays === undefined || source.periodDays === null || source.periodDays === '') selection.periodDays = settings.periodDays;
  if (selection.types === null) selection.types = settings.types;
  if (!selection.types.length) throw adminError(400, 'Choose at least one log type.');
  return selection;
}

export async function getLogsAdmin({ request, env, user }) {
  await adminRow(env, user);
  const url = new URL(request.url);
  const period = url.searchParams.get('periodDays');
  return getLogOverview(env, period ? Number(period) : undefined, Date.now());
}

export async function previewLogsAdmin({ request, env, user, body }) {
  await adminRow(env, user);
  const selection = await logSelectionWithDefaults(env, body || {});
  return previewLogCleanup(env, selection, Date.now());
}

export async function updateLogSettingsAdmin({ request, env, user, body }) {
  const admin = await adminRow(env, user);
  const source = body && typeof body === 'object' ? body : {};
  const patch = {};
  for (const key of ['periodDays', 'types', 'weeklyAuto', 'killSwitch']) {
    if (Object.prototype.hasOwnProperty.call(source, key)) patch[key] = source[key];
  }
  const { before, settings } = await saveLogSettings(env, patch);
  const changed = Object.keys(settings).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(settings[key]));
  const onlyKillSwitch = changed.length === 1 && changed[0] === 'killSwitch';
  const action = onlyKillSwitch ? 'admin.logs.kill_switch' : 'admin.logs.settings_updated';
  const detail = `${settings.killSwitch ? 'Delete logs kill switch ON' : 'Delete logs kill switch OFF'}; period ${settings.periodDays} days; weekly automatic ${settings.weeklyAuto ? 'on' : 'off'}; types ${settings.types.join(', ') || 'none'}`;
  await audit(env, null, admin, action, 'system', 'logs', detail, requestIp(request));
  return getLogOverview(env, settings.periodDays, Date.now());
}

export async function runLogsAdmin({ request, env, user, body }) {
  const admin = await verifyAdminPassword(env, user, body);
  const selection = await logSelectionWithDefaults(env, body || {});
  if (body?.confirm !== true) throw adminError(400, 'Confirm that you want to delete these logs.');
  const settings = await getLogSettings(env);
  if (settings.killSwitch) throw adminError(409, 'Log deletion is switched off by the kill switch.');
  await saveLogSettings(env, { periodDays: selection.periodDays, types: selection.types });
  const result = await runLogCleanupNow(env, { periodDays: selection.periodDays, types: selection.types, now: Date.now(), trigger: 'manual' });
  if (!result.ran) throw adminError(409, result.reason || 'Log deletion did not run.');
  await audit(env, null, admin, 'admin.logs.deleted', 'system', 'logs', logRunDetail(result), requestIp(request));
  return { ok: true, result, overview: await getLogOverview(env, selection.periodDays, Date.now()) };
}

export async function createResetLink({ request, env, params, user, body }) {
  const admin = await verifyAdminPassword(env, user, body);
  if (admin.totp_enabled) {
    const totp = typeof body?.totp === 'string' ? body.totp.trim() : '';
    const secret = await decryptTotp(env, admin.totp_secret);
    if (!(await verifyTotp(secret, totp))) throw adminError(400, 'The authenticator code is incorrect.');
  }
  const target = await one(env, 'SELECT id, email, name, disabled FROM users WHERE id = ?', String(params.id || ''));
  if (!target) throw adminError(404, 'User not found.');
  const link = await resetLinkFor(env, target.id, requestIp(request) || 'admin', new URL(request.url).origin);
  await audit(env, null, admin, 'admin.password_reset_link_created', 'user', target.id, `Created a one-time reset link for ${target.name}`, requestIp(request));
  await notifySecurityAlert(env, 'admin_reset_link', 'An admin created a one-time password reset link for a user.');
  return { url: link.url, expiresAt: link.expiresAt, expiresMinutes: link.expiresMinutes };
}

export async function updateUser({ request, env, params, user, body }) {
  const admin = await verifyAdminPassword(env, user, body);
  const target = await one(env, 'SELECT * FROM users WHERE id = ?', String(params.id || ''));
  if (!target) throw adminError(404, 'User not found.');
  const action = body?.action;
  const ip = requestIp(request);

  if (action === 'role') {
    const role = body?.role === 'admin' ? 'admin' : body?.role === 'user' ? 'user' : '';
    if (!role) throw adminError(400, 'Choose the admin or user role.');
    if (target.role === 'admin' && role === 'user') {
      if ((await enabledAdminCount(env)) <= 1) throw adminError(400, 'You cannot demote the last remaining admin.');
      if (target.id === admin.id) throw adminError(400, 'You cannot change your own admin role.');
    }
    if (role === 'admin' && target.disabled) throw adminError(400, 'Enable the account before making it an admin.');
    if (target.role !== role) {
      await run(env, 'UPDATE users SET role = ? WHERE id = ?', role, target.id);
      await run(env, 'DELETE FROM sessions WHERE user_id = ?', target.id);
      await audit(env, null, admin, 'admin.user.role_changed', 'user', target.id, `Changed ${target.email} from ${target.role} to ${role}`, ip);
    }
    return { ok: true, user: { id: target.id, role, disabled: !!target.disabled } };
  }

  if (action === 'disable') {
    if (target.id === admin.id) throw adminError(400, 'You cannot disable your own account.');
    if (target.role === 'admin' && (await enabledAdminCount(env)) <= 1) throw adminError(400, 'You cannot disable the last remaining admin.');
    await run(env, 'UPDATE users SET disabled = 1 WHERE id = ?', target.id);
    await run(env, 'DELETE FROM sessions WHERE user_id = ?', target.id);
    await audit(env, null, admin, 'admin.user.disabled', 'user', target.id, `Disabled ${target.email}`, ip);
    return { ok: true, user: { id: target.id, role: target.role === 'admin' ? 'admin' : 'user', disabled: true } };
  }

  if (action === 'enable') {
    await run(env, 'UPDATE users SET disabled = 0 WHERE id = ?', target.id);
    await audit(env, null, admin, 'admin.user.enabled', 'user', target.id, `Enabled ${target.email}`, ip);
    return { ok: true, user: { id: target.id, role: target.role === 'admin' ? 'admin' : 'user', disabled: false } };
  }

  if (action === 'signout') {
    await run(env, 'DELETE FROM sessions WHERE user_id = ?', target.id);
    await audit(env, null, admin, 'admin.user.signed_out', 'user', target.id, `Forced ${target.email} to sign out`, ip);
    return { ok: true, user: { id: target.id, role: target.role === 'admin' ? 'admin' : 'user', disabled: !!target.disabled } };
  }

  throw adminError(400, 'Choose what to do with this account.');
}

// ---------------------------------------------------------------------------
// Workflows (never return full URLs or secrets; only the last 4 characters)
// ---------------------------------------------------------------------------

export async function listWorkflows({ request, env, user }) {
  await adminRow(env, user);
  const url = new URL(request.url);
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 100);
  const limit = clampInt(url.searchParams.get('limit'), 1, 100, 50);
  const offset = clampInt(url.searchParams.get('offset'), 0, 100000, 0);
  let where = '';
  const params = [];
  if (q) {
    where = "WHERE lower(w.name) LIKE ? ESCAPE '\\' OR lower(t.name) LIKE ? ESCAPE '\\' OR lower(c.name) LIKE ? ESCAPE '\\'";
    params.push(likeValue(q), likeValue(q), likeValue(q));
  }
  const total = (await one(env, `SELECT COUNT(*) AS n FROM workflows w JOIN teams t ON t.id = w.team_id JOIN channels c ON c.id = w.channel_id ${where}`, ...params))?.n ?? 0;
  const rows = await many(env, `
    SELECT w.id, w.name, w.active, w.secret, w.require_header AS requireHeader, w.created_at AS createdAt,
      w.updated_at AS updatedAt, w.last_run_at AS lastRunAt, t.name AS teamName, c.name AS channelName,
      c.visibility AS channelVisibility,
      (SELECT COUNT(*) FROM alerts a WHERE a.workflow_id = w.id) AS alertCount
    FROM workflows w JOIN teams t ON t.id = w.team_id JOIN channels c ON c.id = w.channel_id
    ${where} ORDER BY w.updated_at DESC LIMIT ? OFFSET ?
  `, ...params, limit, offset);
  const workflows = [];
  for (const row of rows) {
    const plain = await decryptSecret(env, row.secret);
    const { secret: _secret, ...rest } = row;
    workflows.push({
      ...rest,
      active: !!row.active,
      requireHeader: !!row.requireHeader,
      secretLast4: plain ? plain.slice(-4) : '',
    });
  }
  return { workflows, total, limit, offset };
}

export async function toggleWorkflow({ request, env, params, user }) {
  const admin = await adminRow(env, user);
  const workflow = await one(env, 'SELECT * FROM workflows WHERE id = ?', String(params.id || ''));
  if (!workflow) throw adminError(404, 'Workflow not found.');
  const next = workflow.active ? 0 : 1;
  await run(env, 'UPDATE workflows SET active = ?, updated_at = ? WHERE id = ?', next, Date.now(), workflow.id);
  await audit(env, workflow.team_id, admin, next ? 'admin.workflow.turned_on' : 'admin.workflow.turned_off', 'workflow', workflow.id, `Admin ${next ? 'turned on' : 'turned off'} workflow "${workflow.name}"`, requestIp(request));
  return { ok: true, workflow: { id: workflow.id, active: !!next } };
}

export async function regenerateWorkflow({ request, env, params, user, body }) {
  const admin = await verifyAdminPassword(env, user, body);
  const workflow = await one(env, 'SELECT * FROM workflows WHERE id = ?', String(params.id || ''));
  if (!workflow) throw adminError(404, 'Workflow not found.');
  const { secret, stored, hash } = await newWebhookSecret(env);
  await run(env, 'UPDATE workflows SET secret = ?, secret_hash = ?, updated_at = ? WHERE id = ?', stored, hash, Date.now(), workflow.id);
  await audit(env, workflow.team_id, admin, 'admin.workflow.url_regenerated', 'workflow', workflow.id, `Admin regenerated the webhook URL for "${workflow.name}"`, requestIp(request));
  return { ok: true, workflow: { id: workflow.id, secretLast4: secret.slice(-4) } };
}

// ---------------------------------------------------------------------------
// Feedback (admin access to this content is logged)
// ---------------------------------------------------------------------------

function feedbackFilter(url) {
  const clauses = [];
  const params = [];
  const rating = Number(url.searchParams.get('rating'));
  if (Number.isInteger(rating) && rating >= 1 && rating <= 5) {
    clauses.push('rating = ?');
    params.push(rating);
  }
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 100);
  if (q) {
    clauses.push("(lower(email) LIKE ? ESCAPE '\\' OR lower(comment) LIKE ? ESCAPE '\\')");
    params.push(likeValue(q), likeValue(q));
  }
  const from = Number(url.searchParams.get('from'));
  if (Number.isFinite(from) && from > 0) {
    clauses.push('created_at >= ?');
    params.push(from);
  }
  const to = Number(url.searchParams.get('to'));
  if (Number.isFinite(to) && to > 0) {
    clauses.push('created_at <= ?');
    params.push(to);
  }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

function filterSummary(url) {
  const parts = [];
  if (url.searchParams.get('rating')) parts.push(`rating=${url.searchParams.get('rating')}`);
  if (url.searchParams.get('q')) parts.push('search');
  if (url.searchParams.get('from')) parts.push('from');
  if (url.searchParams.get('to')) parts.push('to');
  return parts.length ? ` (${parts.join(', ')})` : '';
}

export async function listFeedback({ request, env, user }) {
  const admin = await adminRow(env, user);
  const url = new URL(request.url);
  const { where, params } = feedbackFilter(url);
  const limit = clampInt(url.searchParams.get('limit'), 1, 100, 50);
  const offset = clampInt(url.searchParams.get('offset'), 0, 100000, 0);
  const total = (await one(env, `SELECT COUNT(*) AS n FROM feedback ${where}`, ...params))?.n ?? 0;
  const rows = await many(env, `
    SELECT id, rating, email, comment, created_at AS createdAt, delivered_at AS deliveredAt, attempts
    FROM feedback ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?
  `, ...params, limit, offset);
  if (shouldAuditFeedback(admin.id, 'viewed')) await audit(env, null, admin, 'admin.feedback.viewed', 'feedback', '', `Viewed feedback list${filterSummary(url)}`, requestIp(request));
  return {
    feedback: rows.map((row) => ({ ...row, delivered: !!row.deliveredAt })),
    total, limit, offset,
  };
}

function csvCell(value) {
  let text = String(value ?? '');
  // Stop spreadsheet formula execution when a cell starts with = + - @.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export async function loadFeedbackCsv({ request, env, user }) {
  const admin = await adminRow(env, user);
  const url = new URL(request.url);
  const { where, params } = feedbackFilter(url);
  const rows = await many(env, `
    SELECT id, rating, email, comment, created_at AS createdAt, delivered_at AS deliveredAt, attempts
    FROM feedback ${where} ORDER BY created_at DESC LIMIT 10000
  `, ...params);
  const lines = ['id,created_at_utc,rating,email,comment,delivered,attempts'];
  for (const row of rows) {
    lines.push([
      csvCell(row.id),
      csvCell(new Date(row.createdAt).toISOString()),
      csvCell(row.rating),
      csvCell(row.email),
      csvCell(row.comment),
      csvCell(row.deliveredAt ? 'yes' : 'no'),
      csvCell(row.attempts),
    ].join(','));
  }
  if (shouldAuditFeedback(admin.id, 'exported')) await audit(env, null, admin, 'admin.feedback.exported', 'feedback', '', `Exported feedback CSV${filterSummary(url)}`, requestIp(request));
  const date = new Date().toISOString().slice(0, 10);
  return { csv: `${lines.join('\r\n')}\r\n`, filename: `flowteams-feedback-${date}.csv`, count: rows.length };
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

export async function listAudit({ request, env, user }) {
  await adminRow(env, user);
  const url = new URL(request.url);
  const category = String(url.searchParams.get('category') || 'all');
  const clauses = [];
  const params = [];
  const categorySql = {
    signin: "action LIKE 'auth.signin%'",
    role: "action LIKE '%role_changed%'",
    delete: "action LIKE '%deleted%'",
    url: "action LIKE '%url_regenerated%'",
    admin: "action LIKE 'admin.%'",
  };
  if (categorySql[category]) clauses.push(categorySql[category]);
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 100);
  if (q) {
    clauses.push("(lower(actor_name) LIKE ? ESCAPE '\\' OR lower(detail) LIKE ? ESCAPE '\\' OR lower(action) LIKE ? ESCAPE '\\')");
    params.push(likeValue(q), likeValue(q), likeValue(q));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = clampInt(url.searchParams.get('limit'), 1, 200, 100);
  const offset = clampInt(url.searchParams.get('offset'), 0, 100000, 0);
  const total = (await one(env, `SELECT COUNT(*) AS n FROM audits ${where}`, ...params))?.n ?? 0;
  const entries = await many(env, `
    SELECT id, team_id AS teamId, actor_name AS actorName, action, target_type AS targetType,
      target_id AS targetId, detail, ip, created_at AS createdAt
    FROM audits ${where} ORDER BY id DESC LIMIT ? OFFSET ?
  `, ...params, limit, offset);
  return { entries, total, limit, offset };
}

// ---------------------------------------------------------------------------
// Two-factor authentication (TOTP) for admins
// ---------------------------------------------------------------------------

export async function twoFactorStatus({ env, user }) {
  const row = await adminRow(env, user);
  return { enabled: !!row.totp_enabled };
}

export async function twoFactorSetup({ request, env, user, body }) {
  const row = await verifyAdminPassword(env, user, body);
  if (row.totp_enabled) throw adminError(400, 'Two-factor authentication is already on. Disable it first to set a new key.');
  const secret = generateTotpSecret();
  await run(env, "UPDATE users SET totp_pending = ?, totp_secret = '' WHERE id = ?", secret, row.id);
  await audit(env, null, row, 'admin.2fa.setup_started', 'user', row.id, 'Started two-factor authentication setup', requestIp(request));
  return { secret, otpauthUrl: otpauthUrl(row.email, secret) };
}

export async function twoFactorEnable({ request, env, user, body }) {
  const row = await adminRow(env, user);
  const fresh = await one(env, 'SELECT totp_pending, totp_enabled FROM users WHERE id = ?', row.id);
  if (fresh?.totp_enabled) throw adminError(400, 'Two-factor authentication is already on.');
  if (!fresh?.totp_pending) throw adminError(400, 'Start two-factor authentication setup first.');
  const code = String(body?.code || '').trim();
  if (!(await verifyTotp(fresh.totp_pending, code))) throw adminError(400, 'That code is not valid. Check your authenticator app and try again.');
  await run(env, "UPDATE users SET totp_secret = totp_pending, totp_pending = '', totp_enabled = 1 WHERE id = ?", row.id);
  await audit(env, null, row, 'admin.2fa.enabled', 'user', row.id, 'Turned on two-factor authentication', requestIp(request));
  return { ok: true, enabled: true };
}

export async function twoFactorDisable({ request, env, user, body }) {
  const row = await verifyAdminPassword(env, user, body);
  if (!row.totp_enabled) throw adminError(400, 'Two-factor authentication is not on.');
  const code = String(body?.code || '').trim();
  if (!(await verifyTotp(row.totp_secret, code))) throw adminError(400, 'That code is not valid. Check your authenticator app and try again.');
  await run(env, "UPDATE users SET totp_secret = '', totp_pending = '', totp_enabled = 0 WHERE id = ?", row.id);
  await audit(env, null, row, 'admin.2fa.disabled', 'user', row.id, 'Turned off two-factor authentication', requestIp(request));
  return { ok: true, enabled: false };
}

// ---------------------------------------------------------------------------
// Live monitoring dashboard (read-only, real values only)
// ---------------------------------------------------------------------------

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

export async function getDashboard({ env, user }) {
  await adminRow(env, user);
  const now = Date.now();
  const d1 = now - 86400000;
  const budget = await budgetSnapshot(env);
  const cleanup = await cleanupOverview(env);
  const freebuff = buildFreebuffUsage({ usage: budget.usage, writeLimit: budget.limit, storage: cleanup.storage, env });
  const querySamples = [];
  let failedQueries = 0;
  const sample = async (label, fn) => {
    const t = Date.now();
    try {
      const out = await fn();
      querySamples.push({ label, ms: Date.now() - t });
      return out;
    } catch (error) {
      failedQueries += 1;
      throw error;
    }
  };
  const count = async (sql, ...params) => {
    try {
      const table = (sql.match(/FROM\s+([a-z_]+)/i) || [])[1] || 'rows';
      return await sample(`count ${table}`, async () => (await one(env, sql, ...params))?.n ?? null);
    } catch { return null; }
  };
  const dbStart = Date.now();
  let dbReachable = true;
  try { await sample('SELECT 1', () => one(env, 'SELECT 1 AS n')); } catch { dbReachable = false; }
  const dbLatencyMs = Date.now() - dbStart;
  noteDbLatency(dbLatencyMs, now);
  const tables = ['users', 'teams', 'team_members', 'channels', 'workflows', 'alerts', 'runs', 'audits', 'feedback', 'sessions'];
  const rowCounts = [];
  for (const table of tables) rowCounts.push({ table, rows: await count(`SELECT COUNT(*) AS n FROM ${table}`) });
  const runs24 = await sample('runs 24h', () => many(env, 'SELECT duration_ms, status_code, created_at FROM runs WHERE created_at >= ?', d1)).catch(() => []);
  const durations = runs24.map((r) => Number(r.duration_ms) || 0);
  const okRuns = runs24.filter((r) => r.status_code >= 200 && r.status_code < 400).length;
  const failedRuns = runs24.filter((r) => r.status_code >= 400).length;
  const webhookFailed = runs24.filter((r) => [401, 403, 413, 429].includes(r.status_code)).length;
  let writers = [];
  try {
    const row = await one(env, 'SELECT writers FROM write_budget WHERE id = 1');
    writers = Object.entries(JSON.parse(row?.writers || '{}')).map(([name, rows]) => ({ name, rows: Number(rows) || 0 })).sort((a, b) => b.rows - a.rows).slice(0, 8);
  } catch { writers = []; }
  const incidents = await many(env, "SELECT id, action, target_type, target_id, detail, created_at FROM audits WHERE action LIKE 'security.%' OR action LIKE 'admin.%' OR action LIKE 'system.%' ORDER BY id DESC LIMIT 10").catch(() => []);
  const signinSuccess = await count("SELECT COUNT(*) AS n FROM audits WHERE action LIKE '%signin%' AND action NOT LIKE '%fail%' AND created_at >= ?", d1);
  const signinFailed = await count("SELECT COUNT(*) AS n FROM audits WHERE action LIKE '%signin_fail%' AND created_at >= ?", d1);
  const resetsCompleted = await count("SELECT COUNT(*) AS n FROM audits WHERE action = 'auth.password_reset' AND created_at >= ?", d1);
  const newAccounts = await count('SELECT COUNT(*) AS n FROM users WHERE created_at >= ?', d1);
  const lockouts = await count("SELECT COUNT(*) AS n FROM audits WHERE action = 'auth.lockout' AND created_at >= ?", d1);
  const passkeySignins = await count("SELECT COUNT(*) AS n FROM audits WHERE action = 'auth.passkey_signin' AND created_at >= ?", d1);
  const oauthSignins = await count("SELECT COUNT(*) AS n FROM audits WHERE action IN ('auth.oauth_signin', 'auth.oauth_link') AND created_at >= ?", d1);
  const adminActions = await count("SELECT COUNT(*) AS n FROM audits WHERE action LIKE 'admin.%' AND created_at >= ?", d1);
  const incidentEvents = await many(env, "SELECT id, action, detail, created_at FROM audits WHERE action LIKE '%alert%' OR action = 'auth.lockout' ORDER BY id DESC LIMIT 15").catch(() => []);
  const statusByRoute = await many(env, 'SELECT source, status_code AS statusCode, COUNT(*) AS count FROM runs WHERE created_at >= ? GROUP BY source, status_code ORDER BY count DESC LIMIT 20', d1).catch(() => []);
  const logSettings = await getLogSettings(env);
  const activeSessions = await count('SELECT COUNT(*) AS n FROM sessions WHERE expires_at >= ?', now);
  const feedback = await one(env, 'SELECT COUNT(*) AS count, AVG(rating) AS avgRating FROM feedback').catch(() => null);
  const alertCounts = await many(env, 'SELECT channel_id AS channelId, COUNT(*) AS count FROM alerts WHERE created_at >= ? GROUP BY channel_id ORDER BY count DESC LIMIT 10', d1).catch(() => []);
  const topIps = await many(env, "SELECT ip, COUNT(*) AS count FROM audits WHERE ip != '' AND created_at >= ? GROUP BY ip ORDER BY count DESC LIMIT 10", now - 30 * 86400000).catch(() => []);
  const alertView = await getAlertRulesView(env, now, {
    runs24,
    dbWritesPercent: budget.percent,
    storagePercent: cleanup.storage?.percent ?? null,
  });
  const dbInfo = {
    connection: 'Cloudflare D1 database on the Worker',
    sqliteVersion: await sample('sqlite_version()', () => one(env, 'SELECT sqlite_version() AS v')).then((row) => row?.v ?? null).catch(() => null),
    journalMode: await sample('PRAGMA journal_mode', () => one(env, 'PRAGMA journal_mode')).then((row) => row?.journal_mode ?? null).catch(() => null),
    pageSize: await sample('PRAGMA page_size', () => one(env, 'PRAGMA page_size')).then((row) => row?.page_size ?? null).catch(() => null),
    pageCount: await sample('PRAGMA page_count', () => one(env, 'PRAGMA page_count')).then((row) => row?.page_count ?? null).catch(() => null),
    freelistPages: await sample('PRAGMA freelist_count', () => one(env, 'PRAGMA freelist_count')).then((row) => row?.freelist_count ?? null).catch(() => null),
  };
  dbInfo.indexCount = await count("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index'");
  const slowQueries = querySamples.filter((item) => item.ms >= 10).sort((a, b) => b.ms - a.ms).slice(0, 5);
  const series = await getMonitoringSeries(env, now);
  const outsideIn = await getHealthHistory(env, now);
  const growth = await getStorageProjection(env, now);
  const status = !dbReachable ? { state: 'Down', reason: 'Database is not reachable.' } : (freebuff.paused ? { state: 'Down', reason: 'Hosting usage limit reached.' } : (freebuff.lowUsage || freebuff.warning ? { state: 'Degraded', reason: 'Hosting usage is above the warning level.' } : { state: 'Healthy', reason: 'Application and database respond normally.' }));
  return {
    generatedAt: new Date(now).toISOString(),
    version: env?.APP_VERSION || '1.0.0',
    deployAt: env?.DEPLOYED_AT || null,
    status,
    uptime: {
      processSeconds: null,
      available24h: outsideIn.availability24h,
      available7d: outsideIn.availability7d,
      checks24h: outsideIn.total24h,
      checks7d: outsideIn.total7d,
      source: 'outsideIn',
      reason: 'Isolate uptime is not tracked across Worker instances.',
    },
    series,
    incidents: incidents.map((row) => ({ id: row.id, action: row.action, target: `${row.target_type}/${row.target_id}`.replace(/\/$/, ''), detail: row.detail, createdAt: row.created_at })),
    performance: {
      requestRate: null, errorRate: null, p50: null, p95: null, p99: null, slowRoutes: [],
      reason: 'Per-route request timings are not exposed on this plan. Webhook timings below are measured from the runs table.',
      webhook: { count24h: runs24.length, successRate: runs24.length ? Math.round((okRuns / runs24.length) * 1000) / 10 : null, p50Ms: percentile(durations, 50), p95Ms: percentile(durations, 95), p99Ms: percentile(durations, 99), failed24h: failedRuns },
      realtimeConnections: null, realtimeReason: 'Live connection metrics are not available on this plan.',
      cpuMemory: null, cpuReason: 'CPU and memory are not exposed on this plan.',
    },
    database: {
      reachable: dbReachable, latencyMs: dbLatencyMs,
      p50Ms: percentile(querySamples.map((item) => item.ms), 50), p95Ms: percentile(querySamples.map((item) => item.ms), 95),
      sampleCount: querySamples.length, failedQueries, slowQueries, slowThresholdMs: 10,
      ...dbInfo,
      rowCounts, rowsWrittenToday: budget.rowsWritten, dailyWriteLimit: budget.limit,
      topWriters: writers,
      growth,
      perTableBytes: null,
      perTableBytesReason: 'Per-table storage size is not available on this plan (D1 does not expose page-level table sizes). Row counts per table are shown instead.',
      note: 'p50, p95, slow queries and failed queries are measured from the read queries of this dashboard load (slow means 10 ms or more). Engine values come from SQLite PRAGMAs when the host allows them. Historical query timings are not kept.',
    },
    storage: {
      available: cleanup.storage?.available ?? false, usedBytes: cleanup.storage?.usedBytes ?? null, limitBytes: cleanup.storage?.limitBytes ?? null,
      usedPercent: cleanup.storage?.percent ?? cleanup.storage?.usedPercent ?? null, files: cleanup.storage?.files ?? null, reason: cleanup.storage?.note || (cleanup.storage?.available ? '' : 'File storage size is not exposed on this plan.'),
      largestTables: rowCounts.slice().sort((a, b) => (b.rows || 0) - (a.rows || 0)).slice(0, 5),
      assets: { available: false, reason: 'Asset storage size is not available on this plan. Static assets are served from the hosting build.' },
      retention: { alertDays: Number(env?.ALERT_RETENTION_DAYS) > 0 ? Number(env.ALERT_RETENTION_DAYS) : 30, logPeriodDays: logSettings.periodDays, logTypes: logSettings.types, weeklyAuto: logSettings.weeklyAuto },
      cleanup: { lastRun: cleanup.recentRuns?.[0] || null, nextRun: null, nextRunNote: 'The daily cleanup job runs on the next alert delivery or API request after 00:00 UTC.', lastState: cleanup.lastState, killSwitchOn: cleanup.settings?.enabled !== false, budget: cleanup.cleanupBudget },
    },
    network: {
      healthAvailable: true, outsideIn, tlsExpiry: null, tlsReason: 'TLS certificate expiry is managed by the host and not exposed on this plan.',
      bandwidth: null, bandwidthReason: 'Bandwidth is not exposed on this plan.', rateLimitHits: null,
      blockedIps: [], topIps, statusCodes: { failedWebhook401_403_413_429: webhookFailed, failedWebhook24h: failedRuns },
      statusCodesByRoute: statusByRoute.map((row) => ({ route: row.source, statusCode: row.statusCode, count: row.count })),
      statusByRouteReason: 'Only webhook run routes are recorded per route. Other API routes are not broken down on this plan.',
      rateLimitReason: 'Rate-limit hits are counted per worker instance and are not aggregated across instances.',
    },
    security: {
      newAccounts24h: newAccounts, signinSuccess24h: signinSuccess, signinFailed24h: signinFailed, passwordResets24h: resetsCompleted,
      lockouts24h: lockouts, passkeySignins24h: passkeySignins, oauthSignins24h: oauthSignins, adminActions24h: adminActions,
      blockedRequests24h: null, blockedReason: 'Blocked requests (CSRF, IP allow-list and rate limits) are rejected without a database write, so a cross-instance count is not available on this plan.',
      activeSessions, alertsPerChannel24h: alertCounts, failedWebhook24h: webhookFailed, retryQueueSize: null,
      retryReason: 'The retry queue is processed immediately and is not persisted.', destinations: alertView.destinations, lastAlertDelivery: alertView.lastDelivery,
      feedbackCount: feedback?.count ?? null, feedbackAvgRating: feedback?.avgRating != null ? Math.round(feedback.avgRating * 10) / 10 : null,
    },
    limits: {
      meters: freebuff.meters.map((meter) => ({
        ...meter,
        resetAt: meter.scope === 'daily' ? freebuff.resetAt : meter.scope === 'monthly' ? new Date(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() + 1, 1)).toISOString() : null,
        resetLabel: meter.scope === 'daily' ? 'Resets at 00:00 UTC' : meter.scope === 'monthly' ? 'Resets on the 1st at 00:00 UTC' : 'No reset (storage)',
      })),
      mode: freebuff.mode, warning: freebuff.warning, lowUsage: freebuff.lowUsage, paused: freebuff.paused, maxPercent: freebuff.maxPercent,
      resetAt: freebuff.resetAt, monthlyResetAt: new Date(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() + 1, 1)).toISOString(),
      resetNote: 'Daily meters reset at 00:00 UTC; monthly meters reset at the start of each UTC month.',
    },
    alerts: {
      ...alertView,
      recentIncidents: incidentEvents.map((row) => ({ id: row.id, action: row.action, detail: row.detail, createdAt: row.created_at })),
      firedCount: incidentEvents.filter((row) => /fired|triggered|opened/.test(String(row.action))).length,
      recoveredCount: incidentEvents.filter((row) => /recover/.test(String(row.action))).length,
    },
  };
}
