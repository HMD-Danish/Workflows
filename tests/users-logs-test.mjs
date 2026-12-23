#!/usr/bin/env node
/**
 * Local integration checks for:
 *   - Admin > Users: Delete user (safety rules, confirmation, anonymisation, audit, security alert)
 *   - Admin > System > Data and logs: Delete logs (30/60/90 preview, allow-list only, kill switch,
 *     weekly toggle, write-budget stop, audit, rate limit)
 *
 * Usage: node tests/users-logs-test.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const dataDir = path.join(root, '.tmp', `users-logs-${RUN_ID}`);
fs.mkdirSync(dataDir, { recursive: true });
const results = [];
let failed = 0;
const DAY = 86400000;
const now = Date.now();

function check(name, expected, actual, pass) {
  results.push({ name, pass: Boolean(pass) });
  if (!pass) failed += 1;
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}\n       expected: ${expected}\n       actual:   ${String(actual).slice(0, 240)}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(base, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return true;
    } catch { /* not ready */ }
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return false;
}

function startServer(port, extraEnv = {}) {
  const base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATA_DIR: dataDir,
      NODE_ENV: 'development',
      TRUST_PROXY: '0',
      PUBLIC_URL: base,
      FEEDBACK_RETRY_MS: '600000',
      WRITE_DAILY_LIMIT: '20000',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', () => {});
  proc.stderr.on('data', () => {});
  return { proc, base };
}

async function stopServer(server) {
  if (!server?.proc || server.proc.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => { try { server.proc.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 3000);
    server.proc.once('exit', () => { clearTimeout(timer); resolve(); });
    try { server.proc.kill('SIGTERM'); } catch { clearTimeout(timer); resolve(); }
  });
}

function cookieClient(base) {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async req(urlPath, { method = 'GET', body, headers = {} } = {}) {
      const h = { ...headers };
      if (body !== undefined) h['Content-Type'] = 'application/json';
      if (method !== 'GET' && method !== 'HEAD') h['X-Requested-With'] = 'FlowTeams';
      if (cookie) h.Cookie = cookie;
      const res = await fetch(`${base}${urlPath}`, {
        method,
        headers: h,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: 'manual',
      });
      const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      for (const sc of setCookies) {
        if (!sc.startsWith('ft_session=')) continue;
        const pair = sc.split(';')[0];
        cookie = pair === 'ft_session=' ? '' : pair;
      }
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: res.status, json, text };
    },
    get(p) { return this.req(p); },
    post(p, body = {}) { return this.req(p, { method: 'POST', body }); },
    patch(p, body = {}) { return this.req(p, { method: 'PATCH', body }); },
    del(p, body = {}) { return this.req(p, { method: 'DELETE', body }); },
  };
}

function promote(dataDirPath, email) {
  const out = spawnSync(process.execPath, ['scripts/promote-admin.mjs', '--email', email, '--data-dir', dataDirPath], { cwd: root, encoding: 'utf8' });
  return out.status === 0;
}

function openDb() {
  const db = new Database(path.join(dataDir, 'flowteams.db'));
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  return db;
}

const ADMIN_PASSWORD = 'FlowTeams-Admin-9!';
const USER_PASSWORD = 'FlowTeams-User-9!';
let dbFile = path.join(dataDir, 'flowteams.db');

async function main() {
  const port = await freePort();
  let server = startServer(port);
  const base = server.base;
  if (!(await waitForHealth(base))) throw new Error('Server did not start');
  const admin = cookieClient(base);
  const adminB = cookieClient(base);
  const target = cookieClient(base);
  const owner = cookieClient(base);
  const anon = cookieClient(base);

  // ------------------------------------------------------------ accounts
  const signup = async (client, name, email, password = USER_PASSWORD) => {
    const r = await client.post('/api/auth/signup', { name, email, password });
    if (r.status !== 201) throw new Error(`signup ${email} failed ${r.status} ${r.text}`);
    return r.json.user;
  };
  const adminEmail = `admin-${RUN_ID}@example.com`;
  const adminBEmail = `adminb-${RUN_ID}@example.com`;
  const targetEmail = `target-${RUN_ID}@example.com`;
  const ownerEmail = `owner-${RUN_ID}@example.com`;
  const adminA = await signup(admin, 'Admin One', adminEmail, ADMIN_PASSWORD);
  const targetUser = await signup(target, 'Target User', targetEmail);
  const ownerUser = await signup(owner, 'Owner Shared', ownerEmail);
  const adminBUser = await signup(adminB, 'Admin Two', adminBEmail, ADMIN_PASSWORD);

  check('Promote admin A', 'promote script exits 0', 'exit 0', promote(dataDir, adminEmail));
  // Promotion ends sessions, so sign in again.
  {
    const r = await admin.post('/api/auth/login', { email: adminEmail, password: ADMIN_PASSWORD });
    check('Admin A signs in after promotion', 'HTTP 200 + admin role', `HTTP ${r.status} role=${r.json?.user?.role}`, r.status === 200 && r.json?.user?.role === 'admin');
  }

  // Security-alerts channel + active workflow so notifySecurityAlert can post.
  let workflowId = '';
  {
    const team = await admin.post('/api/teams', { name: `Sec ${RUN_ID}` });
    const teamId = team.json?.team?.id;
    const channel = await admin.post('/api/channels', { teamId, name: 'security-alerts', visibility: 'public' });
    const channelId = channel.json?.channel?.id;
    const wf = await admin.post('/api/workflows', { teamId, channelId });
    workflowId = wf.json?.workflow?.id || '';
    check('Security-alerts workflow is active', 'HTTP 201 + workflow id', `HTTP ${wf.status} id=${workflowId}`, wf.status === 201 && Boolean(workflowId));
  }

  // Seed shared team: ownerUser (Owner) + targetUser (Member), plus a channel and target's membership/prefs.
  const sharedTeamId = `team_shared_${RUN_ID}`;
  const sharedChannelId = `chan_shared_${RUN_ID}`;
  const soloTeamId = `team_solo_${RUN_ID}`;
  {
    const db = openDb();
    const stamp = now - 5 * DAY;
    db.prepare('INSERT INTO teams (id, name, created_by, created_at) VALUES (?, ?, ?, ?)').run(sharedTeamId, `Shared ${RUN_ID}`, ownerUser.id, stamp);
    db.prepare('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(sharedTeamId, ownerUser.id, 'Owner', stamp);
    db.prepare('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(sharedTeamId, targetUser.id, 'Member', stamp);
    db.prepare('INSERT INTO channels (id, team_id, name, visibility, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(sharedChannelId, sharedTeamId, `alerts-${RUN_ID}`, 'public', ownerUser.id, stamp, stamp);
    db.prepare('INSERT INTO channel_members (channel_id, user_id, added_at) VALUES (?, ?, ?)').run(sharedChannelId, targetUser.id, stamp);
    db.prepare('INSERT INTO channel_prefs (user_id, channel_id, muted, hidden, updated_at) VALUES (?, ?, 1, 0, ?)').run(targetUser.id, sharedChannelId, stamp);
    // Target is the only member of this team; it must be deleted with the user.
    db.prepare('INSERT INTO teams (id, name, created_by, created_at) VALUES (?, ?, ?, ?)').run(soloTeamId, `Solo ${RUN_ID}`, targetUser.id, stamp);
    db.prepare('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(soloTeamId, targetUser.id, 'Owner', stamp);
    // Feedback and a reset token for the target.
    db.prepare('INSERT INTO feedback (id, rating, email, comment, created_at) VALUES (?, 5, ?, ?, ?)').run(`fb_${RUN_ID}`, targetEmail, 'Keep this feedback', stamp);
    db.prepare('INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at, requested_ip) VALUES (?, ?, ?, ?, ?, ?)').run(`prt_${RUN_ID}`, targetUser.id, `hash_${RUN_ID}`, now + DAY, stamp, '127.0.0.1');
    db.close();
  }

  // ------------------------------------------------------------ delete user blocked cases
  {
    const r = await target.del(`/api/admin/users/${ownerUser.id}`, { confirmEmail: ownerEmail, password: USER_PASSWORD });
    check('Non-admin gets 403 on delete user', 'HTTP 403 generic', `HTTP ${r.status} ${r.json?.error}`, r.status === 403 && /permission/i.test(r.json?.error || ''));
  }
  {
    // Only admin A exists: deleting self is blocked as last remaining admin.
    const r = await admin.del(`/api/admin/users/${adminA.id}`, { confirmEmail: adminEmail, password: ADMIN_PASSWORD });
    check('Delete last remaining admin is blocked', 'HTTP 400 + last remaining admin', `HTTP ${r.status} ${r.json?.error}`, r.status === 400 && /last remaining admin/i.test(r.json?.error || ''));
  }
  check('Promote admin B', 'promote script exits 0', 'exit 0', promote(dataDir, adminBEmail));
  {
    const r = await adminB.post('/api/auth/login', { email: adminBEmail, password: ADMIN_PASSWORD });
    check('Admin B signs in', 'HTTP 200 + admin role', `HTTP ${r.status} role=${r.json?.user?.role}`, r.status === 200 && r.json?.user?.role === 'admin');
  }
  {
    // With two admins, deleting self is blocked by the self rule.
    const r = await admin.del(`/api/admin/users/${adminA.id}`, { confirmEmail: adminEmail, password: ADMIN_PASSWORD });
    check('Admin cannot delete themselves', 'HTTP 400 + own account', `HTTP ${r.status} ${r.json?.error}`, r.status === 400 && /your own account/i.test(r.json?.error || ''));
  }
  {
    const r = await admin.del(`/api/admin/users/${ownerUser.id}`, { confirmEmail: ownerEmail, password: 'Wrong-Password-99!' });
    check('Delete user with wrong admin password is blocked', 'HTTP 403 + password incorrect', `HTTP ${r.status} ${r.json?.error}`, r.status === 403 && /password is incorrect/i.test(r.json?.error || ''));
  }
  {
    const r = await admin.del(`/api/admin/users/${ownerUser.id}`, { confirmEmail: 'wrong@example.com', password: ADMIN_PASSWORD });
    check('Delete user with wrong typed email is blocked', 'HTTP 400 + type the email', `HTTP ${r.status} ${r.json?.error}`, r.status === 400 && /email/i.test(r.json?.error || ''));
  }
  {
    const r = await admin.del(`/api/admin/users/${ownerUser.id}`, { confirmEmail: ownerEmail, password: ADMIN_PASSWORD });
    check('Sole owner of a team with other members is blocked', 'HTTP 409 + transfer ownership first', `HTTP ${r.status} ${r.json?.error}`, r.status === 409 && /transfer ownership/i.test(r.json?.error || ''));
  }
  {
    const r = await admin.del(`/api/admin/users/${adminA.id}`, { confirmEmail: adminEmail, password: ADMIN_PASSWORD });
    check('Self delete with two admins still blocked', 'HTTP 400 + own account', `HTTP ${r.status} ${r.json?.error}`, r.status === 400 && /your own account/i.test(r.json?.error || ''));
  }

  // ------------------------------------------------------------ delete user allowed case
  {
    const r = await admin.del(`/api/admin/users/${targetUser.id}`, { confirmEmail: targetEmail, password: ADMIN_PASSWORD });
    check('Delete allowed test user', 'HTTP 200 ok', `HTTP ${r.status} ${JSON.stringify(r.json)}`, r.status === 200 && r.json?.ok === true);
  }
  {
    const db = openDb();
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(targetUser.id);
    check('User account is deleted', 'No user row', userRow ? 'still present' : 'deleted', !userRow);
    const counts = {
      sessions: db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(targetUser.id).n,
      teamMembers: db.prepare('SELECT COUNT(*) AS n FROM team_members WHERE user_id = ?').get(targetUser.id).n,
      channelMembers: db.prepare('SELECT COUNT(*) AS n FROM channel_members WHERE user_id = ?').get(targetUser.id).n,
      channelPrefs: db.prepare('SELECT COUNT(*) AS n FROM channel_prefs WHERE user_id = ?').get(targetUser.id).n,
      resetTokens: db.prepare('SELECT COUNT(*) AS n FROM password_reset_tokens WHERE user_id = ?').get(targetUser.id).n,
    };
    check('Sessions, memberships, prefs and reset tokens are removed', 'all 0', JSON.stringify(counts), Object.values(counts).every((n) => n === 0));
    const feedback = db.prepare('SELECT email, comment FROM feedback WHERE id = ?').get(`fb_${RUN_ID}`);
    check('Feedback stays with anonymised email', 'email deleted-user@deleted.invalid + comment kept', `${feedback?.email} / ${feedback?.comment}`, feedback?.email === 'deleted-user@deleted.invalid' && feedback?.comment === 'Keep this feedback');
    const solo = db.prepare('SELECT * FROM teams WHERE id = ?').get(soloTeamId);
    const shared = db.prepare('SELECT * FROM teams WHERE id = ?').get(sharedTeamId);
    check('Solo team is deleted, shared team remains', 'solo gone, shared present', `solo=${Boolean(solo)} shared=${Boolean(shared)}`, !solo && Boolean(shared));
    const audit = db.prepare("SELECT * FROM audits WHERE action = 'admin.user.deleted' AND target_id = ? ORDER BY id DESC LIMIT 1").get(targetUser.id);
    check('Audit entry records who deleted whom', 'admin.user.deleted with actor admin A + target id', `${audit?.actor_name} -> ${audit?.target_id}`, audit && audit.actor_name === 'Admin One' && audit.target_id === targetUser.id && audit.target_type === 'user');
    const alert = db.prepare("SELECT title, payload, details FROM alerts WHERE title = 'User deleted' ORDER BY id DESC LIMIT 1").get();
    const payload = `${alert?.payload || ''} ${alert?.details || ''}`;
    check('Security alert posts "User deleted" without personal details', 'alert title User deleted; no name/email', alert ? `${alert.title} :: ${payload.slice(0, 80)}` : 'no alert', Boolean(alert) && !payload.includes(targetEmail) && !payload.includes('Target User'));
    db.close();
  }
  {
    const r = await anon.post('/api/auth/login', { email: targetEmail, password: USER_PASSWORD });
    check('Deleted user cannot sign in', 'HTTP 401', `HTTP ${r.status}`, r.status === 401);
  }

  // ------------------------------------------------------------ logs: seed + previews
  {
    const db = openDb();
    // Optional notification_log table, matching the Worker/cleanup optional table shape.
    db.exec('CREATE TABLE IF NOT EXISTS notification_log (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, payload TEXT NOT NULL DEFAULT \'\')');
    const ins = (sql, ...params) => db.prepare(sql).run(...params);
    for (const [days, label] of [[40, 'a'], [70, 'b'], [100, 'c']]) {
      ins('INSERT INTO audits (actor_user_id, actor_name, action, target_type, target_id, detail, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        null, 'Test', 'security.old_event', 'test', label, `old security ${label}`, '127.0.0.1', now - days * DAY);
    }
    ins('INSERT INTO audits (actor_user_id, actor_name, action, target_type, target_id, detail, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      adminA.id, 'Admin One', 'admin.keep_forever', 'system', 'keep', 'Must never be deleted by Delete logs', '127.0.0.1', now - 200 * DAY);
    for (const days of [40, 80]) ins('INSERT INTO auth_rate (key, window_start, count) VALUES (?, ?, ?)', `ip_${RUN_ID}_${days}`, now - days * DAY, 3);
    ins('INSERT INTO auth_rate (key, window_start, count) VALUES (?, ?, ?)', `ip_${RUN_ID}_recent`, now - DAY, 2);
    for (const days of [40, 100]) ins('INSERT INTO notification_log (created_at, payload) VALUES (?, ?)', now - days * DAY, 'old notification');
    ins('INSERT INTO notification_log (created_at, payload) VALUES (?, ?)', now - DAY, 'recent notification');
    for (const days of [35, 65, 95]) ins('INSERT INTO runs (workflow_id, source, method, status_code, payload, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', workflowId, 'webhook', 'POST', 202, 'ok', '', now - days * DAY);
    ins('INSERT INTO runs (workflow_id, source, method, status_code, payload, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', workflowId, 'webhook', 'POST', 202, 'ok recent', '', now - DAY);
    for (const days of [40, 85]) ins('INSERT INTO runs (workflow_id, source, method, status_code, payload, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', workflowId, 'webhook', 'POST', 500, 'bad', 'failed', now - days * DAY);
    for (const days of [45, 105]) ins('INSERT INTO health_checks (checked_at, ok, status_code, latency_ms, source, detail) VALUES (?, 1, 200, 12, ?, ?)', now - days * DAY, 'admin', 'old check');
    ins('INSERT INTO health_checks (checked_at, ok, status_code, latency_ms, source, detail) VALUES (?, 1, 200, 12, ?, ?)', now - DAY, 'admin', 'recent check');
    for (const days of [50, 110]) ins('INSERT INTO metric_summaries (hour_key, updated_at, requests, errors) VALUES (?, ?, 1, 0)', `old-${days}-${RUN_ID}`, now - days * DAY);
    ins('INSERT INTO metric_summaries (hour_key, updated_at, requests, errors) VALUES (?, ?, 1, 0)', `recent-${RUN_ID}`, now - DAY);
    db.close();
  }

  const seedRunsBeforeLogs = (() => { const db = openDb(); const n = db.prepare('SELECT COUNT(*) AS n FROM runs').get().n; db.close(); return n; })();
  const protectedBefore = (() => {
    const db = openDb();
    const out = {
      users: db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
      teams: db.prepare('SELECT COUNT(*) AS n FROM teams').get().n,
      channels: db.prepare('SELECT COUNT(*) AS n FROM channels').get().n,
      workflows: db.prepare('SELECT COUNT(*) AS n FROM workflows').get().n,
      alerts: db.prepare('SELECT COUNT(*) AS n FROM alerts').get().n,
      feedback: db.prepare('SELECT COUNT(*) AS n FROM feedback').get().n,
      adminAuditId: db.prepare("SELECT id FROM audits WHERE action = 'admin.keep_forever' LIMIT 1").get()?.id,
      settings: db.prepare("SELECT value FROM app_config WHERE key = 'cleanup_settings'").get()?.value || '',
    };
    db.close();
    return out;
  })();

  const previewFor = async (periodDays) => admin.post('/api/admin/logs/preview', { periodDays, types: ['security', 'notifications', 'run_history', 'failed_webhooks', 'system_health'] });
  {
    const p30 = await previewFor(30);
    check('Preview 30 days total matches seeded rows', '16 rows', `${p30.status} total=${p30.json?.totalRows} dateRange=${JSON.stringify(p30.json?.dateRange)}`, p30.status === 200 && p30.json?.totalRows === 16 && Boolean(p30.json?.dateRange?.from) && Boolean(p30.json?.dateRange?.to));
    const p60 = await previewFor(60);
    check('Preview 60 days total matches seeded rows', '9 rows', `${p60.status} total=${p60.json?.totalRows}`, p60.status === 200 && p60.json?.totalRows === 9);
    const p90 = await previewFor(90);
    check('Preview 90 days total matches seeded rows', '5 rows', `${p90.status} total=${p90.json?.totalRows}`, p90.status === 200 && p90.json?.totalRows === 5);
  }
  {
    const p = await previewFor(30);
    const byKey = Object.fromEntries((p.json?.types || []).map((t) => [t.key, t.count]));
    check('Preview per-type counts are exact', 'security 5, notifications 2, run_history 3, failed 2, system_health 4', JSON.stringify(byKey), byKey.security === 5 && byKey.notifications === 2 && byKey.run_history === 3 && byKey.failed_webhooks === 2 && byKey.system_health === 4);
    const db = openDb();
    const runsAfterPreview = db.prepare('SELECT COUNT(*) AS n FROM runs').get().n;
    db.close();
    check('Preview deletes nothing', `runs still ${seedRunsBeforeLogs}`, `runs=${runsAfterPreview}`, runsAfterPreview === seedRunsBeforeLogs);
  }
  {
    const r = await owner.post('/api/admin/logs/delete', { periodDays: 30, types: ['security'], password: ADMIN_PASSWORD, confirm: true });
    check('Non-admin gets 403 on delete logs', 'HTTP 403', `HTTP ${r.status}`, r.status === 403);
  }
  {
    const r = await admin.post('/api/admin/logs/delete', { periodDays: 30, types: ['security', 'notifications'], password: 'Wrong-Password-99!', confirm: true });
    check('Delete logs with wrong password is blocked', 'HTTP 403 + password incorrect', `HTTP ${r.status} ${r.json?.error}`, r.status === 403 && /password is incorrect/i.test(r.json?.error || ''));
  }
  {
    const r = await admin.post('/api/admin/logs/delete', { periodDays: 30, types: ['security'], password: ADMIN_PASSWORD });
    check('Delete logs needs confirmation', 'HTTP 400 confirm', `HTTP ${r.status} ${r.json?.error}`, r.status === 400 && /confirm/i.test(r.json?.error || ''));
  }
  {
    const r = await admin.post('/api/admin/logs/preview', { periodDays: 45, types: ['security'] });
    check('Invalid period is rejected', 'HTTP 400 choose 30, 60 or 90', `HTTP ${r.status} ${r.json?.error}`, r.status === 400 && /30, 60 or 90/.test(r.json?.error || ''));
  }
  {
    // Unknown types are dropped by the allow-list; an empty selection is rejected.
    const r = await admin.post('/api/admin/logs/delete', { periodDays: 30, types: ['users', 'teams'], password: ADMIN_PASSWORD, confirm: true });
    check('Non-allow-listed tables cannot be selected', 'HTTP 400 at least one log type', `HTTP ${r.status} ${r.json?.error}`, r.status === 400 && /at least one log type/i.test(r.json?.error || ''));
  }

  // ------------------------------------------------------------ kill switch + weekly setting
  {
    const on = await admin.patch('/api/admin/logs/settings', { killSwitch: true });
    check('Kill switch turns on', 'HTTP 200 killSwitch true', `HTTP ${on.status} killSwitch=${on.json?.settings?.killSwitch}`, on.status === 200 && on.json?.settings?.killSwitch === true);
    const blocked = await admin.post('/api/admin/logs/delete', { periodDays: 30, types: ['security'], password: ADMIN_PASSWORD, confirm: true });
    check('Kill switch blocks Delete logs', 'HTTP 409 kill switch', `HTTP ${blocked.status} ${blocked.json?.error}`, blocked.status === 409 && /kill switch/i.test(blocked.json?.error || ''));
    const off = await admin.patch('/api/admin/logs/settings', { killSwitch: false, weeklyAuto: true, periodDays: 30, types: ['security', 'notifications', 'run_history', 'failed_webhooks', 'system_health'] });
    check('Kill switch off + weekly automatic saved', 'weeklyAuto true, killSwitch false', `weekly=${off.json?.settings?.weeklyAuto} kill=${off.json?.settings?.killSwitch}`, off.status === 200 && off.json?.settings?.weeklyAuto === true && off.json?.settings?.killSwitch === false);
  }

  // ------------------------------------------------------------ actual delete (30 days)
  {
    const r = await admin.post('/api/admin/logs/delete', {
      periodDays: 30,
      types: ['security', 'notifications', 'run_history', 'failed_webhooks', 'system_health'],
      password: ADMIN_PASSWORD,
      confirm: true,
    });
    const result = r.json?.result;
    check('Delete logs 30 days deletes the previewed rows', 'HTTP 200, 16 rows, duration, audit', `HTTP ${r.status} deleted=${result?.rowsDeleted} ms=${result?.durationMs}`, r.status === 200 && result?.rowsDeleted === 16 && typeof result?.durationMs === 'number' && result?.remaining === 0);
    const db = openDb();
    const remaining = {
      securityAudits: db.prepare("SELECT COUNT(*) AS n FROM audits WHERE action LIKE 'security.%' AND created_at < ?", ).get(now - 30 * DAY).n,
      adminAudit: db.prepare("SELECT COUNT(*) AS n FROM audits WHERE action = 'admin.keep_forever'").get().n,
      oldAuthRate: db.prepare('SELECT COUNT(*) AS n FROM auth_rate WHERE window_start < ?').get(now - 30 * DAY).n,
      recentAuthRate: db.prepare('SELECT COUNT(*) AS n FROM auth_rate WHERE key = ?').get(`ip_${RUN_ID}_recent`).n,
      oldRuns: db.prepare('SELECT COUNT(*) AS n FROM runs WHERE created_at < ?').get(now - 30 * DAY).n,
      recentRuns: db.prepare("SELECT COUNT(*) AS n FROM runs WHERE payload = 'ok recent'").get().n,
      oldHealth: db.prepare('SELECT COUNT(*) AS n FROM health_checks WHERE checked_at < ?').get(now - 30 * DAY).n,
      recentHealth: db.prepare("SELECT COUNT(*) AS n FROM health_checks WHERE detail = 'recent check'").get().n,
      oldNotifications: db.prepare('SELECT COUNT(*) AS n FROM notification_log WHERE created_at < ?').get(now - 30 * DAY).n,
      recentNotifications: db.prepare("SELECT COUNT(*) AS n FROM notification_log WHERE payload = 'recent notification'").get().n,
    };
    check('Only allowed old log rows are removed; recent rows stay', 'old counts 0, recent rows 1, admin audit 1', JSON.stringify(remaining), remaining.securityAudits === 0 && remaining.adminAudit === 1 && remaining.oldAuthRate === 0 && remaining.recentAuthRate === 1 && remaining.oldRuns === 0 && remaining.recentRuns === 1 && remaining.oldHealth === 0 && remaining.recentHealth === 1 && remaining.oldNotifications === 0 && remaining.recentNotifications === 1);
    const audit = db.prepare("SELECT * FROM audits WHERE action = 'admin.logs.deleted' ORDER BY id DESC LIMIT 1").get();
    check('Delete logs writes an audit entry', 'admin.logs.deleted with count + period', `${audit?.action} :: ${audit?.detail}`, Boolean(audit) && /Deleted 16 log row/.test(audit.detail) && /30 days/.test(audit.detail));
    const stateRaw = db.prepare("SELECT value FROM app_config WHERE key = 'log_cleanup_state'").get()?.value;
    const state = stateRaw ? JSON.parse(stateRaw) : null;
    check('Last run time is stored', 'lastRunAt set + lastResult rows 16', `${state?.lastRunAt} rows=${state?.lastResult?.rowsDeleted}`, Boolean(state?.lastRunAt) && state?.lastResult?.rowsDeleted === 16);
    const protectedAfter = {
      users: db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
      teams: db.prepare('SELECT COUNT(*) AS n FROM teams').get().n,
      channels: db.prepare('SELECT COUNT(*) AS n FROM channels').get().n,
      workflows: db.prepare('SELECT COUNT(*) AS n FROM workflows').get().n,
      alerts: db.prepare('SELECT COUNT(*) AS n FROM alerts').get().n,
      feedback: db.prepare('SELECT COUNT(*) AS n FROM feedback').get().n,
      adminAuditId: db.prepare("SELECT id FROM audits WHERE action = 'admin.keep_forever' LIMIT 1").get()?.id,
      settings: db.prepare("SELECT value FROM app_config WHERE key = 'cleanup_settings'").get()?.value || '',
    };
    check('Protected data is untouched', 'users/teams/channels/workflows/alerts/feedback/settings unchanged', JSON.stringify(protectedAfter), JSON.stringify(protectedAfter) === JSON.stringify(protectedBefore));
    db.close();
  }
  {
    const ov = await admin.get('/api/admin/logs?periodDays=30');
    check('Overview shows last run and zero remaining 30-day rows', 'lastRunAt set, 30-day counts 0', `lastRunAt=${Boolean(ov.json?.state?.lastRunAt)} total=${ov.json?.totalRows}`, ov.status === 200 && Boolean(ov.json?.state?.lastRunAt) && ov.json?.totalRows === 0);
  }

  await stopServer(server);

  // ------------------------------------------------------------ write budget stop + danger rate limit
  {
    const db = openDb();
    // 40 old successful runs remain older than 30 days would need > budget.
    for (let i = 0; i < 40; i += 1) {
      db.prepare('INSERT INTO runs (workflow_id, source, method, status_code, payload, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(workflowId, 'webhook', 'POST', 202, `bulk ${i}`, '', now - 120 * DAY - i * 1000);
    }
    db.close();
  }
  const port2 = await freePort();
  server = startServer(port2, { LOG_CLEANUP_WRITE_BUDGET: '5', ADMIN_DANGER_RATE_LIMIT: '3' });
  const base2 = server.base;
  if (!(await waitForHealth(base2))) throw new Error('Server 2 did not start');
  {
    const client = cookieClient(base2);
    // Existing sessions were created on the same DB, but sign in again for a clean cookie.
    const login = await client.post('/api/auth/login', { email: adminEmail, password: ADMIN_PASSWORD });
    check('Admin signs in on budget server', 'HTTP 200', `HTTP ${login.status}`, login.status === 200);
    const prev = await client.post('/api/admin/logs/preview', { periodDays: 30, types: ['run_history'] });
    check('Budget server preview counts the 40 old runs', 'total 40', `total=${prev.json?.totalRows}`, prev.status === 200 && prev.json?.totalRows === 40);
    const r = await client.post('/api/admin/logs/delete', { periodDays: 30, types: ['run_history'], password: ADMIN_PASSWORD, confirm: true });
    const result = r.json?.result;
    check('Batches stop at the write budget and report rows left', 'stoppedByBudget true, remaining > 0, rowsDeleted small', `HTTP ${r.status} deleted=${result?.rowsDeleted} remaining=${result?.remaining} stopped=${result?.stoppedByBudget}`, r.status === 200 && result?.stoppedByBudget === true && result?.remaining === 40 - result?.rowsDeleted && result?.rowsDeleted > 0 && result?.rowsDeleted < 40);
    const db = openDb();
    const left = db.prepare('SELECT COUNT(*) AS n FROM runs WHERE payload LIKE ?').get('bulk %').n;
    const audit = db.prepare("SELECT detail FROM audits WHERE action = 'admin.logs.deleted' ORDER BY id DESC LIMIT 1").get();
    check('Budget stop keeps remaining rows and writes audit', 'remaining rows in DB + audit mentions budget', `left=${left} audit=${audit?.detail?.slice(0, 90)}`, left === result?.remaining && /write budget/.test(audit?.detail || ''));
    db.close();
    // Danger limiter: this server allows 3 danger requests per window. One was used by the log delete.
    const second = await client.del('/api/admin/users/usr_missing_000', { confirmEmail: 'x@example.com', password: ADMIN_PASSWORD });
    const third = await client.del('/api/admin/users/usr_missing_000', { confirmEmail: 'x@example.com', password: ADMIN_PASSWORD });
    const fourth = await client.del('/api/admin/users/usr_missing_000', { confirmEmail: 'x@example.com', password: ADMIN_PASSWORD });
    check('Delete user is rate limited', 'third danger call 404, fourth 429', `${second.status}/${third.status}/${fourth.status}`, second.status === 404 && third.status === 404 && fourth.status === 429);
  }
  await stopServer(server);

  // ------------------------------------------------------------ weekly automatic run (direct engine call)
  {
    const db = openDb();
    db.prepare(`UPDATE app_config SET value = ? WHERE key = 'log_cleanup_state'`).run(JSON.stringify({ lastRunAt: now - 8 * DAY, lastResult: { stoppedByBudget: true, remaining: 30, periodDays: 30 } }));
    db.prepare(`UPDATE app_config SET value = ? WHERE key = 'log_cleanup_settings'`).run(JSON.stringify({ periodDays: 30, types: ['run_history'], weeklyAuto: true, killSwitch: false }));
    db.close();
    process.env.DATA_DIR = dataDir;
    process.env.WRITE_DAILY_LIMIT = '20000';
    delete process.env.LOG_CLEANUP_WRITE_BUDGET;
    const logsMod = await import(`../server/logs.js?weekly=${Date.now()}`);
    const result = logsMod.maybeRunWeeklyLogCleanup(Date.now());
    const db2 = openDb();
    const left = db2.prepare('SELECT COUNT(*) AS n FROM runs WHERE payload LIKE ?').get('bulk %').n;
    const audit = db2.prepare("SELECT actor_name, detail FROM audits WHERE action = 'admin.logs.deleted' ORDER BY id DESC LIMIT 1").get();
    db2.close();
    check('Weekly automatic run uses saved period/types and continues', 'ran true, remaining 0, weekly audit entry', `ran=${result?.ran} deleted=${result?.rowsDeleted} left=${left}`, result?.ran === true && left === 0 && /Weekly automatic run/.test(audit?.detail || '') && audit?.actor_name === 'Weekly schedule');
  }

  console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed, ${failed} failed`);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error('Test crashed:', error?.stack || error);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(1);
});
