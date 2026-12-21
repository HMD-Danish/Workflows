#!/usr/bin/env node
/**
 * Integration checks for the database write budget:
 *   - Admin > System meter returns rows written, limit and top writers
 *   - 70% warning posts once to the #system-health workflow
 *   - 90% low-write mode pauses run history but alert delivery still works
 *   - 100% paused mode returns 503 + Retry-After from the webhook, sign-in still works
 *   - failed webhook threshold writes one security event, not one per request
 *
 * Usage: node tests/db-writes-test.mjs
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const dataDir = path.join(root, '.tmp', `db-writes-${runId}`);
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
    WRITE_DAILY_LIMIT: '100',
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

const adminEmail = `budget-${runId}@example.com`;
const adminPassword = 'FlowTeams-Budget-9!';
let adminCookie = '';
let opsHook = '';
let systemChannelId = '';

try {
  if (!(await waitForHealth(base))) throw new Error('Server did not start.');
  const db = new Database(path.join(dataDir, 'flowteams.db'));
  db.pragma('busy_timeout = 5000');

  const signup = await req('POST', '/api/auth/signup', { body: { name: 'Budget Admin', email: adminEmail, password: adminPassword } });
  if (signup.status !== 201) throw new Error(`signup ${signup.status}`);
  db.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(adminEmail);

  const memberEmail = `member-${runId}@example.com`;
  const memberPassword = 'FlowTeams-Member-9!';
  const memberSignup = await req('POST', '/api/auth/signup', { body: { name: 'Budget Member', email: memberEmail, password: memberPassword } });
  if (memberSignup.status !== 201) throw new Error(`member signup ${memberSignup.status}`);

  const login = await req('POST', '/api/auth/login', { body: { email: adminEmail, password: adminPassword } });
  adminCookie = login.cookie;
  if (login.status !== 200) throw new Error(`admin login ${login.status}`);

  const team = await req('POST', '/api/teams', { cookie: adminCookie, body: { name: `Budget Team ${runId}` } });
  const teamId = team.json.team.id;
  const ops = await req('POST', '/api/channels', { cookie: adminCookie, body: { teamId, name: 'ops', visibility: 'public' } });
  const workflow = await req('POST', '/api/workflows', { cookie: adminCookie, body: { teamId, channelId: ops.json.channel.id, name: 'Budget alerts' } });
  const workflowId = workflow.json.workflow.id;
  const rawUrl = workflow.json.workflow.url || '';
  opsHook = rawUrl.startsWith('http') ? new URL(rawUrl).pathname : rawUrl;

  const systemChannel = await req('POST', '/api/channels', { cookie: adminCookie, body: { teamId, name: 'system-health', visibility: 'public' } });
  systemChannelId = systemChannel.json.channel.id;
  const systemWorkflow = await req('POST', '/api/workflows', { cookie: adminCookie, body: { teamId, channelId: systemChannelId, name: 'system-health' } });
  if (systemWorkflow.status !== 201) throw new Error('system-health workflow setup failed');

  // Security threshold: 10 wrong-password attempts -> one security event and one lockout.
  const auditsBefore = db.prepare('SELECT COUNT(*) AS n FROM audits').get().n;
  const failStatuses = [];
  for (let i = 0; i < 10; i += 1) {
    const failure = await req('POST', '/api/auth/login', { body: { email: adminEmail, password: 'Wrong-Password-9!' } });
    failStatuses.push(failure.status);
  }
  const securityEvents = db.prepare("SELECT COUNT(*) AS n FROM audits WHERE action = 'security.login_locked'").get().n;
  const auditsAfter = db.prepare('SELECT COUNT(*) AS n FROM audits').get().n;
  check('Failed sign-in threshold writes one security event', '1 security.login_locked row from 10 failed requests; 401 then 429', `events=${securityEvents} auditRowsAdded=${auditsAfter - auditsBefore} statuses=${failStatuses.join(',')}`, securityEvents === 1 && auditsAfter - auditsBefore === 1 && failStatuses.filter((s) => s === 401).length === 5 && failStatuses.slice(5).every((s) => s === 429));

  // Admin System meter.
  const meter0 = await req('GET', '/api/admin/system', { cookie: adminCookie });
  const m0 = meter0.json || {};
  check('Admin System meter returns usage and top writers', '200; limit=100; rowsWritten > 0; topWriters array', `status=${meter0.status} rows=${m0.rowsWritten} limit=${m0.limit} writers=${(m0.topWriters || []).map((w) => `${w.name}:${w.rows}`).join(',')}`, meter0.status === 200 && m0.limit === 100 && m0.rowsWritten > 0 && Array.isArray(m0.topWriters) && m0.topWriters.length > 0 && m0.resetsAt);

  // Send alerts until the meter reaches warning, low-write and paused modes.
  let sawWarning = false;
  let sawLow = false;
  let sawPaused = false;
  let systemAlertCount = 0;
  let lowAlertWorked = false;
  let lowRunPaused = false;
  let pausedResponse = null;
  let signInWhilePaused = null;
  let systemPostCountAtFirstWarning = 0;
  let alertsSent = 0;

  for (let i = 0; i < 80; i += 1) {
    if (sawPaused) break;
    const alertRes = await req('POST', opsHook, { body: { title: `Budget alert ${i}`, message: `Message ${i}`, incident_number: `BUDGET-${runId}-${i}`, severity: 'Info' }, csrf: false });
    alertsSent += 1;
    await new Promise((resolve) => setTimeout(resolve, 60));
    const meter = await req('GET', '/api/admin/system', { cookie: adminCookie });
    const data = meter.json || {};
    if (data.warning && !sawWarning) {
      sawWarning = true;
      systemAlertCount = db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE incident_number = ?").get(`SYSTEM-WRITES-${new Date().toISOString().slice(0, 10)}`).n;
      systemPostCountAtFirstWarning = systemAlertCount;
      await new Promise((resolve) => setTimeout(resolve, 120));
      systemAlertCount = db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE incident_number = ?").get(`SYSTEM-WRITES-${new Date().toISOString().slice(0, 10)}`).n;
    }
    if (data.mode === 'low' && !sawLow) {
      sawLow = true;
      const runsBefore = db.prepare('SELECT COUNT(*) AS n FROM runs WHERE workflow_id = ?').get(workflowId).n;
      const alertsBefore = db.prepare('SELECT COUNT(*) AS n FROM alerts WHERE workflow_id = ?').get(workflowId).n;
      const lowRes = await req('POST', opsHook, { body: { title: `Low mode alert ${i}`, message: 'Still delivered', incident_number: `LOW-${runId}`, severity: 'Info' }, csrf: false });
      lowAlertWorked = lowRes.status === 202;
      const runsAfter = db.prepare('SELECT COUNT(*) AS n FROM runs WHERE workflow_id = ?').get(workflowId).n;
      const alertsAfter = db.prepare('SELECT COUNT(*) AS n FROM alerts WHERE workflow_id = ?').get(workflowId).n;
      lowRunPaused = runsAfter === runsBefore && alertsAfter === alertsBefore + 1;
      alertsSent += 1;
    }
    if (data.mode === 'paused' && !sawPaused) {
      sawPaused = true;
      pausedResponse = await req('POST', opsHook, { body: { title: 'Paused alert', message: 'Must be 503', incident_number: `PAUSED-${runId}`, severity: 'Info' }, csrf: false });
      signInWhilePaused = await req('POST', '/api/auth/login', { body: { email: memberEmail, password: memberPassword } });
    }
  }

  check('Budget reaches 70% warning and posts once to system-health', 'warning seen; one SYSTEM-WRITES alert', `warning=${sawWarning} alerts=${alertsSent} systemAlerts=${systemAlertCount} atWarning=${systemPostCountAtFirstWarning}`, sawWarning && systemAlertCount === 1 && systemPostCountAtFirstWarning <= 1);
  check('Low-write mode pauses run history but delivers the alert', 'low mode seen; alert 202; no new run row; one new alert row', `low=${sawLow} alertWorked=${lowAlertWorked} runPaused=${lowRunPaused}`, sawLow && lowAlertWorked && lowRunPaused);
  check('Paused mode returns webhook 503 with Retry-After and keeps sign-in working', 'paused seen; webhook 503 + Retry-After > 0 + clear message; login 200', `paused=${sawPaused} webhook=${pausedResponse?.status} retryAfter=${pausedResponse?.headers?.get('retry-after')} error=${pausedResponse?.json?.error || ''} login=${signInWhilePaused?.status}`, sawPaused && pausedResponse?.status === 503 && Number(pausedResponse?.headers?.get('retry-after')) > 0 && /paused/i.test(pausedResponse?.json?.error || '') && signInWhilePaused?.status === 200);

  const meterEnd = await req('GET', '/api/admin/system', { cookie: adminCookie });
  const me = meterEnd.json || {};
  check('Admin System meter shows paused state with top writers', 'mode=paused; percent >= 100; topWriters present', `mode=${me.mode} percent=${me.percent} rows=${me.rowsWritten} writers=${(me.topWriters || []).length}`, meterEnd.status === 200 && me.mode === 'paused' && me.percent >= 100 && Array.isArray(me.topWriters) && me.topWriters.length > 0);

  db.close();
} finally {
  await stopServer();
}

console.log(`\nSUMMARY: ${results.filter((r) => r.pass).length}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
