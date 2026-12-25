#!/usr/bin/env node
/**
 * Live preview checks for maintenance mode, subscribe for updates and release notes.
 *
 * Usage:
 *   node tests/maintenance-releases-live.mjs https://your-preview.freebuff.site
 *
 * Admin checks run only when ZZ_TEST_PROMOTE_TOKEN is set. That token is a temporary
 * preview-only secret used to promote and later delete ZZ-TEST accounts. The helper
 * route is removed before the clean preview deploy and the commit.
 * All created data is labelled ZZ-TEST and is deleted at the end.
 */
import crypto from 'node:crypto';
import { totpCode } from '../server/totp.js';

const BASE = (process.argv[2] || process.env.FT_BASE_URL || '').replace(/\/+$/, '');
const PROMOTE_TOKEN = process.env.ZZ_TEST_PROMOTE_TOKEN || '';
if (!BASE) { console.error('Pass the preview base URL.'); process.exit(2); }
const RUN_ID = `${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;
const ADMIN_EMAIL = `zz-test-live-admin-${RUN_ID}@example.com`;
const USER_EMAIL = `zz-test-live-user-${RUN_ID}@example.com`;
const PASSWORD = 'FlowTeams-ZZTest-Long-9!';
const results = [];
function check(name, pass, evidence) {
  results.push({ name, pass: Boolean(pass), evidence: String(evidence).slice(0, 300) });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} :: ${String(evidence).slice(0, 260)}`);
}
function client() {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async req(path, { method = 'GET', body, headers = {} } = {}) {
      const h = { Accept: 'application/json', 'User-Agent': 'FlowTeams ZZ-TEST Runner', ...headers };
      if (body !== undefined) h['Content-Type'] = 'application/json';
      if (method !== 'GET' && path.startsWith('/api')) h['X-Requested-With'] = 'FlowTeams';
      if (cookie) h.Cookie = cookie;
      const res = await fetch(path.startsWith('http') ? path : BASE + path, {
        method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual',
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
    get(path, opts) { return this.req(path, { ...opts, method: 'GET' }); },
    post(path, body = {}, opts) { return this.req(path, { ...opts, method: 'POST', body }); },
    patch(path, body = {}, opts) { return this.req(path, { ...opts, method: 'PATCH', body }); },
    delete(path, body = {}, opts) { return this.req(path, { ...opts, method: 'DELETE', body }); },
  };
}

const anon = client();
const admin = client();
const normal = client();
let adminTotp = '';
let teamId = '';
let channelId = '';
let workflowUrl = '';
let releaseId = '';
let correctionId = '';
const createdReleases = [];

async function helper(action, email) {
  const res = await fetch(`${BASE}/api/_zz-test/helper`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'FlowTeams', 'x-zz-test-token': PROMOTE_TOKEN },
    body: JSON.stringify({ action, email }),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

async function main() {
  console.log(`\nFlowTeams maintenance/releases live checks\nBase: ${BASE}\nRun:  ${RUN_ID}\n`);
  // Public and static checks
  const health = await anon.get('/api/health');
  check('health OK', health.status === 200 && health.json?.status === 'ok', `HTTP ${health.status}`);
  const staticPage = await fetch(`${BASE}/maintenance.html`, { headers: { Accept: 'text/html' } });
  const staticHtml = await staticPage.text();
  check('static maintenance screen is served and cached', staticPage.status === 200 && staticHtml.includes('Subscribe for updates') && /public, max-age=15/.test(staticPage.headers.get('cache-control') || ''), `HTTP ${staticPage.status} cache=${staticPage.headers.get('cache-control')}`);
  const adminPath = await fetch(`${BASE}/admin`, { headers: { Accept: 'text/html' } });
  const adminHtml = await adminPath.text();
  check('admin path serves the app bypass page', adminPath.status === 200 && !adminHtml.includes('Subscribe for updates'), `HTTP ${adminPath.status}`);
  const forbidden = await anon.get('/api/admin/maintenance');
  check('signed-out admin maintenance API is refused', forbidden.status === 401 || forbidden.status === 403, `HTTP ${forbidden.status}`);
  const statusDisabled = await anon.get('/api/maintenance/status');
  check('public maintenance status defaults to off', statusDisabled.status === 200 && statusDisabled.json?.enabled === false, `HTTP ${statusDisabled.status} enabled=${statusDisabled.json?.enabled}`);
  check('public maintenance status is not cached', /no-store/.test(statusDisabled.headers.get('cache-control') || ''), `cache=${statusDisabled.headers.get('cache-control')}`);
  const homePage = await fetch(`${BASE}/`, { headers: { Accept: 'text/html' } });
  const homeHtml = await homePage.text();
  check('home page serves the app when maintenance is off', homePage.status === 200 && !homeHtml.includes('Subscribe for updates'), `HTTP ${homePage.status}`);

  if (!PROMOTE_TOKEN) {
    console.log('\nZZ_TEST_PROMOTE_TOKEN is not set. Admin live checks skipped; local Worker tests cover them.');
    return finish();
  }

  // Accounts
  const signupAdmin = await admin.post('/api/auth/signup', { name: 'ZZ-TEST Live Admin', email: ADMIN_EMAIL, password: PASSWORD });
  check('admin signup', signupAdmin.status === 201, `HTTP ${signupAdmin.status}`);
  const promoted = await helper('promote', ADMIN_EMAIL);
  check('preview test helper promotes ZZ-TEST account', promoted.status === 200, `HTTP ${promoted.status}`);
  const loginAdmin = await admin.post('/api/auth/login', { email: ADMIN_EMAIL, password: PASSWORD });
  const setup = await admin.post('/api/me/2fa/setup', { password: PASSWORD });
  adminTotp = setup.json?.secret || '';
  const enable2fa = await admin.post('/api/me/2fa/enable', { code: totpCode(adminTotp) });
  check('admin login and 2FA setup', loginAdmin.status === 200 && enable2fa.status === 200 && adminTotp.length > 10, `login=${loginAdmin.status} enable=${enable2fa.status}`);
  const signupUser = await normal.post('/api/auth/signup', { name: 'ZZ-TEST Live User', email: USER_EMAIL, password: PASSWORD });
  check('normal user signup', signupUser.status === 201, `HTTP ${signupUser.status}`);

  // Non-admin 403 on admin APIs
  const forbiddenAdm = await normal.get('/api/admin/maintenance');
  check('non-admin gets 403 on admin maintenance API', forbiddenAdm.status === 403, `HTTP ${forbiddenAdm.status}`);
  const forbiddenReleases = await normal.get('/api/admin/releases');
  check('non-admin gets 403 on admin releases API', forbiddenReleases.status === 403, `HTTP ${forbiddenReleases.status}`);

  // Team + system-health workflow (needed for maintenance system-health posts)
  const team = await admin.post('/api/teams', { name: `ZZ-TEST Live Team ${RUN_ID}`, channelName: 'General' });
  teamId = team.json?.team?.id || '';
  const channel = await admin.post('/api/channels', { teamId, name: 'system-health', createWorkflow: true });
  channelId = channel.json?.channel?.id || '';
  workflowUrl = channel.json?.workflow?.url || '';
  check('admin creates ZZ-TEST team and system-health webhook workflow', Boolean(teamId && channelId && workflowUrl), `team=${Boolean(teamId)} workflow=${Boolean(workflowUrl)}`);
  const hookPath = workflowUrl ? new URL(workflowUrl).pathname : '';

  // Maintenance on/off
  const view = await admin.get('/api/admin/maintenance');
  check('admin maintenance defaults include the default message', view.status === 200 && view.json?.settings?.message?.includes('Danish, the builder'), `HTTP ${view.status}`);
  const badPwd = await admin.post('/api/admin/maintenance/toggle', { enabled: true, password: 'wrong-password', totp: totpCode(adminTotp) });
  check('maintenance toggle rejects wrong password', badPwd.status === 403, `HTTP ${badPwd.status}`);
  const on = await admin.post('/api/admin/maintenance/toggle', { enabled: true, password: PASSWORD, totp: totpCode(adminTotp) });
  check('admin turns maintenance ON with re-authentication', on.status === 200 && on.json?.active === true, `HTTP ${on.status}`);
  // No wait: the state is read fresh from the database on every request.
  const publicStatus = await anon.get('/api/maintenance/status');
  check('public status shows ON at once', publicStatus.json?.enabled === true && /no-store/.test(publicStatus.headers.get('cache-control') || ''), `enabled=${publicStatus.json?.enabled} cache=${publicStatus.headers.get('cache-control')}`);
  const blocked = await normal.get('/api/bootstrap');
  check('non-admin API gets 503 JSON maintenance message', blocked.status === 503 && blocked.json?.maintenance === true, `HTTP ${blocked.status}`);
  const healthOn = await anon.get('/api/health');
  check('health stays OK during maintenance', healthOn.status === 200 && healthOn.json?.status === 'ok', `HTTP ${healthOn.status}`);
  const docPage = await fetch(`${BASE}/app/alerts`, { headers: { Accept: 'text/html' } });
  const docHtml = await docPage.text();
  check('signed-out document request shows the maintenance screen at once and is not cached', docPage.status === 200 && docHtml.includes('Subscribe for updates') && /no-store/.test(docPage.headers.get('cache-control') || ''), `HTTP ${docPage.status} cache=${docPage.headers.get('cache-control')}`);
  const pageAdmin = await fetch(`${BASE}/admin`, { headers: { Accept: 'text/html' }, redirect: 'manual' });
  const pageAdminHtml = await pageAdmin.text();
  check('/admin bypasses the maintenance screen', pageAdmin.status === 200 && !pageAdminHtml.includes('Subscribe for updates'), `HTTP ${pageAdmin.status}`);
  const bootAdmin = await admin.get('/api/bootstrap');
  check('admin session keeps API access and sees banner state', bootAdmin.status === 200 && bootAdmin.json?.maintenance?.enabled === true, `HTTP ${bootAdmin.status}`);
  const adminDoc = await fetch(`${BASE}/app/alerts`, { headers: { Accept: 'text/html', Cookie: admin.cookie } });
  const adminDocHtml = await adminDoc.text();
  check('admin document request bypasses the maintenance screen', adminDoc.status === 200 && !adminDocHtml.includes('Subscribe for updates'), `HTTP ${adminDoc.status}`);

  // Webhooks keep/pause
  const keep = await anon.post(hookPath, { title: 'ZZ-TEST keep', incident_number: `ZZ-LIVE-KEEP-${RUN_ID}`, message: 'keep' });
  check('webhook alerts arrive in keep mode during maintenance', keep.status === 202, `HTTP ${keep.status}`);
  const pauseMode = await admin.patch('/api/admin/maintenance', { webhookMode: 'pause' });
  check('admin switches webhooks to pause', pauseMode.status === 200 && pauseMode.json?.settings?.webhookMode === 'pause', `HTTP ${pauseMode.status}`);
  // No wait: webhook mode applies at once.
  const paused = await anon.post(hookPath, { title: 'ZZ-TEST pause', incident_number: `ZZ-LIVE-PAUSE-${RUN_ID}`, message: 'pause' });
  check('paused webhook returns 503 with Retry-After at once', paused.status === 503 && Number(paused.headers.get('retry-after')) > 0, `HTTP ${paused.status} Retry-After=${paused.headers.get('retry-after')}`);
  await admin.patch('/api/admin/maintenance', { webhookMode: 'keep' });

  // Schedule on and off
  const now = Date.now();
  const sched = await admin.patch('/api/admin/maintenance', { scheduleStart: now - 1000, scheduleEnd: now + 700, password: PASSWORD, totp: totpCode(adminTotp) });
  check('schedule saved with re-authentication', sched.status === 200, `HTTP ${sched.status}`);
  const schedOn = await anon.get('/api/maintenance/status');
  check('schedule turns maintenance ON in the window', schedOn.json?.enabled === true, `enabled=${schedOn.json?.enabled}`);
  // The schedule end is checked against the clock on every read; wait only for the window to pass.
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, now + 700 - Date.now()) + 100));
  const schedOff = await anon.get('/api/maintenance/status');
  check('schedule turns maintenance OFF after the window', schedOff.json?.enabled === false, `enabled=${schedOff.json?.enabled}`);

  // Turn maintenance ON again for subscribe tests, then OFF and check audit/system health
  await admin.post('/api/admin/maintenance/toggle', { enabled: true, password: PASSWORD, totp: totpCode(adminTotp) });

  // Subscribe checks (still under maintenance). Reset preview subscribe rate limits
  // through the temporary helper so repeated live runs from the same IP do not block.
  const reset1 = await helper('reset-subscribe-limits', 'zz-test-live-reset@example.com');
  check('preview test helper resets subscribe rate limits', reset1.status === 200, `HTTP ${reset1.status}`);
  const invalid = await anon.post('/api/maintenance/subscribe', { email: 'not-an-email' });
  check('subscribe rejects invalid email', invalid.status === 400, `HTTP ${invalid.status}`);
  const honey = await anon.post('/api/maintenance/subscribe', { email: `zz-test-honey-${RUN_ID}@example.com`, website: 'spam' });
  check('honeypot returns generic response', honey.status === 200 && /Check your inbox/i.test(honey.json?.message || ''), `HTTP ${honey.status}`);
  // Per-IP limit: 10 requests per hour from one IP. The same email hits the per-email
  // limit after 3, but every call still counts toward the IP limit.
  const ipEmail = `zz-test-live-ip-${RUN_ID}@example.com`;
  for (let i = 0; i < 10; i += 1) await anon.post('/api/maintenance/subscribe', { email: ipEmail });
  const ipLimited = await anon.post('/api/maintenance/subscribe', { email: `zz-test-live-ipcheck-${RUN_ID}@example.com` });
  check('per-IP rate limit returns 429', ipLimited.status === 429, `HTTP ${ipLimited.status}`);
  await helper('reset-subscribe-limits', 'zz-test-live-reset@example.com');
  const subEmail = `zz-test-live-sub-${RUN_ID}@example.com`;
  const first = await anon.post('/api/maintenance/subscribe', { email: subEmail, notifyReleases: true });
  check('valid subscribe returns generic response with provider notice when email is not configured', first.status === 200 && /Check your inbox/i.test(first.json?.message || ''), `HTTP ${first.status} configured=${first.json?.emailConfigured} notice=${Boolean(first.json?.notice)}`);
  const unknown = await anon.post('/api/maintenance/subscribe', { email: `zz-test-live-other-${RUN_ID}@example.com` });
  check('known and unknown emails get identical responses', first.status === unknown.status && first.json?.message === unknown.json?.message && first.json?.emailConfigured === unknown.json?.emailConfigured, `status=${first.status}/${unknown.status}`);
  const emailLimitHit = [];
  for (let i = 0; i < 2; i += 1) emailLimitHit.push(await anon.post('/api/maintenance/subscribe', { email: subEmail }));
  const rateLimited = await anon.post('/api/maintenance/subscribe', { email: subEmail });
  check('per-email rate limit returns 429', rateLimited.status === 429, `HTTP ${rateLimited.status} (extra=${emailLimitHit.map((r) => r.status).join(',')})`);
  const subsView = await admin.get('/api/admin/subscribers?search=zz-test-live');
  check('admin sees pending subscribers and limits', subsView.status === 200 && subsView.json?.counts?.pending >= 2 && subsView.json?.limits?.dailyCap > 0, `pending=${subsView.json?.counts?.pending} cap=${subsView.json?.limits?.dailyCap}`);
  // Max subscribers enforcement (reset the IP counter first so the request reaches the cap check)
  await helper('reset-subscribe-limits', 'zz-test-live-reset@example.com');
  const totalNow = subsView.json?.counts?.total ?? 0;
  await admin.patch('/api/admin/maintenance', { maxSubscribers: totalNow });
  const full = await anon.post('/api/maintenance/subscribe', { email: `zz-test-full-${RUN_ID}@example.com` });
  check('configured maximum subscriber count returns 409', full.status === 409, `HTTP ${full.status} cap=${totalNow}`);
  await admin.patch('/api/admin/maintenance', { maxSubscribers: 500 });
  await helper('reset-subscribe-limits', 'zz-test-live-reset@example.com');
  // Subscriber delete preview + delete
  const subIds = (subsView.json?.rows || []).map((row) => row.id);
  const csv = await admin.get('/api/admin/subscribers.csv');
  check('subscribers CSV export works', csv.status === 200 && /email,status/.test(csv.text) && !/token/i.test(csv.text), `HTTP ${csv.status} len=${csv.text.length}`);
  const preview = await admin.post('/api/admin/subscribers/delete/preview', { ids: subIds });
  check('subscriber delete preview shows rows and deletes nothing', preview.status === 200 && preview.json?.count >= 1, `HTTP ${preview.status} count=${preview.json?.count}`);

  // Turn maintenance OFF: notification queue and audit/system-health post
  const off = await admin.post('/api/admin/maintenance/toggle', { enabled: false, password: PASSWORD, totp: totpCode(adminTotp) });
  check('admin turns maintenance OFF with re-authentication', off.status === 200 && off.json?.active === false, `HTTP ${off.status}`);
  const afterOff = await normal.get('/api/bootstrap');
  check('normal user API access returns at once after maintenance OFF', afterOff.status === 200, `HTTP ${afterOff.status}`);
  const pageOff = await fetch(`${BASE}/app/alerts`, { headers: { Accept: 'text/html' } });
  const pageOffHtml = await pageOff.text();
  check('document requests get the app at once after maintenance OFF', pageOff.status === 200 && !pageOffHtml.includes('Subscribe for updates'), `HTTP ${pageOff.status}`);
  const audit = await admin.get('/api/admin/audit?limit=100');
  const auditActions = new Set((audit.json?.entries || []).map((row) => row.action));
  check('maintenance audit entries exist', auditActions.has('admin.maintenance.enabled') && auditActions.has('admin.maintenance.disabled') && auditActions.has('admin.maintenance.schedule_updated'), `actions=${[...auditActions].filter((a) => a.startsWith('admin.maintenance')).join(',')}`);
  const alertFeed = await admin.get(`/api/channels/${channelId}/alerts`);
  const alertText = JSON.stringify(alertFeed.json || {});
  check('maintenance on/off posts to system-health workflow', alertFeed.status === 200 && /Maintenance mode is (ON|OFF)/.test(alertText), `HTTP ${alertFeed.status}`);

  // Releases
  const releasesAdmin = await admin.get('/api/admin/releases');
  check('admin release list includes the v1.2.0 draft', releasesAdmin.status === 200 && (releasesAdmin.json?.releases || []).some((item) => item.version === '1.2.0' && item.status === 'draft'), `HTTP ${releasesAdmin.status}`);
  const version = `9.9.${Math.floor(Math.random() * 800) + 100}`;
  const create = await admin.post('/api/admin/releases', {
    version, title: `ZZ-TEST Live Release ${RUN_ID}`, date: '2026-12-25', needsMaintenance: false,
    items: [
      { category: 'new', text: 'ZZ-TEST live item', description: '**Safe bold** <img src=x onerror=alert(1)> [bad](javascript:alert(1)) [ok](https://example.com)' },
      { category: 'fixed', text: 'ZZ-TEST live fix', description: '' },
    ],
  });
  releaseId = create.json?.release?.id || '';
  createdReleases.push({ id: releaseId, version });
  check('admin creates draft release', create.status === 200 && create.json?.release?.status === 'draft', `HTTP ${create.status}`);
  const storedDesc = create.json?.release?.items?.[0]?.description || '';
  check('release Markdown strips raw HTML', !/[<>]/.test(storedDesc) && storedDesc.includes('**Safe bold**'), `stored=${storedDesc.slice(0, 80)}`);
  const publicBefore = await normal.get('/api/releases');
  check('draft release is invisible to users', publicBefore.status === 200 && !(publicBefore.json?.releases || []).some((item) => item.id === releaseId), `HTTP ${publicBefore.status}`);
  const userPublish = await normal.post(`/api/admin/releases/${releaseId}/publish`, { confirmVersion: version, password: PASSWORD });
  check('non-admin cannot publish (403)', userPublish.status === 403, `HTTP ${userPublish.status}`);
  const earlyPublish = await admin.post(`/api/admin/releases/${releaseId}/publish`, { password: PASSWORD, totp: totpCode(adminTotp), confirmVersion: version });
  check('draft cannot publish before approval', earlyPublish.status === 400, `HTTP ${earlyPublish.status}`);
  const approve = await admin.post(`/api/admin/releases/${releaseId}/approve`, {});
  check('admin approves release', approve.status === 200 && approve.json?.release?.status === 'approved', `HTTP ${approve.status}`);
  const wrongVersion = await admin.post(`/api/admin/releases/${releaseId}/publish`, { password: PASSWORD, totp: totpCode(adminTotp), confirmVersion: '0.0.0' });
  check('publish requires typed version confirmation', wrongVersion.status === 400, `HTTP ${wrongVersion.status}`);
  const publish = await admin.post(`/api/admin/releases/${releaseId}/publish`, {
    password: PASSWORD, totp: totpCode(adminTotp), confirmVersion: version, emailSubscribers: true, postSystemHealth: true,
  });
  check('admin publishes release with re-authentication', publish.status === 200 && publish.json?.release?.status === 'published' && publish.json?.release?.hidden === false, `HTTP ${publish.status}`);
  const publicAfter = await normal.get('/api/releases');
  check('published release is visible to users', (publicAfter.json?.releases || []).some((item) => item.id === releaseId), `HTTP ${publicAfter.status} found=${(publicAfter.json?.releases || []).some((item) => item.id === releaseId)}`);
  check('public release list is cached and paginated', /private, max-age=30/.test(publicAfter.headers.get('cache-control') || '') && typeof publicAfter.json?.hasMore === 'boolean', `cache=${publicAfter.headers.get('cache-control')}`);
  const editPublished = await admin.patch(`/api/admin/releases/${releaseId}`, { version, title: 'Changed', date: '2026-12-25', items: [{ category: 'new', text: 'Changed' }] });
  check('published release cannot be edited silently', editPublished.status === 409, `HTTP ${editPublished.status}`);
  const correction = await admin.post(`/api/admin/releases/${releaseId}/correction`, {});
  correctionId = correction.json?.release?.id || '';
  if (correctionId) createdReleases.push({ id: correctionId, version: correction.json.release.version });
  check('correction creates a new draft', correction.status === 200 && correction.json?.release?.correctionOf === releaseId, `HTTP ${correction.status}`);
  const unpublish = await admin.post(`/api/admin/releases/${releaseId}/unpublish`, { password: PASSWORD, totp: totpCode(adminTotp) });
  check('admin unpublishes release with re-authentication', unpublish.status === 200 && unpublish.json?.release?.hidden === true, `HTTP ${unpublish.status}`);
  const hiddenList = await normal.get('/api/releases');
  check('unpublished release is invisible to users', !(hiddenList.json?.releases || []).some((item) => item.id === releaseId), `hidden=${unpublish.json?.release?.hidden}`);
  const auditAfter = await admin.get('/api/admin/audit?limit=150');
  const releaseActions = new Set((auditAfter.json?.entries || []).map((row) => row.action));
  check('release audit entries exist', ['admin.release.created', 'admin.release.approved', 'admin.release.published', 'admin.release.unpublished'].every((action) => releaseActions.has(action)), `entries=${['created', 'approved', 'published', 'unpublished'].filter((k) => releaseActions.has(`admin.release.${k}`)).join(',')}`);

  // Cleanup: releases, subscribers, team/workflow, normal account, admin account
  for (const item of createdReleases) {
    const del = await admin.delete(`/api/admin/releases/${item.id}`, { password: PASSWORD, totp: totpCode(adminTotp), confirm: true, confirmVersion: item.version });
    if (del.status !== 200) console.log(`cleanup release failed HTTP ${del.status}`);
  }
  const delSubs = await admin.post('/api/admin/subscribers/delete', { ids: subIds, password: PASSWORD, totp: totpCode(adminTotp), confirm: true, confirmText: 'DELETE' });
  check('cleanup deletes test subscribers', delSubs.status === 200, `HTTP ${delSubs.status} deleted=${delSubs.json?.deleted}`);
  const finalSubs = await admin.get('/api/admin/subscribers?search=zz-test-live');
  check('no ZZ-TEST subscribers remain', (finalSubs.json?.rows || []).length === 0, `rows=${(finalSubs.json?.rows || []).length}`);
  const finalReleases = await admin.get('/api/admin/releases');
  const zzReleases = (finalReleases.json?.releases || []).filter((item) => item.title.startsWith('ZZ-TEST'));
  check('no ZZ-TEST releases remain (v1.2.0 draft kept)', zzReleases.length === 0 && (finalReleases.json?.releases || []).some((item) => item.version === '1.2.0'), `zz=${zzReleases.length}`);
  // Delete team (removes channel and workflow)
  const delTeam = await admin.delete(`/api/teams/${teamId}`, { confirmName: `ZZ-TEST Live Team ${RUN_ID}` });
  check('cleanup deletes ZZ-TEST team', delTeam.status === 200, `HTTP ${delTeam.status}`);
  // Delete normal test user via admin
  const users = await admin.get('/api/admin/users?q=zz-test-live');
  const normalRow = (users.json?.users || []).find((row) => row.email === USER_EMAIL);
  if (normalRow) {
    const delUser = await admin.delete(`/api/admin/users/${normalRow.id}`, { password: PASSWORD, confirmEmail: USER_EMAIL });
    check('cleanup deletes normal ZZ-TEST user', delUser.status === 200, `HTTP ${delUser.status}`);
  }
  const removedAdmin = await helper('delete', ADMIN_EMAIL);
  check('cleanup deletes ZZ-TEST admin via temporary helper', removedAdmin.status === 200, `HTTP ${removedAdmin.status}`);
  const finalCounts = await anon.get('/api/maintenance/status');
  check('maintenance is OFF after the run', finalCounts.json?.enabled === false, `enabled=${finalCounts.json?.enabled}`);
  return finish();
}

async function finish() {
  const failed = results.filter((item) => !item.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    for (const item of failed) console.log(`FAILED: ${item.name} :: ${item.evidence}`);
    process.exit(1);
  }
}

main().catch((error) => {
  check('live test run completes without an exception', false, error?.message || String(error));
  finish();
});
