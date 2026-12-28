#!/usr/bin/env node
/**
 * Local Worker tests: emoji reactions, alert replies, message validation,
 * channel membership, rate limits, preferences and low writes.
 * Usage: node tests/social-island-local.mjs
 */
import { createEnv, mockResend, createClient } from './worker-harness.mjs';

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
const owner = createClient(env, base);
const member = createClient(env, base);
const outsider = createClient(env, base);
const anon = createClient(env, base);
const state = {};

async function signup(client, name, prefix) {
  const email = `zz-test-${prefix}-${RUN_ID}@example.com`;
  const res = await client.post('/api/auth/signup', { name, email, password: PASSWORD });
  return { email, userId: res.json?.user?.id || '' };
}

async function setup() {
  state.owner = await signup(owner, 'ZZ-TEST Owner', 'owner');
  state.member = await signup(member, 'ZZ-TEST Member', 'member');
  state.outsider = await signup(outsider, 'ZZ-TEST Outsider', 'outsider');
  const team = await owner.post('/api/teams', { name: `ZZ-TEST Team ${RUN_ID}` });
  state.teamId = team.json?.team?.id;
  const channel = await owner.post('/api/channels', { teamId: state.teamId, name: `zz-test-alerts-${RUN_ID}`, createWorkflow: true });
  state.channelId = channel.json?.channel?.id;
  state.workflowUrl = channel.json?.workflow?.url;
  await owner.post(`/api/teams/${state.teamId}/members`, { email: state.member.email, role: 'Member' });
  const sent = await anon.request('POST', new URL(state.workflowUrl).pathname, {
    body: { title: 'ZZ-TEST <script>alert(1)</script> alert', text: 'ZZ-TEST alert body line', severity: 'High' },
  });
  state.alertId = sent.json?.alertId;
  check('setup team, channel, member and alert', Boolean(state.alertId && state.channelId), `alert=${state.alertId} channel=${state.channelId}`);
}

async function alertView(client, alertId = state.alertId) {
  const res = await client.get(`/api/alerts/${alertId}`);
  return res.json?.alert || {};
}

async function reactionTests() {
  const add = await owner.post(`/api/alerts/${state.alertId}/reactions`, { emoji: '👍', active: true });
  check('owner adds 👍 reaction', add.status === 200 && add.json?.reactions?.length === 1 && add.json.reactions[0].count === 1 && add.json.reactions[0].mine === true && add.json.reactions[0].users?.[0]?.name === 'ZZ-TEST Owner', `HTTP ${add.status} ${JSON.stringify(add.json?.reactions)}`);

  const duplicate = await owner.post(`/api/alerts/${state.alertId}/reactions`, { emoji: '👍', active: true });
  const rowsAfterDouble = sqlite.prepare('SELECT COUNT(*) AS n FROM alert_reactions WHERE alert_id = ? AND emoji = ?').get(state.alertId, '👍').n;
  check('double-click add is idempotent (one row, count 1)', duplicate.status === 200 && rowsAfterDouble === 1 && duplicate.json.reactions[0].count === 1, `rows=${rowsAfterDouble} count=${duplicate.json?.reactions?.[0]?.count}`);

  const memberAdd = await member.post(`/api/alerts/${state.alertId}/reactions`, { emoji: '👍', active: true });
  check('second member adds same emoji → count 2 with both names', memberAdd.status === 200 && memberAdd.json.reactions[0].count === 2 && memberAdd.json.reactions[0].users.map((u) => u.name).sort().join(',') === 'ZZ-TEST Member,ZZ-TEST Owner' && memberAdd.json.reactions[0].mine === true, `${JSON.stringify(memberAdd.json?.reactions?.[0])}`);

  const ownerView = await alertView(owner);
  check('reaction view for another user highlights only own reaction', ownerView.reactions?.[0]?.count === 2 && ownerView.reactions[0].mine === true, `mine=${ownerView.reactions?.[0]?.mine} users=${ownerView.reactions?.[0]?.users?.map((u) => u.name).join(',')}`);

  const remove = await owner.post(`/api/alerts/${state.alertId}/reactions`, { emoji: '👍', active: false });
  check('owner removes own reaction (count 1, mine false)', remove.status === 200 && remove.json.reactions[0].count === 1 && remove.json.reactions[0].mine === false, `count=${remove.json?.reactions?.[0]?.count} mine=${remove.json?.reactions?.[0]?.mine}`);
  const removeAgain = await owner.post(`/api/alerts/${state.alertId}/reactions`, { emoji: '👍', active: false });
  check('double-click remove is idempotent', removeAgain.status === 200 && removeAgain.json.reactions[0].count === 1, `count=${removeAgain.json?.reactions?.[0]?.count}`);
  await member.post(`/api/alerts/${state.alertId}/reactions`, { emoji: '👍', active: false });

  const invalid = [];
  for (const bad of ['abc', '👍👍', '', ' ', '\t', 'A', '👍\n']) {
    const res = await owner.post(`/api/alerts/${state.alertId}/reactions`, { emoji: bad, active: true });
    invalid.push(`${JSON.stringify(bad)}:${res.status}`);
  }
  const badAllRejected = invalid.every((entry) => entry.endsWith(':400'));
  check('invalid emoji rejected (text, double, empty, space, tab, newline)', badAllRejected, invalid.join(' '));

  const outsiderRes = await outsider.post(`/api/alerts/${state.alertId}/reactions`, { emoji: '👍', active: true });
  check('non-member reaction rejected', outsiderRes.status === 404, `HTTP ${outsiderRes.status}`);
  const anonRes = await anon.post(`/api/alerts/${state.alertId}/reactions`, { emoji: '👍', active: true });
  check('signed-out reaction rejected', anonRes.status === 401, `HTTP ${anonRes.status}`);

  // Max different emoji per alert (12).
  const emojis = ['👍', '❤️', '😂', '😮', '😢', '🙏', '✅', '👀', '🔥', '🎉', '🚀', '💯'];
  let added = 0;
  for (const emoji of emojis) {
    const res = await owner.post(`/api/alerts/${state.alertId}/reactions`, { emoji, active: true });
    if (res.status === 200) added += 1;
  }
  const over = await owner.post(`/api/alerts/${state.alertId}/reactions`, { emoji: '🐶', active: true });
  const kinds = sqlite.prepare('SELECT COUNT(DISTINCT emoji) AS n FROM alert_reactions WHERE alert_id = ?').get(state.alertId).n;
  check('maximum 12 different emoji per post enforced', added === 12 && over.status === 400 && kinds === 12, `added=${added} kinds=${kinds} 13th=${over.status}`);
  const existingAgain = await owner.post(`/api/alerts/${state.alertId}/reactions`, { emoji: '✅', active: false });
  check('existing emoji can still be removed at the limit', existingAgain.status === 200 && sqlite.prepare('SELECT COUNT(DISTINCT emoji) AS n FROM alert_reactions WHERE alert_id = ?').get(state.alertId).n === 11, `HTTP ${existingAgain.status}`);
}

async function replyTests() {
  const text = 'ZZ-TEST reply <img src=x onerror=alert(1)> with "quotes" & <script>x</script>';
  const res = await member.post(`/api/alerts/${state.alertId}/replies`, { text });
  const reply = res.json?.reply;
  check('member posts reply and gets name', res.status === 200 && reply?.name === 'ZZ-TEST Member' && reply?.text === text && reply?.alertId === state.alertId, `HTTP ${res.status} ${JSON.stringify(reply)}`);
  const view = await alertView(owner);
  check('reply is listed on the alert and stays plain text', view.replies?.some((item) => item.id === reply.id && item.text === text), `replies=${view.replies?.length}`);
  const page = await owner.get(`/api/channels/${state.channelId}/alerts?limit=25`);
  const alertOnPage = page.json?.alerts?.find((item) => item.id === state.alertId);
  check('channel alert list includes reactions and replies', Array.isArray(alertOnPage?.reactions) && alertOnPage.reactions.length === 11 && alertOnPage?.replies?.length === 1, `reactions=${alertOnPage?.reactions?.length} replies=${alertOnPage?.replies?.length}`);

  const empty = await member.post(`/api/alerts/${state.alertId}/replies`, { text: '   ' });
  const tooLong = await member.post(`/api/alerts/${state.alertId}/replies`, { text: 'x'.repeat(281) });
  check('empty and too-long replies rejected', empty.status === 400 && tooLong.status === 400, `empty=${empty.status} long=${tooLong.status} stored=${sqlite.prepare('SELECT body FROM alert_replies WHERE alert_id = ?').get(state.alertId).body.length}`);
  const outsiderRes = await outsider.post(`/api/alerts/${state.alertId}/replies`, { text: 'ZZ-TEST outsider reply' });
  check('non-member reply rejected', outsiderRes.status === 404, `HTTP ${outsiderRes.status}`);

  // Rate limit: 20 replies per minute per user. Member already used 3 accepted requests (one reply + 2 rejects counted? rejects happen before rate limit check only accepted reach limiter).
  let limited = false;
  let lastStatus = 0;
  for (let i = 0; i < 24; i += 1) {
    const r = await member.post(`/api/alerts/${state.alertId}/replies`, { text: `ZZ-TEST rate ${i}` });
    lastStatus = r.status;
    if (r.status === 429) { limited = true; break; }
  }
  check('replies are rate limited per user', limited && lastStatus === 429, `last=${lastStatus}`);
}

async function preferenceTests() {
  const boot0 = await owner.get('/api/bootstrap');
  check('bootstrap exposes notification and theme preferences (defaults on/system)', boot0.json?.user?.preferences?.notifications === true && boot0.json?.user?.preferences?.theme === 'system', `prefs=${JSON.stringify(boot0.json?.user?.preferences)}`);

  const off = await owner.patch('/api/me/preferences', { notifications: false });
  check('notifications toggle saves one small write', off.status === 200 && off.json?.preferences?.notifications === false, `HTTP ${off.status} ${JSON.stringify(off.json)}`);
  const boot1 = await owner.get('/api/bootstrap');
  check('notification preference persists in bootstrap', boot1.json?.user?.preferences?.notifications === false, `prefs=${JSON.stringify(boot1.json?.user?.preferences)}`);
  const other = await member.get('/api/bootstrap');
  check('notification preference is per user', other.json?.user?.preferences?.notifications === true, `member=${other.json?.user?.preferences?.notifications}`);

  const dark = await owner.patch('/api/me/preferences', { theme: 'dark' });
  check('theme preference saves dark', dark.status === 200 && dark.json?.preferences?.theme === 'dark', `HTTP ${dark.status}`);
  const boot2 = await owner.get('/api/bootstrap');
  check('theme preference persists in bootstrap', boot2.json?.user?.preferences?.theme === 'dark', `theme=${boot2.json?.user?.preferences?.theme}`);
  const system = await owner.patch('/api/me/preferences', { theme: 'system' });
  check('theme preference saves system', system.status === 200 && system.json?.preferences?.theme === 'system', `HTTP ${system.status}`);
  const bad = await owner.patch('/api/me/preferences', { theme: 'purple' });
  check('invalid theme rejected', bad.status === 400, `HTTP ${bad.status}`);
  const anonRes = await anon.patch('/api/me/preferences', { notifications: false });
  check('signed-out preference change rejected', anonRes.status === 401, `HTTP ${anonRes.status}`);
}

async function lowWriteTests() {
  // Page loads: reading alerts must not touch reactions, replies or sessions last_seen.
  const beforeReactions = sqlite.prepare('SELECT COUNT(*) AS n FROM alert_reactions').get().n;
  const beforeReplies = sqlite.prepare('SELECT COUNT(*) AS n FROM alert_replies').get().n;
  await owner.get(`/api/channels/${state.channelId}/alerts?limit=25`);
  await owner.get(`/api/alerts/${state.alertId}`);
  await owner.get('/api/bootstrap');
  const afterReactions = sqlite.prepare('SELECT COUNT(*) AS n FROM alert_reactions').get().n;
  const afterReplies = sqlite.prepare('SELECT COUNT(*) AS n FROM alert_replies').get().n;
  check('page loads write no reactions or replies', beforeReactions === afterReactions && beforeReplies === afterReplies, `reactions=${beforeReactions}->${afterReactions} replies=${beforeReplies}->${afterReplies}`);

  const auditsBefore = sqlite.prepare('SELECT COUNT(*) AS n FROM audits').get().n;
  await owner.post(`/api/alerts/${state.alertId}/reactions`, { emoji: '🐶', active: true });
  const auditsAfter = sqlite.prepare('SELECT COUNT(*) AS n FROM audits').get().n;
  check('reaction action adds no audit writes', auditsBefore === auditsAfter, `audits=${auditsBefore}->${auditsAfter}`);
}

async function cleanup() {
  mail.restore();
  // Remove all ZZ-TEST rows created by this run.
  sqlite.prepare("DELETE FROM alert_reactions WHERE alert_id IN (SELECT id FROM alerts WHERE lower(title) LIKE 'zz-test%')").run();
  sqlite.prepare("DELETE FROM alert_replies WHERE alert_id IN (SELECT id FROM alerts WHERE lower(title) LIKE 'zz-test%')").run();
  sqlite.prepare("DELETE FROM alerts WHERE lower(title) LIKE 'zz-test%'").run();
  sqlite.prepare("DELETE FROM workflows WHERE lower(name) LIKE 'zz-test%'").run();
  sqlite.prepare("DELETE FROM channels WHERE lower(name) LIKE 'zz-test%'").run();
  sqlite.prepare("DELETE FROM teams WHERE lower(name) LIKE 'zz-test%'").run();
  sqlite.prepare("DELETE FROM team_members WHERE team_id NOT IN (SELECT id FROM teams)").run();
  sqlite.prepare("DELETE FROM users WHERE lower(email) LIKE 'zz-test%' OR lower(name) LIKE 'zz-test%'").run();
  const counts = {};
  for (const table of ['users', 'teams', 'channels', 'workflows', 'alerts', 'alert_reactions', 'alert_replies']) {
    counts[table] = sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  }
  check('cleanup leaves zero ZZ-TEST rows', Object.values(counts).every((n) => n === 0), JSON.stringify(counts));
}

try {
  await setup();
  await reactionTests();
  await replyTests();
  await preferenceTests();
  await lowWriteTests();
} catch (error) {
  check('unexpected error', false, error?.stack || error);
} finally {
  await cleanup();
}

const passed = results.filter((item) => item.pass).length;
const failed = results.length - passed;
console.log(`\n${passed}/${results.length} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
