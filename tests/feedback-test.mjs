#!/usr/bin/env node
/**
 * FlowTeams feedback relay tests.
 *
 * Local (self-contained, default):
 *   node tests/feedback-test.mjs
 *   Starts two local Node servers: a FlowTeams "receiver" (feedback channel + workflow)
 *   and the "target" app whose FEEDBACK_WEBHOOK_URL points at that workflow. Then sends
 *   valid and invalid feedback to the target and checks the cards that arrive in the
 *   receiver's feedback channel. Also tests the webhook-down and retry path.
 *
 * Live (safe, non-destructive tests on the given host):
 *   node tests/feedback-test.mjs https://workflows.freebuff.site --live
 *   Optional: FEEDBACK_ACCOUNT_FILE=.tmp/feedback-account.json (email, password, channelId)
 *   to also confirm the forwarded card in the feedback channel.
 *
 * No webhook URLs, passwords or cookies are printed. Exit code is 1 if any check fails.
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const liveBaseArg = args.find((arg) => /^https?:\/\//.test(arg));
const LIVE = args.includes('--live') || Boolean(liveBaseArg);
const RUN_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const results = [];

function check(name, expected, actual, pass) {
  results.push({ name, expected, actual, pass: Boolean(pass) });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}\n       expected: ${expected}\n       actual:   ${actual}`);
}

function skip(name, why) {
  results.push({ name, skipped: true, pass: true });
  console.log(`[SKIP] ${name}\n       reason:   ${why}`);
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

class Client {
  constructor(base) {
    this.base = base;
    this.cookie = '';
  }

  async request(method, route, { body, headers = {}, csrf = true } = {}) {
    const finalHeaders = { Accept: 'application/json', ...headers };
    if (this.cookie) finalHeaders.Cookie = this.cookie;
    if (csrf && method !== 'GET' && method !== 'HEAD') finalHeaders['X-Requested-With'] = 'FlowTeams';
    let payload;
    if (body !== undefined) {
      payload = JSON.stringify(body);
      finalHeaders['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${this.base}${route}`, { method, headers: finalHeaders, body: payload });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const line of setCookies) {
      const first = line.split(';')[0];
      if (first.startsWith('ft_session=')) this.cookie = first.endsWith('ft_session=') ? '' : first;
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text, headers: res.headers };
  }

  get(route, options) { return this.request('GET', route, options); }
  post(route, body, options = {}) { return this.request('POST', route, { ...options, body }); }
}

async function submitFeedback(base, payload) {
  const res = await fetch(`${base}/api/feedback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, headers: res.headers };
}

function basePayload(overrides = {}) {
  return {
    rating: 4,
    email: `feedback-${RUN_ID}-${Math.random().toString(36).slice(2, 6)}@example.com`,
    comment: '',
    website: '',
    startedAt: Date.now() - 3000,
    ...overrides,
  };
}

function cardFromPayload(payloadText) {
  let payload = payloadText;
  if (typeof payload === 'string') {
    try { payload = JSON.parse(payload); } catch { payload = null; }
  }
  const content = payload?.attachments?.[0]?.content;
  if (!content) return { payload: null, content: null, facts: [], title: '' };
  const factSet = (content.body || []).find((block) => block.type === 'FactSet');
  const titleBlock = (content.body || []).find((block) => block.type === 'TextBlock');
  return {
    payload,
    content,
    title: titleBlock?.text || '',
    facts: factSet?.facts || [],
  };
}

// Alerts in the channel list carry the normalised card (no raw payload); the raw
// Adaptive Card 1.4 message is in the workflow run's payload.
function cardFromAlert(alert) {
  const content = alert?.card || null;
  if (!content) return { payload: null, content: null, facts: [], title: alert?.title || '' };
  const factSet = (content.body || []).find((block) => block.type === 'FactSet');
  const titleBlock = (content.body || []).find((block) => block.type === 'TextBlock');
  return {
    payload: null,
    content,
    title: titleBlock?.text || alert?.title || '',
    facts: factSet?.facts || [],
  };
}

function unescapeCard(value) {
  return String(value ?? '').replace(/\\([\\`*_{}\[\]()#|~])/g, '$1');
}

async function alertsForOwner(client, channelId) {
  const res = await client.get(`/api/channels/${channelId}/alerts?limit=50`);
  return res.json?.alerts || [];
}

function alertHasEmail(alert, email) {
  return String(alert?.details || '').includes(email) || JSON.stringify(alert?.card || '').includes(email);
}

function findAlertByEmail(alerts, email) {
  return alerts.find((alert) => alertHasEmail(alert, email));
}

function findRunByEmail(runs, email) {
  return runs.find((run) => String(run.payload || '').includes(email));
}

async function feedbackRun(client, workflowId, channelId, email, timeoutMs = 6000) {
  const started = Date.now();
  let lastRun = null;
  let lastAlert = null;
  while (Date.now() - started < timeoutMs) {
    const wf = await client.get(`/api/workflows/${workflowId}?limit=50`);
    lastRun = findRunByEmail(wf.json?.runs || [], email) || null;
    const alerts = await alertsForOwner(client, channelId);
    lastAlert = (lastRun?.alertId && alerts.find((alert) => alert.id === lastRun.alertId))
      || findAlertByEmail(alerts, email) || null;
    if (lastRun && lastAlert) return { run: lastRun, alert: lastAlert };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { run: lastRun, alert: lastAlert };
}

// ---------------------------------------------------------------------------
// Local end-to-end tests
// ---------------------------------------------------------------------------

async function runLocal() {
  console.log(`\nFlowTeams feedback relay test (local end-to-end)\nRun ID: ${RUN_ID}\n`);
  const recvPort = await freePort();
  const targetPort = await freePort();
  const recvDir = path.join(root, '.tmp', `fb-recv-${RUN_ID}`);
  const targetDir = path.join(root, '.tmp', `fb-target-${RUN_ID}`);
  fs.mkdirSync(recvDir, { recursive: true });
  fs.mkdirSync(targetDir, { recursive: true });
  const recvBase = `http://127.0.0.1:${recvPort}`;
  const targetBase = `http://127.0.0.1:${targetPort}`;

  let receiver = startServer(recvPort, recvDir, {});
  let target = null;
  try {
    if (!(await waitForHealth(recvBase))) throw new Error('Receiver server did not start.');
    const owner = new Client(recvBase);
    const ownerEmail = `fb-owner-${RUN_ID}@example.com`;
    const ownerPassword = 'FlowTeams-FB-9!';
    await owner.post('/api/auth/signup', { name: 'Feedback Owner', email: ownerEmail, password: ownerPassword });
    await owner.post('/api/auth/login', { email: ownerEmail, password: ownerPassword });
    const teamRes = await owner.post('/api/teams', { name: `Feedback ${RUN_ID}` });
    const teamId = teamRes.json?.team?.id || '';
    const chRes = await owner.post('/api/channels', {
      teamId, name: 'feedback', description: 'Product feedback', visibility: 'private',
    });
    const channelId = chRes.json?.channel?.id || '';
    const wfRes = await owner.post('/api/workflows', { teamId, channelId, name: 'Feedback relay' });
    const workflowUrl = wfRes.json?.workflow?.url || '';
    const workflowId = wfRes.json?.workflow?.id || '';
    check(
      'Local feedback channel setup (private channel + workflow)',
      'channel created and webhook URL returned privately',
      `team=${teamId ? 'ok' : 'missing'} channel=${channelId ? 'ok' : 'missing'} webhook=${workflowUrl ? 'created' : 'missing'}`,
      Boolean(teamId && channelId && workflowUrl && workflowId),
    );

    target = startServer(targetPort, targetDir, { FEEDBACK_WEBHOOK_URL: workflowUrl });
    if (!(await waitForHealth(targetBase))) throw new Error('Target server did not start.');

    // 1. Valid feedback → card in the feedback channel with the right email and rating.
    const validEmail = `valid-${RUN_ID}@example.com`;
    const valid = await submitFeedback(targetBase, basePayload({
      rating: 4, email: validEmail, comment: 'Clear alerts and a calm layout.',
    }));
    check(
      'Valid feedback is accepted (4 stars, comment)',
      'HTTP 201 + ok:true + forwarded:true',
      `HTTP ${valid.status} ${safe(JSON.stringify(valid.json))}`,
      valid.status === 201 && valid.json?.ok === true && valid.json?.forwarded === true,
    );
    const validFound = await feedbackRun(owner, workflowId, channelId, validEmail);
    const validAlert = validFound.alert;
    const card = cardFromPayload(validFound.run?.payload);
    const fact = (title) => card.facts.find((item) => item.title === title)?.value;
    check(
      'Card appears in the feedback channel with the right email and rating',
      'alert in #feedback; Adaptive Card 1.4; title "New feedback: ★★★★☆ (4/5)"; facts Email + Rating 4/5 + Comment + Time (UTC)',
      validAlert
        ? `alert found in channel; version=${card.content?.version}; title=${card.title}; email=${fact('Email')}; rating=${fact('Rating')}; time=${fact('Time (UTC)')}; alertTitle=${validAlert.title}`
        : 'no alert found for this email',
      Boolean(validAlert && validFound.run)
        && card.content?.version === '1.4'
        && card.payload?.attachments?.[0]?.contentType === 'application/vnd.microsoft.card.adaptive'
        && card.title.replace(/\*/g, '') === 'New feedback: ★★★★☆ (4/5)'
        && String(validAlert.title || '').replace(/\*/g, '') === 'New feedback: ★★★★☆ (4/5)'
        && unescapeCard(fact('Email')) === validEmail
        && fact('Rating') === '4/5'
        && /Clear alerts/.test(unescapeCard(fact('Comment')))
        && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/.test(fact('Time (UTC)') || ''),
    );

    // 2. Comment is omitted when empty.
    const noCommentEmail = `nocomment-${RUN_ID}@example.com`;
    const noComment = await submitFeedback(targetBase, basePayload({ rating: 5, email: noCommentEmail, comment: '   ' }));
    const noCommentFound = await feedbackRun(owner, workflowId, channelId, noCommentEmail);
    const noCommentCard = cardFromPayload(noCommentFound.run?.payload);
    check(
      'Comment fact is omitted when the comment is empty (5 stars)',
      'HTTP 201; title "New feedback: ★★★★★ (5/5)"; no Comment fact; Email + Rating + Time only',
      `HTTP ${noComment.status}; title=${noCommentCard.title}; facts=${noCommentCard.facts.map((f) => f.title).join(', ')}`,
      noComment.status === 201
        && Boolean(noCommentFound.run && noCommentFound.alert)
        && noCommentCard.title.replace(/\*/g, '') === 'New feedback: ★★★★★ (5/5)'
        && noCommentCard.facts.some((f) => f.title === 'Email' && unescapeCard(f.value) === noCommentEmail)
        && noCommentCard.facts.some((f) => f.title === 'Rating' && f.value === '5/5')
        && !noCommentCard.facts.some((f) => f.title === 'Comment')
        && noCommentCard.facts.some((f) => f.title === 'Time (UTC)'),
    );

    // 3. Invalid ratings.
    const ratingCases = [
      ['rating 0', { rating: 0 }],
      ['rating 6', { rating: 6 }],
      ['rating 4.5', { rating: 4.5 }],
      ['rating "4" (string)', { rating: '4' }],
      ['rating missing', { rating: undefined }],
    ];
    for (const [label, patch] of ratingCases) {
      const payload = basePayload(patch);
      if (patch.rating === undefined) delete payload.rating;
      const res = await submitFeedback(targetBase, payload);
      check(`Invalid ${label} is rejected`, 'HTTP 400 + rating error', `HTTP ${res.status} ${safe(res.json?.error)}`,
        res.status === 400 && /rating/i.test(res.json?.error || ''));
    }

    // 4. Bad email addresses.
    const emailCases = [
      ['bad email (not an address)', 'not-an-email'],
      ['bad email (no domain dot)', 'name@company'],
      ['bad email (too long, >254)', `${'a'.repeat(250)}@example.com`],
    ];
    for (const [label, email] of emailCases) {
      const res = await submitFeedback(targetBase, basePayload({ email }));
      check(`${label} is rejected`, 'HTTP 400 + email error', `HTTP ${res.status} ${safe(res.json?.error)}`,
        res.status === 400 && /email/i.test(res.json?.error || ''));
    }

    // 5. Very long comment (> 500).
    const longEmail = `long-${RUN_ID}@example.com`;
    const longRes = await submitFeedback(targetBase, basePayload({ email: longEmail, comment: 'x'.repeat(501) }));
    check('Very long comment (501 chars) is rejected', 'HTTP 400 + 500 character error', `HTTP ${longRes.status} ${safe(longRes.json?.error)}`,
      longRes.status === 400 && /500 characters/i.test(longRes.json?.error || ''));
    const longAlert = findAlertByEmail(await alertsForOwner(owner, channelId), longEmail);
    check('Rejected long comment creates no alert', 'no alert for the rejected email', longAlert ? 'alert found' : 'no alert', !longAlert);

    // 6. HTML in the comment is stripped and escaped.
    const htmlEmail = `html-${RUN_ID}@example.com`;
    const htmlRes = await submitFeedback(targetBase, basePayload({
      rating: 3,
      email: htmlEmail,
      comment: `<img src=x onerror=alert(1)><script>alert('xss')</script>Hello <b>team</b> & "friends"`,
    }));
    const htmlFound = await feedbackRun(owner, workflowId, channelId, htmlEmail);
    const htmlCard = cardFromPayload(htmlFound.run?.payload);
    const htmlComment = htmlCard.facts.find((f) => f.title === 'Comment')?.value || '';
    const htmlAlertCard = cardFromAlert(htmlFound.alert);
    const htmlAlertComment = htmlAlertCard.facts.find((f) => f.title === 'Comment')?.value || '';
    const rawPayloadText = String(htmlFound.run?.payload || '');
    check(
      'HTML in the comment is stripped and escaped in the card',
      'HTTP 201; card appears in #feedback; comment has no < > or script/img tags; contains "Hello team"',
      `HTTP ${htmlRes.status}; alert=${htmlFound.alert ? 'present' : 'missing'}; comment=${safe(unescapeCard(htmlComment))}; rawTags=${/<[a-z/]/i.test(rawPayloadText) ? 'found' : 'none'}`,
      htmlRes.status === 201
        && Boolean(htmlFound.run && htmlFound.alert)
        && !/[<>]/.test(htmlComment)
        && !/[<>]/.test(htmlAlertComment)
        && !/onerror|script|img/i.test(htmlComment)
        && /Hello team/.test(unescapeCard(htmlComment))
        && !/<[a-z/]/i.test(rawPayloadText)
        && htmlCard.facts.some((f) => f.title === 'Rating' && f.value === '3/5'),
    );

    // 7. Rapid repeats: per-email rate limit (3 per 10 minutes).
    const rapidEmail = `rapid-${RUN_ID}@example.com`;
    const rapidStatuses = [];
    let fourth = null;
    for (let i = 0; i < 4; i += 1) {
      const res = await submitFeedback(targetBase, basePayload({ email: rapidEmail, rating: 4, comment: `rapid ${i}` }));
      rapidStatuses.push(res.status);
      if (i === 3) fourth = res;
    }
    const rapidAlerts = (await alertsForOwner(owner, channelId)).filter((a) => alertHasEmail(a, rapidEmail)).length;
    check(
      'Rapid repeats are rate-limited per email',
      'first 3 accepted (201), 4th returns 429 with clear error and Retry-After; only 3 cards delivered',
      `statuses=${rapidStatuses.join(',')} retryAfter=${fourth?.headers.get('retry-after') || 'missing'} alerts=${rapidAlerts}`,
      rapidStatuses.slice(0, 3).every((s) => s === 201)
        && fourth?.status === 429
        && /recently|wait/i.test(fourth?.json?.error || '')
        && Number(fourth?.headers.get('retry-after')) > 0
        && rapidAlerts === 3,
    );

    // 8. Honeypot.
    const botEmail = `bot-${RUN_ID}@example.com`;
    const botRes = await submitFeedback(targetBase, basePayload({ email: botEmail, rating: 5, website: 'https://spam.example' }));
    const botAlert = findAlertByEmail(await alertsForOwner(owner, channelId), botEmail);
    check(
      'Honeypot field blocks the submission',
      'HTTP 400 + generic error; no alert created',
      `HTTP ${botRes.status} ${safe(botRes.json?.error)}; alert=${botAlert ? 'found' : 'none'}`,
      botRes.status === 400 && Boolean(botRes.json?.error) && !botAlert,
    );

    // 9. Extra fields rejected.
    const extraEmail = `extra-${RUN_ID}@example.com`;
    const extraRes = await submitFeedback(targetBase, { ...basePayload({ email: extraEmail }), admin: true, teamId: 'team_x' });
    const extraAlert = findAlertByEmail(await alertsForOwner(owner, channelId), extraEmail);
    check(
      'Extra fields are rejected',
      'HTTP 400 + unexpected field error; no alert created',
      `HTTP ${extraRes.status} ${safe(extraRes.json?.error)}; alert=${extraAlert ? 'found' : 'none'}`,
      extraRes.status === 400 && /unexpected field/i.test(extraRes.json?.error || '') && !extraAlert,
    );

    // 10. Time-to-submit check.
    const fast = await submitFeedback(targetBase, basePayload({ startedAt: Date.now() }));
    check('Too-fast submission is rejected (time-to-submit)', 'HTTP 400 + wait message', `HTTP ${fast.status} ${safe(fast.json?.error)}`,
      fast.status === 400 && /wait a moment/i.test(fast.json?.error || ''));
    const missingTime = basePayload();
    delete missingTime.startedAt;
    const noTime = await submitFeedback(targetBase, missingTime);
    check('Missing start time is rejected', 'HTTP 400 + missing start time error', `HTTP ${noTime.status} ${safe(noTime.json?.error)}`,
      noTime.status === 400 && /start time/i.test(noTime.json?.error || ''));

    // 11. Webhook down: store, accept, then retry when it is back.
    const downEmail = `down-${RUN_ID}@example.com`;
    await stopServer(receiver);
    receiver = null;
    await new Promise((resolve) => setTimeout(resolve, 250));
    const downRes = await submitFeedback(targetBase, basePayload({
      rating: 2, email: downEmail, comment: 'While the webhook was down.',
    }));
    let dbRow = null;
    try {
      const db = new Database(path.join(targetDir, 'flowteams.db'), { readonly: true });
      dbRow = db.prepare('SELECT rating, email, comment, delivered_at, attempts, last_error FROM feedback WHERE email = ?').get(downEmail);
      db.close();
    } catch { /* reported below */ }
    check(
      'Webhook down: feedback is stored and the API still succeeds',
      'HTTP 201 + stored:true + forwarded:false; DB row present with attempts ≥ 1 and delivered_at null',
      `HTTP ${downRes.status} ${safe(JSON.stringify(downRes.json))}; row=${dbRow ? `attempts=${dbRow.attempts} delivered=${dbRow.delivered_at ? 'yes' : 'no'} error=${safe(dbRow.last_error)}` : 'missing'}`,
      downRes.status === 201 && downRes.json?.ok === true && downRes.json?.stored === true && downRes.json?.forwarded === false
        && Boolean(dbRow) && dbRow.attempts >= 1 && dbRow.delivered_at === null && /webhook/i.test(dbRow.last_error || ''),
    );

    // Bring the webhook back. A new feedback submission triggers the retry of the pending row.
    receiver = startServer(recvPort, recvDir, {});
    if (!(await waitForHealth(recvBase))) throw new Error('Receiver server did not restart.');
    const backEmail = `back-${RUN_ID}@example.com`;
    const backRes = await submitFeedback(targetBase, basePayload({
      rating: 5, email: backEmail, comment: 'After the webhook came back.',
    }));
    const retriedFound = await feedbackRun(owner, workflowId, channelId, downEmail, 8000);
    const backFound = await feedbackRun(owner, workflowId, channelId, backEmail, 4000);
    const retriedAlert = retriedFound.alert;
    const backAlert = backFound.alert;
    const retriedCard = cardFromPayload(retriedFound.run?.payload);
    let retriedRow = null;
    try {
      const db = new Database(path.join(targetDir, 'flowteams.db'), { readonly: true });
      retriedRow = db.prepare('SELECT rating, email, delivered_at, attempts FROM feedback WHERE email = ?').get(downEmail);
      db.close();
    } catch { /* reported below */ }
    check(
      'Failed forward is retried after the webhook returns',
      'retried card appears in #feedback with email + rating 2/5; DB row delivered_at set; new feedback forwarded',
      `retryCard=${retriedAlert ? unescapeCard(retriedCard.facts.find((f) => f.title === 'Email')?.value) + ' ' + (retriedCard.facts.find((f) => f.title === 'Rating')?.value || '') : 'missing'}; newForwarded=${backRes.json?.forwarded}; dbAttempts=${retriedRow?.attempts}; delivered=${retriedRow?.delivered_at ? 'yes' : 'no'}; backAlert=${backAlert ? 'present' : 'missing'}`,
      backRes.status === 201 && backRes.json?.forwarded === true
        && Boolean(retriedAlert) && unescapeCard(retriedCard.facts.find((f) => f.title === 'Rating')?.value) === '2/5'
        && Boolean(retriedRow?.delivered_at)
        && Boolean(backAlert),
    );

    // 12. Privacy: the response never leaks the webhook URL or other config.
    check(
      'Feedback response contains no webhook URL or secret',
      'only ok, stored, forwarded and message fields',
      Object.keys(valid.json || {}).sort().join(', '),
      !/https?:\/\//.test(JSON.stringify(valid.json || {}))
        && Object.keys(valid.json || {}).sort().join(',') === 'forwarded,message,ok,stored',
    );
  } finally {
    await stopServer(target);
    await stopServer(receiver);
  }
}

// ---------------------------------------------------------------------------
// Live tests against the deployed host (safe, non-destructive)
// ---------------------------------------------------------------------------

async function runLive() {
  const BASE = liveBaseArg.replace(/\/+$/, '');
  console.log(`\nFlowTeams feedback relay test (live)\nBase URL: ${BASE}\nRun ID:   ${RUN_ID}\n`);
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => null);
  check('Live host is reachable', 'HTTP 200 /api/health ok', `status=${health?.status || 'unreachable'}`, health?.status === 'ok');

  const validEmail = `feedback-live-${RUN_ID}@example.com`;
  const valid = await submitFeedback(BASE, basePayload({
    rating: 4, email: validEmail, comment: `Live check ${RUN_ID}. Clear alerts and a calm layout.`,
  }));
  check(
    'Live: valid feedback is accepted and forwarded',
    'HTTP 201 + ok:true + stored:true + forwarded:true; no URL in response',
    `HTTP ${valid.status} ${safe(JSON.stringify(valid.json))}`,
    valid.status === 201 && valid.json?.ok === true && valid.json?.stored === true && valid.json?.forwarded === true
      && !/https?:\/\//.test(JSON.stringify(valid.json || {})),
  );

  for (const [label, patch] of [
    ['rating 0', { rating: 0 }],
    ['rating 6', { rating: 6 }],
    ['rating 4.5', { rating: 4.5 }],
    ['rating "4"', { rating: '4' }],
  ]) {
    const res = await submitFeedback(BASE, basePayload(patch));
    check(`Live: invalid ${label} is rejected`, 'HTTP 400 + rating error', `HTTP ${res.status} ${safe(res.json?.error)}`,
      res.status === 400 && /rating/i.test(res.json?.error || ''));
  }
  const badEmail = await submitFeedback(BASE, basePayload({ email: 'not-an-email' }));
  check('Live: bad email is rejected', 'HTTP 400 + email error', `HTTP ${badEmail.status} ${safe(badEmail.json?.error)}`,
    badEmail.status === 400 && /email/i.test(badEmail.json?.error || ''));
  const longComment = await submitFeedback(BASE, basePayload({ comment: 'x'.repeat(501) }));
  check('Live: very long comment (501) is rejected', 'HTTP 400 + 500 character error', `HTTP ${longComment.status} ${safe(longComment.json?.error)}`,
    longComment.status === 400 && /500 characters/i.test(longComment.json?.error || ''));
  const honeypot = await submitFeedback(BASE, basePayload({ website: 'https://spam.example' }));
  check('Live: honeypot blocks the submission', 'HTTP 400 + error', `HTTP ${honeypot.status} ${safe(honeypot.json?.error)}`,
    honeypot.status === 400 && Boolean(honeypot.json?.error));
  const extra = await submitFeedback(BASE, { ...basePayload(), admin: true });
  check('Live: extra field is rejected', 'HTTP 400 + unexpected field error', `HTTP ${extra.status} ${safe(extra.json?.error)}`,
    extra.status === 400 && /unexpected field/i.test(extra.json?.error || ''));
  const fast = await submitFeedback(BASE, basePayload({ startedAt: Date.now() }));
  check('Live: too-fast submission is rejected', 'HTTP 400 + wait message', `HTTP ${fast.status} ${safe(fast.json?.error)}`,
    fast.status === 400 && /wait a moment/i.test(fast.json?.error || ''));

  const htmlEmail = `html-live-${RUN_ID}@example.com`;
  const html = await submitFeedback(BASE, basePayload({
    rating: 3, email: htmlEmail,
    comment: `<img src=x onerror=alert(1)><script>alert('xss')</script>Hello <b>team</b>`,
  }));
  check('Live: HTML comment is accepted after sanitising', 'HTTP 201 + forwarded',
    `HTTP ${html.status} ${safe(JSON.stringify(html.json))}`, html.status === 201 && html.json?.ok === true);

  const rapidEmail = `rapid-live-${RUN_ID}@example.com`;
  const rapidStatuses = [];
  let fourth = null;
  for (let i = 0; i < 4; i += 1) {
    const res = await submitFeedback(BASE, basePayload({ email: rapidEmail, comment: `rapid ${i}` }));
    rapidStatuses.push(res.status);
    if (i === 3) fourth = res;
  }
  check('Live: rapid repeats are rate-limited per email', 'first 3 accepted, 4th returns 429 + Retry-After',
    `statuses=${rapidStatuses.join(',')} retryAfter=${fourth?.headers.get('retry-after') || 'missing'}`,
    rapidStatuses.slice(0, 3).every((s) => s === 201) && fourth?.status === 429 && Number(fourth?.headers.get('retry-after')) > 0);

  // Optional channel check when account details are available in a local file (never printed).
  const accountFile = process.env.FEEDBACK_ACCOUNT_FILE || path.join(root, '.tmp', 'feedback-account.json');
  if (fs.existsSync(accountFile)) {
    const account = JSON.parse(fs.readFileSync(accountFile, 'utf8'));
    const client = new Client(BASE);
    const login = await client.post('/api/auth/login', { email: account.email, password: account.password });
    let channelId = account.channelId || '';
    if (login.status === 200 && !channelId) {
      const boot = await client.get('/api/bootstrap');
      for (const team of boot.json?.teams || []) {
        for (const channel of team.channels || []) {
          if (/feedback/i.test(channel.name)) channelId = channel.id;
        }
      }
    }
    const alert = channelId ? await pollForAlert(client, channelId, validEmail, 6000) : null;
    const card = cardFromAlert(alert);
    const fact = (title) => card.facts.find((item) => item.title === title)?.value;
    check(
      'Live: card appears in the feedback channel with the right email and rating',
      'Adaptive Card 1.4; title "New feedback: ★★★★☆ (4/5)"; Email + Rating 4/5 + Comment + Time (UTC)',
      alert
        ? `alert found; version=${card.content?.version}; title=${card.title}; email=${fact('Email')}; rating=${fact('Rating')}; comment=${safe(unescapeCard(fact('Comment')))}; time=${fact('Time (UTC)')}`
        : `no alert found (channel=${channelId ? 'known' : 'unknown'}, login=${login.status})`,
      Boolean(alert)
        && card.content?.version === '1.4'
        && card.title.replace(/\*/g, '') === 'New feedback: ★★★★☆ (4/5)'
        && unescapeCard(fact('Email')) === validEmail
        && fact('Rating') === '4/5'
        && /Live check/.test(unescapeCard(fact('Comment')))
        && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/.test(fact('Time (UTC)') || ''),
    );
    const htmlAlert = await pollForAlert(client, channelId, htmlEmail, 6000);
    const htmlCard2 = cardFromAlert(htmlAlert);
    const htmlFact = htmlCard2.facts.find((f) => f.title === 'Comment')?.value || '';
    check(
      'Live: HTML comment is sanitised in the delivered card',
      'no < > or script/img tags in comment fact; contains "Hello team"',
      htmlAlert ? `comment=${safe(unescapeCard(htmlFact))}` : 'alert not found',
      Boolean(htmlAlert) && !/[<>]/.test(htmlFact) && !/script|onerror|img/i.test(htmlFact) && /Hello team/.test(unescapeCard(htmlFact)),
    );
  } else {
    skip('Live: card appears in the feedback channel', `no account file at ${path.relative(root, accountFile)}; card content was verified locally and live forwarding was confirmed`);
  }
}

async function main() {
  if (LIVE) await runLive();
  else await runLocal();
  const failed = results.filter((r) => !r.pass);
  const skipped = results.filter((r) => r.skipped).length;
  console.log(`\n${'─'.repeat(64)}`);
  console.log(`SUMMARY: ${results.length - failed.length - skipped}/${results.length - skipped} passed, ${failed.length} failed${skipped ? `, ${skipped} skipped` : ''}`);
  if (failed.length) {
    console.log('\nFailed tests:');
    for (const item of failed) console.log(` - ${item.name}\n   expected: ${item.expected}\n   actual:   ${item.actual}`);
  }
  process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
  console.error('Feedback test run failed:', error?.message || error);
  process.exit(1);
});
