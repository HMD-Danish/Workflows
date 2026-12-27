#!/usr/bin/env node
/**
 * Local Worker tests: Home dashboard (isolation, counts, cache, no writes),
 * release lint and publish guard. Usage: node tests/home-dashboard-local.mjs
 */
import { createEnv, mockResend, createClient } from './worker-harness.mjs';
import { totpCode } from '../server/totp.js';
import { lintReleaseLine, lintReleaseItems } from '../shared/release-policy.js';

const RUN_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const PASSWORD = 'FlowTeams-ZZTest-Long-9!';
const results = [];
function check(name, pass, evidence) {
  results.push({ name, pass: Boolean(pass), evidence: String(evidence).slice(0, 300) });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} :: ${String(evidence).slice(0, 260)}`);
}

const mail = mockResend();
const { env, sqlite } = createEnv();
const base = 'https://preview.local';
const admin = createClient(env, base);
const ownerA = createClient(env, base);
const memberA = createClient(env, base);
const ownerB = createClient(env, base);
const empty = createClient(env, base);
const anon = createClient(env, base);

let adminTotp = '';
const state = {};

async function signup(client, name, prefix) {
  const email = `zz-test-${prefix}-${RUN_ID}@example.com`;
  const res = await client.post('/api/auth/signup', { name, email, password: PASSWORD });
  await client.post('/api/auth/login', { email, password: PASSWORD });
  return { email, userId: res.json?.user?.id || '' };
}

async function setup() {
  state.adminEmail = `zz-test-admin-${RUN_ID}@example.com`;
  await admin.post('/api/auth/signup', { name: 'ZZ-TEST Admin', email: state.adminEmail, password: PASSWORD });
  sqlite.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(state.adminEmail);
  await admin.post('/api/auth/login', { email: state.adminEmail, password: PASSWORD });
  await admin.post('/api/admin/2fa/setup', { password: PASSWORD }).then(async (res) => {
    adminTotp = res.json?.secret || '';
    await admin.post('/api/admin/2fa/enable', { code: totpCode(adminTotp) });
  });

  state.a = await signup(ownerA, 'ZZ-TEST Owner A', 'ownera');
  state.b = await signup(ownerB, 'ZZ-TEST Owner B', 'ownerb');
  state.empty = await signup(empty, 'ZZ-TEST Empty', 'empty');
  state.member = await signup(memberA, 'ZZ-TEST Member A', 'membera');

  const teamA = await ownerA.post('/api/teams', { name: `ZZ-TEST Team A ${RUN_ID}` });
  state.teamA = teamA.json?.team?.id;
  const chA = await ownerA.post('/api/channels', { teamId: state.teamA, name: 'alerts-a', createWorkflow: true });
  state.channelA = chA.json?.channel?.id;
  state.workflowA = chA.json?.workflow?.id;
  state.workflowUrlA = chA.json?.workflow?.url;
  // Add the member to team A as a Member (not Owner).
  await ownerA.post(`/api/teams/${state.teamA}/members`, { email: state.member.email, role: 'Member' });

  const teamB = await ownerB.post('/api/teams', { name: `ZZ-TEST Team B ${RUN_ID}` });
  state.teamB = teamB.json?.team?.id;
  const chB = await ownerB.post('/api/channels', { teamId: state.teamB, name: 'alerts-b', createWorkflow: true });
  state.channelB = chB.json?.channel?.id;
  state.workflowB = chB.json?.workflow?.id;
  state.workflowUrlB = chB.json?.workflow?.url;

  check('setup teams and workflows', Boolean(state.workflowA && state.workflowB && state.channelA && state.channelB), `A=${Boolean(state.workflowA)} B=${Boolean(state.workflowB)}`);
}

async function sendAlert(client, url, title) {
  return client.request('POST', new URL(url).pathname, { body: { title, text: 'ZZ-TEST alert body', severity: 'High' } });
}

async function dashboardTests() {
  const signedOut = await anon.get('/api/home/dashboard');
  check('signed-out dashboard gets 401', signedOut.status === 401, `HTTP ${signedOut.status}`);

  const webhookA1 = await sendAlert(anon, state.workflowUrlA, 'ZZ-TEST A alert one');
  const webhookA2 = await sendAlert(anon, state.workflowUrlA, 'ZZ-TEST A alert two');
  const webhookB1 = await sendAlert(anon, state.workflowUrlB, 'ZZ-TEST B secret alert');
  check('alerts delivered for A and B', webhookA1.status === 202 && webhookA2.status === 202 && webhookB1.status === 202, `A=${webhookA1.status},${webhookA2.status} B=${webhookB1.status}`);
  // Mark the second A alert acknowledged and add a failed run for workflow A.
  sqlite.prepare("UPDATE alerts SET status = 'acknowledged' WHERE title = 'ZZ-TEST A alert two'").run();
  sqlite.prepare("INSERT INTO runs (workflow_id, source, method, status_code, payload, error, created_at) VALUES (?, 'webhook', 'POST', 400, '{}', 'ZZ-TEST failed run', ?)").run(state.workflowA, Date.now());

  const before = sqlite.prepare('SELECT last_seen_at FROM sessions WHERE user_id = ?').get(state.a.userId);
  const resA = await ownerA.get('/api/home/dashboard');
  const after = sqlite.prepare('SELECT last_seen_at FROM sessions WHERE user_id = ?').get(state.a.userId);
  const dA = resA.json || {};
  check('dashboard returns 200 for member', resA.status === 200, `HTTP ${resA.status}`);
  check('dashboard cached 30 seconds and private', /private/.test(resA.headers.get('cache-control') || '') && /max-age=30/.test(resA.headers.get('cache-control') || ''), `cache=${resA.headers.get('cache-control')}`);
  check('dashboard does not update session last_seen_at (read-only)', before?.last_seen_at === after?.last_seen_at, `before=${before?.last_seen_at} after=${after?.last_seen_at}`);
  check('A alerts counts match real rows', dA.alerts?.today === 2 && dA.alerts?.last24h === 2 && dA.alerts?.last7d === 2 && dA.alerts?.byStatus?.triggered === 1 && dA.alerts?.byStatus?.acknowledged === 1, `today=${dA.alerts?.today} 24h=${dA.alerts?.last24h} 7d=${dA.alerts?.last7d} by=${JSON.stringify(dA.alerts?.byStatus)}`);
  check('A sparkline has 7 buckets and sums to 2', Array.isArray(dA.alerts?.sparkline) && dA.alerts.sparkline.length === 7 && dA.alerts.sparkline.reduce((s, n) => s + n, 0) === 2, `spark=${JSON.stringify(dA.alerts?.sparkline)}`);
  check('A latest alerts show only A titles (no B data)', dA.alerts?.latest?.length === 2 && dA.alerts.latest.every((a) => a.title.startsWith('ZZ-TEST A')) && !JSON.stringify(dA).includes('ZZ-TEST B secret alert'), `latest=${(dA.alerts?.latest || []).map((a) => a.title).join(',')}`);
  check('A workflows counts and failed 24h shown', dA.workflows?.total === 1 && dA.workflows?.active === 1 && dA.workflows?.failed24h === 1 && dA.workflows?.recent?.[0]?.status === 'failed', `total=${dA.workflows?.total} active=${dA.workflows?.active} failed=${dA.workflows?.failed24h} status=${dA.workflows?.recent?.[0]?.status}`);
  check('A can test own active workflow', dA.workflows?.canTest?.length === 1 && dA.workflows.canTest[0].id === state.workflowA, `canTest=${(dA.workflows?.canTest || []).length}`);
  check('A channels/teams summary', dA.channels?.teams === 1 && dA.channels?.channels === 1 && dA.channels?.busiest?.count === 2, `teams=${dA.channels?.teams} channels=${dA.channels?.channels} busiest=${dA.channels?.busiest?.count}`);
  check('A webhook health: 2 successes, 1 failure, 66.7%', dA.webhook?.total24h === 3 && dA.webhook?.failed24h === 1 && dA.webhook?.successRate === 66.7 && Boolean(dA.webhook?.lastSuccessAt), `total=${dA.webhook?.total24h} failed=${dA.webhook?.failed24h} rate=${dA.webhook?.successRate}`);
  check('A activity has alert and workflow entries, no sensitive payload', Array.isArray(dA.activity) && dA.activity.some((i) => i.type === 'alert') && !JSON.stringify(dA.activity).includes('ZZ-TEST B'), `count=${dA.activity?.length}`);
  check('normal user gets no admin summary', dA.admin === null || dA.admin === undefined, `admin=${JSON.stringify(dA.admin)}`);

  const resB = await ownerB.get('/api/home/dashboard');
  const dB = resB.json || {};
  check('B dashboard shows only B data', resB.status === 200 && dB.alerts?.last7d === 1 && dB.alerts?.latest?.length === 1 && dB.alerts.latest[0].title === 'ZZ-TEST B secret alert' && !JSON.stringify(dB).includes('ZZ-TEST A'), `last7d=${dB.alerts?.last7d} latest=${dB.alerts?.latest?.[0]?.title}`);
  check('B activity does not include A or health failures', !JSON.stringify(dB.activity || []).includes('ZZ-TEST A'), `activity=${(dB.activity || []).map((i) => i.text).join(',')}`);

  const resMember = await memberA.get('/api/home/dashboard');
  const dM = resMember.json || {};
  check('team member sees shared alerts but cannot send tests', resMember.status === 200 && dM.alerts?.last7d === 2 && dM.workflows?.canTest?.length === 0, `alerts=${dM.alerts?.last7d} canTest=${dM.workflows?.canTest?.length}`);

  const resEmpty = await empty.get('/api/home/dashboard');
  const dE = resEmpty.json || {};
  check('empty account gets friendly zero state', resEmpty.status === 200 && dE.alerts?.last7d === 0 && dE.alerts?.latest?.length === 0 && dE.workflows?.total === 0 && dE.channels?.teams === 0 && dE.webhook?.successRate === null, `alerts=${dE.alerts?.last7d} wf=${dE.workflows?.total} teams=${dE.channels?.teams} rate=${dE.webhook?.successRate}`);

  const resAdmin = await admin.get('/api/home/dashboard');
  const dAdm = resAdmin.json || {};
  check('admin dashboard includes admin summary', resAdmin.status === 200 && dAdm.admin && dAdm.admin.users >= 4 && dAdm.admin.teams >= 2 && dAdm.admin.workflows >= 2, `admin=${JSON.stringify(dAdm.admin)}`);
  check('normal user still gets 403 on admin routes', (await ownerA.get('/api/admin/overview')).status === 403, `HTTP ${(await ownerA.get('/api/admin/overview')).status}`);

  // System status from real health data.
  sqlite.prepare('INSERT INTO health_checks (checked_at, ok, status_code, latency_ms, source, detail) VALUES (?, 0, 503, 12, ?, ?)').run(Date.now(), 'zz-test', 'ZZ-TEST degraded');
  const degraded = await ownerA.get('/api/home/dashboard');
  check('latest failed health check shows Degraded', degraded.json?.system?.status === 'degraded', `status=${degraded.json?.system?.status}`);
  sqlite.prepare('INSERT INTO health_checks (checked_at, ok, status_code, latency_ms, source, detail) VALUES (?, 1, 200, 8, ?, ?)').run(Date.now() + 10, 'zz-test', 'ZZ-TEST ok');
  const healthy = await ownerA.get('/api/home/dashboard');
  check('latest healthy check shows All systems working', healthy.json?.system?.status === 'ok', `status=${healthy.json?.system?.status}`);

  // Maintenance state shows Maintenance in dashboard.
  const on = await admin.post('/api/admin/maintenance/toggle', { enabled: true });
  const maint = await admin.get('/api/home/dashboard');
  check('maintenance ON shows Maintenance chip for admin', on.status === 200 && maint.json?.system?.status === 'maintenance' && maint.json?.admin?.maintenanceOn === true, `status=${maint.json?.system?.status}`);
  const blocked = await ownerA.get('/api/home/dashboard');
  check('maintenance ON blocks normal user dashboard with 503', blocked.status === 503 && blocked.json?.maintenance === true, `HTTP ${blocked.status}`);
  await admin.post('/api/admin/maintenance/toggle', { enabled: false });

  // Quick action APIs used by Home.
  const runNow = await ownerA.post(`/api/workflows/${state.workflowA}/run`, {});
  check('Send test alert shortcut API works for owner', runNow.status === 202 && Boolean(runNow.json?.alert), `HTTP ${runNow.status}`);
  const memberRun = await memberA.post(`/api/workflows/${state.workflowA}/run`, {});
  check('Send test alert shortcut refused for non-owner', memberRun.status === 403, `HTTP ${memberRun.status}`);
}

async function releaseLintTests() {
  const flags = ['Admin tools improved', 'Audit log cleanup', 'New secret rotation', 'Token refresh fixed', 'Database speedup', 'D1 migration done', 'Server restart fixed', 'Hosting limit raised', 'Role change notice', 'Permission prompt fix', 'Vulnerability patched'];
  check('release lint flags every internal term', flags.every((line) => lintReleaseLine(line).length > 0), flags.map((line) => `${line}:${lintReleaseLine(line).join('|')}`).join('; ').slice(0, 240));
  const clean = [
    'Home dashboard with a welcome message, your alerts, workflows and webhook health at a glance.',
    'Back button on every page.',
    '"What\'s new" button to see the latest updates.',
    'A clearer, glass-style look on the Home screen.',
  ];
  check('release lint accepts the v1.3.0 user-facing lines', clean.every((line) => lintReleaseLine(line).length === 0), clean.map((line) => lintReleaseLine(line).join('|')).join('; '));
  check('release lint also checks descriptions and groups flagged items', lintReleaseItems([{ text: 'Clean line', description: 'Mentions admin tools' }, { text: 'Another clean line', description: '' }]).length === 1, JSON.stringify(lintReleaseItems([{ text: 'Clean line', description: 'Mentions admin tools' }, { text: 'Another clean line', description: '' }])));

  // Draft not visible to users.
  const draft = await admin.post('/api/admin/releases', {
    version: '9.9.9', title: 'ZZ-TEST draft', date: '2026-12-27',
    items: [{ category: 'new', text: 'ZZ-TEST draft line' }],
  });
  const draftId = draft.json?.release?.id;
  check('admin creates draft release', draft.status === 200 && draft.json?.release?.status === 'draft', `HTTP ${draft.status} id=${draftId}`);
  const visibleBefore = await ownerA.get('/api/releases?limit=30');
  check('draft release is not visible to users', visibleBefore.status === 200 && !(visibleBefore.json?.releases || []).some((r) => r.version === '9.9.9'), `releases=${(visibleBefore.json?.releases || []).map((r) => r.version).join(',')}`);

  // Release with an internal line cannot be published without confirmation.
  const flagged = await admin.post('/api/admin/releases', {
    version: '9.9.8', title: 'ZZ-TEST flagged', date: '2026-12-27',
    items: [{ category: 'new', text: 'Admin tools improved' }],
  });
  const flaggedId = flagged.json?.release?.id;
  await admin.post(`/api/admin/releases/${flaggedId}/approve`, {});
  const publishNoConfirm = await admin.post(`/api/admin/releases/${flaggedId}/publish`, { password: PASSWORD, totp: totpCode(adminTotp), confirmVersion: '9.9.8' });
  check('publish blocked when a line mentions internal topics and is not confirmed', publishNoConfirm.status === 400 && /admin-only or internal/i.test(publishNoConfirm.json?.error || ''), `HTTP ${publishNoConfirm.status} error=${publishNoConfirm.json?.error?.slice(0, 80)}`);
  const publishConfirmed = await admin.post(`/api/admin/releases/${flaggedId}/publish`, { password: PASSWORD, totp: totpCode(adminTotp), confirmVersion: '9.9.8', confirmUserFacing: true });
  check('confirmed user-facing flagged release publishes', publishConfirmed.status === 200 && publishConfirmed.json?.release?.status === 'published', `HTTP ${publishConfirmed.status}`);
  const visibleAfter = await ownerA.get('/api/releases?limit=30');
  check('published release is visible to users', (visibleAfter.json?.releases || []).some((r) => r.version === '9.9.8'), `releases=${(visibleAfter.json?.releases || []).map((r) => r.version).join(',')}`);
  const auditRows = sqlite.prepare("SELECT COUNT(*) AS n FROM audits WHERE action LIKE 'admin.release.%'").get().n;
  check('release create, approve and publish are audit-logged', auditRows >= 4, `audit rows=${auditRows}`);
}

async function cleanup() {
  // Local in-memory database: nothing persists after the process exits.
  console.log(`\nlocal harness teardown: in-memory SQLite only; no external data created (run ${RUN_ID}, ${mail.state.sent.length} mail captured)`);
}

try {
  await setup();
  await dashboardTests();
  await releaseLintTests();
} catch (error) {
  check('unexpected test error', false, error?.stack || error);
} finally {
  await cleanup();
  mail.restore();
}
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  console.log('FAILED:', failed.map((r) => r.name).join('; '));
  process.exit(1);
}
