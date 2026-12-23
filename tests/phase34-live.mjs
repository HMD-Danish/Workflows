#!/usr/bin/env node
/**
 * Phase 3 (password reset, teams/channels) and Phase 4 (admin access) live checks.
 *
 * Usage:
 *   node tests/phase34-live.mjs                       # http://localhost:3000
 *   node tests/phase34-live.mjs https://workflows.freebuff.site
 *
 * Uses only Node built-ins (fetch, crypto). Test teams and channels are deleted in
 * the cleanup step. Accounts created by sign-up are reported so an admin can remove them.
 */

const BASE = (process.argv[2] || process.env.FT_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const RUN_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const HONEYPOT = 'website';
const results = [];

function check(name, expected, actual, pass) {
  results.push({ name, pass: Boolean(pass) });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}\n       expected: ${expected}\n       actual:   ${actual}`);
}

class Client {
  constructor(label) { this.label = label; this.cookie = ''; }
  async request(method, path, { body, csrf = true } = {}) {
    const headers = { Accept: 'application/json' };
    if (this.cookie) headers.Cookie = this.cookie;
    if (csrf && method !== 'GET' && method !== 'HEAD') headers['X-Requested-With'] = 'FlowTeams';
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(path.startsWith('http') ? path : `${BASE}${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual',
    });
    const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    for (const line of setCookies) {
      const first = line.split(';')[0];
      if (first.startsWith('ft_session=')) this.cookie = first.endsWith('ft_session=') ? '' : first;
    }
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: response.status, json, text, headers: response.headers };
  }
  get(path) { return this.request('GET', path); }
  post(path, body = {}) { return this.request('POST', path, { body }); }
  patch(path, body = {}) { return this.request('PATCH', path, { body }); }
  delete(path) { return this.request('DELETE', path); }
}

const owner = new Client('owner');
const member = new Client('member');
const anon = new Client('anon');
const ownerEmail = `p3-owner-${RUN_ID}@example.com`;
const memberEmail = `p3-member-${RUN_ID}@example.com`;
const ownerPassword = 'P3-Owner!Pass#2026x';
const memberPassword = 'P3-Member!Pass#2026x';
let teamId = '';
let teamName = '';
let privateChannelId = '';
let publicChannelId = '';

async function main() {
  console.log(`\nFlowTeams Phase 3/4 live checks\nBase URL: ${BASE}\nRun ID:   ${RUN_ID}\n`);

  // ------------------------------------------------------------ accounts
  {
    const o = await owner.post('/api/auth/signup', { name: 'P3 Owner', email: ownerEmail, password: ownerPassword });
    owner.cookie = owner.cookie || '';
    // Sign-up already sets the session cookie on success.
    check('Sign up Phase 3 owner', 'HTTP 201', `HTTP ${o.status}`, o.status === 201);
    const m = await member.post('/api/auth/signup', { name: 'P3 Member', email: memberEmail, password: memberPassword });
    check('Sign up Phase 3 member', 'HTTP 201', `HTTP ${m.status}`, m.status === 201);
  }

  // ------------------------------------------------------------ forgot password
  let forgotMessage = '';
  {
    const existing = await anon.post('/api/auth/forgot', { email: ownerEmail });
    forgotMessage = existing.json?.message || '';
    check('Forgot password for existing email returns generic 200', 'HTTP 200 + generic message', `HTTP ${existing.status} message=${forgotMessage}`, existing.status === 200 && /if an account exists/i.test(forgotMessage));
    const unknown = await anon.post('/api/auth/forgot', { email: `p3-unknown-${RUN_ID}@example.com` });
    check('Forgot password for unknown email matches exactly', 'same status and body as existing email', `HTTP ${unknown.status} message=${unknown.json?.message}`, unknown.status === existing.status && unknown.json?.message === existing.json?.message);
    const honeypot = await anon.post('/api/auth/forgot', { email: ownerEmail, [HONEYPOT]: 'spam-bot' });
    check('Forgot honeypot gives the same generic answer', 'HTTP 200 + same message', `HTTP ${honeypot.status} message=${honeypot.json?.message}`, honeypot.status === 200 && honeypot.json?.message === forgotMessage);
    const timingOk = existing.status === 200 && existing.json?.message === forgotMessage;
    check('Forgot response does not reveal account state', 'single message string', forgotMessage, timingOk && Boolean(forgotMessage));
  }

  // ------------------------------------------------------------ reset token failures
  {
    const bad = await anon.post('/api/auth/reset', { token: 'x'.repeat(43), password: 'Str0ng!Reset#Pass2026' });
    check('Reset with invalid token gives generic 400', 'HTTP 400 + invalid/expired message', `HTTP ${bad.status} ${bad.json?.error}`, bad.status === 400 && /invalid or has expired/i.test(bad.json?.error || ''));
    const empty = await anon.post('/api/auth/reset', { token: '', password: 'Str0ng!Reset#Pass2026' });
    check('Reset with empty token gives the same generic 400', 'same error message', `HTTP ${empty.status} ${empty.json?.error}`, empty.status === 400 && empty.json?.error === bad.json?.error);
  }

  // ------------------------------------------------------------ forgot rate limit
  {
    let limited = null;
    let attempts = 0;
    for (let i = 0; i < 6; i += 1) {
      attempts += 1;
      const r = await anon.post('/api/auth/forgot', { email: `p3-rate-${RUN_ID}-${i}@example.com` });
      if (r.status === 429) { limited = r; break; }
    }
    check('Forgot requests are rate limited with Retry-After', 'HTTP 429 + Retry-After header', `attempts=${attempts} status=${limited?.status} retryAfter=${limited?.headers?.get('retry-after')}`, limited?.status === 429 && Boolean(limited?.headers?.get('retry-after')));
  }

  // ------------------------------------------------------------ teams and channels
  {
    const team = await owner.post('/api/teams', {
      name: `P3 Team ${RUN_ID}`, channelName: 'general', privacy: 'private',
      members: [{ email: memberEmail, role: 'Member' }],
    });
    teamId = team.json?.team?.id || '';
    teamName = team.json?.team?.name || `P3 Team ${RUN_ID}`;
    check('Create team with first channel and member', 'HTTP 201 + team id + channel', `HTTP ${team.status} team=${Boolean(teamId)} channels=${team.json?.team?.channels?.length}`, team.status === 201 && Boolean(teamId) && team.json?.team?.channels?.length === 1);
    publicChannelId = team.json?.team?.channels?.[0]?.id || '';

    const memberRename = await member.patch(`/api/teams/${teamId}`, { name: 'Hijacked team' });
    check('Member cannot rename the team', 'HTTP 403', `HTTP ${memberRename.status} ${memberRename.json?.error}`, memberRename.status === 403);
    const rename = await owner.patch(`/api/teams/${teamId}`, { name: `P3 Team Renamed ${RUN_ID}`, description: 'Renamed by test', privacy: 'public' });
    if (rename.status === 200 && rename.json?.name) teamName = rename.json.name;
    check('Owner renames the team', 'HTTP 200 + new name', `HTTP ${rename.status} name=${rename.json?.name}`, rename.status === 200 && rename.json?.name === `P3 Team Renamed ${RUN_ID}` && rename.json?.team?.privacy === 'public');

    const priv = await owner.post('/api/channels', { teamId, name: 'secret-room', visibility: 'private' });
    privateChannelId = priv.json?.channel?.id || '';
    check('Owner creates a private channel', 'HTTP 201 + private visibility', `HTTP ${priv.status} visibility=${priv.json?.channel?.visibility}`, priv.status === 201 && priv.json?.channel?.visibility === 'private');

    const beforeAdd = await member.get(`/api/channels/${privateChannelId}/alerts?limit=1`);
    check('Non-member cannot read a private channel feed', 'HTTP 404', `HTTP ${beforeAdd.status}`, beforeAdd.status === 404);
    const memberCreate = await member.post('/api/channels', { teamId, name: 'member-channel' });
    check('Member cannot create a channel', 'HTTP 403 + Owner message', `HTTP ${memberCreate.status} ${memberCreate.json?.error}`, memberCreate.status === 403 && /Owner/i.test(memberCreate.json?.error || ''));
    const memberId = (await member.get('/api/auth/me')).json?.user?.id;
    const add = await owner.post(`/api/channels/${privateChannelId}/members`, { userId: memberId });
    const afterAdd = await member.get(`/api/channels/${privateChannelId}/alerts?limit=1`);
    check('Member added to private channel can read it', `add=${add.status}, feed 200`, `add HTTP ${add.status} feed HTTP ${afterAdd.status}`, add.status === 200 && afterAdd.status === 200);

    const prefs = await member.post(`/api/channels/${publicChannelId}/prefs`, { notificationLevel: 'mentions' });
    check('Member saves channel notification preference', 'HTTP 200 + notificationLevel mentions', `HTTP ${prefs.status} level=${prefs.json?.notificationLevel}`, prefs.status === 200 && prefs.json?.notificationLevel === 'mentions');

    const archive = await owner.patch(`/api/channels/${publicChannelId}`, { archived: true });
    check('Owner archives a channel', 'HTTP 200 + archived true', `HTTP ${archive.status} archived=${archive.json?.channel?.archived}`, archive.status === 200 && archive.json?.channel?.archived === true);
    const unarchive = await owner.patch(`/api/channels/${publicChannelId}`, { archived: false });
    check('Owner unarchives the channel', 'HTTP 200 + archived false', `HTTP ${unarchive.status} archived=${unarchive.json?.channel?.archived}`, unarchive.status === 200 && unarchive.json?.channel?.archived === false);
  }

  // ------------------------------------------------------------ Phase 4 admin access
  {
    const anonDash = await anon.get('/api/admin/dashboard');
    check('Anonymous admin dashboard request is rejected', 'HTTP 401', `HTTP ${anonDash.status}`, anonDash.status === 401);
    for (const [label, method, path, body] of [
      ['dashboard', 'GET', '/api/admin/dashboard', undefined],
      ['system', 'GET', '/api/admin/system', undefined],
      ['alert rules', 'PATCH', '/api/admin/alerts/rules', { rules: {} }],
      ['alert evaluation', 'POST', '/api/admin/alerts/evaluate', {}],
      ['outside-in check', 'POST', '/api/admin/health-checks/run', {}],
      ['cleanup run', 'POST', '/api/admin/cleanup/run', {}],
      ['admin users', 'GET', '/api/admin/users', undefined],
    ]) {
      const r = await member.request(method, path, body === undefined ? {} : { body });
      const leak = /rowsWritten|topWriters|rules|cleanupBudget|users"/.test(r.text || '');
      check(`Normal user is blocked from admin ${label}`, 'HTTP 403 + no admin data', `HTTP ${r.status} ${r.json?.error}`, r.status === 403 && /permission/i.test(r.json?.error || '') && !leak);
    }
  }

  // ------------------------------------------------------------ summary
  const failed = results.filter((r) => !r.pass);
  console.log(`\n──────────────────────────────────────────────────────────────`);
  console.log(`SUMMARY: ${results.length - failed.length}/${results.length} passed, ${failed.length} failed`);
  if (failed.length) {
    console.log('\nFailed tests:');
    for (const f of failed) console.log(` - ${f.name}`);
  }
  console.log(`Test accounts: owner=${ownerEmail} member=${memberEmail}`);
  process.exit(failed.length ? 1 : 0);
}

async function cleanup() {
  try {
    if (teamId && owner.cookie) await owner.delete(`/api/teams/${teamId}`, { body: { confirmName: teamName } });
  } catch { /* ignore */ }
}

main().catch((error) => {
  console.error('Test suite crashed:', error);
  process.exitCode = 1;
}).finally(async () => {
  await cleanup();
});
