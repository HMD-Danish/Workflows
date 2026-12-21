#!/usr/bin/env node
/**
 * New-account alert test.
 *
 * Starts a temporary Node server with a fresh database, creates a team with a
 * private channel named "new-accounts" and a workflow named "new-account", then
 * signs up accounts and verifies that each sign-up posts one alert into the channel.
 *
 *   node tests/new-account-test.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN_ID = Date.now().toString(36);
const results = [];
let failed = 0;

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

async function waitForHealth(base, timeoutMs = 12000) {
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

function startServer(port, dataDir) {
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
      PUBLIC_URL: `http://127.0.0.1:${port}`,
      FEEDBACK_RETRY_MS: '600000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', (chunk) => logs.push(String(chunk)));
  proc.stderr.on('data', (chunk) => logs.push(String(chunk)));
  return { proc, logs };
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
    async req(urlPath, { method = 'GET', body } = {}) {
      const headers = {};
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (method !== 'GET') headers['X-Requested-With'] = 'FlowTeams';
      if (cookie) headers.Cookie = cookie;
      const res = await fetch(`${base}${urlPath}`, {
        method,
        headers,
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
  };
}

function cardFacts(alert) {
  const body = alert?.card?.body || [];
  const set = body.find((item) => item?.type === 'FactSet');
  const out = {};
  for (const fact of set?.facts || []) out[fact.title] = fact.value;
  return out;
}

function cardTitle(alert) {
  const block = (alert?.card?.body || []).find((item) => item?.type === 'TextBlock');
  return String(block?.text || '').replace(/\*\*/g, '');
}

const OWNER_PASSWORD = 'FlowTeams-Owner-9!';
const NEW_PASSWORD = 'FlowTeams-New-9!';
const dataDir = path.join(root, '.tmp', `new-account-test-${RUN_ID}`);
fs.mkdirSync(dataDir, { recursive: true });
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = startServer(port, dataDir);

try {
  if (!(await waitForHealth(base))) throw new Error('Server did not start.');

  // Setup: the first sign-up happens before any workflow exists and must still succeed.
  const owner = cookieClient(base);
  const ownerEmail = `new-account-owner-${RUN_ID}@example.com`;
  const signupOwner = await owner.req('/api/auth/signup', { method: 'POST', body: { name: 'Owner User', email: ownerEmail, password: OWNER_PASSWORD } });
  check('Setup: owner sign-up succeeds before any alert workflow exists', '201 role user', `${signupOwner.status} role=${signupOwner.json?.user?.role}`, signupOwner.status === 201 && signupOwner.json?.user?.role === 'user');

  const teamRes = await owner.req('/api/teams', { method: 'POST', body: { name: `New Accounts Team ${RUN_ID}` } });
  const teamId = teamRes.json?.team?.id;
  const channelRes = await owner.req('/api/channels', { method: 'POST', body: { teamId, name: 'new-accounts', visibility: 'private', description: 'New account alerts' } });
  const channelId = channelRes.json?.channel?.id;
  const workflowRes = await owner.req('/api/workflows', { method: 'POST', body: { teamId, channelId, name: 'new-account' } });
  const workflowId = workflowRes.json?.workflow?.id;
  check('Setup: #new-accounts channel and new-account workflow exist', 'channel and workflow created', `team=${Boolean(teamId)} channel=${channelId} workflow=${workflowId}`, Boolean(teamId && channelId && workflowId));

  const emptyAlerts = await owner.req(`/api/channels/${channelId}/alerts`);
  check('Channel starts empty', '200 with 0 alerts', `${emptyAlerts.status} alerts=${emptyAlerts.json?.alerts?.length}`, emptyAlerts.status === 200 && emptyAlerts.json?.alerts?.length === 0);

  // Sign-up 1: Alice.
  const aliceEmail = `alice-${RUN_ID}@example.com`;
  const alice = cookieClient(base);
  const signupAlice = await alice.req('/api/auth/signup', { method: 'POST', body: { name: 'Alice Example', email: aliceEmail, password: NEW_PASSWORD } });
  check('New account Alice: sign-up returns 201, role user, no password in response', '201; role user; no password/hash in body', `${signupAlice.status} role=${signupAlice.json?.user?.role}`, signupAlice.status === 201 && signupAlice.json?.user?.role === 'user' && !/password|hash/i.test(signupAlice.text));

  const alerts1 = await owner.req(`/api/channels/${channelId}/alerts`);
  const aliceAlert = alerts1.json?.alerts?.[0];
  const aliceFacts = cardFacts(aliceAlert);
  const aliceText = JSON.stringify(aliceAlert || {});
  check('Alice alert appears in #new-accounts with workflow, email, name and time', 'alert from new-account; title New account: Alice Example; facts Name/Email/Time', `${alerts1.status} count=${alerts1.json?.alerts?.length} workflow=${aliceAlert?.workflowName} title=${cardTitle(aliceAlert)} facts=${JSON.stringify(aliceFacts)}`, alerts1.status === 200 && alerts1.json?.alerts?.length === 1 && aliceAlert?.workflowName === 'new-account' && aliceAlert?.workflowId === workflowId && /^New account: Alice Example$/.test(cardTitle(aliceAlert)) && aliceFacts.Name === 'Alice Example' && aliceFacts.Email === aliceEmail && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/.test(aliceFacts['Time (UTC)'] || ''));
  check('Alice alert does not contain password or hash fields', 'no password, password_hash, scrypt or PBKDF2 text in alert JSON', `leak=${/password|password_hash|scrypt|pbkdf2/i.test(aliceText)}`, !/password|password_hash|scrypt|pbkdf2/i.test(aliceText));

  const wfView = await owner.req(`/api/workflows/${workflowId}?limit=5`);
  const latestRun = wfView.json?.runs?.[0];
  check('Workflow run history records the signup delivery', 'latest run source=signup, status 202, card for Alice, no password', `${wfView.status} source=${latestRun?.source} status=${latestRun?.statusCode} runId=${latestRun?.id}`, wfView.status === 200 && latestRun?.source === 'signup' && latestRun?.statusCode === 202 && /Alice Example/.test(latestRun?.payload || '') && !/password/i.test(latestRun?.payload || ''));

  // Failed and duplicate sign-ups must not create alerts.
  const weak = await cookieClient(base).req('/api/auth/signup', { method: 'POST', body: { name: 'Weak User', email: `weak-${RUN_ID}@example.com`, password: 'password123' } });
  const dup = await cookieClient(base).req('/api/auth/signup', { method: 'POST', body: { name: 'Copy Alice', email: `  ${aliceEmail.toUpperCase()} `, password: NEW_PASSWORD } });
  const alertsAfterBad = await owner.req(`/api/channels/${channelId}/alerts`);
  check('Weak and duplicate sign-ups do not send alerts', 'weak 400; duplicate 409; alert count stays 1', `weak=${weak.status} dup=${dup.status} count=${alertsAfterBad.json?.alerts?.length}`, weak.status === 400 && dup.status === 409 && alertsAfterBad.json?.alerts?.length === 1);

  // Sign-up 2: Bob adds exactly one new alert and keeps Alice's alert.
  const bobEmail = `bob-${RUN_ID}@example.com`;
  const bob = cookieClient(base);
  const signupBob = await bob.req('/api/auth/signup', { method: 'POST', body: { name: 'Bob Example', email: bobEmail, password: NEW_PASSWORD } });
  const alerts2 = await owner.req(`/api/channels/${channelId}/alerts`);
  const list2 = alerts2.json?.alerts || [];
  const bobAlert = list2[list2.length - 1];
  const bobFacts = cardFacts(bobAlert);
  check('Bob sign-up adds one alert with Bob email and keeps Alice alert', 'count=2; newest Bob; older Alice', `${signupBob.status} count=${list2.length} newest=${bobFacts.Email} older=${cardFacts(list2[0]).Email}`, signupBob.status === 201 && list2.length === 2 && bobFacts.Email === bobEmail && bobFacts.Name === 'Bob Example' && cardFacts(list2[0]).Email === aliceEmail);

  const bobAccess = await bob.req(`/api/channels/${channelId}/alerts`);
  check('Private #new-accounts channel is not readable by a non-member', '404', bobAccess.status, bobAccess.status === 404);

  // Turning the workflow off stops alerts but never blocks sign-up.
  const off = await owner.req(`/api/workflows/${workflowId}/toggle`, { method: 'POST', body: {} });
  const carolEmail = `carol-${RUN_ID}@example.com`;
  const signupCarol = await cookieClient(base).req('/api/auth/signup', { method: 'POST', body: { name: 'Carol Example', email: carolEmail, password: NEW_PASSWORD } });
  const alertsOff = await owner.req(`/api/channels/${channelId}/alerts`);
  check('Workflow off: sign-up succeeds, no alert sent', 'workflow active=false; sign-up 201; alert count stays 2', `active=${off.json?.workflow?.active} signup=${signupCarol.status} count=${alertsOff.json?.alerts?.length}`, off.status === 200 && off.json?.workflow?.active === false && signupCarol.status === 201 && alertsOff.json?.alerts?.length === 2);

  const on = await owner.req(`/api/workflows/${workflowId}/toggle`, { method: 'POST', body: {} });
  const daveEmail = `dave-${RUN_ID}@example.com`;
  const signupDave = await cookieClient(base).req('/api/auth/signup', { method: 'POST', body: { name: 'Dave Example', email: daveEmail, password: NEW_PASSWORD } });
  const alertsFinal = await owner.req(`/api/channels/${channelId}/alerts`);
  const finalList = alertsFinal.json?.alerts || [];
  const daveFacts = cardFacts(finalList[finalList.length - 1]);
  check('Workflow back on: next sign-up sends alert again', 'workflow active=true; sign-up 201; count=3; newest Dave', `active=${on.json?.workflow?.active} signup=${signupDave.status} count=${finalList.length} newest=${daveFacts.Email}`, on.status === 200 && on.json?.workflow?.active === true && signupDave.status === 201 && finalList.length === 3 && daveFacts.Email === daveEmail && daveFacts.Name === 'Dave Example');
} finally {
  await stopServer(server);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\nSUMMARY: ${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
