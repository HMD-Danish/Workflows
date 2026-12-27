import { db, decryptSecret } from './db.js';
import { audit } from './access.js';
import { verifyPassword, requestIp } from './security.js';
import { newWebhookSecret } from './ingest.js';
import { generateTotpSecret, verifyTotp, otpauthUrl } from './totp.js';
import { snapshotBudget } from './budget.js';
import { buildFreebuffUsage } from '../shared/freebuff-limits.js';
import { cleanupOverview, getCleanupExports, previewCleanup, runCleanupNow, saveCleanupSettings } from './cleanup.js';
import { getAlertRulesView, saveAlertRules, evaluateAlertRules } from './alertRules.js';
import { noteDbLatency, getMonitoringSeries, getStorageProjection, getHealthHistory, runOutsideInCheck } from './metrics.js';
import { notifySecurityAlert, emailConfigured } from './reset.js';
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

function adminRow(req) {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!row || row.role !== 'admin' || row.disabled) throw adminError(403, 'You do not have permission to do that.');
  return row;
}

function verifyAdminPassword(req) {
  const row = adminRow(req);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password || password.length > 200 || !verifyPassword(password, row.password_hash)) {
    throw adminError(403, 'Your password is incorrect.');
  }
  return row;
}

function clampInt(value, min, max, fallback) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function likeValue(value) {
  return `%${String(value).toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
}

function enabledAdminCount() {
  return db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0").get().n;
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

export function getOverview(req) {
  adminRow(req);
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  const count = (sql, ...params) => db.prepare(sql).get(...params).n;
  return {
    users: count('SELECT COUNT(*) AS n FROM users'),
    teams: count('SELECT COUNT(*) AS n FROM teams'),
    channels: count('SELECT COUNT(*) AS n FROM channels'),
    workflows: count('SELECT COUNT(*) AS n FROM workflows'),
    alertsToday: count('SELECT COUNT(*) AS n FROM alerts WHERE created_at >= ?', todayStart.getTime()),
    webhookFailures: count("SELECT COUNT(*) AS n FROM runs WHERE source = 'webhook' AND status_code >= 400"),
    admins: count("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0"),
    disabledUsers: count('SELECT COUNT(*) AS n FROM users WHERE disabled = 1'),
  };
}

// ---------------------------------------------------------------------------
// System usage (read-only)
// ---------------------------------------------------------------------------

export function getSystem(req) {
  adminRow(req);
  const snapshot = snapshotBudget();
  const cleanup = cleanupOverview();
  return {
    ...snapshot,
    cleanup,
    freebuff: buildFreebuffUsage({ usage: snapshot.usage, writeLimit: snapshot.limit, storage: cleanup.storage, env: process.env }),
  };
}

// ---------------------------------------------------------------------------
// Data retention and safe automatic cleanup (Admin > System)
// ---------------------------------------------------------------------------

export function getCleanup(req) {
  adminRow(req);
  return cleanupOverview();
}

export function previewCleanupAdmin(req) {
  adminRow(req);
  return previewCleanup(Date.now());
}

export function runCleanupAdmin(req) {
  const admin = adminRow(req);
  const result = runCleanupNow(Date.now(), { trigger: 'manual' });
  if (result.ran) {
    const detail = `Manual cleanup deleted ${result.totalDeleted} row(s) in ${result.mode} mode; used ${result.writesUsed}/${result.cleanupBudget} cleanup write(s)${result.stoppedReason ? `; ${result.stoppedReason}` : ''}`;
    audit(null, admin, 'admin.cleanup.run', 'system', 'cleanup', detail, requestIp(req));
  }
  return { result, overview: cleanupOverview() };
}

export function updateCleanupSettingsAdmin(req) {
  const admin = adminRow(req);
  const source = req.body && typeof req.body === 'object' && req.body.settings && typeof req.body.settings === 'object' ? req.body.settings : (req.body || {});
  const { before, settings } = saveCleanupSettings(source);
  const changed = Object.keys(settings).filter((key) => before[key] !== settings[key]);
  const nonSwitchChanges = changed.filter((key) => key !== 'enabled');
  const action = nonSwitchChanges.length === 0 && before.enabled !== settings.enabled ? 'admin.cleanup.kill_switch' : 'admin.cleanup.settings_updated';
  const detail = `${settings.enabled ? 'Automatic cleanup on' : 'Automatic cleanup off'}; ${changed.length ? `changed ${changed.join(', ')}` : 'no changes'}`;
  audit(null, admin, action, 'system', 'cleanup', detail, requestIp(req));
  return { settings, overview: cleanupOverview() };
}

export function exportCleanupAdmin(req) {
  adminRow(req);
  return getCleanupExports();
}

// ---------------------------------------------------------------------------
// Alert rules and grouped incidents (Admin > System > Alerts)
// ---------------------------------------------------------------------------

function ruleSummary(rules) {
  return Object.entries(rules).map(([key, rule]) =>
    `${key} (threshold ${rule.threshold}, cooldown ${rule.cooldownMinutes} min, severity ${rule.severity}, ${rule.enabled ? 'on' : 'off'})`).join('; ');
}

export function updateAlertRulesAdmin(req) {
  const admin = adminRow(req);
  const { before, rules } = saveAlertRules(req.body || {});
  const changed = Object.keys(rules).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(rules[key]));
  const detail = changed.length
    ? `Updated alert rules: ${changed.map((key) => `${key} (threshold ${rules[key].threshold}, cooldown ${rules[key].cooldownMinutes} min, severity ${rules[key].severity}, ${rules[key].enabled ? 'on' : 'off'})`).join('; ')}`
    : 'Alert rules saved with no changes';
  audit(null, admin, 'admin.alert_rules.updated', 'system', 'alert_rules', detail, requestIp(req));
  return { rules, changed, view: getAlertRulesView() };
}

export async function evaluateAlertRulesAdmin(req) {
  const admin = adminRow(req);
  const result = await evaluateAlertRules({ trigger: 'manual' });
  const detail = result.action === 'none'
    ? `Manual alert evaluation: no state change (${result.breachedRules.length} breached rule(s))`
    : `Manual alert evaluation: ${result.action} ${result.incidentNumber || ''}`.trim();
  audit(null, admin, 'admin.alert_rules.evaluated', 'system', 'alert_rules', detail, requestIp(req));
  return result;
}

// Run one real HTTP check against the public /api/health URL and store the result.
export async function runHealthCheckAdmin(req) {
  adminRow(req);
  const configured = process.env.HEALTH_CHECK_URL || process.env.PUBLIC_URL || process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || '';
  const baseUrl = String(configured || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const check = await runOutsideInCheck(baseUrl);
  return { check, outsideIn: getHealthHistory() };
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export function listUsers(req) {
  adminRow(req);
  const q = String(req.query.q || '').trim().slice(0, 100);
  const limit = clampInt(req.query.limit, 1, 100, 50);
  const offset = clampInt(req.query.offset, 0, 100000, 0);
  let where = '';
  const params = [];
  if (q) {
    where = "WHERE lower(email) LIKE ? ESCAPE '\\' OR lower(name) LIKE ? ESCAPE '\\'";
    params.push(likeValue(q), likeValue(q));
  }
  const total = db.prepare(`SELECT COUNT(*) AS n FROM users ${where}`).get(...params).n;
  const rows = db.prepare(`
    SELECT u.*, (SELECT COUNT(*) FROM team_members tm WHERE tm.user_id = u.id) AS teamCount
    FROM users u ${where.replace(/email/g, 'u.email').replace(/name/g, 'u.name')}
    ORDER BY u.created_at DESC LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  return { users: rows.map(publicAdminUser), total, limit, offset, emailConfigured: emailConfigured(process.env) };
}

export function updateUser(req) {
  const admin = verifyAdminPassword(req);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(String(req.params.id || ''));
  if (!target) throw adminError(404, 'User not found.');
  const action = req.body?.action;
  const ip = requestIp(req);

  if (action === 'role') {
    const role = req.body?.role === 'admin' ? 'admin' : req.body?.role === 'user' ? 'user' : '';
    if (!role) throw adminError(400, 'Choose the admin or user role.');
    if (target.role === 'admin' && role === 'user') {
      if (enabledAdminCount() <= 1) throw adminError(400, 'You cannot demote the last remaining admin.');
      if (target.id === admin.id) throw adminError(400, 'You cannot change your own admin role.');
    }
    if (role === 'admin' && target.disabled) throw adminError(400, 'Enable the account before making it an admin.');
    if (target.role !== role) {
      db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, target.id);
      // Role changes take effect on the next sign-in; existing sessions are ended.
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
      audit(null, admin, 'admin.user.role_changed', 'user', target.id, `Changed ${target.email} from ${target.role} to ${role}`, ip);
    }
    return { ok: true, user: { id: target.id, role, disabled: !!target.disabled } };
  }

  if (action === 'disable') {
    if (target.id === admin.id) throw adminError(400, 'You cannot disable your own account.');
    if (target.role === 'admin' && enabledAdminCount() <= 1) throw adminError(400, 'You cannot disable the last remaining admin.');
    db.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(target.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    audit(null, admin, 'admin.user.disabled', 'user', target.id, `Disabled ${target.email}`, ip);
    return { ok: true, user: { id: target.id, role: target.role === 'admin' ? 'admin' : 'user', disabled: true } };
  }

  if (action === 'enable') {
    db.prepare('UPDATE users SET disabled = 0 WHERE id = ?').run(target.id);
    audit(null, admin, 'admin.user.enabled', 'user', target.id, `Enabled ${target.email}`, ip);
    return { ok: true, user: { id: target.id, role: target.role === 'admin' ? 'admin' : 'user', disabled: false } };
  }

  if (action === 'signout') {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    audit(null, admin, 'admin.user.signed_out', 'user', target.id, `Forced ${target.email} to sign out`, ip);
    return { ok: true, user: { id: target.id, role: target.role === 'admin' ? 'admin' : 'user', disabled: !!target.disabled } };
  }

  throw adminError(400, 'Choose what to do with this account.');
}

// ---------------------------------------------------------------------------
// Workflows (never return full URLs or secrets; only the last 4 characters)
// ---------------------------------------------------------------------------

export function deleteUser(req) {
  const admin = verifyAdminPassword(req);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(String(req.params.id || ''));
  if (!target) throw adminError(404, 'User not found.');
  const ip = requestIp(req);
  if (target.role === 'admin' && !target.disabled && enabledAdminCount() <= 1) {
    throw adminError(400, 'You cannot delete the last remaining admin.');
  }
  if (target.id === admin.id) throw adminError(400, 'You cannot delete your own account.');
  const confirmEmail = typeof req.body?.confirmEmail === 'string' ? req.body.confirmEmail.trim().toLowerCase() : '';
  if (!confirmEmail || confirmEmail !== String(target.email).trim().toLowerCase()) {
    throw adminError(400, `Type the user's email (${target.email}) to confirm deletion.`);
  }
  const ownedTeams = db.prepare(`
    SELECT t.id, t.name, (SELECT COUNT(*) FROM team_members m2 WHERE m2.team_id = t.id) AS members
    FROM teams t JOIN team_members tm ON tm.team_id = t.id
    WHERE tm.user_id = ? AND tm.role = 'Owner'
  `).all(target.id).filter((team) => Number(team.members) > 1);
  if (ownedTeams.length) {
    const names = ownedTeams.map((team) => team.name).join(', ');
    throw adminError(409, `Transfer ownership first. This user is the only Owner of ${names}, which still has other members.`);
  }
  const soloTeams = db.prepare(`
    SELECT t.id, t.name FROM teams t JOIN team_members tm ON tm.team_id = t.id
    WHERE tm.user_id = ? AND (SELECT COUNT(*) FROM team_members m2 WHERE m2.team_id = t.id) = 1
  `).all(target.id);
  const feedbackCount = db.prepare('SELECT COUNT(*) AS n FROM feedback WHERE lower(email) = lower(?)').get(target.email).n;
  const tx = db.transaction(() => {
    for (const team of soloTeams) db.prepare('DELETE FROM teams WHERE id = ?').run(team.id);
    db.prepare('UPDATE feedback SET email = ? WHERE lower(email) = lower(?)').run('deleted-user@deleted.invalid', target.email);
    db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(target.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    db.prepare('DELETE FROM channel_prefs WHERE user_id = ?').run(target.id);
    db.prepare('DELETE FROM channel_members WHERE user_id = ?').run(target.id);
    db.prepare('DELETE FROM team_members WHERE user_id = ?').run(target.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
  });
  tx();
  audit(null, admin, 'admin.user.deleted', 'user', target.id, `Deleted user ${target.name} <${target.email}>; removed ${soloTeams.length} solo team(s); anonymised ${feedbackCount} feedback email(s)`, ip);
  notifySecurityAlert('user_deleted', 'An admin deleted a user account. The account, sessions, memberships and personal settings were removed. Feedback was kept with an anonymised email.', `SEC-USER-DELETED-${target.id}`);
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
  const settings = getLogSettings();
  const hasPeriod = source.periodDays !== undefined && source.periodDays !== null && source.periodDays !== '';
  const periodDays = hasPeriod ? Number(source.periodDays) : settings.periodDays;
  if (!LOG_PERIODS.includes(periodDays)) throw adminError(400, 'Choose 30, 60 or 90 days.');
  let types;
  if (Object.prototype.hasOwnProperty.call(source, 'types')) {
    if (!Array.isArray(source.types)) throw adminError(400, 'Choose at least one log type.');
    types = requireLogTypes(source.types);
  } else {
    types = settings.types;
  }
  if (!types.length) throw adminError(400, 'Choose at least one log type.');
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

export function getLogsAdmin(req) {
  adminRow(req);
  return getLogOverview(req.query?.periodDays, Date.now());
}

export function previewLogsAdmin(req) {
  adminRow(req);
  const selection = logSelection(req.body || {});
  return previewLogCleanup(selection, Date.now());
}

export function updateLogSettingsAdmin(req) {
  const admin = adminRow(req);
  const source = req.body && typeof req.body === 'object' ? req.body : {};
  // Only the fixed keys are accepted. Unknown keys are ignored by sanitizeLogSettings.
  const patch = {};
  for (const key of ['periodDays', 'types', 'weeklyAuto', 'killSwitch']) {
    if (Object.prototype.hasOwnProperty.call(source, key)) patch[key] = source[key];
  }
  const { before, settings } = saveLogSettings(patch);
  const changed = Object.keys(settings).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(settings[key]));
  const onlyKillSwitch = changed.length === 1 && changed[0] === 'killSwitch';
  const action = onlyKillSwitch ? 'admin.logs.kill_switch' : 'admin.logs.settings_updated';
  const detail = `${settings.killSwitch ? 'Delete logs kill switch ON' : 'Delete logs kill switch OFF'}; period ${settings.periodDays} days; weekly automatic ${settings.weeklyAuto ? 'on' : 'off'}; types ${settings.types.join(', ') || 'none'}`;
  audit(null, admin, action, 'system', 'logs', detail, requestIp(req));
  return getLogOverview(settings.periodDays, Date.now());
}

export function runLogsAdmin(req) {
  const admin = verifyAdminPassword(req);
  const selection = logSelection(req.body || {});
  if (req.body?.confirm !== true) throw adminError(400, 'Confirm that you want to delete these logs.');
  const settings = getLogSettings();
  if (settings.killSwitch) throw adminError(409, 'Log deletion is switched off by the kill switch.');
  saveLogSettings({ periodDays: selection.periodDays, types: selection.types });
  const result = runLogCleanupNow({ periodDays: selection.periodDays, types: selection.types, now: Date.now(), trigger: 'manual' });
  if (!result.ran) throw adminError(409, result.reason || 'Log deletion did not run.');
  audit(null, admin, 'admin.logs.deleted', 'system', 'logs', logRunDetail(result), requestIp(req));
  return { ok: true, result, overview: getLogOverview(selection.periodDays, Date.now()) };
}

export function listWorkflows(req) {
  adminRow(req);
  const q = String(req.query.q || '').trim().slice(0, 100);
  const limit = clampInt(req.query.limit, 1, 100, 50);
  const offset = clampInt(req.query.offset, 0, 100000, 0);
  let where = '';
  const params = [];
  if (q) {
    where = "WHERE lower(w.name) LIKE ? ESCAPE '\\' OR lower(t.name) LIKE ? ESCAPE '\\' OR lower(c.name) LIKE ? ESCAPE '\\'";
    params.push(likeValue(q), likeValue(q), likeValue(q));
  }
  const total = db.prepare(`SELECT COUNT(*) AS n FROM workflows w JOIN teams t ON t.id = w.team_id JOIN channels c ON c.id = w.channel_id ${where}`).get(...params).n;
  const rows = db.prepare(`
    SELECT w.id, w.name, w.active, w.secret, w.require_header AS requireHeader, w.created_at AS createdAt,
      w.updated_at AS updatedAt, w.last_run_at AS lastRunAt, t.name AS teamName, c.name AS channelName,
      c.visibility AS channelVisibility,
      (SELECT COUNT(*) FROM alerts a WHERE a.workflow_id = w.id) AS alertCount
    FROM workflows w JOIN teams t ON t.id = w.team_id JOIN channels c ON c.id = w.channel_id
    ${where} ORDER BY w.updated_at DESC LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  const workflows = rows.map((row) => {
    const plain = decryptSecret(row.secret);
    const { secret: _secret, ...rest } = row;
    return {
      ...rest,
      active: !!row.active,
      requireHeader: !!row.requireHeader,
      secretLast4: plain ? plain.slice(-4) : '',
    };
  });
  return { workflows, total, limit, offset };
}

export function toggleWorkflow(req) {
  const admin = adminRow(req);
  const workflow = db.prepare('SELECT * FROM workflows WHERE id = ?').get(String(req.params.id || ''));
  if (!workflow) throw adminError(404, 'Workflow not found.');
  const next = workflow.active ? 0 : 1;
  db.prepare('UPDATE workflows SET active = ?, updated_at = ? WHERE id = ?').run(next, Date.now(), workflow.id);
  audit(workflow.team_id, admin, next ? 'admin.workflow.turned_on' : 'admin.workflow.turned_off', 'workflow', workflow.id, `Admin ${next ? 'turned on' : 'turned off'} workflow "${workflow.name}"`, requestIp(req));
  return { ok: true, workflow: { id: workflow.id, active: !!next } };
}

export function regenerateWorkflow(req) {
  const admin = verifyAdminPassword(req);
  const workflow = db.prepare('SELECT * FROM workflows WHERE id = ?').get(String(req.params.id || ''));
  if (!workflow) throw adminError(404, 'Workflow not found.');
  const { secret, stored, hash } = newWebhookSecret();
  db.prepare('UPDATE workflows SET secret = ?, secret_hash = ?, updated_at = ? WHERE id = ?').run(stored, hash, Date.now(), workflow.id);
  audit(workflow.team_id, admin, 'admin.workflow.url_regenerated', 'workflow', workflow.id, `Admin regenerated the webhook URL for "${workflow.name}"`, requestIp(req));
  return { ok: true, workflow: { id: workflow.id, secretLast4: secret.slice(-4) } };
}

// ---------------------------------------------------------------------------
// Feedback (admin access to this content is logged)
// ---------------------------------------------------------------------------

function feedbackFilter(query) {
  const clauses = [];
  const params = [];
  const rating = Number(query.rating);
  if (Number.isInteger(rating) && rating >= 1 && rating <= 5) {
    clauses.push('rating = ?');
    params.push(rating);
  }
  const q = String(query.q || '').trim().slice(0, 100);
  if (q) {
    clauses.push("(lower(email) LIKE ? ESCAPE '\\' OR lower(comment) LIKE ? ESCAPE '\\')");
    params.push(likeValue(q), likeValue(q));
  }
  const from = Number(query.from);
  if (Number.isFinite(from) && from > 0) {
    clauses.push('created_at >= ?');
    params.push(from);
  }
  const to = Number(query.to);
  if (Number.isFinite(to) && to > 0) {
    clauses.push('created_at <= ?');
    params.push(to);
  }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

function filterSummary(query) {
  const parts = [];
  if (query.rating) parts.push(`rating=${query.rating}`);
  if (query.q) parts.push('search');
  if (query.from) parts.push('from');
  if (query.to) parts.push('to');
  return parts.length ? ` (${parts.join(', ')})` : '';
}

export function listFeedback(req) {
  const admin = adminRow(req);
  const { where, params } = feedbackFilter(req.query || {});
  const limit = clampInt(req.query.limit, 1, 100, 50);
  const offset = clampInt(req.query.offset, 0, 100000, 0);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM feedback ${where}`).get(...params).n;
  const rows = db.prepare(`
    SELECT id, rating, email, comment, created_at AS createdAt, delivered_at AS deliveredAt, attempts
    FROM feedback ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  if (shouldAuditFeedback(admin.id, 'viewed')) audit(null, admin, 'admin.feedback.viewed', 'feedback', '', `Viewed feedback list${filterSummary(req.query || {})}`, requestIp(req));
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

export function loadFeedbackCsv(req) {
  const admin = adminRow(req);
  const { where, params } = feedbackFilter(req.query || {});
  const rows = db.prepare(`
    SELECT id, rating, email, comment, created_at AS createdAt, delivered_at AS deliveredAt, attempts
    FROM feedback ${where} ORDER BY created_at DESC LIMIT 10000
  `).all(...params);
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
  if (shouldAuditFeedback(admin.id, 'exported')) audit(null, admin, 'admin.feedback.exported', 'feedback', '', `Exported feedback CSV${filterSummary(req.query || {})}`, requestIp(req));
  const date = new Date().toISOString().slice(0, 10);
  return { csv: `${lines.join('\r\n')}\r\n`, filename: `flowteams-feedback-${date}.csv`, count: rows.length };
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

export function listAudit(req) {
  adminRow(req);
  const category = String(req.query.category || 'all');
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
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (q) {
    clauses.push('(lower(actor_name) LIKE ? ESCAPE \'\\\' OR lower(detail) LIKE ? ESCAPE \'\\\' OR lower(action) LIKE ? ESCAPE \'\\\')');
    params.push(likeValue(q), likeValue(q), likeValue(q));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = clampInt(req.query.limit, 1, 200, 100);
  const offset = clampInt(req.query.offset, 0, 100000, 0);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM audits ${where}`).get(...params).n;
  const entries = db.prepare(`
    SELECT id, team_id AS teamId, actor_name AS actorName, action, target_type AS targetType,
      target_id AS targetId, detail, ip, created_at AS createdAt
    FROM audits ${where} ORDER BY id DESC LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  return { entries, total, limit, offset };
}

// ---------------------------------------------------------------------------
// Two-factor authentication (TOTP) for admins
// ---------------------------------------------------------------------------

export function twoFactorStatus(req) {
  const row = adminRow(req);
  return { enabled: !!row.totp_enabled };
}

export function twoFactorSetup(req) {
  const row = verifyAdminPassword(req);
  if (row.totp_enabled) throw adminError(400, 'Two-factor authentication is already on. Disable it first to set a new key.');
  const secret = generateTotpSecret();
  db.prepare("UPDATE users SET totp_pending = ?, totp_secret = '' WHERE id = ?").run(secret, row.id);
  audit(null, row, 'admin.2fa.setup_started', 'user', row.id, 'Started two-factor authentication setup', requestIp(req));
  return { secret, otpauthUrl: otpauthUrl(row.email, secret) };
}

export function twoFactorEnable(req) {
  const row = adminRow(req);
  const fresh = db.prepare('SELECT totp_pending, totp_enabled FROM users WHERE id = ?').get(row.id);
  if (fresh?.totp_enabled) throw adminError(400, 'Two-factor authentication is already on.');
  if (!fresh?.totp_pending) throw adminError(400, 'Start two-factor authentication setup first.');
  const code = String(req.body?.code || '').trim();
  if (!verifyTotp(fresh.totp_pending, code)) throw adminError(400, 'That code is not valid. Check your authenticator app and try again.');
  db.prepare("UPDATE users SET totp_secret = totp_pending, totp_pending = '', totp_enabled = 1 WHERE id = ?").run(row.id);
  audit(null, row, 'admin.2fa.enabled', 'user', row.id, 'Turned on two-factor authentication', requestIp(req));
  return { ok: true, enabled: true };
}

export function twoFactorDisable(req) {
  const row = verifyAdminPassword(req);
  if (!row.totp_enabled) throw adminError(400, 'Two-factor authentication is not on.');
  const code = String(req.body?.code || '').trim();
  if (!verifyTotp(row.totp_secret, code)) throw adminError(400, 'That code is not valid. Check your authenticator app and try again.');
  db.prepare("UPDATE users SET totp_secret = '', totp_pending = '', totp_enabled = 0 WHERE id = ?").run(row.id);
  audit(null, row, 'admin.2fa.disabled', 'user', row.id, 'Turned off two-factor authentication', requestIp(req));
  return { ok: true, enabled: false };
}

// ---------------------------------------------------------------------------
// Live monitoring dashboard (read-only, real values only)
// ---------------------------------------------------------------------------

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[index];
}

export function getDashboard(req) {
  adminRow(req);
  const now = Date.now();
  const dayStart = new Date(now); dayStart.setUTCHours(0, 0, 0, 0);
  const d1 = now - 86400000;
  const d7 = now - 7 * 86400000;
  const budget = snapshotBudget();
  const cleanup = cleanupOverview();
  const freebuff = buildFreebuffUsage({ usage: budget.usage, writeLimit: budget.limit, storage: cleanup.storage, env: process.env });
  const querySamples = [];
  let failedQueries = 0;
  const sample = (label, fn) => {
    const t = performance.now();
    try {
      const out = fn();
      querySamples.push({ label, ms: Math.round((performance.now() - t) * 100) / 100 });
      return out;
    } catch (error) {
      failedQueries += 1;
      throw error;
    }
  };
  const count = (sql, ...params) => {
    try {
      const table = (sql.match(/FROM\s+([a-z_]+)/i) || [])[1] || 'rows';
      return sample(`count ${table}`, () => db.prepare(sql).get(...params).n);
    } catch { return null; }
  };
  const dbStart = performance.now();
  let dbReachable = true;
  try { sample('SELECT 1', () => db.prepare('SELECT 1').get()); } catch { dbReachable = false; }
  const dbLatencyMs = Math.round((performance.now() - dbStart) * 100) / 100;
  noteDbLatency(dbLatencyMs, now);
  const tables = ['users', 'teams', 'team_members', 'channels', 'workflows', 'alerts', 'runs', 'audits', 'feedback', 'sessions'];
  const rowCounts = tables.map((table) => ({ table, rows: count(`SELECT COUNT(*) AS n FROM ${table}`) }));
  let runs24 = [];
  try { runs24 = sample('runs 24h', () => db.prepare('SELECT duration_ms, status_code, created_at FROM runs WHERE created_at >= ?').all(d1)); } catch { runs24 = []; }
  const durations = runs24.map((r) => Number(r.duration_ms) || 0);
  const okRuns = runs24.filter((r) => r.status_code >= 200 && r.status_code < 400).length;
  const failedRuns = runs24.filter((r) => r.status_code >= 400).length;
  const webhookFailed = runs24.filter((r) => [401, 403, 413, 429].includes(r.status_code)).length;
  let writers = [];
  try {
    const row = db.prepare('SELECT writers FROM write_budget WHERE id = 1').get();
    const parsed = row ? JSON.parse(row.writers || '{}') : {};
    writers = Object.entries(parsed).map(([name, rows]) => ({ name, rows: Number(rows) || 0 })).sort((a, b) => b.rows - a.rows).slice(0, 8);
  } catch { writers = []; }
  const incidents = (() => {
    try {
      return db.prepare("SELECT id, action, target_type, target_id, detail, created_at FROM audits WHERE action LIKE 'security.%' OR action LIKE 'admin.%' OR action LIKE 'system.%' ORDER BY id DESC LIMIT 10").all();
    } catch { return []; }
  })();
  const signinSuccess = count("SELECT COUNT(*) AS n FROM audits WHERE action LIKE '%signin%' AND action NOT LIKE '%fail%' AND created_at >= ?", d1);
  const signinFailed = count("SELECT COUNT(*) AS n FROM audits WHERE action LIKE '%signin_fail%' AND created_at >= ?", d1);
  const resetsCompleted = count("SELECT COUNT(*) AS n FROM audits WHERE action = 'auth.password_reset' AND created_at >= ?", d1);
  const newAccounts = count('SELECT COUNT(*) AS n FROM users WHERE created_at >= ?', d1);
  const activeSessions = count('SELECT COUNT(*) AS n FROM sessions WHERE expires_at >= ?', now);
  const feedback = (() => { try { return db.prepare('SELECT COUNT(*) AS count, AVG(rating) AS avgRating FROM feedback').get(); } catch { return { count: null, avgRating: null }; } })();
  const alertCounts = (() => {
    try { return db.prepare('SELECT channel_id AS channelId, COUNT(*) AS count FROM alerts WHERE created_at >= ? GROUP BY channel_id ORDER BY count DESC LIMIT 10').all(d1); } catch { return []; }
  })();
  const topIps = (() => {
    try { return db.prepare("SELECT ip, COUNT(*) AS count FROM audits WHERE ip != '' AND created_at >= ? GROUP BY ip ORDER BY count DESC LIMIT 10").all(now - 30 * 86400000); } catch { return []; }
  })();
  const alertView = getAlertRulesView(now, {
    runs24,
    dbWritesPercent: budget.percent,
    storagePercent: cleanup.storage?.percent ?? null,
  });
  const dbInfo = (() => {
    const pragma = (sql) => { try { return sample(sql, () => db.prepare(sql).get()); } catch { return null; } };
    const sqliteVersion = (() => { try { return sample('sqlite_version()', () => db.prepare('SELECT sqlite_version() AS v').get())?.v ?? null; } catch { return null; } })();
    const indexCount = count("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index'");
    return {
      connection: 'SQLite file on the Node server',
      sqliteVersion,
      journalMode: pragma('PRAGMA journal_mode')?.journal_mode ?? null,
      pageSize: pragma('PRAGMA page_size')?.page_size ?? null,
      pageCount: pragma('PRAGMA page_count')?.page_count ?? null,
      freelistPages: pragma('PRAGMA freelist_count')?.freelist_count ?? null,
      indexCount,
    };
  })();
  const sampleDurations = querySamples.map((item) => item.ms);
  const slowQueries = querySamples.filter((item) => item.ms >= 10).sort((a, b) => b.ms - a.ms).slice(0, 5);
  const series = getMonitoringSeries(now);
  const outsideIn = getHealthHistory(now);
  const growth = getStorageProjection(now);
  const status = !dbReachable ? { state: 'Down', reason: 'Database is not reachable.' } : (freebuff.paused ? { state: 'Down', reason: 'Hosting usage limit reached.' } : (freebuff.lowUsage || freebuff.warning ? { state: 'Degraded', reason: 'Hosting usage is above the warning level.' } : { state: 'Healthy', reason: 'Application and database respond normally.' }));
  return {
    generatedAt: new Date(now).toISOString(),
    version: process.env.APP_VERSION || '1.0.0',
    deployAt: process.env.DEPLOYED_AT || null,
    status,
    uptime: {
      processSeconds: Math.round(process.uptime()),
      available24h: outsideIn.availability24h,
      available7d: outsideIn.availability7d,
      checks24h: outsideIn.total24h,
      checks7d: outsideIn.total7d,
      source: 'outsideIn',
    },
    series,
    incidents: incidents.map((row) => ({ id: row.id, action: row.action, target: `${row.target_type}/${row.target_id}`.replace(/\/$/, ''), detail: row.detail, createdAt: row.created_at })),
    performance: {
      requestRate: null, errorRate: null, p50: null, p95: null, p99: null, slowRoutes: [],
      reason: 'Per-route request timings are not exposed by this Node runtime. Webhook timings below are measured from the runs table.',
      webhook: { count24h: runs24.length, successRate: runs24.length ? Math.round((okRuns / runs24.length) * 1000) / 10 : null, p50Ms: percentile(durations, 50), p95Ms: percentile(durations, 95), p99Ms: percentile(durations, 99), failed24h: failedRuns },
      realtimeConnections: null, realtimeReason: 'Live connection metrics are held in memory per worker process and are not aggregated.',
      cpuMemory: null, cpuReason: 'CPU and memory are not exposed on this plan.',
    },
    database: {
      reachable: dbReachable, latencyMs: dbLatencyMs,
      p50Ms: percentile(sampleDurations, 50), p95Ms: percentile(sampleDurations, 95),
      sampleCount: querySamples.length, failedQueries, slowQueries, slowThresholdMs: 10,
      ...dbInfo,
      rowCounts, rowsWrittenToday: budget.rowsWritten, dailyWriteLimit: budget.limit,
      topWriters: writers,
      growth,
      note: 'p50, p95, slow queries and failed queries are measured from the read queries of this dashboard load (slow means 10 ms or more). Engine values come from SQLite PRAGMAs. Historical query timings are not kept.',
    },
    storage: {
      available: cleanup.storage?.available ?? false, usedBytes: cleanup.storage?.usedBytes ?? null, limitBytes: cleanup.storage?.limitBytes ?? null,
      usedPercent: cleanup.storage?.percent ?? cleanup.storage?.usedPercent ?? null, files: cleanup.storage?.files ?? null, reason: cleanup.storage?.note || (cleanup.storage?.available ? '' : 'File storage size is not exposed on this plan.'),
      largestTables: rowCounts.slice().sort((a, b) => (b.rows || 0) - (a.rows || 0)).slice(0, 5),
      cleanup: { lastRun: cleanup.recentRuns?.[0] || null, nextRun: null, lastState: cleanup.lastState, killSwitchOn: cleanup.settings?.enabled !== false, budget: cleanup.cleanupBudget },
    },
    network: {
      healthAvailable: true, outsideIn, tlsExpiry: null, tlsReason: 'TLS certificate expiry is managed by the host and not exposed on this plan.',
      bandwidth: null, bandwidthReason: 'Bandwidth is not exposed on this plan.', rateLimitHits: null,
      blockedIps: [], topIps, statusCodes: { failedWebhook401_403_413_429: webhookFailed, failedWebhook24h: failedRuns },
    },
    security: {
      newAccounts24h: newAccounts, signinSuccess24h: signinSuccess, signinFailed24h: signinFailed, passwordResets24h: resetsCompleted,
      activeSessions, alertsPerChannel24h: alertCounts, failedWebhook24h: webhookFailed, retryQueueSize: null,
      retryReason: 'The retry queue is processed immediately and is not persisted.', destinations: alertView.destinations, lastAlertDelivery: alertView.lastDelivery,
      feedbackCount: feedback?.count ?? null, feedbackAvgRating: feedback?.avgRating != null ? Math.round(feedback.avgRating * 10) / 10 : null,
    },
    limits: { meters: freebuff.meters, mode: freebuff.mode, warning: freebuff.warning, lowUsage: freebuff.lowUsage, paused: freebuff.paused, maxPercent: freebuff.maxPercent, resetNote: 'Daily meters reset at 00:00 UTC; monthly meters reset at the start of each UTC month.' },
    alerts: alertView,
  };
}
