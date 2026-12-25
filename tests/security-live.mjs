#!/usr/bin/env node
/**
 * FlowTeams security and passkeys/webhooks live test.
 * Usage: node tests/security-live.mjs https://your-preview.freebuff.site
 *
 * All data is labelled ZZ-TEST. The script deletes its workflow, channel, team and
 * account (self-service delete) before it exits, and checks that sign-in fails afterwards.
 */
import crypto from 'node:crypto';
import { totpCode } from '../server/totp.js';

const BASE = (process.argv[2] || process.env.FT_BASE_URL || '').replace(/\/+$/, '');
if (!BASE) { console.error('Pass the base URL.'); process.exit(2); }
const RUN_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const EMAIL = `zz-test-owner-${RUN_ID}@example.com`;
const PASSWORD = 'FlowTeams-ZZTest-Long-9!';
const PASSPHRASE = 'quiet river lantern meadow paper';
const results = [];
function check(name, pass, evidence) {
  results.push({ name, pass: Boolean(pass), evidence: String(evidence).slice(0, 300) });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} :: ${String(evidence).slice(0, 240)}`);
}
function client(userAgent = 'FlowTeams ZZ-TEST Runner') {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async req(path, { method = 'GET', body, headers = {}, rawBody } = {}) {
      const h = { Accept: 'application/json', 'User-Agent': userAgent, ...headers };
      if (body !== undefined || rawBody !== undefined) h['Content-Type'] = 'application/json';
      if (method !== 'GET' && path.startsWith('/api')) h['X-Requested-With'] = 'FlowTeams';
      if (cookie) h.Cookie = cookie;
      const target = path.startsWith('http') ? path : BASE + path;
      const res = await fetch(target, { method, headers: h, body: rawBody !== undefined ? rawBody : (body !== undefined ? JSON.stringify(body) : undefined), redirect: 'manual' });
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

const anon = client();
const owner = client();
let workflowId = '';
let workflowUrl = '';
let teamId = '';
let channelId = '';

async function cleanup() {
  try {
    if (workflowId && owner.cookie) await owner.req(`/api/workflows/${workflowId}`, { method: 'DELETE' });
    if (teamId && owner.cookie) await owner.req(`/api/teams/${teamId}`, { method: 'DELETE', body: { confirmName: `ZZ-TEST Team ${RUN_ID}` } });
    if (owner.cookie) await owner.req('/api/me/delete', { method: 'POST', body: { password: PASSWORD } });
  } catch { /* best effort */ }
}

async function main() {
  console.log(`\nFlowTeams security live test\nBase: ${BASE}\nRun:  ${RUN_ID}\n`);
  // 1. Security headers and CSP nonce
  {
    const res = await fetch(`${BASE}/login`, { headers: { Accept: 'text/html' } });
    const html = await res.text();
    const csp = res.headers.get('content-security-policy') || '';
    const checks = {
      frameAncestors: csp.includes("frame-ancestors 'none'"),
      nonce: /'nonce-[A-Za-z0-9+/]+'/.test(csp),
      trustedTypes: csp.includes("require-trusted-types-for 'script'"),
      hsts: /max-age=63072000/.test(res.headers.get('strict-transport-security') || '') && /preload/.test(res.headers.get('strict-transport-security') || ''),
      referrer: res.headers.get('referrer-policy') === 'no-referrer',
      coop: res.headers.get('cross-origin-opener-policy') === 'same-origin',
      corp: res.headers.get('cross-origin-resource-policy') === 'same-origin',
      permissions: /camera=\(\)/.test(res.headers.get('permissions-policy') || ''),
      nosniff: res.headers.get('x-content-type-options') === 'nosniff',
      noUnsafeInlineScript: !/script-src[^;]*unsafe-inline/.test(csp),
      scriptsNonced: [...html.matchAll(/<script\b[^>]*>/g)].every((m) => /nonce=/.test(m[0])),
      noUnsafeEval: !csp.includes('unsafe-eval'),
    };
    const bad = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
    check('Security headers and nonced CSP are present', bad.length === 0, `bad=${bad.join(',') || 'none'}`);
  }
  // 2. Providers: unconfigured ones hidden, passkeys available
  {
    const r = await anon.req('/api/auth/providers');
    check('Providers endpoint reports passkeys and hides unconfigured OAuth', r.status === 200 && r.json?.passkeys === true && typeof r.json?.google === 'boolean' && typeof r.json?.github === 'boolean', `HTTP ${r.status} ${JSON.stringify(r.json)}`);
    if (r.json?.google === false) {
      const start = await anon.req('/api/auth/oauth/google/start');
      check('Unconfigured Google OAuth start is refused', start.status >= 400 && start.status < 500, `HTTP ${start.status}`);
    }
  }
  // 3. Password policy
  {
    const short = await anon.req('/api/auth/signup', { method: 'POST', body: { name: 'ZZ-TEST Short', email: `zz-test-short-${RUN_ID}@example.com`, password: 'short' } });
    check('Password shorter than 12 is rejected', short.status === 400 && /at least 12 characters/i.test(short.json?.error || ''), `HTTP ${short.status} ${short.json?.error}`);
    const common = await anon.req('/api/auth/signup', { method: 'POST', body: { name: 'ZZ-TEST Common', email: `zz-test-common-${RUN_ID}@example.com`, password: 'password1234' } });
    check('Common password is rejected', common.status === 400 && /common-password|data breach|different/i.test(common.json?.error || ''), `HTTP ${common.status} ${common.json?.error}`);
    const weakUser = await anon.req('/api/auth/signup', { method: 'POST', body: { name: 'ZZ-TEST NoComposition', email: `zz-test-nocomp-${RUN_ID}@example.com`, password: PASSPHRASE } });
    check('Long passphrase without symbols is accepted (no composition tricks)', weakUser.status === 201, `HTTP ${weakUser.status} ${weakUser.json?.error || 'created'}`);
    if (weakUser.status === 201) await weakUserCleanup(anon, weakUser);
    const created = await owner.req('/api/auth/signup', { method: 'POST', body: { name: `ZZ-TEST Owner ${RUN_ID}`, email: EMAIL, password: PASSWORD } });
    check('Sign-up with a strong password succeeds', created.status === 201 && created.json?.user?.email === EMAIL, `HTTP ${created.status}`);
  }
  // 4. Session cookie flags
  {
    const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'FlowTeams' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) });
    const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    const line = cookies.find((c) => c.startsWith('ft_session=')) || '';
    check('Session cookie is HttpOnly, Secure and SameSite=Lax', /HttpOnly/i.test(line) && /Secure/i.test(line) && /SameSite=Lax/i.test(line), line.replace(/ft_session=[^;]+/, 'ft_session=<redacted>'));
    const csrfBlocked = await fetch(`${BASE}/api/me/password`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner.cookie }, body: JSON.stringify({ currentPassword: PASSWORD, newPassword: 'x' }) });
    check('State-changing request without CSRF header is refused', csrfBlocked.status === 403, `HTTP ${csrfBlocked.status}`);
  }
  // 5. Account enumeration safe
  {
    const unknown = await anon.req('/api/auth/login', { method: 'POST', body: { email: `zz-test-missing-${RUN_ID}@example.com`, password: 'Wrong-Password-123' } });
    const wrong = await anon.req('/api/auth/login', { method: 'POST', body: { email: EMAIL, password: 'Wrong-Password-123' } });
    check('Unknown email and wrong password give the same response', unknown.status === 401 && wrong.status === 401 && unknown.json?.error === wrong.json?.error, `${unknown.status} vs ${wrong.status}: ${unknown.json?.error}`);
  }
  // 6. Team, channel, workflow with signing secret shown once
  {
    const team = await owner.req('/api/teams', { method: 'POST', body: { name: `ZZ-TEST Team ${RUN_ID}`, description: 'ZZ-TEST cleanup team' } });
    teamId = team.json?.team?.id || '';
    check('ZZ-TEST team created', team.status === 201 && !!teamId, `HTTP ${team.status}`);
    const channel = await owner.req('/api/channels', { method: 'POST', body: { teamId, name: `zz-test-alerts-${RUN_ID.slice(-5)}`, visibility: 'private', description: 'ZZ-TEST alerts' } });
    channelId = channel.json?.channel?.id || '';
    check('ZZ-TEST channel created', channel.status === 201 && !!channelId, `HTTP ${channel.status}`);
    const wf = await owner.req('/api/workflows', { method: 'POST', body: { teamId, channelId, name: `ZZ-TEST Webhook ${RUN_ID}` } });
    workflowId = wf.json?.workflow?.id || '';
    workflowUrl = wf.json?.workflow?.url || '';
    const secretOnce = wf.json?.workflow?.signingSecret || '';
    check('Workflow create returns URL and one-time signing secret', wf.status === 201 && !!workflowId && !!workflowUrl && secretOnce.length >= 32 && wf.json?.workflow?.signingHeader === 'x-flowteams-signature', `HTTP ${wf.status} secretLen=${secretOnce.length}`);
    const detail = await owner.req(`/api/workflows/${workflowId}`);
    check('Workflow detail never shows the signing secret again', detail.status === 200 && !/signingSecret/.test(detail.text) && !detail.text.includes(secretOnce), `HTTP ${detail.status}`);
    // HMAC verification
    const payload = JSON.stringify({ '@type': 'MessageCard', summary: 'ZZ-TEST signed alert', text: 'ZZ-TEST signature check' });
    const sign = (body) => `sha256=${crypto.createHmac('sha256', secretOnce).update(body).digest('hex')}`;
    const good = await anon.req(workflowUrl, { method: 'POST', rawBody: payload, headers: { 'x-flowteams-signature': sign(payload) } });
    check('Webhook accepts a valid HMAC signature', good.status >= 200 && good.status < 300, `HTTP ${good.status}`);
    const bad = await anon.req(workflowUrl, { method: 'POST', rawBody: payload, headers: { 'x-flowteams-signature': `sha256=${'0'.repeat(64)}` } });
    check('Webhook rejects a bad HMAC signature with 401', bad.status === 401, `HTTP ${bad.status} ${bad.json?.error || ''}`);
    // IP allow-list
    const setIps = await owner.req(`/api/workflows/${workflowId}/ip-allowlist`, { method: 'POST', body: { ips: ['203.0.113.10'] } });
    const blocked = await anon.req(workflowUrl, { method: 'POST', rawBody: payload });
    const invalid = await owner.req(`/api/workflows/${workflowId}/ip-allowlist`, { method: 'POST', body: { ips: ['not-an-ip'] } });
    const clear = await owner.req(`/api/workflows/${workflowId}/ip-allowlist`, { method: 'POST', body: { ips: [] } });
    const allowed = await anon.req(workflowUrl, { method: 'POST', rawBody: payload });
    check('IP allow-list blocks other IPs (403), rejects bad input and clears', setIps.status === 200 && blocked.status === 403 && invalid.status === 400 && clear.status === 200 && allowed.status >= 200 && allowed.status < 300, `set=${setIps.status} blocked=${blocked.status} invalid=${invalid.status} clear=${clear.status} allowed=${allowed.status}`);
    // Regenerate needs password
    const noPass = await owner.req(`/api/workflows/${workflowId}/regenerate`, { method: 'POST', body: {} });
    const wrongPass = await owner.req(`/api/workflows/${workflowId}/regenerate`, { method: 'POST', body: { password: 'Wrong-Password-123' } });
    const okRegen = await owner.req(`/api/workflows/${workflowId}/regenerate`, { method: 'POST', body: { password: PASSWORD } });
    const oldUrl = await anon.req(workflowUrl, { method: 'POST', rawBody: payload });
    workflowUrl = okRegen.json?.url || workflowUrl;
    const newUrl = await anon.req(workflowUrl, { method: 'POST', rawBody: payload });
    check('Regenerating the webhook URL needs the password and replaces the old URL', noPass.status === 403 && wrongPass.status === 403 && okRegen.status === 200 && oldUrl.status >= 400 && newUrl.status >= 200 && newUrl.status < 300, `noPass=${noPass.status} wrong=${wrongPass.status} ok=${okRegen.status} old=${oldUrl.status} new=${newUrl.status}`);
    // Rotate signing secret
    const rotNo = await owner.req(`/api/workflows/${workflowId}/signing-secret`, { method: 'POST', body: {} });
    const rot = await owner.req(`/api/workflows/${workflowId}/signing-secret`, { method: 'POST', body: { password: PASSWORD } });
    const newSecret = rot.json?.secret || '';
    const unsigned = await anon.req(workflowUrl, { method: 'POST', rawBody: payload });
    const signedNew = await anon.req(workflowUrl, { method: 'POST', rawBody: payload, headers: { 'x-flowteams-signature': `sha256=${crypto.createHmac('sha256', newSecret).update(payload).digest('hex')}` } });
    check('Rotating the signing secret needs re-auth; new secret is shown once; signatures are then required', rotNo.status === 403 && rot.status === 200 && newSecret.length >= 32 && unsigned.status === 401 && signedNew.status >= 200 && signedNew.status < 300, `noPass=${rotNo.status} rotate=${rot.status} unsigned=${unsigned.status} signed=${signedNew.status}`);
  }
  // 7. Two-factor authentication and recovery codes
  let totpSecret = '';
  let recoveryCodes = [];
  {
    const setup = await owner.req('/api/me/2fa/setup', { method: 'POST', body: { password: PASSWORD } });
    totpSecret = setup.json?.secret || '';
    check('2FA setup returns a TOTP secret and otpauth URL', setup.status === 200 && totpSecret.length >= 16 && String(setup.json?.otpauthUrl || '').startsWith('otpauth://'), `HTTP ${setup.status}`);
    const wrong = await owner.req('/api/me/2fa/enable', { method: 'POST', body: { code: '000000' } });
    const enabled = await owner.req('/api/me/2fa/enable', { method: 'POST', body: { code: totpCode(totpSecret) } });
    recoveryCodes = enabled.json?.recoveryCodes || [];
    check('2FA enable rejects a bad code and returns 10 recovery codes', wrong.status === 400 && enabled.status === 200 && recoveryCodes.length === 10 && new Set(recoveryCodes).size === 10, `wrong=${wrong.status} enabled=${enabled.status} codes=${recoveryCodes.length}`);
    const status = await owner.req('/api/me/2fa/status');
    check('2FA status reports enabled with 10 codes left', status.status === 200 && status.json?.enabled === true && status.json?.recoveryCodesLeft === 10, JSON.stringify(status.json));
    const reEnable = await owner.req('/api/me/2fa/enable', { method: 'POST', body: { code: totpCode(totpSecret) } });
    check('2FA cannot be enabled twice', reEnable.status === 400, `HTTP ${reEnable.status}`);
    // Fresh sign-in requires the code
    const fresh = client('FlowTeams ZZ-TEST Second Device');
    const noCode = await fresh.req('/api/auth/login', { method: 'POST', body: { email: EMAIL, password: PASSWORD } });
    const badCode = await fresh.req('/api/auth/login', { method: 'POST', body: { email: EMAIL, password: PASSWORD, totp: '000000' } });
    const good = await fresh.req('/api/auth/login', { method: 'POST', body: { email: EMAIL, password: PASSWORD, totp: totpCode(totpSecret) } });
    check('Sign-in requires a valid TOTP code when 2FA is on', noCode.status === 401 && noCode.json?.twoFactorRequired === true && badCode.status === 401 && good.status === 200, `noCode=${noCode.status} bad=${badCode.status} good=${good.status}`);
    // Devices and sessions
    const sessions = await fresh.req('/api/me/sessions');
    const list = sessions.json?.sessions || [];
    check('Session list shows device, browser, OS and last active', sessions.status === 200 && list.length >= 2 && list.every((s) => s.browser && s.os && s.lastActive) && list.some((s) => s.current), `HTTP ${sessions.status} count=${list.length}`);
    // Notices
    const notices = await fresh.req('/api/me/notices');
    const kinds = (notices.json?.notices || []).map((n) => n.kind);
    check('In-app notices exist for new device and 2FA', notices.status === 200 && kinds.includes('new_device') && kinds.includes('2fa_enabled'), `kinds=${[...new Set(kinds)].join(',')}`);
    // Export
    const exported = await fresh.req('/api/me/export');
    const leaks = /password_hash|totp_secret|totp_recovery|token_hash/.test(exported.text);
    check('Data export returns own JSON without secrets', exported.status === 200 && exported.json?.account?.email === EMAIL && !leaks, `HTTP ${exported.status} leaks=${leaks}`);
    // Recovery code sign-in
    await fresh.req('/api/auth/logout', { method: 'POST', body: {} });
    const rec = await fresh.req('/api/auth/login', { method: 'POST', body: { email: EMAIL, password: PASSWORD, totp: recoveryCodes[0] } });
    const afterRec = await fresh.req('/api/me/2fa/status');
    const reuse = await client().req('/api/auth/login', { method: 'POST', body: { email: EMAIL, password: PASSWORD, totp: recoveryCodes[0] } });
    check('Recovery code works once and remaining count drops to 9', rec.status === 200 && afterRec.json?.recoveryCodesLeft === 9 && reuse.status === 401, `rec=${rec.status} left=${afterRec.json?.recoveryCodesLeft} reuse=${reuse.status}`);
    // Sign out everywhere
    const outAll = await fresh.req('/api/me/sessions/signout-all', { method: 'POST', body: {} });
    const afterOut = await fresh.req('/api/auth/me');
    const ownerAfter = await owner.req('/api/auth/me');
    check('Sign out everywhere revokes all sessions', outAll.status === 200 && outAll.json?.removed >= 2 && afterOut.status === 401 && ownerAfter.status === 401, `out=${outAll.status} removed=${outAll.json?.removed} fresh=${afterOut.status} owner=${ownerAfter.status}`);
    // Re-login on the owner client with TOTP for cleanup and the remaining tests
    const back = await owner.req('/api/auth/login', { method: 'POST', body: { email: EMAIL, password: PASSWORD, totp: totpCode(totpSecret) } });
    check('Owner can sign in again with TOTP', back.status === 200, `HTTP ${back.status}`);
  }
  // 8. Passkey options are enumeration-safe
  {
    const known = await anon.req('/api/auth/passkey/options', { method: 'POST', body: { email: EMAIL } });
    const missing = await anon.req('/api/auth/passkey/options', { method: 'POST', body: { email: `zz-test-nobody-${RUN_ID}@example.com` } });
    check('Passkey sign-in options do not reveal whether an account exists', known.status === missing.status && Boolean(known.json?.options?.challenge) === Boolean(missing.json?.options?.challenge), `known=${known.status} missing=${missing.status} challenge=${Boolean(known.json?.options?.challenge)}`);
    const noPassOpts = await owner.req('/api/me/passkeys/options', { method: 'POST', body: { name: 'ZZ-TEST Laptop' } });
    const userOpts = await owner.req('/api/me/passkeys/options', { method: 'POST', body: { name: 'ZZ-TEST Laptop', password: PASSWORD } });
    check('Add a passkey needs re-auth and returns WebAuthn creation options', noPassOpts.status === 403 && userOpts.status === 200 && Boolean(userOpts.json?.options?.challenge) && Boolean(userOpts.json?.options?.rp?.id || userOpts.json?.options?.rpId), `noPass=${noPassOpts.status} HTTP ${userOpts.status} keys=${Object.keys(userOpts.json?.options || {}).join(',')}`);
  }
  // 9. Self-service account deletion (also cleans up)
  {
    const bad = await owner.req('/api/me/delete', { method: 'POST', body: { password: 'Wrong-Password-123' } });
    const deleted = await owner.req('/api/me/delete', { method: 'POST', body: { password: PASSWORD } });
    const teamGone = await owner.req(`/api/teams/${teamId}/settings`);
    const after = await owner.req('/api/auth/me');
    const login = await anon.req('/api/auth/login', { method: 'POST', body: { email: EMAIL, password: PASSWORD } });
    check('Delete my account needs the password and removes the account and its session', bad.status === 403 && deleted.status === 200 && deleted.json?.ok === true && after.status === 401 && login.status === 401 && teamGone.status === 401, `bad=${bad.status} deleted=${deleted.status} me=${after.status} login=${login.status} teamWithoutSession=${teamGone.status}`);
    workflowId = ''; teamId = '';
  }
  // 10. Rate limit and lockout
  {
    const target = `zz-test-lock-${RUN_ID}@example.com`;
    let last = 0;
    for (let i = 0; i < 7; i += 1) {
      const r = await anon.req('/api/auth/login', { method: 'POST', body: { email: target, password: 'Wrong-Password-123' } });
      last = r.status;
    }
    check('Repeated failed sign-ins are locked out with 429', last === 429, `last=${last}`);
  }
  const failed = results.filter((r) => !r.pass);
  console.log('\nSUMMARY: ' + `${results.length - failed.length}/${results.length} passed, ${failed.length} failed`);
  if (failed.length) for (const f of failed) console.log(` - ${f.name}: ${f.evidence}`);
  console.log(`Cleanup: account=${EMAIL} workflow=${workflowId || 'deleted'} team=${teamId || 'deleted'}`);
  await cleanup();
  process.exit(failed.length ? 1 : 0);
}

async function weakUserCleanup(_anon, signupResult) {
  // The throwaway account from the "no composition" check signs in and deletes itself.
  const extra = signupResult;
  if (!extra?.json?.user?.email) return;
  // The signup cookie was set on the shared anon client; use a direct self-delete call with a fresh login.
  const temp = client('FlowTeams ZZ-TEST Cleanup');
  const email = extra.json.user.email;
  const login = await temp.req('/api/auth/login', { method: 'POST', body: { email, password: PASSPHRASE } });
  if (login.status === 200) await temp.req('/api/me/delete', { method: 'POST', body: { password: PASSPHRASE } });
}

main().catch(async (error) => { console.error('Suite crashed:', error?.message || error); await cleanup(); process.exit(1); });
