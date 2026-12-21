#!/usr/bin/env node
/**
 * FlowTeams admin role, Admin API and 2FA tests (local, self-contained).
 *
 *   node tests/admin-test.mjs
 *
 * Starts a local Node server with a temporary DATA_DIR, creates normal accounts, runs the
 * one-time promotion script for one existing account, and checks every requirement:
 * promotion, re-login, role checks, sign-up never makes admins, non-admin 403 on every
 * admin route, password re-auth, last-admin protection, 2FA (TOTP), workflow URL privacy,
 * feedback + CSV, audit log and admin rate limiting.
 *
 * Passwords, cookies and webhook secrets are never printed. Exit code 1 on any failure.
 */
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { totpCode } from '../server/totp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const results = [];

function check(name, expected, actual, pass) {
  results.push({ name, expected, actual, pass: Boolean(pass) });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}\n       expected: ${expected}\n       actual:   ${String(actual).slice(0, 200)}`);
}

function safe(value) {
  return String(value ?? '').replace(/https?:\/\/\S+/g, '<redacted-url>').slice(0, 180);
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

function startServer(port, dataDir, extraEnv = {}) {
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
      ...extraEnv,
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
    get cookie() { return cookie; },
    setCookie(value) { cookie = value; },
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
      return { status: res.status, json, text, headers: res.headers };
    },
  };
}

const PASSWORD_ADMIN = 'FlowTeams-Admin-9!';
const PASSWORD_USER = 'FlowTeams-User-9!';
const PASSWORD_OTHER = 'FlowTeams-Other-9!';

const dataDir = path.join(root, '.tmp', `admin-test-${RUN_ID}`);
fs.mkdirSync(dataDir, { recursive: true });
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = startServer(port, dataDir);
let secondServer = null;

try {
  if (!(await waitForHealth(base))) throw new Error('Server did not start.');

  // ------------------------------------------------------------ setup accounts
  const admin = cookieClient(base);
  const normal = cookieClient(base);
  const extra = cookieClient(base);
  const adminEmail = `admin-${RUN_ID}@example.com`;
  const normalEmail = `normal-${RUN_ID}@example.com`;
  const adminName = 'Admin Candidate';

  const signupAdmin = await admin.req('/api/auth/signup', { method: 'POST', body: { name: adminName, email: adminEmail, password: PASSWORD_ADMIN } });
  check('Setup: create existing account', '201 and role user', `${signupAdmin.status} role=${signupAdmin.json?.user?.role}`, signupAdmin.status === 201 && signupAdmin.json?.user?.role === 'user');
  const adminId = signupAdmin.json?.user?.id;

  const signupNormal = await normal.req('/api/auth/signup', { method: 'POST', body: { name: 'Normal User', email: normalEmail, password: PASSWORD_USER } });
  check('Setup: create normal account', '201 and role user', `${signupNormal.status} role=${signupNormal.json?.user?.role}`, signupNormal.status === 201 && signupNormal.json?.user?.role === 'user');
  const normalId = signupNormal.json?.user?.id;

  // Teams, channel, workflow owned by the future admin. They must survive promotion unchanged.
  const teamRes = await admin.req('/api/teams', { method: 'POST', body: { name: `Admin Team ${RUN_ID}` } });
  const teamId = teamRes.json?.team?.id;
  const channelRes = await admin.req('/api/channels', { method: 'POST', body: { teamId, name: 'ops', visibility: 'public' } });
  const channelId = channelRes.json?.channel?.id;
  const workflowRes = await admin.req('/api/workflows', { method: 'POST', body: { teamId, channelId, name: `Admin Workflow ${RUN_ID}` } });
  const workflowId = workflowRes.json?.workflow?.id;
  const workflowUrl = workflowRes.json?.workflow?.webhookUrl || workflowRes.json?.workflow?.url || '';
  const oldSecret = workflowUrl.split('/').filter(Boolean).pop() || '';
  check('Setup: team, channel and workflow exist', 'team, channel, workflow created', `team=${Boolean(teamId)} channel=${Boolean(channelId)} workflow=${Boolean(workflowId)} secretLen=${oldSecret.length}`, Boolean(teamId && channelId && workflowId && oldSecret));

  // Before promotion: non-admin gets 403 on every admin route.
  const adminRoutes = [
    ['GET', '/api/admin/overview'],
    ['GET', '/api/admin/users'],
    ['PATCH', '/api/admin/users/' + normalId, { action: 'role', role: 'admin', password: PASSWORD_ADMIN }],
    ['GET', '/api/admin/workflows'],
    ['POST', '/api/admin/workflows/' + workflowId + '/toggle', {}],
    ['POST', '/api/admin/workflows/' + workflowId + '/regenerate', { password: PASSWORD_ADMIN }],
    ['GET', '/api/admin/feedback'],
    ['GET', '/api/admin/feedback.csv'],
    ['GET', '/api/admin/audit'],
    ['GET', '/api/admin/2fa/status'],
    ['POST', '/api/admin/2fa/setup', { password: PASSWORD_ADMIN }],
    ['POST', '/api/admin/2fa/enable', { code: '123456' }],
    ['POST', '/api/admin/2fa/disable', { password: PASSWORD_ADMIN, code: '123456' }],
  ];
  let nonAdminAllForbidden = true;
  let nonAdminNoDetail = true;
  const forbiddenEvidence = [];
  for (const [method, route, body] of adminRoutes) {
    const res = await admin.req(route, { method, body });
    const ok = res.status === 403 && res.json?.error === 'You do not have permission to do that.' && Object.keys(res.json || {}).length === 1;
    if (res.status !== 403) nonAdminAllForbidden = false;
    if (!ok) nonAdminNoDetail = false;
    if (!ok) forbiddenEvidence.push(`${method} ${route} -> ${res.status} ${safe(res.text)}`);
  }
  check('Non-admin: every admin route returns 403', '13 of 13 routes return 403', forbiddenEvidence.length ? forbiddenEvidence.join('; ') : '13 of 13 routes return 403', nonAdminAllForbidden);
  check('Non-admin: 403 has no detail or data', 'only the generic error field', forbiddenEvidence.length ? forbiddenEvidence.join('; ') : 'only the generic error field', nonAdminNoDetail);
  const unauth = cookieClient(base);
  const unauthRes = await unauth.req('/api/admin/overview');
  check('Signed-out visitor: admin route needs sign-in', '401', unauthRes.status, unauthRes.status === 401);

  // Non-admin cannot change their role through /api/me or sign-up fields.
  const roleViaMe = await normal.req('/api/me', { method: 'PATCH', body: { name: 'Normal User', role: 'admin', isAdmin: true, email: adminEmail } });
  const meAfter = await normal.req('/api/auth/me');
  check('Browser role injection on /api/me is ignored', 'role stays user and email unchanged', `${roleViaMe.status} role=${meAfter.json?.user?.role} sameEmail=${meAfter.json?.user?.email === normalEmail}`, roleViaMe.status === 200 && meAfter.json?.user?.role === 'user' && meAfter.json?.user?.email === normalEmail);
  const otherEmail = `other-${RUN_ID}@example.com`;
  const signupWithRole = await extra.req('/api/auth/signup', { method: 'POST', body: { name: 'Other User', email: otherEmail, password: PASSWORD_OTHER, role: 'admin', isAdmin: true } });
  const extraAdminProbe = await extra.req('/api/admin/overview');
  check('Sign-up with role=admin in body still creates a normal user', '201 role user and admin route 403', `${signupWithRole.status} role=${signupWithRole.json?.user?.role} adminRoute=${extraAdminProbe.status}`, signupWithRole.status === 201 && signupWithRole.json?.user?.role === 'user' && extraAdminProbe.status === 403);

  // Duplicate sign-up (same email, different case and spaces) must not create a second account.
  const dup = await cookieClient(base).req('/api/auth/signup', { method: 'POST', body: { name: 'Copy Admin', email: `  ${adminEmail.toUpperCase()} `, password: 'Another-Pass-9!' } });
  const dbCheck = new Database(path.join(dataDir, 'flowteams.db'), { readonly: true });
  const dupCount = dbCheck.prepare('SELECT COUNT(*) AS n FROM users WHERE lower(email) = ?').get(adminEmail.toLowerCase()).n;
  const dupRole = dbCheck.prepare('SELECT role FROM users WHERE lower(email) = ?').get(adminEmail.toLowerCase()).role;
  dbCheck.close();
  check('Sign up again with the same email is rejected', '409 generic error; still 1 account; existing role unchanged', `${dup.status} accounts=${dupCount} role=${dupRole} error=${safe(dup.json?.error)}`, dup.status === 409 && dupCount === 1 && dupRole === 'user' && !/admin/i.test(dup.json?.error || ''));

  // ------------------------------------------------------------ promotion script
  const missing = spawnSync(process.execPath, ['scripts/promote-admin.mjs', '--email', `missing-${RUN_ID}@example.com`, '--data-dir', dataDir], { cwd: root, encoding: 'utf8' });
  check('Promotion script: missing account is not created', 'exit 1, "Account not found", no change', `exit=${missing.status} ${(missing.stderr || missing.stdout).trim()}`, missing.status === 1 && /Account not found/i.test(`${missing.stderr}${missing.stdout}`));

  const promote = spawnSync(process.execPath, ['scripts/promote-admin.mjs', '--email', adminEmail, '--data-dir', dataDir], { cwd: root, encoding: 'utf8' });
  const promoteOut = `${promote.stdout}${promote.stderr}`;
  check('Promotion script: existing account becomes admin', 'exit 0, role admin, password unchanged', `exit=${promote.status} ${safe(promoteOut.replace(/\s+/g, ' '))}`, promote.status === 0 && /"role": "admin"/.test(promote.stdout) && /"passwordChanged": false/.test(promote.stdout));
  check('Promotion script: output contains no password or secret', 'no password, cookie or webhook URL', promoteOut.includes(PASSWORD_ADMIN) ? 'password leaked' : 'clean', !promoteOut.includes(PASSWORD_ADMIN) && !/https?:\/\//.test(promoteOut));
  const promoteAgain = spawnSync(process.execPath, ['scripts/promote-admin.mjs', '--email', adminEmail, '--data-dir', dataDir], { cwd: root, encoding: 'utf8' });
  check('Promotion script: second run is idempotent', 'exit 0, already admin', `exit=${promoteAgain.status} ${(promoteAgain.stdout || '').trim()}`, promoteAgain.status === 0 && /already admin/i.test(promoteAgain.stdout));

  // Old session must end: the session role is user, DB role is admin.
  const staleBoot = await admin.req('/api/bootstrap');
  check('After promotion: old session is invalid (must sign in again)', '401', staleBoot.status, staleBoot.status === 401);
  const reLogin = await admin.req('/api/auth/login', { method: 'POST', body: { email: adminEmail, password: PASSWORD_ADMIN } });
  check('After promotion: sign in with the same password gives admin role', '200 role admin; same account id', `${reLogin.status} role=${reLogin.json?.user?.role} sameId=${reLogin.json?.user?.id === adminId}`, reLogin.status === 200 && reLogin.json?.user?.role === 'admin' && reLogin.json?.user?.id === adminId);
  const boot = await admin.req('/api/bootstrap');
  const preserved = boot.json?.teams?.find((t) => t.id === teamId)?.channels?.find((c) => c.id === channelId);
  check('After promotion: teams, channels and data are unchanged', 'team, channel and name still present', `team=${Boolean(boot.json?.teams?.find((t) => t.id === teamId))} channel=${Boolean(preserved)} name=${boot.json?.user?.name === adminName}`, Boolean(boot.json?.teams?.find((t) => t.id === teamId) && preserved) && boot.json?.user?.name === adminName);
  const wfAfterPromote = await admin.req(`/api/workflows/${workflowId}`);
  check('After promotion: workflow still works for its owner', '200 and same workflow id', `${wfAfterPromote.status} workflow=${wfAfterPromote.json?.workflow?.id === workflowId}`, wfAfterPromote.status === 200 && wfAfterPromote.json?.workflow?.id === workflowId);
  check('Admin login response carries role and 2FA flag', 'role admin, twoFactorEnabled false', `role=${reLogin.json?.user?.role} twoFactorEnabled=${reLogin.json?.user?.twoFactorEnabled}`, reLogin.json?.user?.role === 'admin' && reLogin.json?.user?.twoFactorEnabled === false);

  // ------------------------------------------------------------ admin screens / API
  const overview = await admin.req('/api/admin/overview');
  check('Admin Overview works', '200 with users, teams, channels, workflows, alertsToday, webhookFailures', `${overview.status} ${Object.keys(overview.json || {}).join(',')}`, overview.status === 200 && ['users', 'teams', 'channels', 'workflows', 'alertsToday', 'webhookFailures'].every((k) => Number.isFinite(overview.json?.[k])) && overview.json.users === 3 && overview.json.teams >= 1 && overview.json.channels >= 1 && overview.json.workflows >= 1);

  const usersList = await admin.req('/api/admin/users?limit=100');
  const userRow = usersList.json?.users?.find((u) => u.id === normalId);
  check('Admin Users list works', '200; includes admin and normal user; no secret fields', `${usersList.status} count=${usersList.json?.users?.length} hasNormal=${Boolean(userRow)}`, usersList.status === 200 && usersList.json?.users?.some((u) => u.id === adminId && u.role === 'admin') && userRow?.role === 'user' && !/password_hash|totp_secret|totp_pending/.test(usersList.text));
  const userSearch = await admin.req(`/api/admin/users?q=${encodeURIComponent(normalEmail)}`);
  check('Admin Users search works', 'one result, the normal user', `${userSearch.status} count=${userSearch.json?.users?.length} match=${userSearch.json?.users?.[0]?.email === normalEmail}`, userSearch.status === 200 && userSearch.json?.users?.length === 1 && userSearch.json?.users?.[0]?.email === normalEmail);

  // Use another user's session: normal session cannot call admin routes (checked above) and cannot act as admin.
  const sessionSwap = await admin.req(`/api/admin/users/${normalId}`, { method: 'PATCH', body: { action: 'role', role: 'admin', password: PASSWORD_USER } });
  check('Another user\'s password cannot authorize an admin change', '403 password incorrect', `${sessionSwap.status} ${safe(sessionSwap.json?.error)}`, sessionSwap.status === 403 && /password is incorrect/i.test(sessionSwap.json?.error || ''));
  const wrongPass = await admin.req(`/api/admin/users/${normalId}`, { method: 'PATCH', body: { action: 'role', role: 'admin', password: 'Wrong-Pass-9!' } });
  check('Role change with wrong re-auth password is rejected', '403, role unchanged', `${wrongPass.status} ${safe(wrongPass.json?.error)}`, wrongPass.status === 403 && /password is incorrect/i.test(wrongPass.json?.error || ''));

  // Promote the normal user to admin (password re-auth).
  const promoteNormal = await admin.req(`/api/admin/users/${normalId}`, { method: 'PATCH', body: { action: 'role', role: 'admin', password: PASSWORD_ADMIN } });
  check('Admin can change a user role to admin with password re-auth', '200, role admin', `${promoteNormal.status} role=${promoteNormal.json?.user?.role}`, promoteNormal.status === 200 && promoteNormal.json?.user?.role === 'admin');
  const normalStale = await normal.req('/api/bootstrap');
  check('Promoted user must sign in again (old session ends)', '401 for old normal session', normalStale.status, normalStale.status === 401);
  const normalAdminLogin = await normal.req('/api/auth/login', { method: 'POST', body: { email: normalEmail, password: PASSWORD_USER } });
  check('Promoted user signs in and gets an admin session', '200 role admin', `${normalAdminLogin.status} role=${normalAdminLogin.json?.user?.role}`, normalAdminLogin.status === 200 && normalAdminLogin.json?.user?.role === 'admin');
  const secondAdminOverview = await normal.req('/api/admin/overview');
  check('Second admin can open the Admin area', '200', secondAdminOverview.status, secondAdminOverview.status === 200);

  // Self-demote / last admin rules.
  const selfDemote = await normal.req(`/api/admin/users/${normalId}`, { method: 'PATCH', body: { action: 'role', role: 'user', password: PASSWORD_USER } });
  check('Admin cannot change their own admin role', '400 with clear error', `${selfDemote.status} ${safe(selfDemote.json?.error)}`, selfDemote.status === 400 && /own admin role/i.test(selfDemote.json?.error || ''));
  const selfDisable = await normal.req(`/api/admin/users/${normalId}`, { method: 'PATCH', body: { action: 'disable', password: PASSWORD_USER } });
  check('Admin cannot disable their own account', '400 with clear error', `${selfDisable.status} ${safe(selfDisable.json?.error)}`, selfDisable.status === 400 && /own account/i.test(selfDisable.json?.error || ''));

  // Candidate demotes the second admin back to user; candidate is then the last admin.
  const demoteNormal = await admin.req(`/api/admin/users/${normalId}`, { method: 'PATCH', body: { action: 'role', role: 'user', password: PASSWORD_ADMIN } });
  check('Admin can demote another admin to user with password re-auth', '200 role user', `${demoteNormal.status} role=${demoteNormal.json?.user?.role}`, demoteNormal.status === 200 && demoteNormal.json?.user?.role === 'user');
  const normalAfterDemote = await normal.req('/api/admin/overview');
  check('Demoted user loses the admin session at once', '401', normalAfterDemote.status, normalAfterDemote.status === 401);
  const lastAdminDemote = await admin.req(`/api/admin/users/${adminId}`, { method: 'PATCH', body: { action: 'role', role: 'user', password: PASSWORD_ADMIN } });
  check('An admin cannot demote the last remaining admin', '400, message names the last admin', `${lastAdminDemote.status} ${safe(lastAdminDemote.json?.error)}`, lastAdminDemote.status === 400 && /last remaining admin/i.test(lastAdminDemote.json?.error || ''));
  const lastAdminDisable = await admin.req(`/api/admin/users/${adminId}`, { method: 'PATCH', body: { action: 'disable', password: PASSWORD_ADMIN } });
  check('An admin cannot disable the last remaining admin', '400 with a clear error', `${lastAdminDisable.status} ${safe(lastAdminDisable.json?.error)}`, lastAdminDisable.status === 400);

  // Normal user signs in again and gets 403 again.
  const normalLogin2 = await normal.req('/api/auth/login', { method: 'POST', body: { email: normalEmail, password: PASSWORD_USER } });
  const normalProbeAfter = await normal.req('/api/admin/overview');
  check('Demoted user signs in as a normal user and gets 403', 'login role user; admin route 403', `${normalLogin2.status} role=${normalLogin2.json?.user?.role} adminRoute=${normalProbeAfter.status}`, normalLogin2.status === 200 && normalLogin2.json?.user?.role === 'user' && normalProbeAfter.status === 403);

  // Disable, sign-in block, enable, force sign-out.
  const disableNormal = await admin.req(`/api/admin/users/${normalId}`, { method: 'PATCH', body: { action: 'disable', password: PASSWORD_ADMIN } });
  check('Admin can disable an account', '200, disabled true', `${disableNormal.status} disabled=${disableNormal.json?.user?.disabled}`, disableNormal.status === 200 && disableNormal.json?.user?.disabled === true);
  const disabledBoot = await normal.req('/api/bootstrap');
  const disabledLogin = await cookieClient(base).req('/api/auth/login', { method: 'POST', body: { email: normalEmail, password: PASSWORD_USER } });
  check('Disabled account is signed out and cannot sign in', 'old session 401; login 403 disabled', `session=${disabledBoot.status} login=${disabledLogin.status} ${safe(disabledLogin.json?.error)}`, disabledBoot.status === 401 && disabledLogin.status === 403 && /disabled/i.test(disabledLogin.json?.error || ''));
  const enableNormal = await admin.req(`/api/admin/users/${normalId}`, { method: 'PATCH', body: { action: 'enable', password: PASSWORD_ADMIN } });
  const normalLogin3 = await normal.req('/api/auth/login', { method: 'POST', body: { email: normalEmail, password: PASSWORD_USER } });
  check('Admin can enable an account again', 'enable 200; login 200', `enable=${enableNormal.status} login=${normalLogin3.status}`, enableNormal.status === 200 && normalLogin3.status === 200);
  const forceSignout = await admin.req(`/api/admin/users/${normalId}`, { method: 'PATCH', body: { action: 'signout', password: PASSWORD_ADMIN } });
  const afterSignout = await normal.req('/api/bootstrap');
  check('Admin can force sign-out', '200; old session 401', `action=${forceSignout.status} oldSession=${afterSignout.status}`, forceSignout.status === 200 && afterSignout.status === 401);

  // ------------------------------------------------------------ workflows
  const adminWorkflows = await admin.req('/api/admin/workflows?limit=100');
  const wfRow = adminWorkflows.json?.workflows?.find((w) => w.id === workflowId);
  const leaksSecret = adminWorkflows.text.includes(oldSecret) || adminWorkflows.text.includes('/api/hooks/') || /"secret"\s*:/.test(adminWorkflows.text);
  check('Admin Workflows list works and hides full URLs/secrets', '200; workflow present; only last 4 chars; no URL or secret', `${adminWorkflows.status} present=${Boolean(wfRow)} last4=${wfRow?.secretLast4?.length === 4} leaks=${leaksSecret}`, adminWorkflows.status === 200 && Boolean(wfRow) && wfRow.secretLast4 === oldSecret.slice(-4) && !leaksSecret);

  const toggleOff = await admin.req(`/api/admin/workflows/${workflowId}/toggle`, { method: 'POST', body: {} });
  const ownerView = await admin.req(`/api/workflows/${workflowId}`);
  check('Admin can turn a workflow off', '200 inactive; owner sees active false', `toggle=${toggleOff.status} active=${toggleOff.json?.workflow?.active} ownerActive=${ownerView.json?.workflow?.active}`, toggleOff.status === 200 && toggleOff.json?.workflow?.active === false && ownerView.json?.workflow?.active === false);
  const toggleOn = await admin.req(`/api/admin/workflows/${workflowId}/toggle`, { method: 'POST', body: {} });
  check('Admin can turn a workflow on again', '200 active true', `${toggleOn.status} active=${toggleOn.json?.workflow?.active}`, toggleOn.status === 200 && toggleOn.json?.workflow?.active === true);

  const regenWrong = await admin.req(`/api/admin/workflows/${workflowId}/regenerate`, { method: 'POST', body: { password: 'Wrong-Pass-9!' } });
  check('Regenerate URL needs the admin password again', '403 password incorrect', `${regenWrong.status} ${safe(regenWrong.json?.error)}`, regenWrong.status === 403 && /password is incorrect/i.test(regenWrong.json?.error || ''));
  const regen = await admin.req(`/api/admin/workflows/${workflowId}/regenerate`, { method: 'POST', body: { password: PASSWORD_ADMIN } });
  const newLast4 = regen.json?.workflow?.secretLast4 || '';
  const oldUrlCall = await fetch(`${base}/api/hooks/${workflowId}/${oldSecret}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const ownerNew = await admin.req(`/api/workflows/${workflowId}`);
  const newUrl = ownerNew.json?.workflow?.webhookUrl || ownerNew.json?.workflow?.url || '';
  const regenLeak = regen.text.includes('/api/hooks/') || regen.text.includes(oldSecret) || regen.text.includes(newUrl.split('/').pop());
  check('Admin can regenerate a webhook URL', '200; new last 4 chars; old URL rejected; no full URL in admin response', `status=${regen.status} newLast4=${newLast4.length === 4 && newLast4 !== oldSecret.slice(-4)} oldUrl=${oldUrlCall.status} ownerNewUrl=${Boolean(newUrl) && newUrl !== workflowUrl} leak=${regenLeak}`, regen.status === 200 && newLast4.length === 4 && newLast4 !== oldSecret.slice(-4) && oldUrlCall.status >= 400 && Boolean(newUrl) && newUrl !== workflowUrl && !regenLeak);

  // ------------------------------------------------------------ feedback + CSV + audit
  const feedbackEmail = `feedback-${RUN_ID}@example.com`;
  const feedbackComment = `Admin test feedback ${RUN_ID}`;
  const fbRes = await cookieClient(base).req('/api/feedback', { method: 'POST', body: { rating: 4, email: feedbackEmail, comment: feedbackComment, website: '', startedAt: Date.now() - 4000 } });
  check('Setup: feedback is accepted and stored', '201 stored true', `${fbRes.status} stored=${fbRes.json?.stored}`, fbRes.status === 201 && fbRes.json?.stored === true);
  const feedbackList = await admin.req(`/api/admin/feedback?rating=4&q=${encodeURIComponent(feedbackEmail)}`);
  const fbRow = feedbackList.json?.feedback?.find((entry) => entry.email === feedbackEmail);
  check('Admin Feedback list works with rating and search filters', '200; entry has rating, email, comment, time', `${feedbackList.status} found=${Boolean(fbRow)}`, feedbackList.status === 200 && fbRow?.rating === 4 && fbRow?.comment === feedbackComment && Number.isFinite(fbRow?.createdAt));
  const wrongFilter = await admin.req(`/api/admin/feedback?rating=1&q=${encodeURIComponent(feedbackEmail)}`);
  check('Admin Feedback filter excludes other ratings', '0 results for rating=1', `${wrongFilter.status} count=${wrongFilter.json?.feedback?.length}`, wrongFilter.status === 200 && wrongFilter.json?.feedback?.length === 0);
  const csv = await admin.req(`/api/admin/feedback.csv?q=${encodeURIComponent(feedbackEmail)}`);
  check('Admin Feedback CSV export works', '200 text/csv attachment; header + row with email and comment', `${csv.status} type=${csv.headers.get('content-type')} disp=${csv.headers.get('content-disposition')} rows=${csv.text.trim().split(/\r?\n/).length}`, csv.status === 200 && /text\/csv/.test(csv.headers.get('content-type') || '') && /attachment/.test(csv.headers.get('content-disposition') || '') && csv.text.startsWith('id,created_at_utc,rating,email,comment,delivered,attempts') && csv.text.includes(feedbackEmail) && csv.text.includes(feedbackComment));

  const audit = await admin.req('/api/admin/audit?limit=200');
  const actions = (audit.json?.entries || []).map((entry) => entry.action);
  const expectActions = ['auth.signin', 'admin.user.role_changed', 'admin.user.disabled', 'admin.user.enabled', 'admin.user.signed_out', 'admin.workflow.turned_off', 'admin.workflow.turned_on', 'admin.workflow.url_regenerated', 'admin.feedback.viewed', 'admin.feedback.exported'];
  const missingActions = expectActions.filter((a) => !actions.includes(a));
  check('Admin Audit log lists sign-ins, role changes, disables, sign-outs, URL changes and feedback access', 'all expected action types present', missingActions.length ? `missing: ${missingActions.join(', ')}` : `${actions.length} entries, all expected action types`, audit.status === 200 && missingActions.length === 0);
  const auditRole = await admin.req('/api/admin/audit?category=role&limit=200');
  check('Audit filter: role changes only', 'every entry is a role change', `${auditRole.status} count=${auditRole.json?.entries?.length} allRole=${(auditRole.json?.entries || []).every((e) => e.action.includes('role_changed'))}`, auditRole.status === 200 && auditRole.json?.entries?.length > 0 && auditRole.json.entries.every((e) => e.action.includes('role_changed')));
  const auditUrl = await admin.req('/api/admin/audit?category=url&limit=200');
  check('Audit filter: URL regenerations only', 'every entry is a URL regeneration', `${auditUrl.status} count=${auditUrl.json?.entries?.length} allUrl=${(auditUrl.json?.entries || []).every((e) => e.action.includes('url_regenerated'))}`, auditUrl.status === 200 && auditUrl.json?.entries?.length > 0 && auditUrl.json.entries.every((e) => e.action.includes('url_regenerated')));

  // ------------------------------------------------------------ 2FA (TOTP)
  const twoFaStatus0 = await admin.req('/api/admin/2fa/status');
  check('2FA starts off for the admin', '200 enabled false', `${twoFaStatus0.status} enabled=${twoFaStatus0.json?.enabled}`, twoFaStatus0.status === 200 && twoFaStatus0.json?.enabled === false);
  const setupWrong = await admin.req('/api/admin/2fa/setup', { method: 'POST', body: { password: 'Wrong-Pass-9!' } });
  check('2FA setup needs the admin password', '403', setupWrong.status, setupWrong.status === 403);
  const setup = await admin.req('/api/admin/2fa/setup', { method: 'POST', body: { password: PASSWORD_ADMIN } });
  const secret = setup.json?.secret || '';
  const uri = setup.json?.otpauthUrl || '';
  check('2FA setup returns a secret and otpauth URI', '200; secret and otpauth://totp/ URI with issuer FlowTeams', `${setup.status} secretLen=${secret.length} uri=${uri.startsWith('otpauth://totp/FlowTeams:')}`, setup.status === 200 && secret.length >= 16 && uri.startsWith('otpauth://totp/FlowTeams:') && uri.includes('issuer=FlowTeams'));
  const enableBad = await admin.req('/api/admin/2fa/enable', { method: 'POST', body: { code: '000000' } });
  check('2FA enable rejects a wrong code', '400 (unless 000000 is the current code)', `${enableBad.status}`, enableBad.status === 400 || (enableBad.status === 200 && totpCode(secret) === '000000'));
  const enable = await admin.req('/api/admin/2fa/enable', { method: 'POST', body: { code: totpCode(secret) } });
  check('2FA turns on with a valid TOTP code', '200 enabled true', `${enable.status} enabled=${enable.json?.enabled}`, enable.status === 200 && enable.json?.enabled === true);
  const me2fa = await admin.req('/api/auth/me');
  check('Admin session reports twoFactorEnabled true', 'true', `twoFactorEnabled=${me2fa.json?.user?.twoFactorEnabled}`, me2fa.json?.user?.twoFactorEnabled === true);

  const admin2 = cookieClient(base);
  const loginNoCode = await admin2.req('/api/auth/login', { method: 'POST', body: { email: adminEmail, password: PASSWORD_ADMIN } });
  check('Admin login without a code asks for 2FA', '401 twoFactorRequired true', `${loginNoCode.status} twoFactorRequired=${loginNoCode.json?.twoFactorRequired}`, loginNoCode.status === 401 && loginNoCode.json?.twoFactorRequired === true);
  const loginBadCode = await admin2.req('/api/auth/login', { method: 'POST', body: { email: adminEmail, password: PASSWORD_ADMIN, totp: '000000' } });
  check('Admin login with a wrong code is rejected', '401 twoFactorRequired true', `${loginBadCode.status} twoFactorRequired=${loginBadCode.json?.twoFactorRequired}`, loginBadCode.status === 401 && loginBadCode.json?.twoFactorRequired === true);
  const loginGoodCode = await admin2.req('/api/auth/login', { method: 'POST', body: { email: adminEmail, password: PASSWORD_ADMIN, totp: totpCode(secret) } });
  check('Admin login with a valid TOTP code succeeds', '200 role admin', `${loginGoodCode.status} role=${loginGoodCode.json?.user?.role}`, loginGoodCode.status === 200 && loginGoodCode.json?.user?.role === 'admin');

  const disableBad = await admin2.req('/api/admin/2fa/disable', { method: 'POST', body: { password: 'Wrong-Pass-9!', code: totpCode(secret) } });
  check('2FA off needs the admin password again', '403', disableBad.status, disableBad.status === 403);
  const disableBadCode = await admin2.req('/api/admin/2fa/disable', { method: 'POST', body: { password: PASSWORD_ADMIN, code: '000000' } });
  check('2FA off rejects a wrong code', '400 (unless 000000 is the current code)', disableBadCode.status, disableBadCode.status === 400 || (disableBadCode.status === 200 && totpCode(secret) === '000000'));
  const disable2fa = await admin2.req('/api/admin/2fa/disable', { method: 'POST', body: { password: PASSWORD_ADMIN, code: totpCode(secret) } });
  check('Admin can turn 2FA off with password and code', '200 enabled false', `${disable2fa.status} enabled=${disable2fa.json?.enabled}`, disable2fa.status === 200 && disable2fa.json?.enabled === false);
  const loginAfterOff = await cookieClient(base).req('/api/auth/login', { method: 'POST', body: { email: adminEmail, password: PASSWORD_ADMIN } });
  check('After 2FA is off, password-only admin login works again', '200 role admin', `${loginAfterOff.status} role=${loginAfterOff.json?.user?.role}`, loginAfterOff.status === 200 && loginAfterOff.json?.user?.role === 'admin');

  const audit2fa = await admin2.req('/api/admin/audit?category=admin&limit=200');
  const audit2faActions = (audit2fa.json?.entries || []).map((e) => e.action);
  check('Audit log records 2FA enable and disable', 'admin.2fa.enabled and admin.2fa.disabled present', `${[...new Set(audit2faActions)].join(', ')}`, audit2faActions.includes('admin.2fa.enabled') && audit2faActions.includes('admin.2fa.disabled'));

  // ------------------------------------------------------------ admin rate limit
  const ratePort = await freePort();
  const rateDir = path.join(root, '.tmp', `admin-rate-${RUN_ID}`);
  fs.mkdirSync(rateDir, { recursive: true });
  secondServer = startServer(ratePort, rateDir, { ADMIN_RATE_LIMIT: '2' });
  const rateBase = `http://127.0.0.1:${ratePort}`;
  if (await waitForHealth(rateBase)) {
    const rateClient = cookieClient(rateBase);
    const rateEmail = `rate-admin-${RUN_ID}@example.com`;
    await rateClient.req('/api/auth/signup', { method: 'POST', body: { name: 'Rate Admin', email: rateEmail, password: PASSWORD_ADMIN } });
    spawnSync(process.execPath, ['scripts/promote-admin.mjs', '--email', rateEmail, '--data-dir', rateDir], { cwd: root, encoding: 'utf8' });
    await rateClient.req('/api/auth/login', { method: 'POST', body: { email: rateEmail, password: PASSWORD_ADMIN } });
    const r1 = await rateClient.req('/api/admin/overview');
    const r2 = await rateClient.req('/api/admin/overview');
    const r3 = await rateClient.req('/api/admin/overview');
    check('Admin routes are rate limited', 'first two 200; third 429', `${r1.status}, ${r2.status}, ${r3.status}`, r1.status === 200 && r2.status === 200 && r3.status === 429);
  } else {
    check('Admin routes are rate limited', 'second server starts', 'second server did not start', false);
  }
} catch (error) {
  check('Test run completed without an unexpected error', 'no exception', error?.stack || String(error), false);
} finally {
  await stopServer(server);
  if (secondServer) await stopServer(secondServer);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(path.join(root, '.tmp', `admin-rate-${RUN_ID}`), { recursive: true, force: true }); } catch { /* ignore */ }
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
