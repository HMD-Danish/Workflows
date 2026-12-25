#!/usr/bin/env node
/**
 * FlowTeams API + webhook test suite.
 *
 * Usage:
 *   node tests/live-test.mjs                       # tests http://localhost:3000
 *   node tests/live-test.mjs https://your-app.onrender.com
 *
 * Every test prints expected, actual and PASS/FAIL. Exit code is 1 if any test fails.
 * Uses only Node built-ins (fetch, crypto) so it runs anywhere with Node 20+.
 */

const BASE = (process.argv[2] || process.env.FT_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const RUN_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const results = [];

function record(name, expected, actual, pass) {
  results.push({ name, expected, actual, pass: Boolean(pass) });
  const mark = pass ? 'PASS' : 'FAIL';
  console.log(`[${mark}] ${name}\n       expected: ${expected}\n       actual:   ${actual}`);
}

function check(name, expected, actual, pass) {
  record(name, expected, actual, pass);
}

class Client {
  constructor(label) {
    this.label = label;
    this.cookie = '';
  }

  async request(method, path, { body, headers = {}, rawBody = undefined, csrf = true } = {}) {
    const url = path.startsWith('http') ? path : `${BASE}${path}`;
    const finalHeaders = { Accept: 'application/json', ...headers };
    if (this.cookie) finalHeaders.Cookie = this.cookie;
    if (csrf && method !== 'GET' && method !== 'HEAD' && path.startsWith('/api')) {
      finalHeaders['X-Requested-With'] = 'FlowTeams';
    }
    let payload;
    if (rawBody !== undefined) {
      payload = rawBody;
      if (!finalHeaders['Content-Type']) finalHeaders['Content-Type'] = 'application/json';
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      finalHeaders['Content-Type'] = 'application/json';
    }
    const response = await fetch(url, { method, headers: finalHeaders, body: payload, redirect: 'manual' });
    const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    for (const line of setCookies) {
      const first = line.split(';')[0];
      if (first.startsWith('ft_session=')) {
        this.cookie = first.endsWith('ft_session=') ? '' : first;
      }
    }
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: response.status, json, text, headers: response.headers };
  }

  get(path, options) { return this.request('GET', path, options); }
  post(path, body, options = {}) { return this.request('POST', path, { ...options, body }); }
  patch(path, body, options = {}) { return this.request('PATCH', path, { ...options, body }); }
  delete(path, options) { return this.request('DELETE', path, options); }
}

function webhook(client, url, body, { rawBody, contentType = 'application/json', headers: extraHeaders = {} } = {}) {
  const headers = { 'Content-Type': contentType, 'X-Requested-With': '', ...extraHeaders };
  // The public webhook never needs the CSRF header.
  return client.request('POST', url, { body, rawBody, headers, csrf: false });
}

const owner = new Client('owner');
const member = new Client('member');
const anon = new Client('anon');
let teamId = '';
let channelId = '';
let privateChannelId = '';
let workflowId = '';
let workflowUrl = '';
let inviteUrl = '';
let splunkIncident = `INC-${RUN_ID}`;
let firstAlertId = null;

async function main() {
  console.log(`\nFlowTeams live test suite\nBase URL: ${BASE}\nRun ID:   ${RUN_ID}\n`);

  // ---------------------------------------------------------------- health
  {
    const r = await anon.get('/api/health');
    check('Health endpoint responds 200', 'HTTP 200 with status=ok and db=ok', `HTTP ${r.status} ${JSON.stringify(r.json)}`, r.status === 200 && r.json?.status === 'ok' && r.json?.db === 'ok');
  }

  // ---------------------------------------------------------------- accounts
  const ownerEmail = `owner-${RUN_ID}@example.com`;
  const memberEmail = `member-${RUN_ID}@example.com`;
  const ownerPassword = 'FlowTeams-Test-9!';
  const memberPassword = 'FlowTeams-Test-8!';

  {
    const r = await owner.post('/api/auth/signup', { name: 'Owner Test', email: ownerEmail, password: ownerPassword });
    check('Sign up (Owner)', 'HTTP 201 with user', `HTTP ${r.status} ${r.json?.user?.email || r.text}`, r.status === 201 && r.json?.user?.email === ownerEmail);
  }
  {
    const r = await anon.post('/api/auth/signup', { name: 'Duplicate', email: ownerEmail.toUpperCase(), password: ownerPassword });
    check('Duplicate email is rejected with generic message', 'HTTP 409 + generic error (no account enumeration)', `HTTP ${r.status} ${r.json?.error}`, r.status === 409 && /could not create an account/i.test(r.json?.error || '') && !/already exists/i.test(r.json?.error || ''));
  }
  {
    const r = await anon.post('/api/auth/signup', { name: 'Weak', email: `weak-${RUN_ID}@example.com`, password: 'short' });
    check('Short password is rejected', 'HTTP 400 + readable error', `HTTP ${r.status} ${r.json?.error}`, r.status === 400 && /at least 12 characters/i.test(r.json?.error || ''));
  }
  {
    const r = await anon.post('/api/auth/login', { email: ownerEmail, password: 'WrongPassword-123' });
    check('Wrong password is rejected', 'HTTP 401 + friendly error', `HTTP ${r.status} ${r.json?.error}`, r.status === 401 && /incorrect/i.test(r.json?.error || ''));
  }
  {
    const weak = await anon.post('/api/auth/signup', { name: 'Weak Two', email: `weak2-${RUN_ID}@example.com`, password: 'password123' });
    check('Common password is rejected', 'HTTP 400 + stronger password error', `HTTP ${weak.status} ${weak.json?.error}`, weak.status === 400 && /common-password list|data breach|stronger password/i.test(weak.json?.error || ''));
  }
  {
    // Failed-login lockout: five bad attempts, then 429 for the same IP + e-mail.
    const lockEmail = `lock-${RUN_ID}@example.com`;
    let lastStatus = 0;
    for (let i = 0; i < 6; i += 1) {
      const attempt = await anon.post('/api/auth/login', { email: lockEmail, password: 'WrongPassword-123' });
      lastStatus = attempt.status;
    }
    check('Repeated failed sign-ins are locked out', '6th attempt returns HTTP 429', `HTTP ${lastStatus}`, lastStatus === 429);
  }
  {
    const r = await fetch(`${BASE}/`);
    const csp = r.headers.get('content-security-policy') || '';
    const hasHeaders = csp.includes("frame-ancestors 'none'") && csp.includes("img-src 'self'") && !csp.includes('unsafe-eval')
      && !!r.headers.get('strict-transport-security') && r.headers.get('x-content-type-options') === 'nosniff'
      && r.headers.get('x-frame-options') === 'DENY' && r.headers.get('referrer-policy') === 'no-referrer'
      && !!r.headers.get('permissions-policy') && !r.headers.get('access-control-allow-origin');
    check('Security headers on the app shell', 'CSP (frame-ancestors none, img-src self), HSTS, X-Frame-Options, nosniff, no CORS wildcard', `CSP=${csp.slice(0, 80)}... HSTS=${r.headers.get('strict-transport-security') || 'missing'}`, hasHeaders);
  }
  {
    const r = await owner.post('/api/auth/login', { email: ownerEmail, password: ownerPassword });
    check('Sign in with correct password', 'HTTP 200 + session cookie', `HTTP ${r.status} cookie=${owner.cookie ? 'set' : 'missing'}`, r.status === 200 && owner.cookie.startsWith('ft_session='));
    const setCookie = r.headers.get('set-cookie') || '';
    check('Session cookie is HttpOnly and SameSite=Lax', 'HttpOnly + SameSite=Lax', setCookie.replace(/ft_session=[^;]+/, 'ft_session=…'), /HttpOnly/i.test(setCookie) && /SameSite=Lax/i.test(setCookie));
  }
  {
    const r = await owner.get('/api/auth/me');
    check('Session persists on a new request', 'HTTP 200 with same user', `HTTP ${r.status} ${r.json?.user?.email}`, r.status === 200 && r.json?.user?.email === ownerEmail);
  }
  {
    const r = await anon.get('/api/bootstrap');
    check('Protected route rejects guests', 'HTTP 401', `HTTP ${r.status} ${r.json?.error}`, r.status === 401);
  }
  {
    const r = await anon.request('POST', '/api/auth/login', { body: { email: ownerEmail, password: ownerPassword }, csrf: false });
    check('API rejects requests without the app header', 'HTTP 403', `HTTP ${r.status} ${r.json?.error}`, r.status === 403);
  }

  // ---------------------------------------------------------------- team + channels
  {
    const r = await owner.post('/api/teams', { name: `Ops ${RUN_ID}` });
    teamId = r.json?.team?.id || '';
    check('Create team (Owner)', 'HTTP 201 + role Owner', `HTTP ${r.status} role=${r.json?.team?.role}`, r.status === 201 && r.json?.team?.role === 'Owner' && !!teamId);
  }
  {
    const r = await owner.post('/api/channels', { teamId, name: 'alerts', description: 'Production alerts', visibility: 'public' });
    channelId = r.json?.channel?.id || '';
    check('Create public channel', 'HTTP 201', `HTTP ${r.status} id=${channelId}`, r.status === 201 && !!channelId && r.json?.channel?.visibility === 'public');
  }
  {
    const r = await owner.patch(`/api/channels/${channelId}`, { name: 'alerts-prod', description: 'Production alerts (renamed)' });
    check('Rename channel', 'HTTP 200 + new name', `HTTP ${r.status} name=${r.json?.channel?.name}`, r.status === 200 && r.json?.channel?.name === 'alerts-prod');
  }
  {
    const r = await owner.post('/api/channels', { teamId, name: 'war-room', visibility: 'private' });
    privateChannelId = r.json?.channel?.id || '';
    check('Create private channel', 'HTTP 201 + private', `HTTP ${r.status} visibility=${r.json?.channel?.visibility}`, r.status === 201 && r.json?.channel?.visibility === 'private');
  }

  // ---------------------------------------------------------------- invite + member
  {
    const r = await owner.post(`/api/teams/${teamId}/invites`, {});
    inviteUrl = r.json?.url || '';
    check('Create invite link', 'HTTP 201 + URL with /join/ token', `HTTP ${r.status} ${inviteUrl ? 'URL created' : 'no URL'}`, r.status === 201 && /\/join\/[A-Za-z0-9_-]{16,}/.test(inviteUrl));
  }
  {
    const token = inviteUrl.split('/join/')[1] || '';
    const info = await anon.get(`/api/invites/${token}`);
    check('Invite link shows team info without login', 'HTTP 200 + team name', `HTTP ${info.status} team=${info.json?.teamName}`, info.status === 200 && info.json?.teamName === `Ops ${RUN_ID}`);
    const signup = await member.post('/api/auth/signup', { name: 'Member Test', email: memberEmail, password: memberPassword });
    check('Sign up (Member)', 'HTTP 201', `HTTP ${signup.status}`, signup.status === 201);
    const accept = await member.post(`/api/invites/${token}/accept`, {});
    check('Join team by invite link', 'HTTP 200 + Member role', `HTTP ${accept.status} team=${accept.json?.teamName}`, accept.status === 200 && accept.json?.ok === true);
    const boot = await member.get('/api/bootstrap');
    const joined = boot.json?.teams?.find((t) => t.id === teamId);
    check('Joined member has Member role', 'role=Member', `role=${joined?.role}`, joined?.role === 'Member');
  }
  {
    const r = await member.post('/api/channels', { teamId, name: 'member-channel', visibility: 'public' });
    check('Member cannot create a channel', 'HTTP 403', `HTTP ${r.status}`, r.status === 403);
    check('Member create channel error is friendly', 'Owner/admin message', `${r.json?.error}`, /Owner/i.test(r.json?.error || ''));
  }
  {
    const r = await member.post('/api/workflows', { teamId, channelId });
    check('Member cannot create a workflow', 'HTTP 403 + friendly error', `HTTP ${r.status} ${r.json?.error}`, r.status === 403 && /Owners/i.test(r.json?.error || ''));
  }

  // ---------------------------------------------------------------- workflow
  {
    const r = await owner.post('/api/workflows', { teamId, channelId });
    workflowId = r.json?.workflow?.id || '';
    workflowUrl = r.json?.workflow?.url || '';
    check('Create workflow from template', 'HTTP 201 + name "Send webhook alerts to a channel" + active', `HTTP ${r.status} active=${r.json?.workflow?.active}`, r.status === 201 && r.json?.workflow?.active === true && r.json?.workflow?.name === 'Send webhook alerts to a channel');
    check('Webhook URL is public with long signature', 'URL matches /api/hooks/<id>/<secret ≥ 32 chars>', workflowUrl.replace(/\/[A-Za-z0-9_-]{20,}$/, '/<secret>'), /\/api\/hooks\/wf_[A-Za-z0-9_-]+\/[A-Za-z0-9_-]{32,}$/.test(workflowUrl));
  }
  {
    const r = await owner.patch(`/api/workflows/${workflowId}`, { name: 'Splunk On-Call alerts', teamId, channelId });
    check('Edit workflow name', 'HTTP 200 + new name', `HTTP ${r.status} name=${r.json?.workflow?.name}`, r.status === 200 && r.json?.workflow?.name === 'Splunk On-Call alerts');
  }
  {
    const r = await member.get(`/api/workflows/${workflowId}`);
    check('Member can view workflow without the webhook URL', 'HTTP 200, no url field', `HTTP ${r.status} url=${'url' in (r.json?.workflow || {}) ? 'LEAKED' : 'hidden'}`, r.status === 200 && !('url' in (r.json?.workflow || {})));
  }
  {
    const r = await owner.get(`/api/workflows?channelId=${channelId}`);
    check('Workflow listed for its channel', 'List contains workflow', `HTTP ${r.status} count=${r.json?.workflows?.length}`, r.status === 200 && r.json?.workflows?.some((w) => w.id === workflowId));
  }

  // ---------------------------------------------------------------- webhook formats
  const adaptivePayload = {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
        type: 'AdaptiveCard',
        version: '1.4',
        body: [
          { type: 'TextBlock', text: 'Database replication lag', weight: 'Bolder', size: 'Large', wrap: true },
          { type: 'FactSet', facts: [
            { title: 'Severity', value: 'Critical' },
            { title: 'Host', value: 'db-replica-03' },
            { title: 'Runbook', value: '[Open runbook](https://example.com/runbook)' },
            { title: 'Unsafe', value: '[Bad link](javascript:alert(1))' },
          ] },
          { type: 'Image', url: 'https://adaptivecards.io/content/adaptive-card-50.png', altText: 'Adaptive Cards logo' },
          { type: 'ColumnSet', columns: [
            { type: 'Column', width: 'stretch', items: [{ type: 'TextBlock', text: 'Region: eu-west-1', wrap: true }] },
            { type: 'Column', width: 'auto', items: [{ type: 'TextBlock', text: 'Team: Data', wrap: true }] },
          ] },
          { type: 'Container', style: 'emphasis', items: [{ type: 'TextBlock', text: 'Replica is 42 seconds behind primary.', wrap: true }] },
          { type: 'Table', firstRowAsHeader: true, columns: [{ width: 1 }, { width: 2 }], rows: [
            { type: 'TableRow', cells: [{ type: 'TableCell', items: [{ type: 'TextBlock', text: 'Metric', weight: 'Bolder' }] }, { type: 'TableCell', items: [{ type: 'TextBlock', text: 'Value', weight: 'Bolder' }] }] },
            { type: 'TableRow', cells: [{ type: 'TableCell', items: [{ type: 'TextBlock', text: 'Lag' }] }, { type: 'TableCell', items: [{ type: 'TextBlock', text: '42 s' }] }] },
          ] },
          { type: 'Input.Text', id: 'note', label: 'Note', placeholder: 'Add a note for the team' },
          { type: 'Input.Toggle', id: 'notify', title: 'Notify on-call', value: 'true' },
          { type: 'Input.ChoiceSet', id: 'priority', label: 'Priority', value: 'p2', choices: [{ title: 'P1', value: 'p1' }, { title: 'P2', value: 'p2' }] },
        ],
        actions: [
          { type: 'Action.OpenUrl', title: 'Open dashboard', url: 'https://example.com/dashboard' },
          { type: 'Action.OpenUrl', title: 'Unsafe link', url: 'javascript:alert(1)' },
          { type: 'Action.Submit', title: 'Acknowledge', data: { action: 'ack' } },
          { type: 'Action.ShowCard', title: 'Add note', card: { type: 'AdaptiveCard', body: [{ type: 'Input.Text', id: 'extra', placeholder: 'Details' }], actions: [{ type: 'Action.Submit', title: 'Save note' }] } },
        ],
      },
    }],
  };
  {
    const r = await webhook(anon, workflowUrl, adaptivePayload);
    const alert = r.json?.alert;
    firstAlertId = alert?.id || firstAlertId;
    check('POST Adaptive Card wrapper (no login)', 'HTTP 202, title "Database replication lag"', `HTTP ${r.status} title=${alert?.title}`, r.status === 202 && alert?.title === 'Database replication lag');
    check('Adaptive Card unsafe javascript: links are stripped', 'No "javascript:" left in stored card', `unsafe actions left: ${JSON.stringify(alert?.card || {}).includes('javascript:alert') ? 'YES' : 'no'}`, !JSON.stringify(alert?.card || {}).includes('javascript:alert'));
  }
  {
    const r = await webhook(anon, workflowUrl, { text: 'Disk usage above 90% on web-01' });
    check('POST {"text":"..."} payload', 'HTTP 202 + title matches text', `HTTP ${r.status} title=${r.json?.alert?.title}`, r.status === 202 && r.json?.alert?.title === 'Disk usage above 90% on web-01');
  }
  const messageCard = {
    '@type': 'MessageCard',
    '@context': 'https://schema.org/extensions',
    themeColor: 'E81123',
    summary: 'MessageCard summary',
    title: 'Deployment failed in production',
    text: 'The release pipeline failed at step **smoke tests**.',
    sections: [{
      activityTitle: 'Release bot',
      facts: [{ name: 'Environment', value: 'production' }, { name: 'Version', value: 'v2.4.1' }],
    }],
    potentialAction: [{ '@type': 'OpenUri', name: 'View pipeline', targets: [{ os: 'default', uri: 'https://example.com/pipeline/42' }] }],
  };
  {
    const r = await webhook(anon, workflowUrl, messageCard);
    check('POST MessageCard payload', 'HTTP 202 + title + facts converted', `HTTP ${r.status} title=${r.json?.alert?.title} format=${r.json?.alert?.format}`, r.status === 202 && r.json?.alert?.title === 'Deployment failed in production');
  }
  {
    const r = await webhook(anon, workflowUrl, { service: 'billing', region: 'eu-central-1', retries: 3, nested: { queue: 'invoices' } });
    check('POST generic JSON shown as fact list', 'HTTP 202 + facts for keys', `HTTP ${r.status} cardHasFactSet=${JSON.stringify(r.json?.alert?.card || {}).includes('FactSet')}`, r.status === 202 && JSON.stringify(r.json?.alert?.card || {}).includes('FactSet') && JSON.stringify(r.json?.alert?.card || {}).includes('billing'));
  }

  // ---------------------------------------------------------------- Splunk On-Call lifecycle
  const splunkBase = {
    _raw: 'Incident triggered',
    routing_key: '',
    message_type: 'trigger',
    monitorID: splunkIncident,
    monitorName: 'Checkout API error rate',
    monitorType: 'availability',
    monitorStatus: 'Triggered',
    incident_status: 'Triggered',
    entity_id: 'checkout-api',
    entity_display_name: 'checkout-api-prod',
    alert_id: splunkIncident,
    alert_status: 'Triggered',
    alert_severity: 'SEV-1',
    organization_id: 'org-${{ORG_ID}}',
    organization_name: 'Acme ${{ORG_NAME}}',
    team: '${{TEAM}}',
    team_id: '${{TEAM_ID}}',
    service_name: 'checkout',
    cluster: 'prod-eu',
    timestamp: '2026-12-19T07:00:00.000Z',
    state_message: 'Error rate is ${{ALERT_VALUE}}% (threshold 5%)',
    pause_url: 'https://oncall.example.com/${{INCIDENT_ID}}/pause',
    ack_url: 'https://oncall.example.com/${{INCIDENT_ID}}/ack',
    resolve_url: 'https://oncall.example.com/${{INCIDENT_ID}}/resolve',
  };
  {
    const r = await webhook(anon, workflowUrl, splunkBase);
    const alert = r.json?.alert;
    check('Splunk On-Call trigger (empty routing key, ${{...}} placeholders)', 'HTTP 202 + status triggered + incident number', `HTTP ${r.status} status=${alert?.status} incident=${alert?.incidentNumber} title=${alert?.title}`, r.status === 202 && alert?.status === 'triggered' && alert?.incidentNumber === splunkIncident && !JSON.stringify(alert?.card || {}).includes('${{'));
  }
  {
    const r = await webhook(anon, workflowUrl, { ...splunkBase, message_type: 'acknowledge', incident_status: 'Acknowledged', alert_status: 'Acknowledged', monitorStatus: 'Acknowledged', _raw: 'Incident acknowledged' });
    const alert = r.json?.alert;
    check('Splunk On-Call acknowledge', 'HTTP 202 + status acknowledged', `HTTP ${r.status} status=${alert?.status}`, r.status === 202 && alert?.status === 'acknowledged');
  }
  {
    const r = await webhook(anon, workflowUrl, { ...splunkBase, message_type: 'resolve', incident_status: 'Resolved', alert_status: 'Resolved', monitorStatus: 'Resolved', _raw: 'Incident resolved' });
    const alert = r.json?.alert;
    check('Splunk On-Call resolve', 'HTTP 202 + status resolved', `HTTP ${r.status} status=${alert?.status}`, r.status === 202 && alert?.status === 'resolved');
  }
  {
    const r = await webhook(anon, workflowUrl, { ...splunkBase, message_type: 'trigger', monitorName: 'Incident with routing key', routing_key: 'routing-key-123', alert_id: `ALT-${RUN_ID}`, monitorID: `ALT-${RUN_ID}` });
    check('Splunk On-Call with routing key set still works', 'HTTP 202', `HTTP ${r.status} status=${r.json?.alert?.status}`, r.status === 202);
  }

  // ---------------------------------------------------------------- error codes
  {
    const r = await webhook(anon, workflowUrl, undefined, { rawBody: '{"text": "broken"' });
    check('Bad JSON returns 400', 'HTTP 400 + friendly error', `HTTP ${r.status} ${r.json?.error}`, r.status === 400 && !!r.json?.error);
  }
  {
    const r = await webhook(anon, workflowUrl, undefined, { rawBody: '' });
    check('Empty body returns 400', 'HTTP 400', `HTTP ${r.status} ${r.json?.error}`, r.status === 400);
  }
  {
    const wrong = workflowUrl.replace(/[^/]+$/, 'wrong-signature-000000000000000000000000000000000000');
    const r = await webhook(anon, wrong, { text: 'should fail' });
    check('Wrong signature returns 401', 'HTTP 401', `HTTP ${r.status} ${r.json?.error}`, r.status === 401);
  }
  {
    const r = await webhook(anon, `${BASE}/api/hooks/wf_missing/${'x'.repeat(44)}`, { text: 'unknown workflow' });
    check('Unknown workflow returns 401', 'HTTP 401', `HTTP ${r.status}`, r.status === 401);
  }
  {
    const wrong = workflowUrl.replace(/[^/]+$/, 'wrong-signature-000000000000000000000000000000000000');
    const a = await webhook(anon, wrong, { text: 'should fail' });
    const b = await webhook(anon, `${BASE}/api/hooks/wf_missing/${'x'.repeat(44)}`, { text: 'unknown workflow' });
    check('Wrong ID and wrong signature give the same generic error', 'same status 401 and same error text', `HTTP ${a.status}/${b.status} equal=${a.json?.error === b.json?.error}`, a.status === 401 && b.status === 401 && a.json?.error === b.json?.error);
  }
  {
    const r = await webhook(anon, workflowUrl, undefined, { rawBody: JSON.stringify({ text: 'not json content type' }), contentType: 'text/plain' });
    check('Non-JSON Content-Type returns 415', 'HTTP 415', `HTTP ${r.status} ${r.json?.error}`, r.status === 415);
  }
  {
    let deep = { text: 'x' };
    for (let i = 0; i < 25; i += 1) deep = { nested: deep };
    const r = await webhook(anon, workflowUrl, deep);
    check('Deeply nested JSON returns 400', 'HTTP 400 + depth error', `HTTP ${r.status} ${r.json?.error}`, r.status === 400);
  }
  {
    const wide = {};
    for (let i = 0; i < 220; i += 1) wide[`field_${i}`] = i;
    const r = await webhook(anon, workflowUrl, wide);
    check('Payload with too many fields returns 400', 'HTTP 400 + field count error', `HTTP ${r.status} ${r.json?.error}`, r.status === 400);
  }
  {
    // Optional per-workflow secret header: the URL alone is not enough when it is on.
    const enable = await owner.post(`/api/workflows/${workflowId}/header`, { enabled: true });
    const token = enable.json?.token || '';
    const noHeader = await webhook(anon, workflowUrl, { text: 'missing header' });
    const withHeader = await webhook(anon, workflowUrl, { title: 'Header ok', text: 'with header' }, { headers: { 'X-FlowTeams-Token': token } });
    const disable = await owner.post(`/api/workflows/${workflowId}/header`, { enabled: false });
    const after = await webhook(anon, workflowUrl, { title: 'Header off again', text: 'after disable' });
    check('Optional secret header protects the webhook', 'enable returns token; no header 401; with header 202; disable returns 202', `enable=${enable.status} noHeader=${noHeader.status} withHeader=${withHeader.status} disable=${disable.status} after=${after.status}`, enable.status === 200 && token.length >= 32 && noHeader.status === 401 && withHeader.status === 202 && disable.status === 200 && after.status === 202);
  }
  {
    const big = JSON.stringify({ text: 'x', padding: 'y'.repeat(300 * 1024) });
    const r = await webhook(anon, workflowUrl, undefined, { rawBody: big });
    check('Oversized payload (>256 KB) returns 413', 'HTTP 413', `HTTP ${r.status} ${r.json?.error}`, r.status === 413);
  }
  {
    const r = await owner.post(`/api/workflows/${workflowId}/toggle`, {});
    check('Turn workflow off', 'HTTP 200 + active=false', `HTTP ${r.status} active=${r.json?.workflow?.active}`, r.status === 200 && r.json?.workflow?.active === false);
    const off = await webhook(anon, workflowUrl, { text: 'while off' });
    check('Webhook for workflow that is off returns 403', 'HTTP 403', `HTTP ${off.status} ${off.json?.error}`, off.status === 403);
    const on = await owner.post(`/api/workflows/${workflowId}/toggle`, {});
    check('Turn workflow back on', 'HTTP 200 + active=true', `HTTP ${on.status} active=${on.json?.workflow?.active}`, on.status === 200 && on.json?.workflow?.active === true);
  }

  // ---------------------------------------------------------------- alerts API, pagination, test alert, submit
  {
    const r = await owner.get(`/api/channels/${channelId}/alerts?limit=4`);
    const alerts = r.json?.alerts || [];
    check('Alerts pagination returns newest page', 'HTTP 200, ≤4 alerts, hasMore=true', `HTTP ${r.status} count=${alerts.length} hasMore=${r.json?.hasMore}`, r.status === 200 && alerts.length === 4 && r.json?.hasMore === true);
    const older = await owner.get(`/api/channels/${channelId}/alerts?limit=4&before=${alerts[0].id}`);
    const olderAlerts = older.json?.alerts || [];
    check('Older alerts load with before cursor', 'HTTP 200, all ids < cursor, chronological', `HTTP ${older.status} count=${olderAlerts.length}`, older.status === 200 && olderAlerts.length > 0 && olderAlerts.every((a) => a.id < alerts[0].id) && olderAlerts[0].id < olderAlerts[olderAlerts.length - 1].id);
    const statuses = new Set((await owner.get(`/api/channels/${channelId}/alerts?limit=50`)).json.alerts.map((a) => a.status));
    check('Feed contains triggered, acknowledged, resolved', 'all three statuses present', [...statuses].join(', '), ['triggered', 'acknowledged', 'resolved'].every((s) => statuses.has(s)));
  }
  {
    const r = await owner.post(`/api/channels/${channelId}/test-alert`, {});
    check('Send test alert', 'HTTP 202 + alert', `HTTP ${r.status} incident=${r.json?.alert?.incidentNumber}`, r.status === 202 && !!r.json?.alert);
  }
  {
    const detail = await owner.get(`/api/workflows/${workflowId}?limit=50`);
    const runs = detail.json?.runs || [];
    const statuses = runs.map((run) => run.statusCode);
    check('Run history records 202 and error codes', 'runs include 202, 400, 403, 413', `codes: ${[...new Set(statuses)].sort((a, b) => a - b).join(', ')}`, [202, 400, 403, 413].every((code) => statuses.includes(code)));
    const failed = runs.find((run) => run.statusCode === 400 && /not valid JSON/i.test(run.error || ''));
    check('Failed run stores payload, error and rendered card on success run', 'error + payload present', `error=${JSON.stringify(failed?.error)?.slice(0, 60)}`, !!failed?.error && !!failed?.payload);
    const okRun = runs.find((run) => run.statusCode === 202 && run.card);
    if (okRun) {
      const res = await owner.post(`/api/workflows/${workflowId}/runs/${okRun.id}/resubmit`, {});
      check('Resubmit a run', 'HTTP 200 ok=true + new alert', `HTTP ${res.status} ok=${res.json?.ok}`, res.status === 200 && res.json?.ok === true);
    } else {
      check('Resubmit a run', 'HTTP 200 ok=true + new alert', 'no successful run with rendered card found', false);
    }
  }
  {
    const r = await member.post(`/api/channels/${channelId}/test-alert`, {});
    check('Member cannot send test alert', 'HTTP 403', `HTTP ${r.status} ${r.json?.error}`, r.status === 403);
  }
  {
    const alertId = firstAlertId;
    const r = await owner.post(`/api/alerts/${alertId}/submit`, { actionId: 'Acknowledge', data: { action: 'ack', note: 'Checking now' } });
    check('Adaptive Card Submit records a response', 'HTTP 200/201 + submitted', `HTTP ${r.status} ${JSON.stringify(r.json)?.slice(0, 90)}`, (r.status === 200 || r.status === 201) && r.json?.ok === true);
  }
  {
    const bad = await owner.post('/api/alerts/999999999/submit', { actionId: 'x', data: {} });
    check('Submit on missing alert gives friendly 404', 'HTTP 404', `HTTP ${bad.status} ${bad.json?.error}`, bad.status === 404);
  }

  // ---------------------------------------------------------------- regenerate URL + delete + audit
  {
    const r = await member.post(`/api/workflows/${workflowId}/regenerate`, {});
    check('Member cannot regenerate webhook URL', 'HTTP 403', `HTTP ${r.status}`, r.status === 403);
    const regen = await owner.post(`/api/workflows/${workflowId}/regenerate`, {});
    const newUrl = regen.json?.url || '';
    const oldTry = await webhook(anon, workflowUrl, { text: 'old url' });
    const newTry = await webhook(anon, newUrl, { text: 'new url after regenerate' });
    check('Owner regenerates URL; old URL stops, new URL works', 'old 401, new 202', `old=${oldTry.status} new=${newTry.status}`, regen.status === 200 && oldTry.status === 401 && newTry.status === 202);
    workflowUrl = newUrl;
  }
  {
    const r = await owner.post('/api/workflows', { teamId, channelId, name: 'Temporary workflow' });
    const temp = r.json?.workflow;
    const url = temp?.url;
    const del = await owner.delete(`/api/workflows/${temp.id}`);
    const after = await webhook(anon, url, { text: 'deleted workflow' });
    check('Deleted workflow URL stops working', 'delete 200, webhook 401', `delete=${del.status} webhook=${after.status}`, del.status === 200 && after.status === 401);
  }
  {
    // Rate limit: send small alerts until the workflow returns 429.
    const r = await owner.post('/api/workflows', { teamId, channelId, name: 'Rate limit check' });
    const temp = r.json?.workflow;
    let first = await webhook(anon, temp.url, { text: 'rate limit warmup' });
    const limit = Number(first.headers.get('x-ratelimit-limit')) || 120;
    let limited = first.status === 429 ? first : null;
    let sent = 1;
    // Send in parallel batches so the burst fits inside one rate-limit minute.
    for (let i = 0; i < limit + 20 && !limited; i += 8) {
      const batch = await Promise.all(Array.from({ length: 8 }, (_, j) => webhook(anon, temp.url, { text: `rate ${i + j}` })));
      sent += batch.length;
      const hit = batch.find((res) => res.status === 429);
      if (hit) limited = hit;
    }
    check('Webhook rate limit returns 429', `HTTP 429 within ${limit} requests/minute`, `limit=${limit} sent=${sent} status=${limited?.status} retryAfter=${limited?.headers.get('retry-after')}`, limited?.status === 429 && !!limited.headers.get('retry-after'));
    if (temp?.id) await owner.delete(`/api/workflows/${temp.id}`);
  }
  {
    const r = await owner.get(`/api/teams/${teamId}/audits?limit=100`);
    const actions = (r.json?.audits || []).map((a) => a.action);
    check('Audit log records team activity', 'includes team/channel/workflow events', `HTTP ${r.status} entries=${actions.length}`, r.status === 200 && actions.includes('team.created') && actions.includes('workflow.created') && actions.includes('workflow.deleted'));
    const memberAudit = await member.get(`/api/teams/${teamId}/audits`);
    check('Member cannot read audit log', 'HTTP 403', `HTTP ${memberAudit.status}`, memberAudit.status === 403);
  }
  {
    const r = await member.delete(`/api/channels/${channelId}`);
    check('Member cannot delete a channel they do not manage', 'HTTP 403', `HTTP ${r.status} ${r.json?.error}`, r.status === 403);
  }
  {
    // Private channel membership management
    const add = await owner.post(`/api/channels/${privateChannelId}/members`, { userId: (await member.get('/api/auth/me')).json.user.id });
    const list = await owner.get(`/api/channels/${privateChannelId}/members`);
    const memberRow = list.json?.members?.find((m) => m.email === memberEmail);
    check('Owner adds a member to a private channel', 'HTTP 200 + inChannel=1', `add=${add.status} inChannel=${memberRow?.inChannel}`, add.status === 200 && memberRow?.inChannel === 1);
  }

  // ---------------------------------------------------------------- sign out
  {
    const before = await owner.get('/api/auth/me');
    const out = await owner.post('/api/auth/logout', {});
    const after = await owner.get('/api/auth/me');
    check('Sign out ends the session', 'logout 200, /me then 401', `before=${before.status} logout=${out.status} after=${after.status}`, before.status === 200 && out.status === 200 && after.status === 401);
    const relog = await owner.post('/api/auth/login', { email: ownerEmail, password: ownerPassword });
    check('Sign back in after sign out', 'HTTP 200', `HTTP ${relog.status}`, relog.status === 200);
  }

  // ---------------------------------------------------------------- pages / refresh on every route
  let invitePath = '/join/example-token';
  try { invitePath = new URL(inviteUrl).pathname; } catch { /* keep the placeholder */ }
  for (const route of ['/login', '/app/alerts', `/app/channels/${channelId}`, '/app/workflows', '/app/settings', invitePath]) {
    // Browsers ask for HTML when the page is refreshed.
    const response = await fetch(`${BASE}${route}`, { headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
    const text = await response.text();
    const contentType = response.headers.get('content-type') || '';
    const isShell = response.status === 200 && contentType.includes('text/html') && text.includes('<div id="root">');
    const label = route === invitePath ? '/join/:token' : route;
    check(`Refresh on ${label} returns the app shell`, 'HTTP 200 + HTML with #root', `HTTP ${response.status} ${contentType.split(';')[0]}`, isShell);
  }
  {
    const r = await anon.get('/api/does-not-exist');
    check('Unknown API route returns JSON 404', 'HTTP 404 + JSON error', `HTTP ${r.status} ${r.json?.error}`, r.status === 404 && !!r.json?.error);
  }

  // ---------------------------------------------------------------- cleanup
  {
    // Remove the test team, channels, workflows, alerts and invites through the API.
    const del = await owner.delete(`/api/teams/${teamId}`, { body: { confirmName: `Ops ${RUN_ID}` } });
    const gone = await owner.get(`/api/teams/${teamId}/settings`);
    check('Owner deletes the test team (cleanup)', 'delete 200, team settings then 404', `delete=${del.status} settings=${gone.status}`, (del.status === 200 || del.status === 404) && gone.status === 404);
  }

  // ---------------------------------------------------------------- summary
  const failed = results.filter((r) => !r.pass);
  console.log(`\n──────────────────────────────────────────────────────────────`);
  console.log(`SUMMARY: ${results.length - failed.length}/${results.length} passed, ${failed.length} failed`);
  if (failed.length) {
    console.log('\nFailed tests:');
    for (const f of failed) console.log(` - ${f.name}\n   expected: ${f.expected}\n   actual:   ${f.actual}`);
  }
  console.log(`Test data: owner=${ownerEmail} team=${teamId} channel=${channelId} workflow=${workflowId}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
  console.error('Test suite crashed:', error);
  process.exit(1);
});
