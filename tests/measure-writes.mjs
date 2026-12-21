#!/usr/bin/env node
/**
 * Measures database rows written for the workloads in docs/DB_WRITES.md.
 *
 * Starts a fresh local server, installs SQLite triggers that count every row
 * inserted, updated and deleted on application tables, and reports both:
 *   - data rows changed (SQLite rows)
 *   - estimated D1 rows written, counting indexes on the changed table
 *     (a conservative estimate: every index on the table is counted).
 *
 * Usage: node tests/measure-writes.mjs [--out .tmp/writes.json]
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const outArgIndex = process.argv.indexOf('--out');
const outFile = outArgIndex > 0 ? process.argv[outArgIndex + 1] : '';
const dataDir = path.join(root, '.tmp', `measure-writes-${runId}`);
fs.mkdirSync(dataDir, { recursive: true });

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
const logs = [];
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
    ALLOW_DB_WRITE_BENCHMARK: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
proc.stdout.on('data', (chunk) => logs.push(String(chunk)));
proc.stderr.on('data', (chunk) => logs.push(String(chunk)));

async function stopServer() {
  if (proc.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 3000);
    proc.once('exit', () => { clearTimeout(timer); resolve(); });
    try { proc.kill('SIGTERM'); } catch { clearTimeout(timer); resolve(); }
  });
}

async function request(method, route, { body, rawBody, cookie = '', csrf = true, headers = {} } = {}) {
  const h = { Accept: 'application/json', ...headers };
  if (rawBody !== undefined) h['Content-Type'] = 'application/json';
  else if (body !== undefined) h['Content-Type'] = 'application/json';
  if (cookie) h.Cookie = cookie;
  if (csrf && method !== 'GET' && method !== 'HEAD') h['X-Requested-With'] = 'FlowTeams';
  const res = await fetch(`${base}${route}`, {
    method,
    headers: h,
    body: rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  let nextCookie = cookie;
  for (const line of setCookies) {
    const first = line.split(';')[0];
    if (first.startsWith('ft_session=')) nextCookie = first.endsWith('ft_session=') ? '' : first;
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers, cookie: nextCookie };
}

function cookieClient() {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async req(method, route, options = {}) {
      const result = await request(method, route, { ...options, cookie });
      cookie = result.cookie;
      return result;
    },
  };
}

let measureDb;
const indexCache = new Map();

function indexCount(table) {
  if (indexCache.has(table)) return indexCache.get(table);
  const list = measureDb.prepare(`PRAGMA index_list(${JSON.stringify(table)})`).all();
  indexCache.set(table, list.length);
  return list.length;
}

function installTriggers() {
  measureDb.exec('DROP TABLE IF EXISTS _w; CREATE TABLE _w (tbl TEXT NOT NULL, op TEXT NOT NULL);');
  const tables = measureDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '_w'").all()
    .map((row) => row.name);
  const statements = [];
  for (const table of tables) {
    for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
      const tag = op === 'INSERT' ? 'ins' : op === 'UPDATE' ? 'upd' : 'del';
      statements.push(`CREATE TRIGGER IF NOT EXISTS _w_${tag}_${table} AFTER ${op} ON ${table} BEGIN INSERT INTO _w (tbl, op) VALUES ('${table}', '${tag}'); END;`);
    }
  }
  measureDb.exec(statements.join('\n'));
}

function resetCounts() {
  measureDb.exec('DELETE FROM _w;');
}

function readCounts() {
  const rows = measureDb.prepare('SELECT tbl, op, COUNT(*) AS n FROM _w GROUP BY tbl, op').all();
  const tables = new Map();
  let dataRows = 0;
  let d1Rows = 0;
  for (const row of rows) {
    const n = Number(row.n) || 0;
    const cost = 1 + indexCount(row.tbl);
    dataRows += n;
    d1Rows += n * cost;
    const entry = tables.get(row.tbl) || { insert: 0, update: 0, delete: 0, estD1: 0 };
    entry[row.op === 'ins' ? 'insert' : row.op === 'upd' ? 'update' : 'delete'] += n;
    entry.estD1 += n * cost;
    tables.set(row.tbl, entry);
  }
  const ranked = [...tables.entries()]
    .map(([table, entry]) => ({ table, ...entry }))
    .sort((a, b) => b.estD1 - a.estD1);
  return { dataRows, estD1Rows: d1Rows, ranked };
}

const results = {};
let owner;
let workflowId;
let workflowUrl;
let ownerEmail;
let ownerPassword = 'FlowTeams-QA-Bench-9!';

try {
  if (!(await waitForHealth(base))) throw new Error('Server did not start.');
  measureDb = new Database(path.join(dataDir, 'flowteams.db'));
  measureDb.pragma('busy_timeout = 5000');

  // Setup: account, team, channel, normal workflow, and new-account workflow.
  owner = cookieClient();
  ownerEmail = `bench-${runId}@example.com`;
  const signup = await owner.req('POST', '/api/auth/signup', { body: { name: 'Bench Owner', email: ownerEmail, password: ownerPassword } });
  if (signup.status !== 201) throw new Error(`signup ${signup.status}`);
  const team = await owner.req('POST', '/api/teams', { body: { name: `Bench Team ${runId}` } });
  const teamId = team.json.team.id;
  const channel = await owner.req('POST', '/api/channels', { body: { teamId, name: 'ops', visibility: 'public' } });
  const channelId = channel.json.channel.id;
  const workflow = await owner.req('POST', '/api/workflows', { body: { teamId, channelId, name: 'Bench alerts' } });
  workflowId = workflow.json.workflow.id;
  workflowUrl = workflow.json.workflow.url || `/api/hooks/${workflowId}/${String(workflow.json.workflow.url || '').split('/').pop()}`;
  if (workflowUrl.startsWith('/')) workflowUrl = workflowUrl;
  else workflowUrl = new URL(workflowUrl).pathname;

  const newChannel = await owner.req('POST', '/api/channels', { body: { teamId, name: 'new-accounts', visibility: 'public' } });
  const newWorkflow = await owner.req('POST', '/api/workflows', { body: { teamId, channelId: newChannel.json.channel.id, name: 'new-account' } });
  if (newWorkflow.status !== 201) throw new Error('new-account workflow setup failed');

  installTriggers();

  // 1. 50 alerts
  resetCounts();
  for (let i = 0; i < 50; i += 1) {
    const res = await request('POST', workflowUrl, {
      body: { title: `Bench alert ${i}`, message: `Message ${i}`, severity: 'Info', incident_number: `BENCH-${runId}-${i}`, status: 'triggered' },
    });
    if (res.status !== 202) throw new Error(`alert ${i} status ${res.status}`);
  }
  results.alerts50 = readCounts();

  // 2. 10 sign-ins
  resetCounts();
  for (let i = 0; i < 10; i += 1) {
    const res = await request('POST', '/api/auth/login', { body: { email: ownerEmail, password: ownerPassword } });
    if (res.status !== 200) throw new Error(`login ${i} status ${res.status}`);
  }
  results.signins10 = readCounts();

  // 3. 150 rapid requests from one IP (webhook with an invalid JSON body)
  resetCounts();
  const rapid = await Promise.all(Array.from({ length: 150 }, () => request('POST', workflowUrl, {
    rawBody: '{invalid-json',
  })));
  results.rapid150 = readCounts();
  results.rapid150.rejected400 = rapid.filter((r) => r.status === 400).length;
  results.rapid150.other = rapid.filter((r) => r.status !== 400).length;

  // 4. One hour idle with an uptime monitor: 60 health checks, one per minute.
  resetCounts();
  for (let i = 0; i < 60; i += 1) {
    const res = await request('GET', '/api/health');
    if (res.status !== 200) throw new Error(`health ${i} status ${res.status}`);
  }
  results.idleUptime = readCounts();

  // 5. Feedback flow
  resetCounts();
  const feedback = await request('POST', '/api/feedback', {
    body: { rating: 5, email: `fb-${runId}@example.com`, comment: 'Write benchmark', website: '', startedAt: Date.now() - 3000 },
  });
  if (feedback.status !== 201) throw new Error(`feedback status ${feedback.status}: ${feedback.text}`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  results.feedback = readCounts();

  // 6. New-account flow (signup creates the new-account alert)
  resetCounts();
  const newSignup = await request('POST', '/api/auth/signup', {
    body: { name: 'Bench New User', email: `new-${runId}@example.com`, password: 'FlowTeams-QA-New-9!' },
  });
  if (newSignup.status !== 201) throw new Error(`new signup status ${newSignup.status}: ${newSignup.text}`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  results.newAccount = readCounts();

  // 7. GET page loads (bootstrap + health) must be read-only
  resetCounts();
  for (let i = 0; i < 25; i += 1) {
    const res = await owner.req('GET', '/api/bootstrap');
    if (res.status !== 200) throw new Error(`bootstrap status ${res.status}`);
  }
  results.pageLoads = readCounts();

  const summary = {
    runAt: new Date().toISOString(),
    dataDir,
    order: ['alerts50', 'signins10', 'rapid150', 'idleUptime', 'feedback', 'newAccount', 'pageLoads'],
    results,
  };
  const json = JSON.stringify(summary, null, 2);
  if (outFile) {
    fs.writeFileSync(path.join(root, outFile), `${json}\n`);
  }
  console.log(json);
} finally {
  try { measureDb?.close(); } catch { /* ignore */ }
  await stopServer();
  if (logs.length && process.env.DEBUG_BENCH) console.error(logs.join(''));
}
