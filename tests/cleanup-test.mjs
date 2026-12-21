#!/usr/bin/env node
/**
 * Integration checks for safe automatic cleanup.
 *
 * Usage: node tests/cleanup-test.mjs
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const dataDir = path.join(root, '.tmp', `cleanup-${runId}`);
fs.mkdirSync(dataDir, { recursive: true });
const results = [];
let failed = 0;

function check(name, expected, actual, pass) {
  results.push({ name, pass: Boolean(pass) });
  if (!pass) failed += 1;
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}\n       expected: ${expected}\n       actual:   ${actual}`);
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

const port = await freePort();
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
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
proc.stdout.on('data', () => {});
proc.stderr.on('data', () => {});

async function stopServer() {
  if (proc.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 3000);
    proc.once('exit', () => { clearTimeout(timer); resolve(); });
    try { proc.kill('SIGTERM'); } catch { clearTimeout(timer); resolve(); }
  });
}

async function req(method, route, { body, cookie = '', csrf = true } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  if (csrf && method !== 'GET' && method !== 'HEAD') headers['X-Requested-With'] = 'FlowTeams';
  const res = await fetch(`${base}${route}`, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual',
  });
  let nextCookie = cookie;
  for (const line of res.headers.getSetCookie?.() || []) {
    const first = line.split(';')[0];
    if (first.startsWith('ft_session=')) nextCookie = first.endsWith('ft_session=') ? '' : first;
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers, cookie: nextCookie };
}

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const today = new Date().toISOString().slice(0, 10);
const adminEmail = `cleanup-admin-${runId}@example.com`;
const adminPassword = 'FlowTeams-Cleanup-9!';
const memberEmail = `cleanup-member-${runId}@example.com`;
const memberPassword = 'FlowTeams-Cleanup-Member-9!';
let adminCookie = '';
let memberCookie = '';
let db;
let opsHook = '';
let ids = {};

try {
  if (!(await waitForHealth(base))) throw new Error('Server did not start.');
  db = new Database(path.join(dataDir, 'flowteams.db'));
  db.pragma('busy_timeout = 5000');

  // Optional cleanable tables that are not in the core schema but are handled if present.
  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_rate (key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS webhook_rate (workflow_id TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_log (id INTEGER PRIMARY KEY AUTOINCREMENT, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS password_reset_tokens (token_hash TEXT PRIMARY KEY, user_id TEXT, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
  `);

  // Protected accounts and sessions through the API.
  const adminSignup = await req('POST', '/api/auth/signup', { body: { name: 'Cleanup Admin', email: adminEmail, password: adminPassword } });
  if (adminSignup.status !== 201) throw new Error(`admin signup ${adminSignup.status}`);
  db.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(adminEmail);
  const adminLogin = await req('POST', '/api/auth/login', { body: { email: adminEmail, password: adminPassword } });
  adminCookie = adminLogin.cookie;
  if (adminLogin.status !== 200) throw new Error(`admin login ${adminLogin.status}`);
  const memberSignup = await req('POST', '/api/auth/signup', { body: { name: 'Cleanup Member', email: memberEmail, password: memberPassword } });
  if (memberSignup.status !== 201) throw new Error(`member signup ${memberSignup.status}`);
  memberCookie = memberSignup.cookie;
  const adminUser = db.prepare('SELECT * FROM users WHERE email = ?').get(adminEmail);
  const memberUser = db.prepare('SELECT * FROM users WHERE email = ?').get(memberEmail);

  const team = await req('POST', '/api/teams', { cookie: adminCookie, body: { name: `Cleanup Team ${runId}` } });
  const teamId = team.json.team.id;
  const ops = await req('POST', '/api/channels', { cookie: adminCookie, body: { teamId, name: 'ops', visibility: 'public' } });
  const opsChannelId = ops.json.channel.id;
  const privateCh = await req('POST', '/api/channels', { cookie: adminCookie, body: { teamId, name: 'private-ops', visibility: 'private' } });
  const sysCh = await req('POST', '/api/channels', { cookie: adminCookie, body: { teamId, name: 'system-health', visibility: 'public' } });
  const newCh = await req('POST', '/api/channels', { cookie: adminCookie, body: { teamId, name: 'new-accounts', visibility: 'public' } });
  const newChannelId = newCh.json.channel.id;
  const opsWf = await req('POST', '/api/workflows', { cookie: adminCookie, body: { teamId, channelId: opsChannelId, name: 'Cleanup alerts' } });
  const opsWorkflowId = opsWf.json.workflow.id;
  const rawUrl = opsWf.json.workflow.url || '';
  opsHook = rawUrl.startsWith('http') ? new URL(rawUrl).pathname : rawUrl;
  const sysWf = await req('POST', '/api/workflows', { cookie: adminCookie, body: { teamId, channelId: sysCh.json.channel.id, name: 'system-health' } });
  const sysWorkflowId = sysWf.json.workflow.id;
  const newWf = await req('POST', '/api/workflows', { cookie: adminCookie, body: { teamId, channelId: newChannelId, name: 'new-account' } });
  const newWorkflowId = newWf.json.workflow.id;
  const workflowBefore = db.prepare('SELECT secret, secret_hash, header_secret_hash FROM workflows WHERE id = ?').get(opsWorkflowId);

  // Protected membership/prefs/invite/settings/feedback rows.
  db.prepare("INSERT OR IGNORE INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, 'Member', ?)").run(teamId, memberUser.id, Date.now());
  db.prepare('INSERT OR IGNORE INTO channel_members (channel_id, user_id, added_at) VALUES (?, ?, ?)').run(privateCh.json.channel.id, memberUser.id, Date.now());
  db.prepare('INSERT OR IGNORE INTO channel_prefs (user_id, channel_id, muted, hidden, updated_at) VALUES (?, ?, 1, 0, ?)').run(adminUser.id, opsChannelId, Date.now());
  db.prepare('INSERT INTO team_invites (id, team_id, token, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(`inv_${runId}`, teamId, `tok_${runId}`, adminUser.id, Date.now(), Date.now() + 7 * DAY);
  db.prepare("INSERT INTO app_config (key, value) VALUES ('protected_setting_probe', 'keep-me') ON CONFLICT(key) DO UPDATE SET value = 'keep-me'").run();
  db.prepare('INSERT INTO feedback (id, rating, email, comment, created_at, delivered_at, attempts, last_error) VALUES (?, 5, ?, ?, ?, ?, 1, \'\')').run(`fb_${runId}`, `cleanup-feedback-${runId}@example.com`, 'Keep this feedback', Date.now(), Date.now());

  const now = Date.now();
  const alertsSql = `INSERT INTO alerts (channel_id, workflow_id, workflow_name, incident_number, status, title, severity, details, format, payload, card, created_at) VALUES (?, ?, ?, ?, 'triggered', ?, 'Info', '', 'adaptive', ?, '{}', ?)`;
  const insertAlert = (channelId, workflowId, workflowName, incident, title, payload, createdAt) => Number(db.prepare(alertsSql).run(channelId, workflowId, workflowName, incident, title, payload, createdAt).lastInsertRowid);
  const runsSql = `INSERT INTO runs (workflow_id, alert_id, source, method, status_code, payload, rendered_card, error, duration_ms, created_at) VALUES (?, ?, 'webhook', 'POST', ?, ?, NULL, ?, 0, ?)`;
  const insertRun = (workflowId, alertId, statusCode, payload, error, createdAt) => Number(db.prepare(runsSql).run(workflowId, alertId, statusCode, payload, error, createdAt).lastInsertRowid);

  // Old ops alerts: 250 old alerts -> oldest 50 eligible; newest 200 must stay.
  const opsIds = [];
  for (let i = 0; i < 250; i += 1) {
    opsIds.push(insertAlert(opsChannelId, opsWorkflowId, 'Cleanup alerts', `OLD-${runId}-${i}`, `Old alert ${i}`, `{"msg":"old-${i}"}`, now - 60 * DAY + i * 1000));
  }
  ids.opsIds = opsIds;
  const keepSmallIds = [];
  for (let i = 0; i < 3; i += 1) {
    keepSmallIds.push(insertAlert(privateCh.json.channel.id, opsWorkflowId, 'Cleanup alerts', `KEEP-SMALL-${runId}-${i}`, `Small old alert ${i}`, '{}', now - 45 * DAY + i * 1000));
  }
  ids.keepSmallIds = keepSmallIds;
  const newAccountAlertIds = [];
  for (let i = 0; i < 3; i += 1) {
    newAccountAlertIds.push(insertAlert(newChannelId, newWorkflowId, 'new-account', `NEW-OLD-${runId}-${i}`, `New account ${i}`, '{"newAccount":true}', now - 100 * DAY + i * 1000));
  }
  ids.newAccountAlertIds = newAccountAlertIds;

  // Channel with 202 ten-day-old alerts: oldest TEST alert is beyond newest 200 and cleaned by test_data.
  const testChannel = await req('POST', '/api/channels', { cookie: adminCookie, body: { teamId, name: 'test-data-channel', visibility: 'public' } });
  const testChannelId = testChannel.json.channel.id;
  const testDataIds = [];
  for (let i = 0; i < 202; i += 1) {
    const isTest = i === 0;
    testDataIds.push(insertAlert(testChannelId, opsWorkflowId, 'Cleanup alerts', isTest ? `TEST-OLD-${runId}` : `DEMO-${runId}-${i}`, isTest ? 'Test alert' : `Demo alert ${i}`, isTest ? '{"source":"FlowTeams test alert"}' : '{}', now - 10 * DAY + i * 1000));
  }
  ids.testDataIds = testDataIds;

  // Runs.
  ids.oldRunIds = [];
  for (let i = 0; i < 3; i += 1) ids.oldRunIds.push(insertRun(opsWorkflowId, null, 202, `{"old":${i}}`, '', now - 40 * DAY + i * 1000));
  ids.failedRunIds = [];
  for (let i = 0; i < 2; i += 1) ids.failedRunIds.push(insertRun(opsWorkflowId, null, 500, `{"failed":${i}}`, 'boom', now - 20 * DAY + i * 1000));
  ids.keptAlertRunId = insertRun(opsWorkflowId, opsIds[249], 202, '{"kept":"yes"}', '', now - 40 * DAY);
  ids.floodRunId = insertRun(opsWorkflowId, null, 202, '{"note":"flood-test"}', '', now - 10 * DAY);

  // Card submissions: one on an alert that will be deleted, one on a kept alert.
  ids.deletedCardId = Number(db.prepare('INSERT INTO card_submissions (alert_id, user_id, action_id, data, created_at) VALUES (?, NULL, ?, ?, ?)').run(opsIds[0], 'approve', '{}', now - 40 * DAY).lastInsertRowid);
  ids.keptCardId = Number(db.prepare('INSERT INTO card_submissions (alert_id, user_id, action_id, data, created_at) VALUES (?, NULL, ?, ?, ?)').run(opsIds[249], 'approve', '{}', now - 40 * DAY).lastInsertRowid);

  // Audits: old security event is cleanable; admin/role/auth audit rows are protected.
  const insertAudit = (action, createdAt) => Number(db.prepare("INSERT INTO audits (team_id, actor_user_id, actor_name, action, target_type, target_id, detail, ip, created_at) VALUES (NULL, NULL, 'Admin', ?, '', '', ?, '', ?)").run(action, `cleanup probe ${runId}`, createdAt).lastInsertRowid);
  ids.oldSecurityAuditId = insertAudit('security.login_locked', now - 40 * DAY);
  ids.recentSecurityAuditId = insertAudit('security.webhook_locked', now - 2 * DAY);
  ids.oldAdminAuditId = insertAudit('admin.user.role_changed', now - 400 * DAY);
  ids.oldRoleAuditId = insertAudit('member.role_changed', now - 400 * DAY);
  ids.oldSigninAuditId = insertAudit('auth.signin', now - 400 * DAY);
  ids.oldAdminCustomAuditId = insertAudit('admin.custom_keep', now - 400 * DAY);

  // Rate-limit rows, IP counters, grouping counters, optional tables.
  db.prepare('INSERT INTO auth_rate (key, window_start, count) VALUES (?, ?, 1)').run(`old-auth-${runId}`, now - 40 * DAY);
  db.prepare('INSERT INTO auth_rate (key, window_start, count) VALUES (?, ?, 1)').run(`recent-auth-${runId}`, now - HOUR);
  db.prepare('INSERT INTO webhook_rate (workflow_id, window_start, count) VALUES (?, ?, 1)').run(opsWorkflowId, now - 40 * DAY);
  db.prepare('INSERT INTO webhook_rate (workflow_id, window_start, count) VALUES (?, ?, 1)').run(sysWorkflowId, now - HOUR);
  db.prepare('INSERT INTO webhook_rate (workflow_id, window_start, count) VALUES (?, ?, 1)').run(`wf_missing_rate_${runId}`, now - 8 * DAY);
  db.prepare('INSERT INTO feedback_rate (key, window_start, count) VALUES (?, ?, 1)').run(`old-feedback-rate-${runId}`, now - 2 * DAY);
  db.prepare('INSERT INTO feedback_rate (key, window_start, count) VALUES (?, ?, 1)').run(`recent-feedback-rate-${runId}`, now - HOUR);
  db.prepare('INSERT INTO alert_counters (workflow_id, fingerprint, window_start, count, alert_id, updated_at) VALUES (?, ?, ?, 2, ?, ?)').run(opsWorkflowId, `old-counter-${runId}`, now - 2 * DAY, opsIds[0], now - 2 * DAY);
  db.prepare('INSERT INTO alert_counters (workflow_id, fingerprint, window_start, count, alert_id, updated_at) VALUES (?, ?, ?, 2, ?, ?)').run(opsWorkflowId, `recent-counter-${runId}`, now - 60000, opsIds[249], now - 60000);
  db.prepare('INSERT INTO notification_log (note, created_at) VALUES (?, ?)').run(`old-notification-${runId}`, now - 8 * DAY);
  db.prepare('INSERT INTO notification_log (note, created_at) VALUES (?, ?)').run(`recent-notification-${runId}`, now - 2 * DAY);
  db.prepare('INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(`expired-reset-${runId}`, adminUser.id, now - HOUR, now - 2 * HOUR);
  db.prepare('INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(`valid-reset-${runId}`, adminUser.id, now + HOUR, now);
  db.prepare('INSERT INTO cleanup_exports (created_at, day, rule, rows, bytes, format, payload) VALUES (?, ?, ?, 1, 2, ?, ?)').run(now - 8 * DAY, 'old-day', 'old_alerts', '[]', '[]');
  db.prepare('INSERT INTO cleanup_exports (created_at, day, rule, rows, bytes, format, payload) VALUES (?, ?, ?, 1, 2, ?, ?)').run(now - 2 * DAY, 'recent-day', 'old_alerts', '[]', '[]');

  // Expired and active sessions.
  const insertSession = (hash, expiresAt) => db.prepare('INSERT INTO sessions (token_hash, user_id, role, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(hash, adminUser.id, 'admin', now - 10 * DAY, expiresAt);
  insertSession(`expired-session-1-${runId}`, now - HOUR);
  insertSession(`expired-session-2-${runId}`, now - DAY);
  insertSession(`active-session-probe-${runId}`, now + DAY);

  // Orphan rows on cleanable tables (inserted with FK off; the server still has FK on).
  db.pragma('foreign_keys = OFF');
  ids.orphanRunId = insertRun('wf_missing_cleanup', null, 202, '{"orphan":true}', '', now - 10 * DAY);
  ids.orphanAlertId = insertAlert('chn_missing_cleanup', null, 'Orphan workflow', `ORPHAN-${runId}`, 'Orphan alert', '{"orphan":true}', now - 10 * DAY);
  db.prepare('INSERT INTO card_submissions (alert_id, user_id, action_id, data, created_at) VALUES (?, NULL, ?, ?, ?)').run(987654321, 'orphan', '{}', now - 10 * DAY);
  db.prepare('INSERT INTO alert_counters (workflow_id, fingerprint, window_start, count, alert_id, updated_at) VALUES (?, ?, ?, 1, NULL, ?)').run(`wf_missing_counter_${runId}`, 'orphan', now - 10 * DAY, now - 10 * DAY);
  db.pragma('foreign_keys = ON');

  const count = (sql, ...params) => db.prepare(sql).get(...params).n;
  const protectedBefore = {
    users: count('SELECT COUNT(*) AS n FROM users'),
    teams: count('SELECT COUNT(*) AS n FROM teams'),
    channels: count('SELECT COUNT(*) AS n FROM channels'),
    workflows: count('SELECT COUNT(*) AS n FROM workflows'),
    teamMembers: count('SELECT COUNT(*) AS n FROM team_members'),
    channelMembers: count('SELECT COUNT(*) AS n FROM channel_members'),
    channelPrefs: count('SELECT COUNT(*) AS n FROM channel_prefs'),
    invites: count('SELECT COUNT(*) AS n FROM team_invites'),
    feedback: count('SELECT COUNT(*) AS n FROM feedback'),
    configProbe: db.prepare("SELECT value FROM app_config WHERE key = 'protected_setting_probe'").get()?.value,
    adminAudits: count("SELECT COUNT(*) AS n FROM audits WHERE action IN ('admin.user.role_changed','member.role_changed','auth.signin','admin.custom_keep')"),
    newAccountAlerts: count('SELECT COUNT(*) AS n FROM alerts WHERE channel_id = ?', newChannelId),
    opsAlerts: count('SELECT COUNT(*) AS n FROM alerts WHERE channel_id = ?', opsChannelId),
    keepSmallAlerts: count('SELECT COUNT(*) AS n FROM alerts WHERE channel_id = ?', privateCh.json.channel.id),
    testDataAlerts: count('SELECT COUNT(*) AS n FROM alerts WHERE channel_id = ?', testChannelId),
    activeSessions: count('SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?', now),
  };

  // 1. Dry run first: counts only, no writes to cleanable rows.
  const dry = await req('POST', '/api/admin/cleanup/preview', { cookie: adminCookie, body: {} });
  const p = dry.json || {};
  const ruleMap = Object.fromEntries((p.rules || []).map((r) => [r.rule, r.rows]));
  const alertsAfterDry = count('SELECT COUNT(*) AS n FROM alerts');
  const dryPass = dry.status === 200 && p.dryRun === true
    && ruleMap.old_alerts === 50
    && ruleMap.old_runs >= 3
    && ruleMap.failed_webhook_attempts >= 2
    && ruleMap.security_events === 1
    && ruleMap.ip_counters >= 2
    && ruleMap.rate_limit_rows === 1
    && ruleMap.alert_counters >= 1
    && ruleMap.notification_delivery_logs === 1
    && ruleMap.expired_password_reset_tokens === 1
    && ruleMap.expired_sessions >= 2
    && ruleMap.test_data >= 2
    && ruleMap.orphan_rows >= 5
    && ruleMap.old_cleanup_exports === 1
    && alertsAfterDry === protectedBefore.opsAlerts + protectedBefore.keepSmallAlerts + protectedBefore.newAccountAlerts + protectedBefore.testDataAlerts + 1
    && p.permanentWarning === false;
  check('Dry run reports counts per cleanable rule and deletes nothing', '200; dryRun=true; old_alerts=50; security_events=1; expired sessions/tokens/test/orphan/export rules > 0; no rows deleted', `status=${dry.status} dryRun=${p.dryRun} totalRows=${p.totalRows} rules=${JSON.stringify(ruleMap)} alertsAfterDry=${alertsAfterDry}`, dryPass);

  // 2. Real run.
  const run = await req('POST', '/api/admin/cleanup/run', { cookie: adminCookie, body: {} });
  const result = run.json?.result || {};
  await new Promise((resolve) => setTimeout(resolve, 250));
  const oldOpsIdsGone = ids.opsIds.slice(0, 50).every((id) => !db.prepare('SELECT 1 FROM alerts WHERE id = ?').get(id));
  const newestOpsIdsKept = ids.opsIds.slice(50).every((id) => Boolean(db.prepare('SELECT 1 FROM alerts WHERE id = ?').get(id)));
  const newAccountKept = ids.newAccountAlertIds.every((id) => Boolean(db.prepare('SELECT 1 FROM alerts WHERE id = ?').get(id)));
  const keepSmallKept = ids.keepSmallIds.every((id) => Boolean(db.prepare('SELECT 1 FROM alerts WHERE id = ?').get(id)));
  const testAlertGone = !db.prepare('SELECT 1 FROM alerts WHERE id = ?').get(ids.testDataIds[0]);
  const testChannelRemaining = count('SELECT COUNT(*) AS n FROM alerts WHERE channel_id = ?', testChannelId);
  const protectedAfter = {
    users: count('SELECT COUNT(*) AS n FROM users'),
    teams: count('SELECT COUNT(*) AS n FROM teams'),
    channels: count('SELECT COUNT(*) AS n FROM channels'),
    workflows: count('SELECT COUNT(*) AS n FROM workflows'),
    teamMembers: count('SELECT COUNT(*) AS n FROM team_members'),
    channelMembers: count('SELECT COUNT(*) AS n FROM channel_members'),
    channelPrefs: count('SELECT COUNT(*) AS n FROM channel_prefs'),
    invites: count('SELECT COUNT(*) AS n FROM team_invites'),
    feedback: count('SELECT COUNT(*) AS n FROM feedback'),
    configProbe: db.prepare("SELECT value FROM app_config WHERE key = 'protected_setting_probe'").get()?.value,
    adminAudits: count("SELECT COUNT(*) AS n FROM audits WHERE action IN ('admin.user.role_changed','member.role_changed','auth.signin','admin.custom_keep')"),
    newAccountAlerts: count('SELECT COUNT(*) AS n FROM alerts WHERE channel_id = ?', newChannelId),
  };
  const workflowAfter = db.prepare('SELECT secret, secret_hash, header_secret_hash FROM workflows WHERE id = ?').get(opsWorkflowId);
  const protectedSame = JSON.stringify(protectedBefore) === JSON.stringify({ ...protectedAfter, opsAlerts: protectedBefore.opsAlerts, keepSmallAlerts: protectedBefore.keepSmallAlerts, testDataAlerts: protectedBefore.testDataAlerts, activeSessions: protectedBefore.activeSessions })
    && JSON.stringify(workflowBefore) === JSON.stringify(workflowAfter)
    && protectedAfter.newAccountAlerts === protectedBefore.newAccountAlerts
    && protectedAfter.adminAudits === protectedBefore.adminAudits;
  check('Real cleanup removes only old cleanable rows', 'run.ran=true; totalDeleted>50; oldest 50 ops alerts gone; newest 200, small-channel alerts, new-account alerts and test channel except TEST alert kept', `ran=${result.ran} deleted=${result.totalDeleted} oldGone=${oldOpsIdsGone} newestKept=${newestOpsIdsKept} newAccount=${newAccountKept} keepSmall=${keepSmallKept} testAlertGone=${testAlertGone} testRemaining=${testChannelRemaining}`, result.ran && result.totalDeleted >= 60 && oldOpsIdsGone && newestOpsIdsKept && newAccountKept && keepSmallKept && testAlertGone && testChannelRemaining === 201);
  check('Protected users, teams, channels, memberships, workflows, secrets, settings, feedback, new-account records and admin/role audits are untouched', 'all protected counts and secrets unchanged; new-account alerts=3; admin/role audits unchanged', `protectedSame=${protectedSame} users=${protectedAfter.users} teams=${protectedAfter.teams} channels=${protectedAfter.channels} workflows=${protectedAfter.workflows} feedback=${protectedAfter.feedback} newAccounts=${protectedAfter.newAccountAlerts} adminAudits=${protectedAfter.adminAudits}`, protectedSame);

  const oldSecurityGone = !db.prepare('SELECT 1 FROM audits WHERE id = ?').get(ids.oldSecurityAuditId);
  const recentSecurityKept = Boolean(db.prepare('SELECT 1 FROM audits WHERE id = ?').get(ids.recentSecurityAuditId));
  const adminAuditRows = ids.oldAdminAuditId && db.prepare('SELECT 1 FROM audits WHERE id = ?').get(ids.oldAdminAuditId)
    && db.prepare('SELECT 1 FROM audits WHERE id = ?').get(ids.oldRoleAuditId)
    && db.prepare('SELECT 1 FROM audits WHERE id = ?').get(ids.oldSigninAuditId)
    && db.prepare('SELECT 1 FROM audits WHERE id = ?').get(ids.oldAdminCustomAuditId);
  check('Security events are cleaned but admin, role and sign-in audit rows are kept', 'old security audit gone; recent security audit kept; all protected audit rows kept', `oldSecurityGone=${oldSecurityGone} recentSecurityKept=${recentSecurityKept} adminAuditRows=${Boolean(adminAuditRows)}`, oldSecurityGone && recentSecurityKept && Boolean(adminAuditRows));

  const runChecks = {
    oldRunsGone: ids.oldRunIds.every((id) => !db.prepare('SELECT 1 FROM runs WHERE id = ?').get(id)),
    failedRunsGone: ids.failedRunIds.every((id) => !db.prepare('SELECT 1 FROM runs WHERE id = ?').get(id)),
    keptAlertRunKept: Boolean(db.prepare('SELECT 1 FROM runs WHERE id = ?').get(ids.keptAlertRunId)),
    floodRunGone: !db.prepare('SELECT 1 FROM runs WHERE id = ?').get(ids.floodRunId),
    orphanRunGone: !db.prepare('SELECT 1 FROM runs WHERE id = ?').get(ids.orphanRunId),
    deletedCardGone: !db.prepare('SELECT 1 FROM card_submissions WHERE id = ?').get(ids.deletedCardId),
    keptCardKept: Boolean(db.prepare('SELECT 1 FROM card_submissions WHERE id = ?').get(ids.keptCardId)),
    oldAuthRateGone: !db.prepare('SELECT 1 FROM auth_rate WHERE key = ?').get(`old-auth-${runId}`),
    recentAuthRateKept: Boolean(db.prepare('SELECT 1 FROM auth_rate WHERE key = ?').get(`recent-auth-${runId}`)),
    oldWebhookRateGone: !db.prepare('SELECT 1 FROM webhook_rate WHERE workflow_id = ?').get(opsWorkflowId),
    recentWebhookRateKept: Boolean(db.prepare('SELECT 1 FROM webhook_rate WHERE workflow_id = ?').get(sysWorkflowId)),
    orphanWebhookRateGone: !db.prepare('SELECT 1 FROM webhook_rate WHERE workflow_id = ?').get(`wf_missing_rate_${runId}`),
    oldFeedbackRateGone: !db.prepare('SELECT 1 FROM feedback_rate WHERE key = ?').get(`old-feedback-rate-${runId}`),
    recentFeedbackRateKept: Boolean(db.prepare('SELECT 1 FROM feedback_rate WHERE key = ?').get(`recent-feedback-rate-${runId}`)),
    oldCounterGone: !db.prepare('SELECT 1 FROM alert_counters WHERE fingerprint = ?').get(`old-counter-${runId}`),
    recentCounterKept: Boolean(db.prepare('SELECT 1 FROM alert_counters WHERE fingerprint = ?').get(`recent-counter-${runId}`)),
    oldNotificationGone: !db.prepare('SELECT 1 FROM notification_log WHERE note = ?').get(`old-notification-${runId}`),
    recentNotificationKept: Boolean(db.prepare('SELECT 1 FROM notification_log WHERE note = ?').get(`recent-notification-${runId}`)),
    expiredResetGone: !db.prepare('SELECT 1 FROM password_reset_tokens WHERE token_hash = ?').get(`expired-reset-${runId}`),
    validResetKept: Boolean(db.prepare('SELECT 1 FROM password_reset_tokens WHERE token_hash = ?').get(`valid-reset-${runId}`)),
    expiredSessionsGone: !db.prepare('SELECT 1 FROM sessions WHERE token_hash IN (?, ?)').get(`expired-session-1-${runId}`, `expired-session-2-${runId}`),
    activeSessionsKept: count('SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?', now) === protectedBefore.activeSessions,
    orphanAlertGone: !db.prepare('SELECT 1 FROM alerts WHERE id = ?').get(ids.orphanAlertId),
    orphanCardGone: !db.prepare('SELECT 1 FROM card_submissions WHERE action_id = ?').get('orphan'),
    orphanCounterGone: !db.prepare('SELECT 1 FROM alert_counters WHERE fingerprint = ?').get('orphan'),
    oldExportGone: !db.prepare("SELECT 1 FROM cleanup_exports WHERE day = 'old-day'").get(),
    recentExportKept: Boolean(db.prepare("SELECT 1 FROM cleanup_exports WHERE day = 'recent-day'").get()),
  };
  const failedRunChecks = Object.entries(runChecks).filter(([, pass]) => !pass).map(([name]) => name);
  check('Run history, cards, counters, optional tables, sessions, orphans and old exports follow retention rules', 'all run-check flags true', failedRunChecks.length ? `failed=${failedRunChecks.join(',')}` : JSON.stringify(runChecks), failedRunChecks.length === 0);

  const adminSessionStillWorks = (await req('GET', '/api/admin/cleanup', { cookie: adminCookie })).status === 200;
  const memberSessionStillWorks = (await req('GET', '/api/auth/me', { cookie: memberCookie })).status === 200;
  check('Sessions in use stay valid after cleanup', 'admin API 200 with active session; member /auth/me 200', `adminSession=${adminSessionStillWorks} memberSession=${memberSessionStillWorks}`, adminSessionStillWorks && memberSessionStillWorks);

  const exportRows = db.prepare("SELECT * FROM cleanup_exports WHERE rule IN ('old_alerts','test_data','orphan_rows') ORDER BY id DESC").all();
  const alertExport = exportRows.find((row) => row.rule === 'old_alerts');
  let exportSummary = [];
  try { exportSummary = JSON.parse(alertExport?.payload || '[]'); } catch { exportSummary = []; }
  const exportPass = Boolean(alertExport) && alertExport.rows >= 50 && alertExport.bytes < 64 * 1024
    && exportSummary.length >= 50
    && exportSummary.every((item) => item.id && item.title && item.incidentNumber && !('payload' in item) && !('card' in item));
  check('Compact deleted-alert export is written before bulk deletion', 'cleanup_exports row for old_alerts; >=50 summaries; compact (<64KB); no full payload/card', `rows=${alertExport?.rows} bytes=${alertExport?.bytes} summaryCount=${exportSummary.length}`, exportPass);

  const logRows = db.prepare('SELECT * FROM cleanup_runs ORDER BY id').all();
  const logPass = logRows.length > 0 && logRows.every((row) => row.ran_at && row.rule && row.reason !== undefined && Number.isFinite(row.rows_deleted))
    && logRows.some((row) => row.rule === 'old_alerts' && row.rows_deleted >= 50)
    && logRows.some((row) => row.rule === 'expired_sessions' && row.rows_deleted >= 2);
  check('Every cleanup rule run is logged with time, rule, rows and reason', 'cleanup_runs has old_alerts>=50 and expired_sessions entries with time/reason', `entries=${logRows.length} sample=${JSON.stringify(logRows.slice(0, 3).map((r) => ({ rule: r.rule, rows: r.rows_deleted, reason: r.reason?.slice(0, 40) })))}`, logPass);

  const summaryAlert = db.prepare('SELECT id FROM alerts WHERE workflow_id = ? AND incident_number = ?').get(sysWorkflowId, `SYSTEM-CLEANUP-${today}`);
  check('Cleanup posts a short system-health summary', 'one SYSTEM-CLEANUP-<day> alert in system-health workflow', `systemSummary=${Boolean(summaryAlert)}`, Boolean(summaryAlert));

  // 3. Kill switch and editable settings with minimum limits.
  const killOff = await req('PATCH', '/api/admin/cleanup/settings', { cookie: adminCookie, body: { enabled: false } });
  db.prepare('INSERT INTO feedback_rate (key, window_start, count) VALUES (?, ?, 1)').run(`kill-switch-rate-${runId}`, now - 2 * DAY);
  const runWhileOff = await req('POST', '/api/admin/cleanup/run', { cookie: adminCookie, body: {} });
  const killRowKept = Boolean(db.prepare('SELECT 1 FROM feedback_rate WHERE key = ?').get(`kill-switch-rate-${runId}`));
  const killAudit = count("SELECT COUNT(*) AS n FROM audits WHERE action = 'admin.cleanup.kill_switch'");
  check('Kill switch stops cleanup and is audit-logged', 'PATCH enabled=false; cleanup run returns disabled; stale row stays; admin.cleanup.kill_switch audit exists', `patch=${killOff.status} enabled=${killOff.json?.settings?.enabled} runRan=${runWhileOff.json?.result?.ran} disabled=${runWhileOff.json?.result?.disabled} rowKept=${killRowKept} killAudit=${killAudit}`, killOff.status === 200 && killOff.json?.settings?.enabled === false && runWhileOff.json?.result?.ran === false && runWhileOff.json?.result?.disabled === true && killRowKept && killAudit >= 1);

  const bounds = await req('PATCH', '/api/admin/cleanup/settings', { cookie: adminCookie, body: { enabled: true, alertDays: 0, runHistoryDays: 0, failedAttemptDays: 99999, allowRecentAlerts: true, protectedTables: ['users'], cleanableTables: ['users'] } });
  const boundsSettings = bounds.json?.settings || {};
  const settingsAudit = count("SELECT COUNT(*) AS n FROM audits WHERE action = 'admin.cleanup.settings_updated'");
  const boundsPass = bounds.status === 200 && boundsSettings.enabled === true && boundsSettings.alertDays === 0.25 && boundsSettings.runHistoryDays === 1 && boundsSettings.failedAttemptDays === 365 && boundsSettings.allowRecentAlerts === true && !('protectedTables' in boundsSettings) && settingsAudit >= 1;
  check('Retention periods reject zero, clamp out-of-range values, ignore allow-list edits and are audit-logged', 'alertDays=0.25 min, runHistoryDays=1 min, failedAttemptDays=365 max, allowRecentAlerts=true, protected list ignored, audit row exists', `status=${bounds.status} settings=${JSON.stringify({ alertDays: boundsSettings.alertDays, runHistoryDays: boundsSettings.runHistoryDays, failedAttemptDays: boundsSettings.failedAttemptDays, allowRecentAlerts: boundsSettings.allowRecentAlerts, protectedTables: boundsSettings.protectedTables })} audit=${settingsAudit}`, boundsPass);

  // 24-hour alert protection: 202 alerts 13 hours old stay at 0.5 day unless admin allows recent alerts.
  await req('PATCH', '/api/admin/cleanup/settings', { cookie: adminCookie, body: { alertDays: 0.5, allowRecentAlerts: false } });
  const baselinePreview = await req('POST', '/api/admin/cleanup/preview', { cookie: adminCookie, body: {} });
  const baselineOldAlerts = (baselinePreview.json?.rules || []).find((r) => r.rule === 'old_alerts')?.rows || 0;
  const recentChannel = await req('POST', '/api/channels', { cookie: adminCookie, body: { teamId, name: 'recent-24h-check', visibility: 'public' } });
  const recentChannelId = recentChannel.json.channel.id;
  for (let i = 0; i < 202; i += 1) insertAlert(recentChannelId, opsWorkflowId, 'Cleanup alerts', `RECENT-${runId}-${i}`, `Recent alert ${i}`, '{}', now - 13 * HOUR + i * 1000);
  const recentBlocked = await req('POST', '/api/admin/cleanup/preview', { cookie: adminCookie, body: {} });
  const blockedOldAlerts = (recentBlocked.json?.rules || []).find((r) => r.rule === 'old_alerts')?.rows;
  await req('PATCH', '/api/admin/cleanup/settings', { cookie: adminCookie, body: { allowRecentAlerts: true } });
  const recentAllowed = await req('POST', '/api/admin/cleanup/preview', { cookie: adminCookie, body: {} });
  const allowedOldAlerts = (recentAllowed.json?.rules || []).find((r) => r.rule === 'old_alerts')?.rows;
  await req('PATCH', '/api/admin/cleanup/settings', { cookie: adminCookie, body: { alertDays: 30, allowRecentAlerts: false, failedAttemptDays: 14 } });
  check('Alerts newer than 24 hours stay unless an admin allows recent-alert deletion', 'preview old_alerts unchanged when off; +2 when recent-alert deletion is allowed', `baseline=${baselineOldAlerts} blocked=${blockedOldAlerts} allowed=${allowedOldAlerts}`, blockedOldAlerts === baselineOldAlerts && allowedOldAlerts === baselineOldAlerts + 2);

  // 4. Cleanup write budget stop and next-day continuation.
  const budgetChannel = await req('POST', '/api/channels', { cookie: adminCookie, body: { teamId, name: 'cleanup-budget-check', visibility: 'public' } });
  const budgetChannelId = budgetChannel.json.channel.id;
  for (let i = 0; i < 402; i += 1) insertAlert(budgetChannelId, opsWorkflowId, 'Cleanup alerts', `BUDGET-CLEAN-${runId}-${i}`, `Budget alert ${i}`, '{}', now - 90 * DAY + i * 1000);
  const overview = await req('GET', '/api/admin/cleanup', { cookie: adminCookie });
  const limit = Number(overview.json?.cleanupBudget?.limit || 0);
  const stateRow = db.prepare('SELECT * FROM cleanup_state WHERE id = 1').get();
  if (stateRow) db.prepare('UPDATE cleanup_state SET day = ?, writes = ? WHERE id = 1').run(today, Math.max(0, limit - 4));
  else db.prepare('INSERT INTO cleanup_state (id, day, writes, last_run_at, last_status, updated_at) VALUES (1, ?, ?, ?, ?, ?)').run(today, Math.max(0, limit - 4), now, 'ok', now);
  const beforeBudgetCount = count('SELECT COUNT(*) AS n FROM alerts WHERE channel_id = ?', budgetChannelId);
  const budgetRun = await req('POST', '/api/admin/cleanup/run', { cookie: adminCookie, body: {} });
  await new Promise((resolve) => setTimeout(resolve, 250));
  const afterBudgetCount = count('SELECT COUNT(*) AS n FROM alerts WHERE channel_id = ?', budgetChannelId);
  const budgetResult = budgetRun.json?.result || {};
  const warningAlert = db.prepare('SELECT id FROM alerts WHERE workflow_id = ? AND incident_number = ?').get(sysWorkflowId, `SYSTEM-CLEANUP-WARN-${today}`);
  const budgetStopPass = budgetRun.status === 200 && budgetResult.ran && budgetResult.budgetReached && budgetResult.writesUsed <= limit
    && beforeBudgetCount - afterBudgetCount === 1
    && budgetResult.remainingEligible > 0 && warningAlert;
  check('Cleanup stops at its daily write budget and posts a cannot-keep-up warning', 'budgetReached=true; writesUsed<=limit; only 1 alert deleted with 4 writes left; warning alert posted', `status=${budgetRun.status} ran=${budgetResult.ran} budgetReached=${budgetResult.budgetReached} writes=${budgetResult.writesUsed}/${limit} deleted=${beforeBudgetCount - afterBudgetCount} remaining=${budgetResult.remainingEligible} warning=${Boolean(warningAlert)}`, budgetStopPass);

  // Simulate the next UTC day: cleanup state resets and deletes the next batch.
  db.prepare("UPDATE cleanup_state SET day = '2000-01-01', writes = 0 WHERE id = 1").run();
  const nextDayRun = await req('POST', '/api/admin/cleanup/run', { cookie: adminCookie, body: {} });
  const nextDayResult = nextDayRun.json?.result || {};
  const afterNextDayCount = count('SELECT COUNT(*) AS n FROM alerts WHERE channel_id = ?', budgetChannelId);
  const nextDayPass = nextDayRun.status === 200 && nextDayResult.ran && afterBudgetCount - afterNextDayCount >= 200 && afterNextDayCount === 201;
  check('Cleanup continues on the next UTC day after the write budget reset', 'next run deletes the next batch (>=200); newest 200 alerts per channel remain', `status=${nextDayRun.status} ran=${nextDayResult.ran} writes=${nextDayResult.writesUsed}/${nextDayResult.cleanupBudget} deleted=${afterBudgetCount - afterNextDayCount} channelRemaining=${afterNextDayCount} eligibleRemaining=${nextDayResult.remainingEligible}`, nextDayPass);

  // 5. Under load: concurrent webhooks and a cleanup preview/run must not fail.
  const protectedBeforeLoad = {
    users: count('SELECT COUNT(*) AS n FROM users'),
    teams: count('SELECT COUNT(*) AS n FROM teams'),
    channels: count('SELECT COUNT(*) AS n FROM channels'),
    workflows: count('SELECT COUNT(*) AS n FROM workflows'),
    feedback: count('SELECT COUNT(*) AS n FROM feedback'),
  };
  const alertsBeforeLoad = count('SELECT COUNT(*) AS n FROM alerts');
  const loadRequests = [];
  for (let i = 0; i < 40; i += 1) {
    loadRequests.push(req('POST', opsHook, { csrf: false, body: { title: `Load alert ${i}`, message: `Load ${i}`, incident_number: `LOAD-${runId}-${i}`, severity: 'Info' } }));
  }
  loadRequests.push(req('POST', '/api/admin/cleanup/preview', { cookie: adminCookie, body: {} }));
  loadRequests.push(req('POST', '/api/admin/cleanup/run', { cookie: adminCookie, body: {} }));
  const loadResponses = await Promise.all(loadRequests);
  const hookResponses = loadResponses.slice(0, 40);
  const alertsAfterLoad = count('SELECT COUNT(*) AS n FROM alerts WHERE incident_number LIKE ?', `LOAD-${runId}-%`);
  const protectedAfterLoad = {
    users: count('SELECT COUNT(*) AS n FROM users'),
    teams: count('SELECT COUNT(*) AS n FROM teams'),
    channels: count('SELECT COUNT(*) AS n FROM channels'),
    workflows: count('SELECT COUNT(*) AS n FROM workflows'),
    feedback: count('SELECT COUNT(*) AS n FROM feedback'),
  };
  const alertsAfterTotal = count('SELECT COUNT(*) AS n FROM alerts');
  const loadPass = hookResponses.filter((r) => r.status === 202).length === 40
    && loadResponses[40].status === 200 && loadResponses[41].status === 200
    && alertsAfterLoad === 40
    && JSON.stringify(protectedBeforeLoad) === JSON.stringify(protectedAfterLoad)
    && alertsAfterTotal > 0;
  check('Cleanup and webhooks work together under load', '40 concurrent webhooks 202; preview/run 200; 40 load alerts stored; protected counts unchanged', `webhook202=${hookResponses.filter((r) => r.status === 202).length}/40 preview=${loadResponses[40].status} run=${loadResponses[41].status} loadAlerts=${alertsAfterLoad} alertsBefore=${alertsBeforeLoad} alertsAfter=${alertsAfterTotal} protectedSame=${JSON.stringify(protectedBeforeLoad) === JSON.stringify(protectedAfterLoad)}`, loadPass);

  const logsForLoad = db.prepare('SELECT COUNT(*) AS n FROM cleanup_runs').get().n;
  const fatalErrors = results.filter((r) => !r.pass).length;
  console.log(`\nCleanup log rows: ${logsForLoad}; failed checks: ${fatalErrors}`);
} catch (error) {
  console.error('CLEANUP TEST ERROR:', error?.stack || error);
  failed += 1;
} finally {
  try { db?.close(); } catch { /* ignore */ }
  await stopServer();
}

console.log(`\nSUMMARY: ${results.filter((r) => r.pass).length}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
