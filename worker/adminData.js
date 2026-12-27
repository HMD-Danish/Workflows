// Admin delete and list tools. Every admin list can be previewed and deleted, in
// small batches inside the daily write budget. The audit log is never touched.
import { one, many, run } from './db.js';
import { audit } from './access.js';
import { verifyPassword, requestIp } from './security.js';
import { budgetSnapshot } from './budget.js';
import { LOG_TYPES, LOG_PERIODS } from '../shared/log-cleanup-policy.js';
import { getLogSettings } from './logs.js';

const enc = new TextEncoder();
const BATCH_CAP = 200;
const WRITES_PER_ROW = 4;

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

function clampInt(value, min, max, fallback) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function likeValue(value) {
  return `%${String(value).toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
}

function cleanIds(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    const text = String(item ?? '').trim();
    if (text && text.length <= 100 && !out.includes(text)) out.push(text);
    if (out.length >= 200) break;
  }
  return out;
}

function timeValue(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  return number > 1e12 ? Math.floor(number) : Math.floor(number * 1000);
}

async function adminPasswordCheck(env, user, body) {
  const row = await one(env, 'SELECT * FROM users WHERE id = ?', user.id);
  if (!row || row.role !== 'admin' || row.disabled) throw fail(403, 'You do not have permission to do that.');
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!password || password.length > 200 || !(await verifyPassword(password, row.password_hash))) {
    throw fail(403, 'Your password is incorrect.');
  }
  return row;
}

export async function requireAdmin(env, user) {
  const row = await one(env, 'SELECT * FROM users WHERE id = ?', user.id);
  if (!row || row.role !== 'admin' || row.disabled) throw fail(403, 'You do not have permission to do that.');
  return row;
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

export async function listAdminData({ request, env, user, params }) {
  await requireAdmin(env, user);
  const url = new URL(request.url);
  const type = String(params?.type || '').toLowerCase();
  const limit = clampInt(url.searchParams.get('limit'), 1, 100, 100);
  if (type === 'alerts') {
    const clauses = [];
    const args = [];
    const channelId = url.searchParams.get('channelId') || '';
    if (channelId) { clauses.push('a.channel_id = ?'); args.push(channelId); }
    const from = timeValue(url.searchParams.get('from'));
    const to = timeValue(url.searchParams.get('to'));
    const olderThan = Number(url.searchParams.get('olderThanDays'));
    if (Number.isFinite(olderThan) && olderThan > 0) { clauses.push('a.created_at < ?'); args.push(Date.now() - olderThan * 86400000); }
    if (from) { clauses.push('a.created_at >= ?'); args.push(from); }
    if (to) { clauses.push('a.created_at <= ?'); args.push(to); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total = (await one(env, `SELECT COUNT(*) AS n FROM alerts a ${where}`, ...args))?.n ?? 0;
    const rows = await many(env, `
      SELECT a.id, a.title, a.workflow_name AS workflowName, a.status, a.created_at AS createdAt,
        c.name AS channelName, t.name AS teamName
      FROM alerts a
      LEFT JOIN channels c ON c.id = a.channel_id
      LEFT JOIN teams t ON t.id = c.team_id
      ${where} ORDER BY a.id DESC LIMIT ?
    `, ...args, limit);
    return { type, items: rows.map((row) => ({ id: String(row.id), label: row.title, meta: `${row.teamName || ''} / #${row.channelName || ''} · ${row.workflowName || ''}`, status: row.status, createdAt: row.createdAt })), total };
  }
  if (type === 'channels') {
    const total = (await one(env, 'SELECT COUNT(*) AS n FROM channels'))?.n ?? 0;
    const rows = await many(env, `
      SELECT c.id, c.name, c.visibility, c.created_at AS createdAt, t.name AS teamName,
        (SELECT COUNT(*) FROM workflows w WHERE w.channel_id = c.id) AS workflowCount,
        (SELECT COUNT(*) FROM alerts a WHERE a.channel_id = c.id) AS alertCount
      FROM channels c LEFT JOIN teams t ON t.id = c.team_id ORDER BY c.created_at DESC LIMIT ?
    `, limit);
    return { type, items: rows.map((row) => ({ id: row.id, label: row.name, meta: `${row.teamName || 'Unknown team'} · ${row.visibility} · ${row.workflowCount} workflow(s) · ${row.alertCount} alert(s)`, createdAt: row.createdAt })), total };
  }
  if (type === 'teams') {
    const total = (await one(env, 'SELECT COUNT(*) AS n FROM teams'))?.n ?? 0;
    const rows = await many(env, `
      SELECT t.id, t.name, t.privacy, t.created_at AS createdAt,
        (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS memberCount,
        (SELECT COUNT(*) FROM channels c WHERE c.team_id = t.id) AS channelCount
      FROM teams t ORDER BY t.created_at DESC LIMIT ?
    `, limit);
    return { type, items: rows.map((row) => ({ id: row.id, label: row.name, meta: `${row.privacy} · ${row.memberCount} member(s) · ${row.channelCount} channel(s)`, createdAt: row.createdAt })), total };
  }
  if (type === 'reset-links') {
    const total = (await one(env, 'SELECT COUNT(*) AS n FROM password_reset_tokens'))?.n ?? 0;
    const rows = await many(env, `
      SELECT p.id, p.created_at AS createdAt, p.expires_at AS expiresAt, p.used_at AS usedAt, p.requested_ip AS ip,
        u.email, u.name
      FROM password_reset_tokens p LEFT JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT ?
    `, limit);
    return { type, items: rows.map((row) => ({ id: row.id, label: row.email || 'Deleted user', meta: `${row.usedAt ? 'used' : row.expiresAt < Date.now() ? 'expired' : 'active'} · expires ${new Date(row.expiresAt).toISOString()}`, createdAt: row.createdAt })), total };
  }
  if (type === 'sessions') {
    const total = (await one(env, 'SELECT COUNT(*) AS n FROM sessions'))?.n ?? 0;
    const rows = await many(env, `
      SELECT substr(s.token_hash, 1, 16) AS id, s.created_at AS createdAt, s.last_seen_at AS lastSeenAt,
        s.expires_at AS expiresAt, s.ip, s.city, s.user_agent AS userAgent, s.role, u.email, u.name
      FROM sessions s LEFT JOIN users u ON u.id = s.user_id ORDER BY s.created_at DESC LIMIT ?
    `, limit);
    return { type, items: rows.map((row) => ({ id: row.id, label: row.email || 'Deleted user', meta: `${String(row.userAgent || '').slice(0, 80) || 'Unknown device'}${row.city ? ` · ${row.city}` : ''}${row.ip ? ` · ${row.ip}` : ''}`, createdAt: row.createdAt, lastActive: row.lastSeenAt || row.createdAt, expiresAt: row.expiresAt })), total };
  }
  if (type === 'test-data') {
    const users = await many(env, "SELECT id, name, email, created_at AS createdAt FROM users WHERE lower(email) LIKE 'zz-test%' OR lower(name) LIKE 'zz-test%' ORDER BY created_at DESC LIMIT 50");
    const teams = await many(env, "SELECT id, name, created_at AS createdAt FROM teams WHERE lower(name) LIKE 'zz-test%' ORDER BY created_at DESC LIMIT 50");
    const channels = await many(env, "SELECT id, name, created_at AS createdAt FROM channels WHERE lower(name) LIKE 'zz-test%' ORDER BY created_at DESC LIMIT 50");
    const workflows = await many(env, "SELECT id, name, created_at AS createdAt FROM workflows WHERE lower(name) LIKE 'zz-test%' ORDER BY created_at DESC LIMIT 50");
    const alerts = await many(env, "SELECT id, title, created_at AS createdAt FROM alerts WHERE lower(workflow_name) LIKE 'zz-test%' OR lower(title) LIKE 'zz-test%' ORDER BY id DESC LIMIT 50");
    const feedback = await many(env, "SELECT id, email, created_at AS createdAt FROM feedback WHERE lower(email) LIKE 'zz-test%' ORDER BY created_at DESC LIMIT 50");
    const items = [
      ...users.map((row) => ({ id: `user:${row.id}`, kind: 'User', label: row.name, meta: row.email, createdAt: row.createdAt })),
      ...teams.map((row) => ({ id: `team:${row.id}`, kind: 'Team', label: row.name, meta: 'team', createdAt: row.createdAt })),
      ...channels.map((row) => ({ id: `channel:${row.id}`, kind: 'Channel', label: row.name, meta: 'channel', createdAt: row.createdAt })),
      ...workflows.map((row) => ({ id: `workflow:${row.id}`, kind: 'Workflow', label: row.name, meta: 'workflow', createdAt: row.createdAt })),
      ...alerts.map((row) => ({ id: `alert:${row.id}`, kind: 'Alert', label: row.title, meta: 'alert', createdAt: row.createdAt })),
      ...feedback.map((row) => ({ id: `feedback:${row.id}`, kind: 'Feedback', label: row.email, meta: 'feedback', createdAt: row.createdAt })),
    ];
    return { type, items, total: items.length };
  }
  throw fail(404, 'Unknown admin list.');
}

// ---------------------------------------------------------------------------
// Selection and counting
// ---------------------------------------------------------------------------

function selectionFrom(body) {
  const ids = cleanIds(body?.ids);
  const filters = body?.filters && typeof body.filters === 'object' ? body.filters : {};
  return { ids, filters };
}

function logRange(body, settings) {
  const custom = body?.from || body?.to;
  const types = Array.isArray(body?.types) && body.types.length
    ? LOG_TYPES.filter((type) => body.types.includes(type.key))
    : LOG_TYPES;
  if (!types.length) throw fail(400, 'Choose at least one log type.');
  if (custom) {
    const from = timeValue(body.from);
    const to = timeValue(body.to);
    if (!from || !to) throw fail(400, 'Choose a start and end date for the custom range.');
    if (to <= from) throw fail(400, 'The end date must be after the start date.');
    if (to - from > 366 * 86400000) throw fail(400, 'Choose a range of one year or less.');
    return { mode: 'range', from, to, types, label: `between ${new Date(from).toISOString().slice(0, 10)} and ${new Date(to).toISOString().slice(0, 10)}` };
  }
  const periodDays = body?.periodDays == null || body?.periodDays === '' ? settings.periodDays : Number(body.periodDays);
  if (!LOG_PERIODS.includes(periodDays)) throw fail(400, 'Choose 30, 60 or 90 days, or a custom date range.');
  return { mode: 'period', periodDays, cutoff: Date.now() - periodDays * 86400000, types, label: `older than ${periodDays} days` };
}

async function countLogRange(env, range) {
  let total = 0;
  const rows = [];
  for (const type of range.types) {
    let count = 0;
    for (const spec of type.tables) {
      try {
        const sql = range.mode === 'period'
          ? `SELECT COUNT(*) AS n FROM ${spec.table} WHERE ${spec.date} < ? AND (${spec.where})`
          : `SELECT COUNT(*) AS n FROM ${spec.table} WHERE ${spec.date} >= ? AND ${spec.date} <= ? AND (${spec.where})`;
        const result = range.mode === 'period'
          ? await one(env, sql, range.cutoff)
          : await one(env, sql, range.from, range.to);
        count += Number(result?.n) || 0;
      } catch { /* table not present */ }
    }
    total += count;
    rows.push({ key: type.key, label: type.label, count });
  }
  return { total, rows };
}

async function alertFilter(env, filters, ids) {
  const clauses = [];
  const args = [];
  if (ids.length) {
    clauses.push(`id IN (${ids.map(() => '?').join(',')})`);
    args.push(...ids.map((id) => Number.parseInt(id, 10) || -1));
  } else {
    if (filters.channelId) { clauses.push('channel_id = ?'); args.push(String(filters.channelId)); }
    const olderThan = Number(filters.olderThanDays);
    if (Number.isFinite(olderThan) && olderThan > 0) { clauses.push('created_at < ?'); args.push(Date.now() - olderThan * 86400000); }
    const from = timeValue(filters.from);
    const to = timeValue(filters.to);
    if (from) { clauses.push('created_at >= ?'); args.push(from); }
    if (to) { clauses.push('created_at <= ?'); args.push(to); }
  }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', args };
}

async function feedbackFilter(env, filters, ids) {
  const clauses = [];
  const args = [];
  if (ids.length) {
    clauses.push(`id IN (${ids.map(() => '?').join(',')})`);
    args.push(...ids);
  } else {
    const olderThan = Number(filters.olderThanDays);
    if (Number.isFinite(olderThan) && olderThan > 0) { clauses.push('created_at < ?'); args.push(Date.now() - olderThan * 86400000); }
    const from = timeValue(filters.from);
    const to = timeValue(filters.to);
    if (from) { clauses.push('created_at >= ?'); args.push(from); }
    if (to) { clauses.push('created_at <= ?'); args.push(to); }
    const rating = Number(filters.rating);
    if (Number.isInteger(rating) && rating >= 1 && rating <= 5) { clauses.push('rating = ?'); args.push(rating); }
    const q = String(filters.q || '').trim();
    if (q) { clauses.push("(lower(email) LIKE ? ESCAPE '\\' OR lower(comment) LIKE ? ESCAPE '\\')"); args.push(likeValue(q), likeValue(q)); }
  }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', args };
}

async function nameLookup(env, type, ids) {
  if (!ids.length) return [];
  const table = type === 'workflows' ? 'workflows' : type === 'channels' ? 'channels' : type === 'teams' ? 'teams' : 'users';
  const marks = ids.map(() => '?').join(',');
  const rows = table === 'users'
    ? await many(env, `SELECT id, email AS name, role, disabled FROM users WHERE id IN (${marks})`, ...ids)
    : await many(env, `SELECT id, name FROM ${table} WHERE id IN (${marks})`, ...ids);
  if (rows.length !== ids.length) throw fail(404, 'One or more selected items no longer exist.');
  return rows;
}

async function buildPlan(env, body) {
  const type = String(body?.type || '').toLowerCase();
  const { ids, filters } = selectionFrom(body);
  if (type === 'audit' || type === 'audits') throw fail(400, 'The admin audit log can never be deleted or edited.');
  if (type === 'logs') {
    const settings = await getLogSettings(env);
    const range = logRange(body || {}, settings);
    const counted = await countLogRange(env, range);
    return {
      type, total: counted.total, rows: counted.rows, range,
      note: `Log rows ${range.label}. Selected types: ${range.types.map((item) => item.label).join(', ')}. Users, teams, channels, workflows, alerts, feedback, the admin audit log and settings are never touched.`,
      requireName: false,
    };
  }
  if (type === 'feedback') {
    const { where, args } = await feedbackFilter(env, filters, ids);
    const total = (await one(env, `SELECT COUNT(*) AS n FROM feedback ${where}`, ...args))?.n ?? 0;
    return { type, total, rows: [{ label: 'Feedback rows', count: total }], where, args, requireName: false, note: 'Feedback rows are deleted permanently. Use Export first (CSV) before deleting if you need a copy.' };
  }
  if (type === 'alerts') {
    const { where, args } = await alertFilter(env, filters, ids);
    const total = (await one(env, `SELECT COUNT(*) AS n FROM alerts ${where}`, ...args))?.n ?? 0;
    return { type, total, rows: [{ label: 'Alerts (with card submissions)', count: total }], where, args, requireName: false, note: 'Alerts are deleted permanently together with their card submissions. Run history stays.' };
  }
  if (['workflows', 'channels', 'teams', 'users'].includes(type)) {
    const rows = await nameLookup(env, type, ids);
    const total = rows.length;
    return {
      type, total, rows: rows.map((row) => ({ label: row.name, count: 1 })), items: rows, requireName: true,
      note: type === 'users'
        ? 'Users need your password and the typed email address (or DELETE N for several). The last admin, your own account and sole owners of shared teams are blocked. Feedback is anonymised.'
        : `Deleting ${type} needs your password and the typed name. Deletion is permanent.`,
    };
  }
  if (type === 'reset-links') {
    const where = ids.length ? `WHERE id IN (${ids.map(() => '?').join(',')})` : '';
    const total = ids.length
      ? (await one(env, `SELECT COUNT(*) AS n FROM password_reset_tokens ${where}`, ...ids))?.n ?? 0
      : 0;
    return { type, total, rows: [{ label: 'Password reset links', count: total }], where, args: ids, requireName: false, note: 'Reset links stop working immediately. Users can request a new link.' };
  }
  if (type === 'sessions') {
    const valid = ids.filter((id) => /^[a-f0-9]{16}$/i.test(id));
    const total = valid.length
      ? (await one(env, `SELECT COUNT(*) AS n FROM sessions WHERE substr(token_hash, 1, 16) IN (${valid.map(() => '?').join(',')})`, ...valid))?.n ?? 0
      : 0;
    return { type, total, rows: [{ label: 'Active sessions', count: total }], valid, requireName: false, note: 'Signed-out devices must sign in again.' };
  }
  if (type === 'test-data') {
    const users = await many(env, "SELECT id FROM users WHERE lower(email) LIKE 'zz-test%' OR lower(name) LIKE 'zz-test%'");
    const teams = await many(env, "SELECT id FROM teams WHERE lower(name) LIKE 'zz-test%'");
    const channels = await many(env, "SELECT id FROM channels WHERE lower(name) LIKE 'zz-test%'");
    const workflows = await many(env, "SELECT id FROM workflows WHERE lower(name) LIKE 'zz-test%'");
    const alerts = await many(env, "SELECT id FROM alerts WHERE lower(workflow_name) LIKE 'zz-test%' OR lower(title) LIKE 'zz-test%'");
    const feedback = await many(env, "SELECT id FROM feedback WHERE lower(email) LIKE 'zz-test%'");
    const total = users.length + teams.length + channels.length + workflows.length + alerts.length + feedback.length;
    return {
      type, total, requireName: false, special: 'DELETE TEST DATA',
      rows: [
        { label: 'ZZ-TEST users', count: users.length }, { label: 'ZZ-TEST teams', count: teams.length },
        { label: 'ZZ-TEST channels', count: channels.length }, { label: 'ZZ-TEST workflows', count: workflows.length },
        { label: 'ZZ-TEST alerts', count: alerts.length }, { label: 'ZZ-TEST feedback', count: feedback.length },
      ],
      ids: { users: users.map((r) => r.id), teams: teams.map((r) => r.id), channels: channels.map((r) => r.id), workflows: workflows.map((r) => r.id), alerts: alerts.map((r) => r.id), feedback: feedback.map((r) => r.id) },
      note: 'Only rows labelled ZZ-TEST are deleted. Real user data is never touched.',
    };
  }
  throw fail(400, 'Choose what to delete.');
}

export async function previewAdminDelete({ request, env, user, body }) {
  await requireAdmin(env, user);
  const plan = await buildPlan(env, body || {});
  return {
    type: plan.type, total: plan.total, rows: plan.rows, note: plan.note,
    requireName: plan.requireName, special: plan.special || null,
    needsPassword: true,
    permanent: true,
    undoNote: 'Deletion is permanent. No 7-day undo is offered because a soft-delete copy would add extra database writes.',
  };
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

async function budgetRoom(env) {
  const snapshot = await budgetSnapshot(env);
  const remaining = Math.max(0, snapshot.limit - snapshot.rowsWritten - 30);
  return { snapshot, remaining, maxRows: Math.min(BATCH_CAP, Math.floor(remaining / WRITES_PER_ROW)) };
}

async function deleteLogRange(env, range, maxRows) {
  let deleted = 0;
  const byType = [];
  for (const type of range.types) {
    let typeDeleted = 0;
    for (const spec of type.tables) {
      while (deleted < maxRows) {
        let rows;
        try {
          rows = range.mode === 'period'
            ? await many(env, `SELECT ${spec.pk} AS pk FROM ${spec.table} WHERE ${spec.date} < ? AND (${spec.where}) LIMIT ?`, range.cutoff, 50)
            : await many(env, `SELECT ${spec.pk} AS pk FROM ${spec.table} WHERE ${spec.date} >= ? AND ${spec.date} <= ? AND (${spec.where}) LIMIT ?`, range.from, range.to, 50);
        } catch { break; }
        if (!rows.length) break;
        for (const row of rows) {
          if (deleted >= maxRows) break;
          try {
            const result = await run(env, `DELETE FROM ${spec.table} WHERE ${spec.pk} = ?`, row.pk);
            deleted += Number(result?.meta?.changes || 0);
            typeDeleted += Number(result?.meta?.changes || 0);
          } catch { /* skip */ }
        }
      }
    }
    byType.push({ key: type.key, label: type.label, deleted: typeDeleted });
  }
  return { deleted, byType };
}

async function deleteUsersByIds(env, admin, ids) {
  const results = { deleted: 0, teamsDeleted: 0, feedbackAnonymised: 0 };
  const users = await nameLookup(env, 'users', ids);
  // Validate all protections before deleting anything.
  const adminCountRow = await one(env, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0");
  const enabledAdmins = Number(adminCountRow?.n) || 0;
  let adminsRemoved = 0;
  for (const target of users) {
    if (target.id === admin.id) throw fail(400, 'You cannot delete your own account.');
    if (target.role === 'admin' && !target.disabled) {
      if (enabledAdmins - adminsRemoved <= 1) throw fail(400, 'You cannot delete the last remaining admin.');
      adminsRemoved += 1;
    }
    const owned = await one(env, `
      SELECT t.name FROM teams t JOIN team_members tm ON tm.team_id = t.id
      WHERE tm.user_id = ? AND tm.role = 'Owner' AND (SELECT COUNT(*) FROM team_members m2 WHERE m2.team_id = t.id) > 1 LIMIT 1
    `, target.id);
    if (owned) throw fail(409, `Transfer ownership first. This user is the only Owner of ${owned.name}, which still has other members.`);
  }
  for (const target of users) {
    const full = await one(env, 'SELECT * FROM users WHERE id = ?', target.id);
    const soloTeams = await many(env, `
      SELECT t.id FROM teams t JOIN team_members tm ON tm.team_id = t.id
      WHERE tm.user_id = ? AND (SELECT COUNT(*) FROM team_members m2 WHERE m2.team_id = t.id) = 1
    `, full.id);
    const feedbackCount = (await one(env, 'SELECT COUNT(*) AS n FROM feedback WHERE lower(email) = lower(?)', full.email))?.n ?? 0;
    const statements = [
      ...soloTeams.map((team) => env.DB.prepare('DELETE FROM teams WHERE id = ?').bind(team.id)),
      env.DB.prepare('UPDATE feedback SET email = ? WHERE lower(email) = lower(?)').bind('deleted-user@deleted.invalid', full.email),
      env.DB.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').bind(full.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(full.id),
      env.DB.prepare('DELETE FROM oauth_identities WHERE user_id = ?').bind(full.id),
      env.DB.prepare('DELETE FROM passkeys WHERE user_id = ?').bind(full.id),
      env.DB.prepare('DELETE FROM notices WHERE user_id = ?').bind(full.id),
      env.DB.prepare('DELETE FROM known_devices WHERE user_id = ?').bind(full.id),
      env.DB.prepare('DELETE FROM channel_prefs WHERE user_id = ?').bind(full.id),
      env.DB.prepare('DELETE FROM channel_members WHERE user_id = ?').bind(full.id),
      env.DB.prepare('DELETE FROM team_members WHERE user_id = ?').bind(full.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(full.id),
    ];
    await env.DB.batch(statements);
    results.deleted += 1;
    results.teamsDeleted += soloTeams.length;
    results.feedbackAnonymised += feedbackCount;
  }
  return results;
}

export async function runAdminDelete({ request, env, user, body }) {
  const admin = await requireAdmin(env, user);
  const type = String(body?.type || '').toLowerCase();
  const plan = await buildPlan(env, body || {});
  if (plan.type !== 'logs') await adminPasswordCheck(env, user, body);
  if (plan.type === 'logs') await adminPasswordCheck(env, user, body);
  if (plan.requireName) {
    if (plan.total === 0) throw fail(400, 'Nothing is selected.');
    if (plan.total === 1) {
      const wanted = String(plan.items[0].name || '');
      if (String(body?.confirmName || '').trim().toLowerCase() !== wanted.toLowerCase()) {
        throw fail(400, `Type "${wanted}" exactly to confirm deletion.`);
      }
    } else if (String(body?.confirmText || '').trim().toUpperCase() !== `DELETE ${plan.total}`) {
      throw fail(400, `Type "DELETE ${plan.total}" to confirm deleting ${plan.total} items.`);
    }
  }
  if (plan.type === 'test-data') {
    if (String(body?.confirmText || '').trim().toUpperCase() !== 'DELETE TEST DATA') {
      throw fail(400, 'Type "DELETE TEST DATA" to confirm.');
    }
  }
  if (plan.total === 0) return { ok: true, deleted: 0, remaining: 0, rows: plan.rows, message: 'Nothing matched. No rows were deleted.' };
  const room = await budgetRoom(env);
  if (room.maxRows <= 0) throw fail(409, 'The daily write budget is nearly full. Try again after 00:00 UTC.');
  const now = Date.now();
  const ip = requestIp(request);
  let deleted = 0;
  let remaining = 0;
  let detail = '';
  const extra = {};

  if (plan.type === 'logs') {
    const outcome = await deleteLogRange(env, plan.range, room.maxRows);
    deleted = outcome.deleted;
    remaining = Math.max(0, plan.total - deleted);
    detail = `Deleted ${deleted} log row(s) ${plan.range.label} (${outcome.byType.filter((row) => row.deleted > 0).map((row) => `${row.label}: ${row.deleted}`).join(', ') || 'none'})${remaining ? `; ${remaining} left for the next run` : ''}`;
    await run(env, 'DELETE FROM webauthn_challenges WHERE expires_at < ?', now).catch(() => {});
  } else if (plan.type === 'feedback') {
    const batch = await many(env, `SELECT id FROM feedback ${plan.where} ORDER BY created_at ASC LIMIT ?`, ...plan.args, room.maxRows);
    for (const row of batch) {
      const result = await run(env, 'DELETE FROM feedback WHERE id = ?', row.id);
      deleted += Number(result?.meta?.changes || 0);
    }
    remaining = Math.max(0, plan.total - deleted);
    detail = `Deleted ${deleted} feedback row(s)${remaining ? `; ${remaining} left for the next run` : ''}`;
  } else if (plan.type === 'alerts') {
    const batch = await many(env, `SELECT id FROM alerts ${plan.where} ORDER BY id ASC LIMIT ?`, ...plan.args, room.maxRows);
    for (const row of batch) {
      await run(env, 'DELETE FROM card_submissions WHERE alert_id = ?', row.id);
      await run(env, 'DELETE FROM alert_reactions WHERE alert_id = ?', row.id);
      await run(env, 'DELETE FROM alert_replies WHERE alert_id = ?', row.id);
      const result = await run(env, 'DELETE FROM alerts WHERE id = ?', row.id);
      deleted += Number(result?.meta?.changes || 0);
    }
    remaining = Math.max(0, plan.total - deleted);
    detail = `Deleted ${deleted} alert(s)${remaining ? `; ${remaining} left for the next run` : ''}`;
  } else if (plan.type === 'workflows') {
    if (plan.total > room.maxRows) throw fail(409, 'Too many workflows for the remaining daily write budget. Try again after 00:00 UTC.');
    for (const item of plan.items) {
      await run(env, 'DELETE FROM workflows WHERE id = ?', item.id);
      deleted += 1;
    }
    detail = `Deleted ${deleted} workflow(s): ${plan.items.map((item) => item.name).join(', ').slice(0, 400)}`;
  } else if (plan.type === 'channels') {
    if (plan.total > room.maxRows) throw fail(409, 'Too many channels for the remaining daily write budget. Try again after 00:00 UTC.');
    for (const item of plan.items) {
      await run(env, 'DELETE FROM channels WHERE id = ?', item.id);
      deleted += 1;
    }
    detail = `Deleted ${deleted} channel(s): ${plan.items.map((item) => item.name).join(', ').slice(0, 400)}`;
  } else if (plan.type === 'teams') {
    if (plan.total > room.maxRows) throw fail(409, 'Too many teams for the remaining daily write budget. Try again after 00:00 UTC.');
    for (const item of plan.items) {
      await run(env, 'DELETE FROM teams WHERE id = ?', item.id);
      deleted += 1;
    }
    detail = `Deleted ${deleted} team(s): ${plan.items.map((item) => item.name).join(', ').slice(0, 400)}`;
  } else if (plan.type === 'users') {
    if (plan.total > room.maxRows) throw fail(409, 'Too many users for the remaining daily write budget. Try again after 00:00 UTC.');
    const outcome = await deleteUsersByIds(env, admin, plan.items.map((item) => item.id));
    deleted = outcome.deleted;
    Object.assign(extra, outcome);
    detail = `Deleted ${deleted} user(s); removed ${outcome.teamsDeleted} solo team(s); anonymised ${outcome.feedbackAnonymised} feedback email(s)`;
  } else if (plan.type === 'reset-links') {
    for (const id of plan.ids || []) {
      const result = await run(env, 'DELETE FROM password_reset_tokens WHERE id = ?', id);
      deleted += Number(result?.meta?.changes || 0);
    }
    remaining = Math.max(0, plan.total - deleted);
    detail = `Deleted ${deleted} password reset link(s)`;
  } else if (plan.type === 'sessions') {
    for (const sid of plan.valid || []) {
      const result = await run(env, 'DELETE FROM sessions WHERE substr(token_hash, 1, 16) = ?', sid);
      deleted += Number(result?.meta?.changes || 0);
    }
    detail = `Deleted ${deleted} session(s)`;
  } else if (plan.type === 'test-data') {
    const ids = plan.ids;
    await run(env, "DELETE FROM alert_reactions WHERE alert_id IN (SELECT id FROM alerts WHERE lower(workflow_name) LIKE 'zz-test%' OR lower(title) LIKE 'zz-test%')");
    await run(env, "DELETE FROM alert_replies WHERE alert_id IN (SELECT id FROM alerts WHERE lower(workflow_name) LIKE 'zz-test%' OR lower(title) LIKE 'zz-test%')");
    await run(env, "DELETE FROM alerts WHERE lower(workflow_name) LIKE 'zz-test%' OR lower(title) LIKE 'zz-test%'");
    await run(env, "DELETE FROM workflows WHERE lower(name) LIKE 'zz-test%'");
    await run(env, "DELETE FROM channels WHERE lower(name) LIKE 'zz-test%'");
    await run(env, "DELETE FROM teams WHERE lower(name) LIKE 'zz-test%'");
    await run(env, "DELETE FROM feedback WHERE lower(email) LIKE 'zz-test%'");
    const testUsers = await many(env, "SELECT u.id, u.email, u.name FROM users u WHERE (lower(u.email) LIKE 'zz-test%' OR lower(u.name) LIKE 'zz-test%')");
    for (const target of testUsers) {
      if (target.id === admin.id) continue;
      await run(env, 'UPDATE feedback SET email = ? WHERE lower(email) = lower(?)', 'deleted-user@deleted.invalid', target.email);
      await run(env, 'DELETE FROM password_reset_tokens WHERE user_id = ?', target.id);
      await run(env, 'DELETE FROM sessions WHERE user_id = ?', target.id);
      await run(env, 'DELETE FROM team_members WHERE user_id = ?', target.id);
      await run(env, 'DELETE FROM users WHERE id = ?', target.id);
      deleted += 1;
    }
    deleted = plan.total;
    detail = `Deleted ZZ-TEST data: ${plan.rows.map((row) => `${row.label}: ${row.count}`).join(', ')}`;
  }

  await audit(env, null, admin, 'admin.delete', type, plan.ids?.slice(0, 3).join(',') || plan.type || 'delete', detail, ip);
  return {
    ok: true, type, deleted, remaining, rows: plan.rows, detail, ...extra,
    message: remaining > 0
      ? `Deleted ${deleted} row(s). ${remaining} row(s) are left and can be removed with the next batch.`
      : `Deleted ${deleted} row(s). Action recorded in the audit log.`,
  };
}
