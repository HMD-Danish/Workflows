#!/usr/bin/env node
/**
 * Local Worker tests: maintenance mode, subscribe for updates and release notes.
 * Runs the real Worker fetch handler with a D1-compatible SQLite adapter and a
 * captured Resend endpoint. Usage: node tests/maintenance-releases-local.mjs
 */
import { createEnv, mockResend, createClient } from './worker-harness.mjs';
import { totpCode } from '../server/totp.js';
import { renderSafeMarkdown } from '../shared/safe-markdown.js';
import { DEFAULT_MAINTENANCE_MESSAGE, SUBSCRIBE_GENERIC_MESSAGE, SUBSCRIBE_CAP_NOTICE, SUBSCRIBE_NOT_CONFIGURED_NOTICE } from '../shared/maintenance-policy.js';

const RUN_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const ADMIN_EMAIL = `zz-test-admin-${RUN_ID}@example.com`;
const USER_EMAIL = `zz-test-user-${RUN_ID}@example.com`;
const SUB_EMAIL = `zz-test-sub-${RUN_ID}@example.com`;
const PASSWORD = 'FlowTeams-ZZTest-Long-9!';
const results = [];
function check(name, pass, evidence) {
  results.push({ name, pass: Boolean(pass), evidence: String(evidence).slice(0, 300) });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} :: ${String(evidence).slice(0, 240)}`);
}

const mail = mockResend();
const { env, sqlite } = createEnv();
const admin = createClient(env, 'https://preview.local');
const normal = createClient(env, 'https://preview.local');
const anon = createClient(env, 'https://preview.local');
let adminTotp = '';
let workflowId = '';
let workflowUrl = '';
let releaseId = '';
let subscriberId = '';

async function setup() {
  const signupAdmin = await admin.post('/api/auth/signup', { name: 'ZZ-TEST Admin', email: ADMIN_EMAIL, password: PASSWORD });
  check('admin signup', signupAdmin.status === 201, `HTTP ${signupAdmin.status}`);
  sqlite.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(ADMIN_EMAIL);
  const loginAdmin = await admin.post('/api/auth/login', { email: ADMIN_EMAIL, password: PASSWORD });
  check('admin login', loginAdmin.status === 200 && loginAdmin.json?.user?.role === 'admin', `HTTP ${loginAdmin.status}`);
  const setup2fa = await admin.post('/api/me/2fa/setup', { password: PASSWORD });
  adminTotp = setup2fa.json?.secret || '';
  const enable2fa = await admin.post('/api/me/2fa/enable', { code: totpCode(adminTotp) });
  check('admin 2FA enabled', enable2fa.status === 200, `HTTP ${enable2fa.status}`);
  const signupUser = await normal.post('/api/auth/signup', { name: 'ZZ-TEST User', email: USER_EMAIL, password: PASSWORD });
  check('normal user signup', signupUser.status === 201, `HTTP ${signupUser.status}`);
  // System-health workflow so webhook pause and system-health posts can be checked.
  const team = await admin.post('/api/teams', { name: `ZZ-TEST Team ${RUN_ID}`, channelName: 'General' });
  const teamId = team.json?.team?.id;
  const channel = await admin.post('/api/channels', { teamId, name: 'system-health', createWorkflow: true });
  workflowId = channel.json?.workflow?.id || '';
  workflowUrl = channel.json?.workflow?.url || '';
  check('system-health workflow created', Boolean(workflowId && workflowUrl), `workflow=${Boolean(workflowId)}`);
}

async function maintenanceTests() {
  const forbidden = await normal.get('/api/admin/maintenance');
  check('non-admin gets 403 on admin maintenance API', forbidden.status === 403, `HTTP ${forbidden.status}`);
  const forbiddenToggle = await normal.post('/api/admin/maintenance/toggle', { enabled: true });
  check('non-admin gets 403 on maintenance toggle', forbiddenToggle.status === 403, `HTTP ${forbiddenToggle.status}`);

  const view = await admin.get('/api/admin/maintenance');
  check('admin maintenance defaults', view.status === 200 && view.json?.settings?.message === DEFAULT_MAINTENANCE_MESSAGE, `HTTP ${view.status} message=${view.json?.settings?.message?.slice(0, 40)}`);

  const signedOutToggle = await anon.post('/api/admin/maintenance/toggle', { enabled: true });
  check('signed-out maintenance toggle is refused', signedOutToggle.status === 401 || signedOutToggle.status === 403, `HTTP ${signedOutToggle.status}`);

  // An admin without 2FA stays blocked by the existing admin 2FA rule (unchanged).
  const no2fa = createClient(env, 'https://preview.local');
  const no2faEmail = `zz-test-admin-no2fa-${RUN_ID}@example.com`;
  await no2fa.post('/api/auth/signup', { name: 'ZZ-TEST Admin No2FA', email: no2faEmail, password: PASSWORD });
  sqlite.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(no2faEmail);
  await no2fa.post('/api/auth/login', { email: no2faEmail, password: PASSWORD });
  const no2faToggle = await no2fa.post('/api/admin/maintenance/toggle', { enabled: true });
  check('admin without 2FA is still blocked by the existing admin 2FA rule', no2faToggle.status === 403 && no2faToggle.json?.code === 'two_factor_setup_required', `HTTP ${no2faToggle.status} code=${no2faToggle.json?.code}`);

  const on = await admin.post('/api/admin/maintenance/toggle', { enabled: true });
  check('admin with 2FA turns maintenance ON with no code or password', on.status === 200 && on.json?.active === true, `HTTP ${on.status} active=${on.json?.active}`);
  const auditOn = sqlite.prepare("SELECT COUNT(*) AS n FROM audits WHERE action = 'admin.maintenance.enabled'").get().n;
  check('maintenance ON creates audit entry', auditOn >= 1, `audit rows=${auditOn}`);
  const healthAlert = sqlite.prepare("SELECT COUNT(*) AS n FROM alerts WHERE incident_number LIKE 'MAINT-ON-%'").get().n;
  check('maintenance ON posts to system-health', healthAlert >= 1, `alerts=${healthAlert}`);

  const status = await anon.get('/api/maintenance/status');
  check('public status shows maintenance ON', status.status === 200 && status.json?.enabled === true, `HTTP ${status.status} enabled=${status.json?.enabled}`);
  const apiBlocked = await normal.get('/api/bootstrap');
  check('non-admin API returns 503 JSON maintenance', apiBlocked.status === 503 && apiBlocked.json?.maintenance === true && typeof apiBlocked.json?.message === 'string', `HTTP ${apiBlocked.status} maintenance=${apiBlocked.json?.maintenance}`);
  const health = await anon.get('/api/health');
  check('health check still returns OK during maintenance', health.status === 200 && health.json?.status === 'ok', `HTTP ${health.status} status=${health.json?.status}`);
  const adminBoot = await admin.get('/api/bootstrap');
  check('admin keeps full API access during maintenance', adminBoot.status === 200 && adminBoot.json?.maintenance?.enabled === true, `HTTP ${adminBoot.status} bannerState=${adminBoot.json?.maintenance?.enabled}`);

  const page = await anon.get('/app/alerts', { headers: { Accept: 'text/html' } });
  check('normal document request serves static maintenance screen', page.status === 200 && page.text.includes('Subscribe for updates') && page.text.includes(DEFAULT_MAINTENANCE_MESSAGE.slice(0, 20)), `HTTP ${page.status} len=${page.text.length}`);
  check('maintenance screen for a page URL is not cached', /no-store/.test(page.headers.get('cache-control') || ''), `cache=${page.headers.get('cache-control')}`);
  check('public maintenance status is not cached', /no-store/.test(status.headers.get('cache-control') || ''), `cache=${status.headers.get('cache-control')}`);
  const pageAdminPath = await anon.get('/admin', { headers: { Accept: 'text/html' } });
  check('admin path bypasses maintenance screen', pageAdminPath.status === 200 && !pageAdminPath.text.includes('Subscribe for updates'), `HTTP ${pageAdminPath.status} len=${pageAdminPath.text.length}`);
  const pageAdminSession = await admin.get('/app/settings/admin/system/maintenance', { headers: { Accept: 'text/html' } });
  check('admin session bypasses maintenance screen', pageAdminSession.status === 200 && !pageAdminSession.text.includes('Subscribe for updates'), `HTTP ${pageAdminSession.status}`);
  const cachedPage = await anon.get('/maintenance.html', { headers: { Accept: 'text/html' } });
  check('maintenance screen is cached', cachedPage.status === 200 && /public, max-age=15/.test(cachedPage.headers.get('cache-control') || ''), `cache=${cachedPage.headers.get('cache-control')}`);

  // Webhooks: keep receiving (default)
  const alertBody = { title: 'ZZ-TEST maintenance alert', message: 'keep mode', severity: 'Info', incident_number: `ZZ-MAINT-KEEP-${RUN_ID}` };
  const keepRes = await anon.post(new URL(workflowUrl).pathname, alertBody);
  check('webhook alerts keep arriving while maintenance is ON (keep mode)', keepRes.status === 202, `HTTP ${keepRes.status}`);

  const paused = await admin.patch('/api/admin/maintenance', { webhookMode: 'pause' });
  check('admin sets webhook mode to pause', paused.status === 200 && paused.json?.settings?.webhookMode === 'pause', `HTTP ${paused.status}`);
  const pauseRes = await anon.post(new URL(workflowUrl).pathname, { ...alertBody, incident_number: `ZZ-MAINT-PAUSE-${RUN_ID}` });
  check('paused webhooks return 503 with Retry-After', pauseRes.status === 503 && Number(pauseRes.headers.get('retry-after')) > 0, `HTTP ${pauseRes.status} Retry-After=${pauseRes.headers.get('retry-after')}`);
  await admin.patch('/api/admin/maintenance', { webhookMode: 'keep' });

  // Schedule auto on/off
  const now = Date.now();
  const sched = await admin.patch('/api/admin/maintenance', { scheduleStart: now - 1000, scheduleEnd: now + 700 });
  check('admin saves schedule with no code or password', sched.status === 200, `HTTP ${sched.status}`);
  const schedOn = await anon.get('/api/maintenance/status');
  check('schedule turns maintenance ON during the window', schedOn.json?.enabled === true, `enabled=${schedOn.json?.enabled}`);
  await new Promise((resolve) => setTimeout(resolve, 950));
  const schedOff = await anon.get('/api/maintenance/status');
  check('schedule turns maintenance OFF after the window', schedOff.json?.enabled === false, `enabled=${schedOff.json?.enabled}`);
  const schedAudit = sqlite.prepare("SELECT COUNT(*) AS n FROM audits WHERE action = 'admin.maintenance.schedule_updated'").get().n;
  check('schedule change creates audit entry', schedAudit >= 1, `audit rows=${schedAudit}`);

  // Restore manual ON for the next group of tests, then test kill switch.
  await admin.patch('/api/admin/maintenance', { scheduleStart: null, scheduleEnd: null, enabled: true });
  const savedKill = env.MAINTENANCE_KILL_SWITCH;
  env.MAINTENANCE_KILL_SWITCH = '1';
  const killStatus = await anon.get('/api/maintenance/status');
  check('kill switch turns maintenance OFF even with ON in the database', killStatus.json?.enabled === false, `enabled=${killStatus.json?.enabled}`);
  const killBoot = await normal.get('/api/bootstrap');
  check('kill switch restores normal API access', killBoot.status === 200, `HTTP ${killBoot.status}`);
  env.MAINTENANCE_KILL_SWITCH = savedKill || '';
  const backOn = await anon.get('/api/maintenance/status');
  check('maintenance is ON again after kill switch is cleared', backOn.json?.enabled === true, `enabled=${backOn.json?.enabled}`);

  // A direct database write stands in for a change made in another Worker isolate.
  // No in-memory cache may hide it from the next request.
  sqlite.prepare('UPDATE maintenance_settings SET enabled = 0 WHERE id = 1').run();
  const otherOffStatus = await anon.get('/api/maintenance/status');
  const otherOffBoot = await normal.get('/api/bootstrap');
  check('maintenance OFF from another isolate applies at once', otherOffStatus.json?.enabled === false && otherOffBoot.status === 200, `enabled=${otherOffStatus.json?.enabled} boot=${otherOffBoot.status}`);
  sqlite.prepare('UPDATE maintenance_settings SET enabled = 1 WHERE id = 1').run();
  const otherOnStatus = await anon.get('/api/maintenance/status');
  const otherOnPage = await anon.get('/app/alerts', { headers: { Accept: 'text/html' } });
  check('maintenance ON from another isolate applies at once', otherOnStatus.json?.enabled === true && otherOnPage.status === 200 && otherOnPage.text.includes('Subscribe for updates'), `enabled=${otherOnStatus.json?.enabled} page=${otherOnPage.status}`);
  sqlite.prepare("UPDATE maintenance_settings SET webhook_mode = 'pause' WHERE id = 1").run();
  const otherPause = await anon.post(new URL(workflowUrl).pathname, { ...alertBody, incident_number: `ZZ-MAINT-OTHER-PAUSE-${RUN_ID}` });
  check('webhook pause from another isolate applies at once', otherPause.status === 503 && Number(otherPause.headers.get('retry-after')) > 0, `HTTP ${otherPause.status}`);
  sqlite.prepare("UPDATE maintenance_settings SET webhook_mode = 'keep' WHERE id = 1").run();
  const otherKeep = await anon.post(new URL(workflowUrl).pathname, { ...alertBody, incident_number: `ZZ-MAINT-OTHER-KEEP-${RUN_ID}` });
  check('webhook keep from another isolate applies at once', otherKeep.status === 202, `HTTP ${otherKeep.status}`);
}

async function subscribeTests() {
  env.RESEND_API_KEY = 'zz-test-resend-key';
  mail.state.sent.length = 0;
  sqlite.prepare("UPDATE maintenance_settings SET max_subscribers = 500 WHERE id = 1").run();
  const ip = (value) => ({ headers: { 'cf-connecting-ip': value } });

  const invalid = await anon.post('/api/maintenance/subscribe', { email: 'not-an-email' }, ip('203.0.113.10'));
  check('subscribe rejects invalid email', invalid.status === 400, `HTTP ${invalid.status}`);
  const honey = await anon.post('/api/maintenance/subscribe', { email: `zz-test-honey-${RUN_ID}@example.com`, website: 'spam-site' }, ip('203.0.113.11'));
  const honeyRow = sqlite.prepare('SELECT COUNT(*) AS n FROM subscribers WHERE email = ?').get(`zz-test-honey-${RUN_ID}@example.com`).n;
  check('honeypot returns generic success and stores nothing', honey.status === 200 && honey.json?.message === SUBSCRIBE_GENERIC_MESSAGE && honeyRow === 0, `HTTP ${honey.status} rows=${honeyRow}`);

  const before = mail.state.sent.length;
  const first = await anon.post('/api/maintenance/subscribe', { email: SUB_EMAIL, notifyReleases: true }, ip('203.0.113.12'));
  check('valid subscribe returns generic message', first.status === 200 && first.json?.message === SUBSCRIBE_GENERIC_MESSAGE, `HTTP ${first.status} msg=${first.json?.message}`);
  const pendingRow = sqlite.prepare('SELECT * FROM subscribers WHERE email = ?').get(SUB_EMAIL);
  subscriberId = pendingRow?.id || '';
  check('subscription starts pending', pendingRow?.status === 'pending' && Boolean(pendingRow?.confirm_token_hash), `status=${pendingRow?.status}`);
  check('unsubscribe token is stored only as a hash', Boolean(pendingRow?.unsubscribe_token_hash) && !String(pendingRow?.unsubscribe_token_hash).includes('.'), `hash length=${pendingRow?.unsubscribe_token_hash?.length}`);
  const confirmMail = mail.state.sent[before];
  check('confirmation email sent with confirm and unsubscribe links', Boolean(confirmMail) && /confirm\?token=/.test(confirmMail.html) && /unsubscribe\?token=/.test(confirmMail.html), `subject=${confirmMail?.subject}`);
  check('confirmation email has List-Unsubscribe header', /unsubscribe\?token=/.test(String(confirmMail?.headers?.['List-Unsubscribe'] || '')), `header=${String(confirmMail?.headers?.['List-Unsubscribe'] || '').slice(0, 60)}`);

  const duplicatePending = await anon.post('/api/maintenance/subscribe', { email: SUB_EMAIL, notifyReleases: true }, ip('203.0.113.13'));
  const unknownCompare = await anon.post('/api/maintenance/subscribe', { email: `zz-test-compare-${RUN_ID}@example.com`, notifyReleases: true }, ip('203.0.113.14'));
  check('known and unknown emails get identical responses', duplicatePending.status === unknownCompare.status && duplicatePending.json?.message === unknownCompare.json?.message && duplicatePending.json?.emailConfigured === unknownCompare.json?.emailConfigured, `statuses=${duplicatePending.status}/${unknownCompare.status} msg=${duplicatePending.json?.message}`);

  const latestConfirmMail = [...mail.state.sent].reverse().find((item) => item.to?.[0] === SUB_EMAIL && /confirm\?token=/.test(String(item.text || '')));
  const confirmToken = (String(latestConfirmMail?.text || '').match(/confirm\?token=([^\s]+)/) || [])[1] || '';
  const confirm = await anon.get(`/api/maintenance/confirm?token=${encodeURIComponent(confirmToken)}&format=json`);
  const confirmedRow = sqlite.prepare('SELECT * FROM subscribers WHERE id = ?').get(subscriberId);
  check('confirm link activates subscription', confirm.status === 200 && confirmedRow?.status === 'confirmed' && confirmedRow?.confirmed_at > 0, `HTTP ${confirm.status} status=${confirmedRow?.status}`);
  const reuse = await anon.get(`/api/maintenance/confirm?token=${encodeURIComponent(confirmToken)}&format=json`);
  check('confirm link works only once', reuse.status === 400, `HTTP ${reuse.status}`);
  const afterConfirmMailCount = mail.state.sent.length;
  const againConfirmed = await anon.post('/api/maintenance/subscribe', { email: SUB_EMAIL, notifyReleases: true }, ip('203.0.113.15'));
  check('duplicate confirmed email returns generic response without another email', againConfirmed.status === 200 && againConfirmed.json?.message === SUBSCRIBE_GENERIC_MESSAGE && mail.state.sent.length === afterConfirmMailCount, `HTTP ${againConfirmed.status} mails=${mail.state.sent.length - afterConfirmMailCount}`);

  // Rate limits per email (3/hour) and per IP (10/hour)
  const rateEmail = `zz-test-rate-${RUN_ID}@example.com`;
  let email429 = null;
  for (let i = 0; i < 4; i += 1) {
    const res = await anon.post('/api/maintenance/subscribe', { email: rateEmail }, ip(`203.0.113.2${i}`));
    if (res.status === 429) email429 = res;
  }
  check('per-email rate limit returns 429', email429?.status === 429 && Number(email429.headers.get('retry-after')) > 0, `HTTP ${email429?.status}`);
  let ip429 = null;
  for (let i = 0; i < 11; i += 1) {
    const res = await anon.post('/api/maintenance/subscribe', { email: `zz-test-ip-${RUN_ID}-${i}@example.com` }, ip('203.0.113.99'));
    if (res.status === 429) { ip429 = res; break; }
  }
  check('per-IP rate limit returns 429', ip429?.status === 429, `HTTP ${ip429?.status}`);

  // Max subscribers (configurable)
  const totalNow = sqlite.prepare('SELECT COUNT(*) AS n FROM subscribers').get().n;
  await admin.patch('/api/admin/maintenance', { maxSubscribers: totalNow });
  const full = await anon.post('/api/maintenance/subscribe', { email: `zz-test-full-${RUN_ID}@example.com` }, ip('203.0.113.30'));
  check('configured maximum subscriber count is enforced', full.status === 409, `HTTP ${full.status} cap=${totalNow}`);
  await admin.patch('/api/admin/maintenance', { maxSubscribers: 500 });

  // Daily cap reached: subscription is saved, response explains
  const savedCap = env.EMAIL_DAILY_CAP;
  const today = new Date().toISOString().slice(0, 10);
  const dayRow = sqlite.prepare('SELECT count FROM email_sends WHERE day = ?').get(today);
  const prevCount = dayRow?.count ?? null;
  sqlite.prepare("INSERT INTO email_sends (day, count, updated_at) VALUES (?, 1, ?) ON CONFLICT(day) DO UPDATE SET count = 1").run(today, Date.now());
  env.EMAIL_DAILY_CAP = '1';
  const capEmail = `zz-test-cap-${RUN_ID}@example.com`;
  const capRes = await anon.post('/api/maintenance/subscribe', { email: capEmail }, ip('203.0.113.31'));
  const capRow = sqlite.prepare('SELECT status FROM subscribers WHERE email = ?').get(capEmail);
  check('daily cap explains and keeps the subscription', capRes.status === 200 && capRes.json?.notice === SUBSCRIBE_CAP_NOTICE && capRow?.status === 'pending', `HTTP ${capRes.status} notice=${Boolean(capRes.json?.notice)} saved=${capRow?.status}`);
  env.EMAIL_DAILY_CAP = savedCap || '';
  if (prevCount === null) sqlite.prepare('DELETE FROM email_sends WHERE day = ?').run(today);
  else sqlite.prepare('UPDATE email_sends SET count = ? WHERE day = ?').run(prevCount, today);

  // Email not configured: subscription is saved, response explains
  const savedKey = env.RESEND_API_KEY;
  env.RESEND_API_KEY = '';
  const noMailEmail = `zz-test-nomail-${RUN_ID}@example.com`;
  const noMail = await anon.post('/api/maintenance/subscribe', { email: noMailEmail }, ip('203.0.113.32'));
  const noMailRow = sqlite.prepare('SELECT status FROM subscribers WHERE email = ?').get(noMailEmail);
  check('missing email provider explains and keeps the subscription', noMail.status === 200 && noMail.json?.notice === SUBSCRIBE_NOT_CONFIGURED_NOTICE && noMailRow?.status === 'pending', `HTTP ${noMail.status} saved=${noMailRow?.status}`);
  env.RESEND_API_KEY = savedKey;

  // Maintenance end notification
  mail.state.sent.length = 0;
  const off = await admin.post('/api/admin/maintenance/toggle', { enabled: false });
  const backMail = mail.state.sent.find((item) => item.subject === 'FlowTeams is back');
  check('turning maintenance OFF emails confirmed subscribers', off.status === 200 && Boolean(backMail) && off.json?.notified?.sent >= 1, `HTTP ${off.status} sent=${off.json?.notified?.sent} subject=${backMail?.subject}`);
  check('maintenance-ended email has an unsubscribe link', /unsubscribe\?token=/.test(String(backMail?.html || '')), `link=${/unsubscribe\?token=/.test(String(backMail?.html || ''))}`);
  const auditOff = sqlite.prepare("SELECT COUNT(*) AS n FROM audits WHERE action = 'admin.maintenance.disabled'").get().n;
  check('maintenance OFF creates audit entry', auditOff >= 1, `audit rows=${auditOff}`);
  const offAlert = sqlite.prepare("SELECT COUNT(*) AS n FROM alerts WHERE incident_number LIKE 'MAINT-OFF-%'").get().n;
  check('maintenance OFF posts to system-health', offAlert >= 1, `alerts=${offAlert}`);

  // Unsubscribe link one-click
  const backUnsub = (String(backMail?.text || '').match(/unsubscribe\?token=([^\s]+)/) || [])[1] || '';
  const unsub = await anon.get(`/api/maintenance/unsubscribe?token=${encodeURIComponent(backUnsub)}&format=json`);
  const gone = sqlite.prepare('SELECT COUNT(*) AS n FROM subscribers WHERE email = ?').get(SUB_EMAIL).n;
  check('one-click unsubscribe removes the subscriber', unsub.status === 200 && gone === 0, `HTTP ${unsub.status} rows=${gone}`);
  const unsubAgain = await anon.get(`/api/maintenance/unsubscribe?token=${encodeURIComponent(backUnsub)}&format=json`);
  check('unsubscribe link is invalid after use', unsubAgain.status === 400, `HTTP ${unsubAgain.status}`);
}

async function releaseTests() {
  env.MAINTENANCE_KILL_SWITCH = '';
  sqlite.prepare("DELETE FROM maintenance_settings WHERE id = 1").run();
  await admin.get('/api/admin/maintenance');
  sqlite.prepare("INSERT INTO maintenance_settings (id, enabled) VALUES (1, 0) ON CONFLICT(id) DO UPDATE SET enabled = 0").run();
  await admin.get('/api/admin/maintenance');
  const adminReleases = await admin.get('/api/admin/releases');
  check('admin release list includes suggested next version', adminReleases.status === 200 && /^\d+\.\d+\.\d+$/.test(adminReleases.json?.nextVersion || ''), `HTTP ${adminReleases.status} next=${adminReleases.json?.nextVersion}`);
  const seed = (adminReleases.json?.releases || []).find((item) => item.version === '1.2.0');
  check('v1.2.0 draft is seeded as the first draft', Boolean(seed) && seed.status === 'draft', `seed=${seed?.status}`);

  const version = `9.9.${Math.floor(Math.random() * 900) + 1}`;
  const xssDescription = '**Bold** <script>alert(1)</script> [bad](javascript:alert(1)) [good](https://example.com)';
  const create = await admin.post('/api/admin/releases', {
    version, title: 'ZZ-TEST Release', date: '2026-12-25',
    items: [
      { category: 'new', text: 'ZZ-TEST new item', description: xssDescription },
      { category: 'fixed', text: 'ZZ-TEST fixed item', description: '' },
    ],
    needsMaintenance: true,
  });
  releaseId = create.json?.release?.id || '';
  const created = create.json?.release;
  check('admin creates draft release', create.status === 200 && created?.status === 'draft' && created?.authorName === 'ZZ-TEST Admin', `HTTP ${create.status} status=${created?.status} author=${created?.authorName}`);
  const storedDesc = created?.items?.[0]?.description || '';
  check('release description strips raw HTML on save', !/[<>]/.test(storedDesc) && storedDesc.includes('**Bold**'), `stored=${storedDesc.slice(0, 60)}`);
  const rendered = renderSafeMarkdown(xssDescription);
  check('Markdown renderer escapes HTML and blocks javascript links', !rendered.includes('<script') && !rendered.includes('javascript:') && rendered.includes('<strong>Bold</strong>') && rendered.includes('href="https://example.com"'), `html=${rendered.slice(0, 100)}`);

  const publicDraft = await normal.get('/api/releases');
  check('draft release is invisible to users', publicDraft.status === 200 && !(publicDraft.json?.releases || []).some((item) => item.id === releaseId), `HTTP ${publicDraft.status} found=${(publicDraft.json?.releases || []).some((item) => item.id === releaseId)}`);

  const nonAdminPublish = await normal.post(`/api/admin/releases/${releaseId}/publish`, { confirmVersion: version, password: PASSWORD });
  check('non-admin cannot publish a release (403)', nonAdminPublish.status === 403, `HTTP ${nonAdminPublish.status}`);

  const publishDraft = await admin.post(`/api/admin/releases/${releaseId}/publish`, { password: PASSWORD, totp: totpCode(adminTotp), confirmVersion: version });
  check('unapproved release cannot be published', publishDraft.status === 400, `HTTP ${publishDraft.status}`);

  const approve = await admin.post(`/api/admin/releases/${releaseId}/approve`, {});
  check('admin approves release', approve.status === 200 && approve.json?.release?.status === 'approved', `HTTP ${approve.status} status=${approve.json?.release?.status}`);
  const publicApproved = await normal.get('/api/releases');
  check('approved but unpublished release stays invisible', !(publicApproved.json?.releases || []).some((item) => item.id === releaseId), `found=${(publicApproved.json?.releases || []).some((item) => item.id === releaseId)}`);

  const noReauthPublish = await admin.post(`/api/admin/releases/${releaseId}/publish`, { confirmVersion: version });
  check('release publish still needs password and authenticator code', noReauthPublish.status === 403, `HTTP ${noReauthPublish.status}`);
  const noReauthDeleteSub = await admin.post('/api/admin/subscribers/delete', { ids: ['sub_missing'], confirm: true, confirmText: 'DELETE' });
  check('subscriber delete still needs password and authenticator code', noReauthDeleteSub.status === 403, `HTTP ${noReauthDeleteSub.status}`);
  const wrongPassword = await admin.post(`/api/admin/releases/${releaseId}/publish`, { password: 'wrong-password', totp: totpCode(adminTotp), confirmVersion: version });
  check('publish rejects wrong password', wrongPassword.status === 403, `HTTP ${wrongPassword.status}`);
  const wrongVersion = await admin.post(`/api/admin/releases/${releaseId}/publish`, { password: PASSWORD, totp: totpCode(adminTotp), confirmVersion: '0.0.0' });
  check('publish requires explicit version confirmation', wrongVersion.status === 400, `HTTP ${wrongVersion.status}`);

  // Subscribers for release email: one opted in, one not.
  const optedIn = `zz-test-news-yes-${RUN_ID}@example.com`;
  const notOpted = `zz-test-news-no-${RUN_ID}@example.com`;
  sqlite.prepare("INSERT INTO subscribers (id, email, status, notify_releases, created_at, confirmed_at, confirm_token_hash, unsubscribe_token_hash) VALUES (?, ?, 'confirmed', 1, ?, ?, '', 'hash-yes')").run(`sub_yes_${RUN_ID}`, optedIn, Date.now(), Date.now());
  sqlite.prepare("INSERT INTO subscribers (id, email, status, notify_releases, created_at, confirmed_at, confirm_token_hash, unsubscribe_token_hash) VALUES (?, ?, 'confirmed', 0, ?, ?, '', 'hash-no')").run(`sub_no_${RUN_ID}`, notOpted, Date.now(), Date.now());
  mail.state.sent.length = 0;
  const publish = await admin.post(`/api/admin/releases/${releaseId}/publish`, {
    password: PASSWORD, totp: totpCode(adminTotp), confirmVersion: version, emailSubscribers: true, postSystemHealth: true,
  });
  check('admin publishes release with re-authentication', publish.status === 200 && publish.json?.release?.status === 'published' && publish.json?.release?.hidden === false, `HTTP ${publish.status} status=${publish.json?.release?.status}`);
  const newsMail = mail.state.sent.filter((item) => /What's new in FlowTeams/.test(item.subject));
  check('release email goes only to opted-in subscribers', newsMail.length === 1 && newsMail[0].to?.[0] === optedIn, `mails=${newsMail.length} to=${newsMail[0]?.to?.[0] === optedIn ? 'opted-in' : 'other'}`);
  const releaseAlert = sqlite.prepare('SELECT COUNT(*) AS n FROM alerts WHERE incident_number LIKE ?').get(`RELEASE-${version}-%`).n;
  check('publish posts to system-health when asked', releaseAlert >= 1, `alerts=${releaseAlert}`);

  const publicPublished = await normal.get('/api/releases');
  const found = (publicPublished.json?.releases || []).find((item) => item.id === releaseId);
  check('published release is visible to users', publicPublished.status === 200 && Boolean(found) && found.version === version && found.items?.length === 2, `HTTP ${publicPublished.status} found=${Boolean(found)}`);
  check('public release list is paginated and cached', /private, max-age=30/.test(publicPublished.headers.get('cache-control') || '') && typeof publicPublished.json?.hasMore === 'boolean', `cache=${publicPublished.headers.get('cache-control')} hasMore=${publicPublished.json?.hasMore}`);

  const editPublished = await admin.patch(`/api/admin/releases/${releaseId}`, { version, title: 'Changed', date: '2026-12-25', items: [{ category: 'new', text: 'Changed' }] });
  check('published release cannot be silently edited', editPublished.status === 409, `HTTP ${editPublished.status}`);
  const correction = await admin.post(`/api/admin/releases/${releaseId}/correction`, {});
  const correctionRelease = correction.json?.release;
  check('correction creates a new draft linked to the published release', correction.status === 200 && correctionRelease?.status === 'draft' && correctionRelease?.correctionOf === releaseId, `HTTP ${correction.status} correctionOf=${correctionRelease?.correctionOf === releaseId}`);
  let correctionId = correctionRelease?.id || '';

  const unpublishNoAuth = await admin.post(`/api/admin/releases/${releaseId}/unpublish`, {});
  check('unpublish requires re-authentication', unpublishNoAuth.status === 403, `HTTP ${unpublishNoAuth.status}`);
  const unpublish = await admin.post(`/api/admin/releases/${releaseId}/unpublish`, { password: PASSWORD, totp: totpCode(adminTotp) });
  check('admin unpublishes (hides) release', unpublish.status === 200 && unpublish.json?.release?.hidden === true, `HTTP ${unpublish.status} hidden=${unpublish.json?.release?.hidden}`);
  const publicHidden = await normal.get('/api/releases');
  check('unpublished release is invisible to users', !(publicHidden.json?.releases || []).some((item) => item.id === releaseId), `found=${(publicHidden.json?.releases || []).some((item) => item.id === releaseId)}`);

  const actionCounts = {};
  for (const action of ['admin.release.created', 'admin.release.edited', 'admin.release.approved', 'admin.release.published', 'admin.release.unpublished']) {
    actionCounts[action] = sqlite.prepare('SELECT COUNT(*) AS n FROM audits WHERE action = ?').get(action).n;
  }
  check('create, approve, publish and unpublish are audited', actionCounts['admin.release.created'] >= 2 && actionCounts['admin.release.approved'] >= 1 && actionCounts['admin.release.published'] >= 1 && actionCounts['admin.release.unpublished'] >= 1, JSON.stringify(actionCounts));

  // Cleanup test releases and subscriber test rows.
  for (const id of [releaseId, correctionId].filter(Boolean)) {
    const row = sqlite.prepare('SELECT version FROM releases WHERE id = ?').get(id);
    if (!row) continue;
    sqlite.prepare('DELETE FROM subscriber_queue WHERE release_id = ?').run(id);
    sqlite.prepare('DELETE FROM release_items WHERE release_id = ?').run(id);
    sqlite.prepare('DELETE FROM releases WHERE id = ?').run(id);
  }
  sqlite.prepare("DELETE FROM subscribers WHERE email LIKE 'zz-test-%'").run();
  sqlite.prepare("DELETE FROM subscriber_queue WHERE subscriber_id LIKE 'sub_%'").run();
}

async function cleanupAndReport() {
  const deletions = {};
  sqlite.prepare("DELETE FROM alerts WHERE incident_number LIKE 'ZZ-%' OR incident_number LIKE 'MAINT-%' OR incident_number LIKE 'RELEASE-%' OR incident_number LIKE 'SEC-%'").run();
  sqlite.prepare("DELETE FROM runs").run();
  sqlite.prepare("DELETE FROM email_sends").run();
  sqlite.prepare("DELETE FROM release_items WHERE release_id IN (SELECT id FROM releases WHERE title LIKE 'ZZ-TEST%' OR correction_of = ?)").run(releaseId || '');
  sqlite.prepare("DELETE FROM releases WHERE title LIKE 'ZZ-TEST%'").run();
  sqlite.prepare("DELETE FROM subscribers").run();
  sqlite.prepare("DELETE FROM subscriber_queue").run();
  sqlite.prepare("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email LIKE 'zz-test-%')").run();
  sqlite.prepare("DELETE FROM team_members WHERE user_id IN (SELECT id FROM users WHERE email LIKE 'zz-test-%')").run();
  sqlite.prepare("DELETE FROM channels WHERE team_id IN (SELECT id FROM teams WHERE name LIKE 'ZZ-TEST%')").run();
  sqlite.prepare("DELETE FROM teams WHERE name LIKE 'ZZ-TEST%'").run();
  sqlite.prepare("DELETE FROM workflows WHERE name = 'Send webhook alerts to a channel' AND team_id NOT IN (SELECT id FROM teams)").run();
  sqlite.prepare("DELETE FROM users WHERE email LIKE 'zz-test-%'").run();
  for (const table of ['subscribers', 'subscriber_queue', 'email_sends']) {
    deletions[table] = sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  }
  deletions.zzTestReleases = sqlite.prepare("SELECT COUNT(*) AS n FROM releases WHERE title LIKE 'ZZ-TEST%'").get().n;
  deletions.zzTestUsers = sqlite.prepare("SELECT COUNT(*) AS n FROM users WHERE email LIKE 'zz-test-%'").get().n;
  check('all ZZ-TEST subscribers, queue rows and releases are deleted', deletions.subscribers === 0 && deletions.zzTestReleases === 0, JSON.stringify(deletions));
  console.log(`\nFinal table counts (in-memory test database): ${JSON.stringify(deletions)}`);
}

async function main() {
  try {
    await setup();
    await maintenanceTests();
    await subscribeTests();
    await releaseTests();
    await cleanupAndReport();
  } catch (error) {
    check('test run completes without an exception', false, error?.stack || String(error));
  } finally {
    mail.restore();
  }
  const failed = results.filter((item) => !item.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    for (const item of failed) console.log(`FAILED: ${item.name} :: ${item.evidence}`);
    process.exit(1);
  }
}

main();
