#!/usr/bin/env node
/**
 * Local Worker tests for the email provider order: Brevo first, Resend only as
 * fallback. Uses the real Worker handler, an in-memory database and captured
 * Brevo and Resend endpoints. No real keys and no network calls.
 * Usage: node tests/email-brevo-local.mjs
 */
import { createEnv, createClient } from './worker-harness.mjs';
import { totpCode } from '../server/totp.js';

const RUN_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const ADMIN_EMAIL = `zz-test-admin-${RUN_ID}@example.com`;
const KNOWN_EMAIL = `zz-test-known-${RUN_ID}@example.com`;
const UNKNOWN_EMAIL = `zz-test-unknown-${RUN_ID}@example.com`;
const PASSWORD = 'FlowTeams-ZZTest-Long-9!';
const NEW_PASSWORD = 'Granite-Harbor-Orange-92!';
const BREVO_ACCOUNT_EMAIL = `zz-brevo-owner-${RUN_ID}@example.com`;
const results = [];
function check(name, pass, evidence) {
  results.push({ name, pass: Boolean(pass), evidence: String(evidence).slice(0, 300) });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} :: ${String(evidence).slice(0, 240)}`);
}

function mockProviders() {
  const realFetch = globalThis.fetch;
  const state = { brevoAccount: [], brevo: [], resend: [], brevoMode: 'ok', resendMode: 'ok', accountMode: 'ok' };
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target === 'https://api.brevo.com/v3/account') {
      state.brevoAccount.push({ headers: options.headers });
      if (state.accountMode === 'fail') return new Response(JSON.stringify({ code: 'unauthorized', message: 'Key not found' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ email: BREVO_ACCOUNT_EMAIL }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (target === 'https://api.brevo.com/v3/smtp/email') {
      const body = JSON.parse(String(options.body || '{}'));
      if (state.brevoMode !== 'ok') {
        const detail = state.brevoMode === 'sender'
          ? { code: 'invalid_parameter', message: `Sender ${body.sender?.email || ''} is not valid. Verify it at https://app.brevo.com/senders` }
          : { code: 'unauthorized', message: 'Key not found' };
        return new Response(JSON.stringify(detail), { status: state.brevoMode === 'sender' ? 400 : 401, headers: { 'Content-Type': 'application/json' } });
      }
      state.brevo.push({ body, headers: options.headers });
      return new Response(JSON.stringify({ messageId: `<zz-brevo-${state.brevo.length}@brevo>` }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }
    if (target === 'https://api.resend.com/emails') {
      const body = JSON.parse(String(options.body || '{}'));
      if (state.resendMode !== 'ok') return new Response(JSON.stringify({ name: 'validation_error', message: 'zz resend failure' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
      state.resend.push({ body, headers: options.headers });
      return new Response(JSON.stringify({ id: `zz-resend-${state.resend.length}` }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return realFetch(url, options);
  };
  return { state, restore() { globalThis.fetch = realFetch; } };
}

const providers = mockProviders();
const { env, sqlite } = createEnv({ BREVO_API_KEY: 'zz-test-brevo-key', RESEND_API_KEY: 'zz-test-resend-key', EMAIL_FROM: '' });
const anon = createClient(env, 'https://workflows.example');
const admin = createClient(env, 'https://workflows.example');

async function forgot(email, ip) {
  // Reset the per-IP and per-email rate counters: these tests are not about rate limits.
  try { sqlite.prepare('DELETE FROM auth_rate').run(); } catch { /* table may not exist yet */ }
  const started = Date.now();
  const res = await anon.post('/api/auth/forgot', { email }, { headers: { 'cf-connecting-ip': ip } });
  return { res, ms: Date.now() - started };
}

async function main() {
  // Account setup
  await admin.post('/api/auth/signup', { name: 'ZZ-TEST Admin', email: ADMIN_EMAIL, password: PASSWORD });
  sqlite.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(ADMIN_EMAIL);
  await admin.post('/api/auth/login', { email: ADMIN_EMAIL, password: PASSWORD });
  const setup2fa = await admin.post('/api/me/2fa/setup', { password: PASSWORD });
  const adminTotp = setup2fa.json?.secret || '';
  await admin.post('/api/me/2fa/enable', { code: totpCode(adminTotp) });
  const signupKnown = await anon.post('/api/auth/signup', { name: 'ZZ-TEST Known', email: KNOWN_EMAIL, password: PASSWORD });
  check('test accounts created', signupKnown.status === 201, `HTTP ${signupKnown.status}`);

  // 1. Brevo first. No EMAIL_FROM: sender is the Brevo account e-mail.
  providers.state.brevo.length = 0;
  providers.state.resend.length = 0;
  const known1 = await forgot(KNOWN_EMAIL, '203.0.113.10');
  check('forgot password returns the same generic message', known1.res.status === 200 && known1.res.json?.message === "If an account exists, we've sent a reset link", `HTTP ${known1.res.status} msg=${known1.res.json?.message}`);
  check('Brevo is used first', providers.state.brevo.length === 1 && providers.state.resend.length === 0, `brevo=${providers.state.brevo.length} resend=${providers.state.resend.length}`);
  const brevoMail = providers.state.brevo[0];
  check('Brevo request uses api-key header and expected endpoint body', Boolean(brevoMail) && brevoMail.headers['api-key'] === 'zz-test-brevo-key' && Array.isArray(brevoMail.body.to) && brevoMail.body.to[0]?.email === KNOWN_EMAIL && brevoMail.body.subject === 'Reset your FlowTeams password' && /reset-password\?token=/.test(String(brevoMail.body.htmlContent || '')), `sender=${brevoMail?.body?.sender?.name} <${brevoMail?.body?.sender?.email}> subject=${brevoMail?.body?.subject}`);
  check('Brevo sender falls back to the Brevo account e-mail with name FlowTeams', brevoMail?.body?.sender?.email === BREVO_ACCOUNT_EMAIL && brevoMail?.body?.sender?.name === 'FlowTeams', `sender=${brevoMail?.body?.sender?.name} <${brevoMail?.body?.sender?.email}>`);
  const token1 = (String(brevoMail?.body?.textContent || '').match(/reset-password\?token=([^\s]+)/) || [])[1] || '';
  const tokenRow = sqlite.prepare('SELECT expires_at, created_at FROM password_reset_tokens').get();
  const ttlMinutes = tokenRow ? Math.round((tokenRow.expires_at - tokenRow.created_at) / 60000) : -1;
  check('reset token expires in 30 minutes', ttlMinutes === 30, `ttl=${ttlMinutes} min`);
  const oneTokenOnly = sqlite.prepare('SELECT COUNT(*) AS n FROM password_reset_tokens').get().n;
  check('one reset token is stored for the user', oneTokenOnly === 1, `tokens=${oneTokenOnly}`);

  // 2. EMAIL_FROM is used for Brevo when set, and sender is an object.
  env.EMAIL_FROM = 'FlowTeams <no-reply@example.com>';
  providers.state.brevo.length = 0;
  providers.state.brevoAccount.length = 0;
  const known2 = await forgot(KNOWN_EMAIL, '203.0.113.11');
  const fromMail = providers.state.brevo[0];
  check('EMAIL_FROM sets the Brevo sender object', known2.res.status === 200 && fromMail?.body?.sender?.name === 'FlowTeams' && fromMail?.body?.sender?.email === 'no-reply@example.com' && !providers.state.brevoAccount.length, `sender=${fromMail?.body?.sender?.name} <${fromMail?.body?.sender?.email}> accountCalls=${providers.state.brevoAccount.length}`);
  env.EMAIL_FROM = '';

  // 3. Unknown address gets the same public response; no email is sent.
  providers.state.brevo.length = 0;
  providers.state.resend.length = 0;
  const unknown = await forgot(UNKNOWN_EMAIL, '203.0.113.12');
  check('unknown address gets the same status and message', unknown.res.status === known1.res.status && unknown.res.json?.message === known1.res.json?.message, `HTTP ${unknown.res.status} msg=${unknown.res.json?.message}`);
  check('unknown address sends no email', providers.state.brevo.length === 0 && providers.state.resend.length === 0, `brevo=${providers.state.brevo.length} resend=${providers.state.resend.length}`);

  // 4. Brevo failure falls back to Resend.
  providers.state.brevo.length = 0;
  providers.state.resend.length = 0;
  providers.state.brevoMode = 'sender';
  const fallback = await forgot(KNOWN_EMAIL, '203.0.113.13');
  check('Brevo failure falls back to Resend', fallback.res.status === 200 && providers.state.brevo.length === 0 && providers.state.resend.length === 1 && providers.state.resend[0]?.body?.from === 'FlowTeams <onboarding@resend.dev>', `brevoSent=${providers.state.brevo.length} resendSent=${providers.state.resend.length} from=${providers.state.resend[0]?.body?.from}`);
  check('fallback response is still the generic message', fallback.res.json?.message === "If an account exists, we've sent a reset link", `msg=${fallback.res.json?.message}`);

  // 5. Both providers failing: public response stays generic and no secret leaks.
  providers.state.brevoMode = 'sender';
  providers.state.resendMode = 'fail';
  const bothFail = await forgot(KNOWN_EMAIL, '203.0.113.14');
  check('both providers failing still returns the generic message', bothFail.res.status === 200 && bothFail.res.json?.message === "If an account exists, we've sent a reset link" && !JSON.stringify(bothFail.res.json).includes('zz-test-'), `HTTP ${bothFail.res.status} msg=${bothFail.res.json?.message}`);
  providers.state.brevoMode = 'ok';
  providers.state.resendMode = 'ok';

  // 6. Brevo account lookup failure falls back to Resend.
  providers.state.brevo.length = 0;
  providers.state.resend.length = 0;
  providers.state.accountMode = 'fail';
  const acctFail = await forgot(KNOWN_EMAIL, '203.0.113.15');
  check('Brevo account lookup failure falls back to Resend', acctFail.res.status === 200 && providers.state.brevo.length === 0 && providers.state.resend.length === 1, `brevoSent=${providers.state.brevo.length} resendSent=${providers.state.resend.length}`);
  providers.state.accountMode = 'ok';

  // 7. No Brevo key: Resend only.
  const savedBrevo = env.BREVO_API_KEY;
  env.BREVO_API_KEY = '';
  providers.state.resend.length = 0;
  const resendOnly = await forgot(KNOWN_EMAIL, '203.0.113.16');
  check('without BREVO_API_KEY, Resend is used', resendOnly.res.status === 200 && providers.state.resend.length === 1, `resendSent=${providers.state.resend.length}`);
  env.BREVO_API_KEY = savedBrevo;

  // 8. Neither key: generic response and no token is created.
  const savedResend = env.RESEND_API_KEY;
  env.BREVO_API_KEY = '';
  env.RESEND_API_KEY = '';
  const beforeTokens = sqlite.prepare('SELECT COUNT(*) AS n FROM password_reset_tokens').get().n;
  providers.state.resend.length = 0;
  const noProvider = await forgot(KNOWN_EMAIL, '203.0.113.17');
  const afterTokens = sqlite.prepare('SELECT COUNT(*) AS n FROM password_reset_tokens').get().n;
  check('with no provider key the response is still generic', noProvider.res.status === 200 && noProvider.res.json?.message === "If an account exists, we've sent a reset link", `HTTP ${noProvider.res.status}`);
  check('with no provider key no reset token is stored', afterTokens === beforeTokens, `tokens=${beforeTokens}->${afterTokens}`);
  env.BREVO_API_KEY = savedBrevo;
  env.RESEND_API_KEY = savedResend;

  // 9. Reset link is single-use.
  providers.state.brevo.length = 0;
  const fresh = await forgot(KNOWN_EMAIL, '203.0.113.18');
  const freshMail = providers.state.brevo[0];
  const token = (String(freshMail?.body?.textContent || '').match(/reset-password\?token=([^\s]+)/) || [])[1] || '';
  check('fresh reset email captured from Brevo', fresh.res.status === 200 && Boolean(token), `token=${Boolean(token)}`);
  const firstUse = await anon.post('/api/auth/reset', { token, password: NEW_PASSWORD });
  check('reset link works once', firstUse.status === 200 && firstUse.json?.ok === true, `HTTP ${firstUse.status}`);
  const reuse = await anon.post('/api/auth/reset', { token, password: 'Copper-Meadow-Signal-73!' });
  check('reset link is rejected when reused', reuse.status === 400 && reuse.json?.error === 'This reset link is invalid or has expired. Request a new link.', `HTTP ${reuse.status} error=${reuse.json?.error}`);
  const loginOld = await anon.post('/api/auth/login', { email: KNOWN_EMAIL, password: PASSWORD });
  check('old password no longer works', loginOld.status === 401, `HTTP ${loginOld.status}`);
  const loginNew = await anon.post('/api/auth/login', { email: KNOWN_EMAIL, password: NEW_PASSWORD });
  check('new password works', loginNew.status === 200, `HTTP ${loginNew.status}`);

  // 10. Reset link expires after 30 minutes.
  providers.state.brevo.length = 0;
  await forgot(KNOWN_EMAIL, '203.0.113.19');
  const expMail = providers.state.brevo[0];
  const expToken = (String(expMail?.body?.textContent || '').match(/reset-password\?token=([^\s]+)/) || [])[1] || '';
  sqlite.prepare('UPDATE password_reset_tokens SET expires_at = ? WHERE user_id = (SELECT id FROM users WHERE email = ?)').run(Date.now() - 1000, KNOWN_EMAIL);
  const expired = await anon.post('/api/auth/reset', { token: expToken, password: 'Copper-Meadow-Signal-73!' });
  check('expired reset link is rejected', expired.status === 400 && expired.json?.error === 'This reset link is invalid or has expired. Request a new link.', `HTTP ${expired.status}`);
  const expiredRow = sqlite.prepare('SELECT used_at, expires_at FROM password_reset_tokens WHERE user_id = (SELECT id FROM users WHERE email = ?)').get(KNOWN_EMAIL);
  check('expired token was not marked as used', Boolean(expiredRow) && !expiredRow.used_at && Number(expiredRow.expires_at) <= Date.now(), `used=${expiredRow?.used_at || 0}`);

  // 11. Response timing: both paths wait for the same minimum.
  providers.state.brevoMode = 'ok';
  const knownTime = await forgot(KNOWN_EMAIL, '203.0.113.20');
  const unknownTime = await forgot(UNKNOWN_EMAIL, '203.0.113.21');
  check('known and unknown requests both take at least 450 ms', knownTime.ms >= 440 && unknownTime.ms >= 440, `known=${knownTime.ms} ms unknown=${unknownTime.ms} ms`);

  // Cleanup test data.
  for (const table of ['password_reset_tokens', 'sessions', 'notices', 'known_devices', 'audits', 'auth_rate']) {
    try {
      if (table === 'password_reset_tokens') sqlite.prepare('DELETE FROM password_reset_tokens WHERE user_id IN (SELECT id FROM users WHERE email LIKE ?)').run('zz-test-%');
      else if (table === 'sessions' || table === 'notices' || table === 'known_devices') sqlite.prepare(`DELETE FROM ${table} WHERE user_id IN (SELECT id FROM users WHERE email LIKE ?)`).run('zz-test-%');
      else sqlite.prepare(`DELETE FROM ${table}`).run();
    } catch { /* table may not exist in this schema */ }
  }
  sqlite.prepare("DELETE FROM users WHERE email LIKE 'zz-test-%'").run();
  const finalCounts = {
    testUsers: sqlite.prepare("SELECT COUNT(*) AS n FROM users WHERE email LIKE 'zz-test-%'").get().n,
    resetTokens: sqlite.prepare('SELECT COUNT(*) AS n FROM password_reset_tokens').get().n,
    sentBrevo: providers.state.brevo.length,
    sentResend: providers.state.resend.length,
  };
  check('test data is deleted', finalCounts.testUsers === 0 && finalCounts.resetTokens === 0, JSON.stringify({ testUsers: finalCounts.testUsers, resetTokens: finalCounts.resetTokens }));
}

main()
  .catch((error) => check('test run completes without an exception', false, error?.stack || String(error)))
  .finally(() => providers.restore())
  .then(() => {
    const failed = results.filter((item) => !item.pass);
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    if (failed.length) {
      for (const item of failed) console.log(`FAILED: ${item.name} :: ${item.evidence}`);
      process.exit(1);
    }
  });
