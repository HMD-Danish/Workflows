import { one, many, run, parseJson, encryptSecret, decryptSecret } from './db.js';
import {
  newId, newToken, safeEqual, hashPassword, verifyPassword, normalizeEmail, isValidEmail,
  cleanName, cleanText, requestIp, isWeakPassword, passwordPolicyError, PASSWORD_MIN_LENGTH,
} from './security.js';
import {
  teamMembership, isTeamOwner, channelAccess, workflowAccess, alertAccess, visibleChannelsForUser,
  workflowUrl, publicBase, audit,
} from './access.js';
import { createSession, destroySession, userFromRequest } from './session.js';
import {
  MAX_WEBHOOK_BYTES, WEBHOOK_HEADER, SIGNATURE_HEADER, buildTestPayload, checkWebhookRate, checkAuthRate, checkWebhookIpRate,
  newHeaderSecret, newWebhookSecret, noteWebhookAbuse, recordRun, runWebhook, serializeAlertRow, serializeRunRow,
  serializeWorkflow, verifyWebhookHeader, verifyWebhookSecret, webhookIpLocked, checkLoginFailures, noteLoginFailure,
  clearLoginFailures, parseIpList, ipInAllowList,
} from './ingest.js';
import { broadcastTeam, broadcastTeams, roomForUser } from './realtime.js';
import { checkFeedback, processFeedback as relayFeedback } from './feedback.js';
import { notifyNewAccount } from './newAccount.js';
import { reportExternalHealthCheck } from './metrics.js';
import * as adminApi from './admin.js';
import { verifyTotp } from './totp.js';
import { createRealtimeTicket } from '../freebuff-realtime/server.js';
import { isPaused, retryAfterSeconds } from './budget.js';
import { resetLinkFor, resetOrigin, sendResetEmail, checkResetRate, applyPasswordReset, notifySecurityAlert, emailConfigured } from './reset.js';
import { FORGOT_MESSAGE, RESET_HONEYPOT_FIELD } from '../shared/reset-policy.js';
import {
  startOAuth, finishOAuth, confirmOAuthLink, providersPublic, unlinkIdentity,
} from './oauth.js';
import {
  passkeyRegisterOptions, passkeyRegisterVerify, passkeyLoginOptions, passkeyLoginVerify,
  listPasskeys, removePasskey,
} from './passkeys.js';
import * as account from './account.js';
import * as adminData from './adminData.js';
import * as maintenanceApi from './maintenance.js';
import { getMaintenanceState, publicMaintenanceState } from './maintenance.js';
import * as subscribersApi from './subscribers.js';
import * as releasesApi from './releases.js';
import { homeDashboardRoute } from './dashboard.js';
import { attachSocial, setAlertReaction, getAlertReactions, addAlertReply, updatePreferences } from './social.js';
import { MAINTENANCE_PAUSE_RETRY_SECONDS } from '../shared/maintenance-policy.js';

const errorMessages = {
  internal: 'Something went wrong on our side. Please try again.',
  auth: 'Please sign in to continue.',
};

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

function httpError(status, message) {
  return new HttpError(status, message);
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

async function readJson(request, max = 512 * 1024) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > max) throw httpError(413, 'The request is too large.');
  const text = await request.text();
  if (text.length > max) throw httpError(413, 'The request is too large.');
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw httpError(400, 'The request body is not valid JSON.');
  }
}

async function readLimitedBody(request, limit) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > limit) {
    const error = new Error('Payload too large');
    error.code = 'TOO_LARGE';
    throw error;
  }
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        try { await reader.cancel(); } catch { /* ignore */ }
        const error = new Error('Payload too large');
        error.code = 'TOO_LARGE';
        throw error;
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error?.code === 'TOO_LARGE') throw error;
    const failure = new Error('Could not read the request body.');
    failure.code = 'READ';
    throw failure;
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}

function cleanChannelName(value) {
  return cleanName(String(value ?? '').replace(/^#+/, ''), 80);
}

function mapChannel(channel, access) {
  const isOwner = access.teamRole === 'Owner';
  return {
    id: channel.id,
    teamId: channel.team_id,
    name: channel.name,
    description: channel.description,
    visibility: channel.visibility,
    createdBy: channel.created_by,
    createdAt: channel.created_at,
    muted: !!channel.muted,
    hidden: !!channel.hidden,
    isManager: isOwner || channel.created_by === access.userId,
    isOwner,
    canCreate: isOwner,
    postPermission: channel.post_permission || 'everyone',
    archived: !!channel.archived,
    notificationLevel: channel.notification_level || (channel.muted ? 'mute' : 'all'),
    memberCount: channel.member_count ?? undefined,
  };
}

function userOut(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    createdAt: user.createdAt,
    role: user.role === 'admin' ? 'admin' : 'user',
    twoFactorEnabled: Boolean(user.twoFactorEnabled ?? user.totp_enabled),
    preferences: {
      notifications: user.notificationsEnabled === undefined ? true : Boolean(Number(user.notificationsEnabled)),
      theme: user.themePreference || 'system',
      onboarded: user.onboarded === undefined ? true : Boolean(Number(user.onboarded)),
    },
  };
}

// ---------------------------------------------------------------------------
// Webhook endpoint — no login, no CSRF header, raw body with a strict 256 KB limit.
// ---------------------------------------------------------------------------

async function handleWebhook({ request, env, params }) {
  const ip = requestIp(request) || 'unknown';
  const maintenance = await getMaintenanceState(env, request);
  if (maintenance.enabled && maintenance.webhookMode === 'pause') {
    return json({ error: 'FlowTeams is in maintenance mode and webhook delivery is paused. Retry later.', maintenance: true }, 503, {
      'Retry-After': String(MAINTENANCE_PAUSE_RETRY_SECONDS), 'Cache-Control': 'no-store',
    });
  }
  if (await isPaused(env)) {
    return json({ error: 'Alert delivery is temporarily paused because the daily database write budget is full. Retry after the UTC reset.' }, 503, {
      'Retry-After': String(retryAfterSeconds()), 'Cache-Control': 'no-store',
    });
  }
  if (await webhookIpLocked(env, ip)) {
    return json({ error: 'Too many failed attempts. Please try again later.' }, 429, { 'Retry-After': '900', 'Cache-Control': 'no-store' });
  }

  const workflow = await one(env, 'SELECT * FROM workflows WHERE id = ?', String(params.workflowId || ''));
  // Same generic error for an unknown workflow and a wrong signature; secrets are compared by hash.
  const secretOk = workflow ? await verifyWebhookSecret(workflow, params.secret || '') : false;
  const headerOk = workflow ? await verifyWebhookHeader(workflow, request.headers.get(WEBHOOK_HEADER) || '') : false;
  if (!workflow || !secretOk || !headerOk) {
    await noteWebhookAbuse(env, ip);
    return json({ error: 'Invalid webhook URL or signature.' }, 401, { 'Cache-Control': 'no-store' });
  }
  const allowList = parseIpList(workflow.ip_allowlist);
  if (allowList.length && !ipInAllowList(ip, allowList)) {
    await noteWebhookAbuse(env, ip);
    await recordRun(env, workflow.id, {
      source: 'webhook', method: 'POST', statusCode: 403, payload: '[blocked by IP allow-list]',
      error: 'This sender address is not on the workflow IP allow-list.',
    });
    return json({ error: 'Invalid webhook URL or signature.' }, 403, { 'Cache-Control': 'no-store' });
  }

  const ipRate = await checkWebhookIpRate(env, ip);
  if (!ipRate.allowed) {
    await recordRun(env, workflow.id, {
      source: 'webhook', method: 'POST', statusCode: 429, payload: '[rate limited]',
      error: 'IP rate limit exceeded. Try again later.',
    });
    return json({ error: 'Too many alerts from this address. Please retry shortly.' }, 429, { 'Retry-After': '60' });
  }

  const contentType = String(request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    await recordRun(env, workflow.id, {
      source: 'webhook', method: 'POST', statusCode: 415, payload: '',
      error: 'Unsupported Content-Type. Use application/json.',
    });
    return json({ error: 'Send a JSON body with Content-Type: application/json.' }, 415);
  }

  const rate = await checkWebhookRate(env, workflow.id);
  const rateHeaders = {
    'X-RateLimit-Limit': String(rate.limit),
    'X-RateLimit-Remaining': String(rate.remaining),
  };
  if (!rate.allowed) {
    await recordRun(env, workflow.id, {
      source: 'webhook', method: 'POST', statusCode: 429, payload: '[rate limited]',
      error: 'Rate limit exceeded. Try again later.',
    });
    return json({ error: 'Too many alerts for this workflow. Please retry shortly.' }, 429, {
      ...rateHeaders, 'Retry-After': String(rate.retryAfter),
    });
  }

  let raw;
  let timer;
  try {
    raw = await Promise.race([
      readLimitedBody(request, MAX_WEBHOOK_BYTES),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('Request timed out'), { code: 'TIMEOUT' })), 10000);
      }),
    ]);
  } catch (error) {
    if (error?.code === 'TOO_LARGE') {
      await noteWebhookAbuse(env, ip);
      await recordRun(env, workflow.id, {
        source: 'webhook', method: 'POST', statusCode: 413, payload: '[payload too large]',
        error: 'Payload is larger than 256 KB.',
      });
      return json({ error: 'The payload is larger than 256 KB.' }, 413, rateHeaders);
    }
    if (error?.code === 'TIMEOUT') {
      return json({ error: 'The request timed out. Please try again.' }, 408, rateHeaders);
    }
    await recordRun(env, workflow.id, {
      source: 'webhook', method: 'POST', statusCode: 400, payload: '', error: 'Could not read the request body.',
    });
    return json({ error: 'Could not read the request body.' }, 400, rateHeaders);
  } finally {
    if (timer) clearTimeout(timer);
  }

  const signatureHeader = String(request.headers.get(SIGNATURE_HEADER) || '').trim().toLowerCase();
  if (workflow.signing_secret && (workflow.require_signature || signatureHeader)) {
    const signingSecret = await decryptSecret(env, workflow.signing_secret);
    let expected = '';
    if (signingSecret) {
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(signingSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
      expected = `sha256=${[...mac].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    }
    if (!expected || !safeEqual(signatureHeader, expected)) {
      await noteWebhookAbuse(env, ip);
      await recordRun(env, workflow.id, {
        source: 'webhook', method: 'POST', statusCode: 401, payload: '[signature rejected]',
        error: 'Missing or invalid signature header.',
      });
      return json({ error: 'Invalid webhook URL or signature.' }, 401, rateHeaders);
    }
  }

  let result;
  try {
    result = await runWebhook(env, workflow, { raw, source: 'webhook', method: 'POST' });
  } catch (error) {
    if (/quota|rows? written|daily|limit|exhaust/i.test(String(error?.message || ''))) {
      return json({ error: 'Alert delivery is temporarily paused because the daily database write budget is full. Retry after the UTC reset.' }, 503, {
        'Retry-After': String(retryAfterSeconds()), 'Cache-Control': 'no-store',
      });
    }
    throw error;
  }
  if (result.ok) {
    return json({
      ok: true, message: result.message, alertId: result.alert.id, runId: result.runId,
      incidentNumber: result.incidentNumber, status: result.status, alert: result.alert,
    }, 202, { ...rateHeaders, 'Cache-Control': 'no-store' });
  }
  if (result.code === 400) await noteWebhookAbuse(env, ip);
  return json({ error: result.error, runId: result.runId }, result.code, rateHeaders);
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

async function guardAuthRate(env, request, action) {
  const rate = await checkAuthRate(env, requestIp(request), action);
  if (!rate.allowed) throw httpError(429, 'Too many sign-in attempts. Please wait a few minutes and try again.');
}

async function signup({ request, env }) {
  await guardAuthRate(env, request, 'signup');
  const body = await readJson(request);
  const name = cleanName(body?.name, 80);
  const email = normalizeEmail(body?.email);
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!name) throw httpError(400, 'Enter your name.');
  if (!isValidEmail(email)) throw httpError(400, 'Enter a valid email address, like name@company.com.');
  const passwordProblem = await passwordPolicyError(password, { email, name });
  if (passwordProblem) throw httpError(400, passwordProblem);

  const existing = await one(env, 'SELECT id FROM users WHERE email = ?', email);
  if (existing) throw httpError(409, 'We could not create an account with those details. Try signing in instead.');

  const id = newId('usr_');
  const now = Date.now();
  const passwordHash = await hashPassword(password);
  try {
    await run(env, 'INSERT INTO users (id, email, name, password_hash, created_at, onboarded) VALUES (?, ?, ?, ?, ?, 0)', id, email, name, passwordHash, now);
  } catch (error) {
    if (/UNIQUE|constraint/i.test(String(error?.message || ''))) {
      throw httpError(409, 'We could not create an account with those details. Try signing in instead.');
    }
    throw error;
  }
  // Sign-up always creates a normal user session, never an admin.
  const cookie = await createSession(env, request, id, 'user');
  await audit(env, null, { id, name }, 'auth.signup', 'user', id, 'Account created', requestIp(request));
  // Post the new-account alert to #new-accounts. A missing/disabled workflow must not block sign-up.
  try {
    await notifyNewAccount(env, { id, name, email, createdAt: now });
  } catch (error) {
    console.warn('[flowteams] new-account alert failed:', error?.message || 'error');
  }
  return json({ user: userOut({ id, email, name, createdAt: now, role: 'user', onboarded: 0 }) }, 201, { 'Set-Cookie': cookie, 'Cache-Control': 'no-store' });
}

async function login({ request, env }) {
  await guardAuthRate(env, request, 'login');
  const body = await readJson(request);
  const email = normalizeEmail(body?.email);
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!email || !password) throw httpError(400, 'Enter your email and password.');
  const ip = requestIp(request) || 'unknown';
  const failures = await checkLoginFailures(env, ip, email);
  if (failures >= 5) {
    if (failures === 5) await audit(env, null, null, 'auth.lockout', 'user', '', 'Sign-in locked after repeated failures', ip);
    throw httpError(429, 'Too many sign-in attempts. Please wait a few minutes and try again.');
  }
  const user = await one(env, 'SELECT * FROM users WHERE email = ?', email);
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    await noteLoginFailure(env, ip, email);
    throw httpError(401, 'Email or password is incorrect.');
  }
  if (user.disabled) throw httpError(403, 'This account has been disabled.');
  if (user.totp_enabled) {
    const code = typeof body?.totp === 'string' ? body.totp.trim() : (typeof body?.code === 'string' ? body.code.trim() : '');
    if (!code) {
      return json({ error: 'Enter the 6-digit code from your authenticator app.', twoFactorRequired: true }, 401, { 'Cache-Control': 'no-store' });
    }
    const second = await account.consumeSecondFactor(env, user, code);
    if (!second.ok) {
      await noteLoginFailure(env, ip, email);
      return json({ error: 'The authenticator or recovery code is incorrect.', twoFactorRequired: true }, 401, { 'Cache-Control': 'no-store' });
    }
  }
  await clearLoginFailures(env, ip, email);
  const cookie = await createSession(env, request, user.id, user.role === 'admin' ? 'admin' : 'user');
  await audit(env, null, user, 'auth.signin', 'user', user.id, user.role === 'admin' ? 'Signed in as admin' : 'Signed in', ip);
  try { await account.trackDevice(env, request, user); } catch { /* notice never blocks sign-in */ }
  return json({ user: userOut(user), requiresTwoFactorSetup: user.role === 'admin' && !user.totp_enabled }, 200, { 'Set-Cookie': cookie, 'Cache-Control': 'no-store' });
}

async function forgotPassword({ request, env }) {
  const started = Date.now();
  const body = await readJson(request);
  const email = normalizeEmail(body?.email);
  const ip = requestIp(request) || 'unknown';
  const honeypot = typeof body?.[RESET_HONEYPOT_FIELD] === 'string' ? body[RESET_HONEYPOT_FIELD].trim() : '';
  const wait = async () => {
    const remaining = 450 - (Date.now() - started);
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
  };
  if (honeypot) { await wait(); return json({ message: FORGOT_MESSAGE }, 200, { 'Cache-Control': 'no-store' }); }
  const ipRate = await checkResetRate(env, 'ip', ip);
  if (!ipRate.allowed) {
    await wait();
    return json({ error: 'Too many reset requests. Try again later.' }, 429, { 'Retry-After': String(ipRate.retryAfter), 'Cache-Control': 'no-store' });
  }
  if (isValidEmail(email)) {
    const emailRate = await checkResetRate(env, 'email', email);
    if (!emailRate.allowed) {
      await wait();
      return json({ error: 'Too many reset requests. Try again later.' }, 429, { 'Retry-After': String(emailRate.retryAfter), 'Cache-Control': 'no-store' });
    }
    const user = await one(env, 'SELECT id, email, name, disabled FROM users WHERE email = ?', email);
    if (user && !user.disabled) {
      if (emailConfigured(env)) {
        const origin = resetOrigin(env, new URL(request.url).origin);
        const link = await resetLinkFor(env, user.id, ip, new URL(request.url).origin);
        await sendResetEmail(env, { to: user.email, url: link.url, expiresMinutes: link.expiresMinutes, origin });
        await audit(env, null, { id: user.id, name: user.name }, 'auth.password_reset_requested', 'user', user.id, 'Password reset requested', ip);
        await notifySecurityAlert(env, 'reset_requested', 'A password reset was requested for an account.');
      } else {
        // Do not replace an existing reset link or log a request that cannot be delivered.
        console.warn('[flowteams] password reset skipped: no email provider key is set');
      }
    }
  }
  await wait();
  return json({ message: FORGOT_MESSAGE }, 200, { 'Cache-Control': 'no-store' });
}

async function resetPassword({ request, env }) {
  const body = await readJson(request);
  const ip = requestIp(request) || 'unknown';
  const ipRate = await checkResetRate(env, 'reset-ip', ip);
  if (!ipRate.allowed) {
    return json({ error: 'Too many reset attempts. Try again later.' }, 429, { 'Retry-After': String(ipRate.retryAfter), 'Cache-Control': 'no-store' });
  }
  try {
    await applyPasswordReset(env, String(body?.token || ''), typeof body?.password === 'string' ? body.password : '', ip);
    return json({ ok: true, message: 'Password updated. Sign in with your new password.' }, 200, { 'Cache-Control': 'no-store' });
  } catch (error) {
    if (error?.expose) return json({ error: error.message }, error.status || 400, { 'Cache-Control': 'no-store' });
    return json({ error: 'This reset link is invalid or has expired. Request a new link.' }, 400, { 'Cache-Control': 'no-store' });
  }
}

async function logout({ request, env, user }) {
  await audit(env, null, user, 'auth.signout', 'user', user.id, 'Signed out', requestIp(request));
  const cookie = await destroySession(env, request);
  return json({ ok: true }, 200, { 'Set-Cookie': cookie });
}

async function me({ user }) {
  return json({ user: userOut(user) }, 200, { 'Cache-Control': 'no-store' });
}

// Deliver a feedback card to a FlowTeams webhook on this same host in-process. A Worker
// cannot reliably fetch its own hostname (HTTP 522), so call the webhook handler directly.
function sameOriginFeedbackDeliverer(request, env) {
  const requestHost = new URL(request.url).host;
  return async (target, card) => {
    let url;
    try { url = new URL(target); } catch { return null; }
    if (url.host !== requestHost) return null;
    const match = url.pathname.match(/^\/api\/hooks\/([^/]+)\/([^/]+)$/);
    if (!match) return null;
    const hookRequest = new Request(url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': 'internal-feedback-relay' },
      body: JSON.stringify(card),
    });
    try {
      const response = await handleWebhook({
        request: hookRequest,
        env,
        params: { workflowId: decodeURIComponent(match[1]), secret: decodeURIComponent(match[2]) },
      });
      if (response.status >= 200 && response.status < 300) return { ok: true };
      return { ok: false, error: `Feedback webhook returned HTTP ${response.status}.` };
    } catch {
      return { ok: false, error: 'Feedback webhook could not be reached.' };
    }
  };
}

// Public feedback relay: validate, rate-limit, store, forward to FEEDBACK_WEBHOOK_URL.
async function submitFeedback({ request, env, url }) {
  const body = await readJson(request, 8192);
  const result = url?.searchParams?.get('stage') === 'check'
    ? checkFeedback({ body })
    : await relayFeedback(env, {
      body, ip: requestIp(request), deliverSameOrigin: sameOriginFeedbackDeliverer(request, env),
    });
  const headers = { 'Cache-Control': 'no-store' };
  if (result.status === 429 && result.retryAfter) headers['Retry-After'] = String(result.retryAfter);
  return json(result.body, result.status, headers);
}

async function bootstrapFor(env, user) {
  const teams = await many(env, `
    SELECT t.id, t.name, t.description, t.privacy, t.avatar_color AS avatarColor, t.created_by AS createdBy, t.created_at AS createdAt, tm.role,
      (SELECT COUNT(*) FROM team_members x WHERE x.team_id = t.id) AS memberCount
    FROM teams t JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = ?
    ORDER BY t.created_at ASC
  `, user.id);
  const channels = await visibleChannelsForUser(env, user.id);
  const teamMap = new Map();
  for (const team of teams) {
    teamMap.set(team.id, {
      id: team.id, name: team.name, description: team.description || '', privacy: team.privacy || 'private',
      avatarColor: team.avatarColor || '', createdBy: team.createdBy, role: team.role, createdAt: team.createdAt,
      memberCount: team.memberCount, channels: [],
    });
  }
  for (const channel of channels) {
    const team = teamMap.get(channel.team_id);
    if (!team) continue;
    team.channels.push({
      id: channel.id, teamId: channel.team_id, name: channel.name, description: channel.description,
      visibility: channel.visibility, postPermission: channel.post_permission || 'everyone', archived: !!channel.archived,
      createdBy: channel.created_by, createdAt: channel.created_at,
      muted: !!channel.muted, hidden: !!channel.hidden, notificationLevel: channel.notification_level || (channel.muted ? 'mute' : 'all'),
      isManager: team.role === 'Owner' || channel.created_by === user.id,
      isOwner: team.role === 'Owner',
      canCreate: team.role === 'Owner',
      memberCount: channel.member_count ?? undefined,
    });
  }
  return { user: userOut(user), teams: [...teamMap.values()] };
}

async function getBootstrap({ request, env, user }) {
  const data = await bootstrapFor(env, user);
  if (user?.role === 'admin') {
    data.maintenance = publicMaintenanceState(await getMaintenanceState(env, request));
  }
  return json(data, 200, { 'Cache-Control': 'no-store' });
}

async function maintenanceStatusRoute({ request, env }) {
  const state = await getMaintenanceState(env, request);
  return json(publicMaintenanceState(state), 200, { 'Cache-Control': 'no-store' });
}

async function patchMe({ request, env, user }) {
  const body = await readJson(request);
  const name = cleanName(body?.name, 80);
  if (!name) throw httpError(400, 'Enter your name.');
  if (name !== user.name) await run(env, 'UPDATE users SET name = ? WHERE id = ?', name, user.id);
  return json({ user: { ...userOut(user), name } });
}

async function changePassword({ request, env, user }) {
  await guardAuthRate(env, request, 'password');
  const body = await readJson(request);
  const current = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
  const next = typeof body?.newPassword === 'string' ? body.newPassword : '';
  if (!current || !next) throw httpError(400, 'Enter your current password and a new password.');
  const problem = await passwordPolicyError(next, { email: user.email, name: user.name });
  if (problem) throw httpError(400, problem);
  const row = await one(env, 'SELECT password_hash FROM users WHERE id = ?', user.id);
  if (!row || !(await verifyPassword(current, row.password_hash))) throw httpError(400, 'Your current password is incorrect.');
  if (await verifyPassword(next, row.password_hash)) throw httpError(400, 'Choose a password you have not used for this account before.');
  const passwordHash = await hashPassword(next);
  await run(env, 'UPDATE users SET password_hash = ? WHERE id = ?', passwordHash, user.id);
  await run(env, 'DELETE FROM sessions WHERE user_id = ?', user.id);
  const cookie = await createSession(env, request, user.id, user.role === 'admin' ? 'admin' : 'user');
  try {
    await account.notifySecurityEvent(env, user, 'password_changed', 'Password changed', 'Your password was changed. All other sessions were signed out.', request);
  } catch { /* never block the change */ }
  return json({ ok: true, message: 'Password changed. Other sessions were signed out.' }, 200, { 'Set-Cookie': cookie });
}

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

async function findInvite(env, token) {
  return one(env, `
    SELECT i.*, t.name AS team_name,
      (SELECT COUNT(*) FROM team_members tm WHERE tm.team_id = t.id) AS member_count
    FROM team_invites i JOIN teams t ON t.id = i.team_id
    WHERE i.token = ?
  `, String(token || ''));
}

function inviteIsValid(invite) {
  return !!invite && !invite.revoked_at && invite.expires_at > Date.now();
}

async function getInvite({ env, params }) {
  const invite = await findInvite(env, params.token);
  if (!inviteIsValid(invite)) throw httpError(404, 'This invite link is invalid or has expired. Ask a team Owner for a new link.');
  return json({ teamName: invite.team_name, memberCount: invite.member_count, expiresAt: invite.expires_at });
}

async function acceptInvite({ request, env, params, user }) {
  const invite = await findInvite(env, params.token);
  if (!inviteIsValid(invite)) throw httpError(404, 'This invite link is invalid or has expired. Ask a team Owner for a new link.');
  const existing = await teamMembership(env, invite.team_id, user.id);
  if (existing) return json({ ok: true, teamId: invite.team_id, teamName: invite.team_name, alreadyMember: true });
  await run(env, 'INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)', invite.team_id, user.id, 'Member', Date.now());
  await audit(env, invite.team_id, user, 'member.joined', 'user', user.id, `${user.name} joined by invite`, requestIp(request));
  await broadcastTeam(env, invite.team_id, { type: 'team.changed', teamId: invite.team_id, reason: 'member_joined' });
  return json({ ok: true, teamId: invite.team_id, teamName: invite.team_name, alreadyMember: false });
}

// ---------------------------------------------------------------------------
// Teams and members
// ---------------------------------------------------------------------------

async function requireTeamMember(env, user, teamId) {
  const member = await teamMembership(env, teamId, user.id);
  if (!member) throw httpError(404, 'Team not found, or you are not a member.');
  return member;
}

async function requireTeamOwner(env, user, teamId) {
  const member = await teamMembership(env, teamId, user.id);
  if (!member) throw httpError(404, 'Team not found, or you are not a member.');
  if (member.role !== 'Owner') throw httpError(403, 'Only team Owners can do that.');
  return member;
}

async function teamNameTaken(env, userId, name, exceptId = '') {
  return !!(await one(env, `SELECT 1 AS ok FROM teams t JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = ? WHERE lower(t.name) = lower(?) AND t.id != ?`, userId, name, exceptId));
}

function cleanTeamFields(body, fallback = {}) {
  const description = body?.description !== undefined ? cleanText(body.description, 300) : (fallback.description || '');
  const privacy = body?.privacy !== undefined ? (body.privacy === 'public' ? 'public' : 'private') : (fallback.privacy || 'private');
  const rawColor = body?.avatarColor !== undefined ? String(body.avatarColor || '') : (fallback.avatar_color || '');
  const avatarColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor.toLowerCase() : '';
  return { description, privacy, avatarColor };
}

async function createTeam({ request, env, user }) {
  const body = await readJson(request);
  const name = cleanName(body?.name, 80);
  if (!name) throw httpError(400, 'Enter a team name.');
  if (await teamNameTaken(env, user.id, name)) throw httpError(409, 'You already have a team with this name.');
  const fields = cleanTeamFields(body);
  const id = newId('team_');
  const now = Date.now();
  const channelNameInput = body?.channelName === undefined ? '' : cleanChannelName(body.channelName || 'General') || 'General';
  await run(env, 'INSERT INTO teams (id, name, description, privacy, avatar_color, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, name, fields.description, fields.privacy, fields.avatarColor, user.id, now);
  await run(env, 'INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)', id, user.id, 'Owner', now);
  let firstChannel = null;
  if (channelNameInput) {
    const cid = newId('chn_');
    await run(env, 'INSERT INTO channels (id, team_id, name, description, visibility, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', cid, id, channelNameInput, '', 'public', user.id, now, now);
    await run(env, 'INSERT OR IGNORE INTO channel_members (channel_id, user_id, added_at) VALUES (?, ?, ?)', cid, user.id, now);
    firstChannel = { id: cid, teamId: id, name: channelNameInput, visibility: 'public' };
  }
  let addedMembers = 0;
  const memberSpecs = Array.isArray(body?.members) ? body.members.slice(0, 50) : [];
  for (const spec of memberSpecs) {
    const memberEmail = normalizeEmail(spec?.email);
    if (!memberEmail || !isValidEmail(memberEmail)) continue;
    const target = await one(env, 'SELECT id, name FROM users WHERE email = ?', memberEmail);
    if (!target || target.id === user.id) continue;
    const role = spec?.role === 'Owner' ? 'Owner' : 'Member';
    const inserted = await run(env, 'INSERT OR IGNORE INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)', id, target.id, role, now);
    if (Number(inserted?.meta?.changes) > 0) addedMembers += 1;
  }
  let inviteToken = null;
  if (body?.inviteEmails?.length || body?.generateInvite) {
    inviteToken = newToken(24);
    await run(env, 'UPDATE team_invites SET revoked_at = ? WHERE team_id = ? AND revoked_at IS NULL', now, id);
    await run(env, 'INSERT INTO team_invites (id, team_id, token, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', newId('inv_'), id, inviteToken, user.id, now, now + 7 * 24 * 60 * 60 * 1000);
  }
  await audit(env, id, user, 'team.created', 'team', id, `Created ${fields.privacy} team "${name}"${firstChannel ? ` with #${firstChannel.name}` : ''}`, requestIp(request));
  return json({ team: { id, name, description: fields.description, privacy: fields.privacy, avatarColor: fields.avatarColor, role: 'Owner', createdAt: now, memberCount: 1 + addedMembers, channels: firstChannel ? [firstChannel] : [] }, inviteUrl: inviteToken ? `${publicBase(env, request)}/join/${inviteToken}` : null }, 201);
}

async function renameTeam({ request, env, params, user }) {
  await requireTeamOwner(env, user, params.id);
  const current = await one(env, 'SELECT * FROM teams WHERE id = ?', params.id);
  if (!current) throw httpError(404, 'Team not found, or you are not a member.');
  const body = await readJson(request);
  const name = body?.name !== undefined ? cleanName(body.name, 80) : current.name;
  if (!name) throw httpError(400, 'Enter a team name.');
  if (await teamNameTaken(env, user.id, name, params.id)) throw httpError(409, 'You already have a team with this name.');
  const fields = cleanTeamFields(body, current);
  await run(env, 'UPDATE teams SET name = ?, description = ?, privacy = ?, avatar_color = ? WHERE id = ?', name, fields.description, fields.privacy, fields.avatarColor, params.id);
  await audit(env, params.id, user, 'team.updated', 'team', params.id, `Updated team "${name}"`, requestIp(request));
  await broadcastTeam(env, params.id, { type: 'team.changed', teamId: params.id, reason: 'updated' });
  return json({ ok: true, name, team: { id: params.id, name, description: fields.description, privacy: fields.privacy, avatarColor: fields.avatarColor } });
}

async function deleteTeam({ request, env, params, user }) {
  await requireTeamOwner(env, user, params.id);
  const team = await one(env, 'SELECT * FROM teams WHERE id = ?', params.id);
  if (!team) throw httpError(404, 'Team not found, or you are not a member.');
  const body = await readJson(request);
  if (cleanName(body?.confirmName, 80) !== team.name) throw httpError(400, 'Type the team name exactly to delete it.');
  await broadcastTeam(env, params.id, { type: 'team.changed', teamId: params.id, reason: 'deleted' });
  await run(env, 'DELETE FROM teams WHERE id = ?', params.id);
  await audit(env, null, user, 'team.deleted', 'team', params.id, `Deleted team "${team.name}"`, requestIp(request));
  return json({ ok: true });
}

async function addTeamMember({ request, env, params, user }) {
  await requireTeamOwner(env, user, params.id);
  const body = await readJson(request);
  const email = normalizeEmail(body?.email);
  if (!isValidEmail(email)) throw httpError(400, 'Enter a valid email address.');
  const target = await one(env, 'SELECT id, name, email FROM users WHERE email = ?', email);
  if (!target) throw httpError(404, 'No account uses that email. Create an invite link instead.');
  if (await teamMembership(env, params.id, target.id)) throw httpError(409, 'That person is already in this team.');
  const role = body?.role === 'Owner' ? 'Owner' : 'Member';
  await run(env, 'INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)', params.id, target.id, role, Date.now());
  await audit(env, params.id, user, 'member.added', 'user', target.id, `Added ${target.name} as ${role}`, requestIp(request));
  await broadcastTeam(env, params.id, { type: 'team.changed', teamId: params.id, reason: 'member_added' });
  return json({ ok: true, user: { id: target.id, name: target.name, email: target.email, role } }, 201);
}

async function getTeamSettings({ request, env, params, user }) {
  const membership = await requireTeamMember(env, user, params.id);
  const team = await one(env, 'SELECT id, name, description, privacy, avatar_color AS avatarColor, created_by AS createdBy, created_at AS createdAt FROM teams WHERE id = ?', params.id);
  const members = await many(env, `
    SELECT u.id, u.name, u.email, tm.role, tm.joined_at AS joinedAt
    FROM team_members tm JOIN users u ON u.id = tm.user_id
    WHERE tm.team_id = ? ORDER BY CASE tm.role WHEN 'Owner' THEN 0 ELSE 1 END, u.name COLLATE NOCASE ASC
  `, params.id);
  let invite = null;
  if (membership.role === 'Owner') {
    const row = await one(env, 'SELECT token, expires_at AS expiresAt FROM team_invites WHERE team_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1', params.id, Date.now());
    if (row) invite = { url: `${publicBase(env, request)}/join/${row.token}`, expiresAt: row.expiresAt };
  }
  return json({
    team: { ...team, role: membership.role },
    members,
    invite,
    canManage: membership.role === 'Owner',
  });
}

async function createInvite({ request, env, params, user }) {
  await requireTeamOwner(env, user, params.id);
  const token = newToken(24);
  const now = Date.now();
  const expiresAt = now + 7 * 24 * 60 * 60 * 1000;
  await run(env, 'UPDATE team_invites SET revoked_at = ? WHERE team_id = ? AND revoked_at IS NULL', now, params.id);
  await run(env, 'INSERT INTO team_invites (id, team_id, token, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', newId('inv_'), params.id, token, user.id, now, expiresAt);
  await audit(env, params.id, user, 'invite.created', 'team', params.id, 'Created a new invite link', requestIp(request));
  return json({ url: `${publicBase(env, request)}/join/${token}`, token, expiresAt }, 201);
}

async function changeMemberRole({ request, env, params, user }) {
  await requireTeamOwner(env, user, params.id);
  const body = await readJson(request);
  const role = body?.role;
  if (!['Owner', 'Member'].includes(role)) throw httpError(400, 'Choose the Owner or Member role.');
  const target = await teamMembership(env, params.id, params.userId);
  if (!target) throw httpError(404, 'That member is not in this team.');
  if (target.role === 'Owner' && role === 'Member') {
    const owners = await one(env, "SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = 'Owner'", params.id);
    if ((owners?.n || 0) <= 1) throw httpError(400, 'A team must keep at least one Owner. Make another member an Owner first.');
  }
  await run(env, 'UPDATE team_members SET role = ? WHERE team_id = ? AND user_id = ?', role, params.id, params.userId);
  const targetUser = await one(env, 'SELECT name FROM users WHERE id = ?', params.userId);
  await audit(env, params.id, user, 'member.role_changed', 'user', params.userId, `${targetUser?.name || 'Member'} is now ${role}`, requestIp(request));
  await broadcastTeam(env, params.id, { type: 'team.changed', teamId: params.id, reason: 'role_changed' });
  return json({ ok: true, role });
}

async function removeTeamMember(env, teamId, userId) {
  const channelIds = (await many(env, 'SELECT id FROM channels WHERE team_id = ?', teamId)).map((r) => r.id);
  for (const channelId of channelIds) {
    await run(env, 'DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?', channelId, userId);
    await run(env, 'DELETE FROM channel_prefs WHERE channel_id = ? AND user_id = ?', channelId, userId);
  }
  await run(env, 'DELETE FROM team_members WHERE team_id = ? AND user_id = ?', teamId, userId);
}

async function deleteTeamMember({ request, env, params, user }) {
  await requireTeamOwner(env, user, params.id);
  const target = await teamMembership(env, params.id, params.userId);
  if (!target) throw httpError(404, 'That member is not in this team.');
  if (target.role === 'Owner') {
    const owners = await one(env, "SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = 'Owner'", params.id);
    if ((owners?.n || 0) <= 1) throw httpError(400, 'A team must keep at least one Owner. Make another member an Owner first.');
  }
  const targetUser = await one(env, 'SELECT name FROM users WHERE id = ?', params.userId);
  await removeTeamMember(env, params.id, params.userId);
  await audit(env, params.id, user, 'member.removed', 'user', params.userId, `Removed ${targetUser?.name || 'a member'} from the team`, requestIp(request));
  await broadcastTeam(env, params.id, { type: 'team.changed', teamId: params.id, reason: 'member_removed' });
  return json({ ok: true });
}

async function leaveTeam({ request, env, params, user }) {
  const member = await requireTeamMember(env, user, params.id);
  if (member.role === 'Owner') {
    const owners = await one(env, "SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = 'Owner'", params.id);
    if ((owners?.n || 0) <= 1) throw httpError(400, 'You are the last Owner. Make another member an Owner before you leave.');
  }
  await removeTeamMember(env, params.id, user.id);
  await audit(env, params.id, user, 'member.left', 'user', user.id, `${user.name} left the team`, requestIp(request));
  await broadcastTeam(env, params.id, { type: 'team.changed', teamId: params.id, reason: 'member_left' });
  return json({ ok: true });
}

async function getAudits({ env, params, user, url }) {
  await requireTeamOwner(env, user, params.id);
  const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '', 10) || 50));
  const before = Number.parseInt(url.searchParams.get('before') || '', 10);
  const select = 'SELECT id, actor_user_id AS actorUserId, actor_name AS actorName, action, target_type AS targetType, target_id AS targetId, detail, created_at AS createdAt FROM audits WHERE team_id = ?';
  const rows = Number.isFinite(before) && before > 0
    ? await many(env, `${select} AND id < ? ORDER BY id DESC LIMIT ?`, params.id, before, limit + 1)
    : await many(env, `${select} ORDER BY id DESC LIMIT ?`, params.id, limit + 1);
  return json({ audits: rows.slice(0, limit), hasMore: rows.length > limit });
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

async function channelNameTaken(env, teamId, name, exceptId = '') {
  return !!(await one(env, 'SELECT 1 AS ok FROM channels WHERE team_id = ? AND lower(name) = lower(?) AND id != ?', teamId, name, exceptId));
}

async function createChannel({ request, env, user }) {
  const body = await readJson(request);
  const teamId = String(body?.teamId || '');
  const membership = await teamMembership(env, teamId, user.id);
  if (!membership) throw httpError(404, 'Team not found, or you are not a member.');
  if (membership.role !== 'Owner') throw httpError(403, 'Only team Owners and admins can create channels.');
  const name = cleanChannelName(body?.name);
  const description = cleanText(body?.description, 300);
  const visibility = body?.visibility === 'private' ? 'private' : 'public';
  const postPermission = body?.postPermission === 'owners' ? 'owners' : 'everyone';
  if (!name) throw httpError(400, 'Enter a channel name.');
  if (name.length > 80) throw httpError(400, 'Channel names can have at most 80 characters.');
  if (await channelNameTaken(env, teamId, name)) throw httpError(409, 'A channel with this name already exists in the team.');
  const id = newId('chn_');
  const now = Date.now();
  await run(env, 'INSERT INTO channels (id, team_id, name, description, visibility, post_permission, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, teamId, name, description, visibility, postPermission, user.id, now, now);
  await run(env, 'INSERT OR IGNORE INTO channel_members (channel_id, user_id, added_at) VALUES (?, ?, ?)', id, user.id, now);
  let createdWorkflow = null;
  if (body?.createWorkflow) {
    const wfId = newId('wf_');
    const { secret, stored, hash } = await newWebhookSecret(env);
    const signing = await newWebhookSecret(env);
    await run(env, 'INSERT INTO workflows (id, team_id, channel_id, name, secret, secret_hash, signing_secret, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)', wfId, teamId, id, 'Send webhook alerts to a channel', stored, hash, signing.stored, user.id, now, now);
    createdWorkflow = { id: wfId, name: 'Send webhook alerts to a channel', url: `${publicBase(env, request)}/api/hooks/${wfId}/${encodeURIComponent(secret)}` };
  }
  await audit(env, teamId, user, 'channel.created', 'channel', id, `Created ${visibility} channel #${name}${createdWorkflow ? ' with webhook workflow' : ''}`, requestIp(request));
  const access = await channelAccess(env, user.id, id);
  const channel = await one(env, 'SELECT c.*, (SELECT COUNT(*) FROM channel_members cm WHERE cm.channel_id = c.id) AS member_count FROM channels c WHERE c.id = ?', id);
  await broadcastTeam(env, teamId, { type: 'channel.changed', teamId, channelId: id, action: 'created' });
  return json({ channel: mapChannel({ ...channel, muted: 0, hidden: 0, notification_level: 'all' }, { ...access, userId: user.id }), workflow: createdWorkflow }, 201);
}

async function updateChannel({ request, env, params, user }) {
  const access = await channelAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  if (!access.isOwner && access.channel.created_by !== user.id) throw httpError(403, 'Only team Owners and admins can rename this channel.');
  const channel = access.channel;
  const body = await readJson(request);
  const name = body?.name !== undefined ? cleanChannelName(body.name) : channel.name;
  const description = body?.description !== undefined ? cleanText(body.description, 300) : channel.description;
  const postPermission = body?.postPermission !== undefined ? (body.postPermission === 'owners' ? 'owners' : 'everyone') : (channel.post_permission || 'everyone');
  const archived = body?.archived !== undefined ? (body.archived ? 1 : 0) : Number(channel.archived || 0);
  if (!name) throw httpError(400, 'Enter a channel name.');
  if (name.length > 80) throw httpError(400, 'Channel names can have at most 80 characters.');
  if (await channelNameTaken(env, channel.team_id, name, channel.id)) throw httpError(409, 'A channel with this name already exists in the team.');
  await run(env, 'UPDATE channels SET name = ?, description = ?, post_permission = ?, archived = ?, updated_at = ? WHERE id = ?', name, description, postPermission, archived, Date.now(), channel.id);
  await audit(env, channel.team_id, user, 'channel.updated', 'channel', channel.id, `Updated channel #${name}`, requestIp(request));
  await broadcastTeam(env, channel.team_id, { type: 'channel.changed', teamId: channel.team_id, channelId: channel.id, action: 'updated' });
  return json({ ok: true, channel: { id: channel.id, name, description, postPermission, archived: !!archived } });
}

async function deleteChannel({ request, env, params, user }) {
  const access = await channelAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  if (!access.isOwner && access.channel.created_by !== user.id) throw httpError(403, 'Only team Owners and admins can delete this channel.');
  const channel = access.channel;
  const countRow = await one(env, 'SELECT COUNT(*) AS n FROM workflows WHERE channel_id = ?', channel.id);
  const workflowCount = countRow?.n || 0;
  await audit(env, channel.team_id, user, 'channel.deleted', 'channel', channel.id, `Deleted channel #${channel.name} (${workflowCount} workflow${workflowCount === 1 ? '' : 's'} removed)`, requestIp(request));
  await run(env, 'DELETE FROM channels WHERE id = ?', channel.id);
  await broadcastTeam(env, channel.team_id, { type: 'channel.changed', teamId: channel.team_id, channelId: channel.id, action: 'deleted' });
  return json({ ok: true });
}

async function updateChannelPrefs({ request, env, params, user }) {
  const access = await channelAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  const body = await readJson(request);
  const current = (await one(env, 'SELECT muted, hidden, notification_level FROM channel_prefs WHERE channel_id = ? AND user_id = ?', params.id, user.id)) || { muted: 0, hidden: 0, notification_level: 'all' };
  const requestedLevel = ['all', 'mentions', 'mute'].includes(body?.notificationLevel) ? body.notificationLevel : null;
  const level = requestedLevel || (body?.muted !== undefined ? (body.muted ? 'mute' : 'all') : (current.notification_level || 'all'));
  const muted = level === 'mute' ? 1 : 0;
  const hidden = body?.hidden === undefined ? current.hidden : body.hidden ? 1 : 0;
  if (Number(current.muted) === Number(muted) && Number(current.hidden) === Number(hidden) && (current.notification_level || 'all') === level) {
    return json({ ok: true, muted: !!muted, hidden: !!hidden, notificationLevel: level });
  }
  await run(env, `
    INSERT INTO channel_prefs (user_id, channel_id, muted, hidden, notification_level, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, channel_id) DO UPDATE SET muted = excluded.muted, hidden = excluded.hidden, notification_level = excluded.notification_level, updated_at = excluded.updated_at
  `, user.id, params.id, muted, hidden, level, Date.now());
  return json({ ok: true, muted: !!muted, hidden: !!hidden, notificationLevel: level });
}

async function getChannelMembers({ env, params, user }) {
  const access = await channelAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  if (!access.isManager) throw httpError(403, 'Only the channel creator or a team Owner can manage members.');
  const members = await many(env, `
    SELECT u.id, u.name, u.email, tm.role AS teamRole,
      CASE WHEN cm.user_id IS NULL THEN 0 ELSE 1 END AS inChannel
    FROM team_members tm
    JOIN users u ON u.id = tm.user_id
    LEFT JOIN channel_members cm ON cm.channel_id = ? AND cm.user_id = tm.user_id
    WHERE tm.team_id = ?
    ORDER BY CASE tm.role WHEN 'Owner' THEN 0 ELSE 1 END, u.name COLLATE NOCASE ASC
  `, params.id, access.channel.team_id);
  return json({
    channel: { id: access.channel.id, name: access.channel.name, visibility: access.channel.visibility, teamId: access.channel.team_id, createdBy: access.channel.created_by },
    members,
  });
}

async function addChannelMember({ request, env, params, user }) {
  const access = await channelAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  if (!access.isManager) throw httpError(403, 'Only the channel creator or a team Owner can manage members.');
  if (access.channel.visibility !== 'private') throw httpError(400, 'Public channels already include everyone in the team.');
  const body = await readJson(request);
  const userId = String(body?.userId || '');
  if (!(await teamMembership(env, access.channel.team_id, userId))) throw httpError(404, 'That person is not a member of the team.');
  await run(env, 'INSERT OR IGNORE INTO channel_members (channel_id, user_id, added_at) VALUES (?, ?, ?)', params.id, userId, Date.now());
  const target = await one(env, 'SELECT name FROM users WHERE id = ?', userId);
  await audit(env, access.channel.team_id, user, 'channel.member_added', 'channel', params.id, `Added ${target?.name || 'a member'} to private channel #${access.channel.name}`, requestIp(request));
  await broadcastTeam(env, access.channel.team_id, { type: 'channel.changed', teamId: access.channel.team_id, channelId: params.id, action: 'members' });
  return json({ ok: true });
}

async function removeChannelMember({ request, env, params, user }) {
  const access = await channelAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  if (!access.isManager) throw httpError(403, 'Only the channel creator or a team Owner can manage members.');
  if (access.channel.visibility !== 'private') throw httpError(400, 'Public channels already include everyone in the team.');
  if (params.userId === access.channel.created_by) throw httpError(400, 'The channel creator cannot be removed.');
  if (params.userId === user.id) throw httpError(400, 'You cannot remove yourself from the channel.');
  const target = await one(env, 'SELECT name FROM users WHERE id = ?', params.userId);
  await run(env, 'DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?', params.id, params.userId);
  await audit(env, access.channel.team_id, user, 'channel.member_removed', 'channel', params.id, `Removed ${target?.name || 'a member'} from private channel #${access.channel.name}`, requestIp(request));
  await broadcastTeam(env, access.channel.team_id, { type: 'channel.changed', teamId: access.channel.team_id, channelId: params.id, action: 'members' });
  return json({ ok: true });
}

async function getChannelAlerts({ env, params, user, url }) {
  const access = await channelAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  const limit = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '', 10) || 25));
  const before = Number.parseInt(url.searchParams.get('before') || '', 10);
  const rows = Number.isFinite(before) && before > 0
    ? await many(env, 'SELECT * FROM alerts WHERE channel_id = ? AND id < ? ORDER BY id DESC LIMIT ?', params.id, before, limit + 1)
    : await many(env, 'SELECT * FROM alerts WHERE channel_id = ? ORDER BY id DESC LIMIT ?', params.id, limit + 1);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse().map(serializeAlertRow);
  await attachSocial(env, page, user.id);
  return json({ alerts: page, hasMore }, 200, { 'Cache-Control': 'no-store' });
}

async function testAlert({ request, env, params, user, url }) {
  const access = await channelAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can send test alerts. Webhook links are visible to Owners only.');
  const stage = String(url?.searchParams?.get('stage') || '');
  if (stage === 'request') return json({ ok: true, stage: 'request' }, 202);
  const workflow = await one(env, 'SELECT * FROM workflows WHERE channel_id = ? AND active = 1 ORDER BY created_at ASC LIMIT 1', params.id);
  if (!workflow) throw httpError(409, 'This channel has no active workflow. Create one or turn its workflow on first.');
  if (stage === 'workflow' || stage === 'check') {
    return json({ ok: true, stage: 'workflow', workflowId: workflow.id, workflowName: workflow.name });
  }
  const testPayload = buildTestPayload(workflow.name, access.channel.name);
  const result = await runWebhook(env, workflow, { raw: JSON.stringify(testPayload), source: 'test' });
  if (!result.ok) return json({ error: result.error }, result.code === 403 ? 409 : result.code);
  return json({ ok: true, alert: result.alert, runId: result.runId, message: 'Test alert sent.' }, 202);
}

async function getAlert({ env, params, user }) {
  const access = await alertAccess(env, user.id, Number.parseInt(params.id, 10) || 0);
  if (!access) throw httpError(404, 'Alert not found, or you do not have access.');
  const [alert] = await attachSocial(env, [serializeAlertRow(access.alert)], user.id);
  return json({ alert }, 200, { 'Cache-Control': 'no-store' });
}

async function submitAlert({ request, env, params, user }) {
  const access = await alertAccess(env, user.id, Number.parseInt(params.id, 10) || 0);
  if (!access) throw httpError(404, 'Alert not found, or you do not have access.');
  const body = await readJson(request);
  const actionId = cleanText(body?.actionId, 100) || 'submit';
  const data = body?.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : {};
  const dataJson = JSON.stringify(data);
  if (dataJson.length > 32 * 1024) throw httpError(413, 'The form response is too large.');
  const inserted = await run(env, 'INSERT INTO card_submissions (alert_id, user_id, action_id, data, created_at) VALUES (?, ?, ?, ?, ?)', access.alert.id, user.id, actionId, dataJson, Date.now());
  return json({ ok: true, submissionId: Number(inserted?.meta?.last_row_id || 0) }, 201);
}

// ---------------------------------------------------------------------------
// Workflows
// ---------------------------------------------------------------------------

async function workflowWithNames(env, workflowId) {
  return one(env, `
    SELECT w.*, t.name AS team_name, c.name AS channel_name, c.visibility AS channel_visibility
    FROM workflows w JOIN teams t ON t.id = w.team_id JOIN channels c ON c.id = w.channel_id
    WHERE w.id = ?
  `, workflowId);
}

async function listWorkflowsForUser(env, request, userId, { teamId = '', channelId = '', q = '' } = {}) {
  const conditions = [
    "(c.visibility = 'public' OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?))",
  ];
  const params = [userId];
  if (teamId) { conditions.push('w.team_id = ?'); params.push(teamId); }
  if (channelId) { conditions.push('w.channel_id = ?'); params.push(channelId); }
  if (q) {
    const like = `%${String(q).toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
    conditions.push("lower(w.name) LIKE ? ESCAPE '\\'");
    params.push(like);
  }
  const rows = await many(env, `
    SELECT w.*, t.name AS team_name, c.name AS channel_name, c.visibility AS channel_visibility, tm.role AS team_role
    FROM workflows w
    JOIN channels c ON c.id = w.channel_id
    JOIN teams t ON t.id = w.team_id
    JOIN team_members tm ON tm.team_id = w.team_id AND tm.user_id = ?
    WHERE ${conditions.join(' AND ')}
    ORDER BY w.created_at DESC
    LIMIT 100
  `, userId, ...params);
  return Promise.all(rows.map(async (row) => {
    const canManage = row.team_role === 'Owner';
    return serializeWorkflow(row, { includeUrl: { canManage, url: canManage ? await workflowUrl(env, request, row) : null } });
  }));
}

async function accessibleChannelsForSetup(env, user, teamId) {
  const membership = await teamMembership(env, teamId, user.id);
  if (!membership || membership.role !== 'Owner') return [];
  const rows = await many(env, `
    SELECT c.id, c.name, c.visibility FROM channels c
    WHERE c.team_id = ? AND (c.visibility = 'public' OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?))
    ORDER BY c.name COLLATE NOCASE ASC
  `, teamId, user.id);
  return rows.map((r) => ({ id: r.id, name: r.name, visibility: r.visibility }));
}

async function listWorkflows({ request, env, user, url }) {
  const channelId = String(url.searchParams.get('channelId') || '');
  if (channelId && !(await channelAccess(env, user.id, channelId))) throw httpError(404, 'Channel not found, or you do not have access.');
  const workflows = await listWorkflowsForUser(env, request, user.id, {
    teamId: String(url.searchParams.get('teamId') || ''),
    channelId,
    q: cleanText(url.searchParams.get('q') || '', 80),
  });
  return json({ workflows }, 200, { 'Cache-Control': 'no-store' });
}

async function workflowSetupOptions({ env, user }) {
  const teams = await many(env, `
    SELECT t.id, t.name FROM teams t JOIN team_members tm ON tm.team_id = t.id
    WHERE tm.user_id = ? AND tm.role = 'Owner' ORDER BY t.name COLLATE NOCASE ASC
  `, user.id);
  const channelsByTeam = {};
  for (const team of teams) channelsByTeam[team.id] = await accessibleChannelsForSetup(env, user, team.id);
  return json({ teams, channelsByTeam });
}

async function createWorkflow({ request, env, user }) {
  const body = await readJson(request);
  const teamId = String(body?.teamId || '');
  const channelId = String(body?.channelId || '');
  if (!teamId || !channelId) throw httpError(400, 'Choose a team and a channel for this workflow.');
  const membership = await teamMembership(env, teamId, user.id);
  if (!membership) throw httpError(404, 'Team not found, or you are not a member.');
  if (membership.role !== 'Owner') throw httpError(403, 'Only team Owners can set up workflows. Ask an Owner to create it.');
  const access = await channelAccess(env, user.id, channelId);
  if (!access || access.channel.team_id !== teamId) throw httpError(404, 'That channel is not available in the selected team.');
  const name = cleanName(body?.name, 80) || 'Send webhook alerts to a channel';
  const id = newId('wf_');
  const { secret, stored, hash } = await newWebhookSecret(env);
  const signing = await newWebhookSecret(env);
  const now = Date.now();
  await run(env, 'INSERT INTO workflows (id, team_id, channel_id, name, secret, secret_hash, signing_secret, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)', id, teamId, channelId, name, stored, hash, signing.stored, user.id, now, now);
  await audit(env, teamId, user, 'workflow.created', 'workflow', id, `Created workflow "${name}" for #${access.channel.name}`, requestIp(request));
  const workflow = await workflowWithNames(env, id);
  await broadcastTeam(env, teamId, { type: 'workflow.changed', teamId, channelId, workflowId: id, action: 'created' });
  return json({
    workflow: { ...serializeWorkflow(workflow, { includeUrl: { canManage: true, url: await workflowUrl(env, request, { id, secret }) } }), signingSecret: signing.secret, signingHeader: SIGNATURE_HEADER },
  }, 201);
}

async function getWorkflow({ request, env, params, user, url }) {
  const access = await workflowAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  const workflow = await workflowWithNames(env, params.id);
  const limit = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '', 10) || 20));
  const before = Number.parseInt(url.searchParams.get('before') || '', 10);
  const rows = Number.isFinite(before) && before > 0
    ? await many(env, 'SELECT * FROM runs WHERE workflow_id = ? AND id < ? ORDER BY id DESC LIMIT ?', params.id, before, limit + 1)
    : await many(env, 'SELECT * FROM runs WHERE workflow_id = ? ORDER BY id DESC LIMIT ?', params.id, limit + 1);
  const hasMore = rows.length > limit;
  const runs = rows.slice(0, limit).map(serializeRunRow);
  return json({
    workflow: serializeWorkflow(workflow, { includeUrl: { canManage: access.isOwner, url: access.isOwner ? await workflowUrl(env, request, access.workflow) : null } }),
    runs,
    runsHasMore: hasMore,
  }, 200, { 'Cache-Control': 'no-store' });
}

async function updateWorkflow({ request, env, params, user }) {
  const access = await workflowAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can edit workflows.');
  const current = access.workflow;
  const body = await readJson(request);
  const nextTeamId = String(body?.teamId || current.team_id);
  const nextChannelId = String(body?.channelId || current.channel_id);
  const nextName = body?.name !== undefined ? cleanName(body.name, 80) : current.name;
  if (!nextName) throw httpError(400, 'Enter a workflow name.');
  if (nextTeamId !== current.team_id && !(await isTeamOwner(env, nextTeamId, user.id))) {
    throw httpError(403, 'You can only move a workflow to a team where you are an Owner.');
  }
  const nextAccess = await channelAccess(env, user.id, nextChannelId);
  if (!nextAccess || nextAccess.channel.team_id !== nextTeamId) throw httpError(404, 'That channel is not available in the selected team.');
  if (nextTeamId === current.team_id && nextChannelId === current.channel_id && nextName === current.name) {
    const unchanged = await workflowWithNames(env, current.id);
    const unchangedOwner = await isTeamOwner(env, nextTeamId, user.id);
    return json({ workflow: serializeWorkflow(unchanged, { includeUrl: { canManage: unchangedOwner, url: unchangedOwner ? await workflowUrl(env, request, unchanged) : null } }) });
  }
  const now = Date.now();
  await run(env, 'UPDATE workflows SET team_id = ?, channel_id = ?, name = ?, updated_at = ? WHERE id = ?', nextTeamId, nextChannelId, nextName, now, current.id);
  await audit(env, nextTeamId, user, 'workflow.updated', 'workflow', current.id, `Updated workflow "${nextName}" for #${nextAccess.channel.name}`, requestIp(request));
  await broadcastTeams(env, [current.team_id, nextTeamId], { type: 'workflow.changed', teamId: nextTeamId, channelId: nextChannelId, workflowId: current.id, action: 'updated' });
  const workflow = await workflowWithNames(env, current.id);
  const isOwner = await isTeamOwner(env, nextTeamId, user.id);
  return json({
    workflow: serializeWorkflow(workflow, {
      includeUrl: { canManage: isOwner, url: isOwner ? await workflowUrl(env, request, workflow) : null },
    }),
  });
}

async function deleteWorkflow({ request, env, params, user }) {
  const access = await workflowAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can delete workflows.');
  const workflow = access.workflow;
  await run(env, 'DELETE FROM workflows WHERE id = ?', workflow.id);
  await audit(env, workflow.team_id, user, 'workflow.deleted', 'workflow', workflow.id, `Deleted workflow "${workflow.name}". Its webhook URL stopped working.`, requestIp(request));
  await broadcastTeams(env, [workflow.team_id], { type: 'workflow.changed', teamId: workflow.team_id, channelId: workflow.channel_id, workflowId: workflow.id, action: 'deleted' });
  return json({ ok: true });
}

async function toggleWorkflow({ request, env, params, user }) {
  const access = await workflowAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can turn workflows on or off.');
  const next = access.workflow.active ? 0 : 1;
  await run(env, 'UPDATE workflows SET active = ?, updated_at = ? WHERE id = ?', next, Date.now(), access.workflow.id);
  const workflow = await workflowWithNames(env, access.workflow.id);
  await audit(env, access.workflow.team_id, user, next ? 'workflow.turned_on' : 'workflow.turned_off', 'workflow', workflow.id, `${next ? 'Turned on' : 'Turned off'} workflow "${workflow.name}"`, requestIp(request));
  await broadcastTeam(env, access.workflow.team_id, { type: 'workflow.changed', teamId: access.workflow.team_id, channelId: access.workflow.channel_id, workflowId: workflow.id, action: next ? 'turned_on' : 'turned_off' });
  return json({
    workflow: serializeWorkflow(workflow, {
      includeUrl: { canManage: true, url: await workflowUrl(env, request, { id: workflow.id, secret: access.workflow.secret }) },
    }),
  });
}

async function regenerateWorkflow({ request, env, params, user }) {
  const access = await workflowAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can regenerate a webhook link.');
  await account.verifyReauth(env, user, await readJson(request, 4096));
  const { secret, stored, hash } = await newWebhookSecret(env);
  await run(env, 'UPDATE workflows SET secret = ?, secret_hash = ?, updated_at = ? WHERE id = ?', stored, hash, Date.now(), access.workflow.id);
  await audit(env, access.workflow.team_id, user, 'workflow.url_regenerated', 'workflow', access.workflow.id, `Regenerated the webhook URL for "${access.workflow.name}"`, requestIp(request));
  await broadcastTeam(env, access.workflow.team_id, { type: 'workflow.changed', teamId: access.workflow.team_id, channelId: access.workflow.channel_id, workflowId: access.workflow.id, action: 'url_regenerated' });
  return json({ url: `${publicBase(env, request)}/api/hooks/${access.workflow.id}/${encodeURIComponent(secret)}` });
}

// Optional per-workflow secret header: when enabled, the URL alone is not enough.
async function workflowHeader({ request, env, params, user }) {
  const access = await workflowAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can change webhook security.');
  const body = await readJson(request, 4096);
  const enabled = body?.enabled !== false;
  if (!enabled) {
    await run(env, 'UPDATE workflows SET require_header = 0, header_secret_hash = \'\', updated_at = ? WHERE id = ?', Date.now(), access.workflow.id);
    await audit(env, access.workflow.team_id, user, 'workflow.header_disabled', 'workflow', access.workflow.id, `Disabled the required secret header for "${access.workflow.name}"`, requestIp(request));
    return json({ enabled: false, header: WEBHOOK_HEADER });
  }
  const header = await newHeaderSecret();
  await run(env, 'UPDATE workflows SET require_header = 1, header_secret_hash = ?, updated_at = ? WHERE id = ?', header.hash, Date.now(), access.workflow.id);
  await audit(env, access.workflow.team_id, user, 'workflow.header_enabled', 'workflow', access.workflow.id, `Enabled a required secret header for "${access.workflow.name}"`, requestIp(request));
  return json({ enabled: true, header: WEBHOOK_HEADER, token: header.secret });
}

async function runWorkflowNow({ env, params, user, url }) {
  const access = await workflowAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can run workflows.');
  const stage = String(url?.searchParams?.get('stage') || '');
  if (stage === 'request') return json({ ok: true, stage: 'request' }, 202);
  if (!access.workflow.active) throw httpError(409, 'Turn on the workflow before running it.');
  if (stage === 'workflow' || stage === 'check') {
    return json({ ok: true, stage: 'workflow', workflowId: access.workflow.id, channelName: access.channel.name });
  }
  const payload = buildTestPayload(access.workflow.name, access.channel.name);
  const result = await runWebhook(env, access.workflow, { raw: JSON.stringify(payload), source: 'run_now' });
  if (!result.ok) return json({ error: result.error }, result.code === 403 ? 409 : result.code);
  await broadcastTeam(env, access.workflow.team_id, { type: 'workflow.changed', teamId: access.workflow.team_id, channelId: access.workflow.channel_id, workflowId: access.workflow.id, action: 'ran' });
  return json({ ok: true, alert: result.alert, runId: result.runId, incidentNumber: result.incidentNumber, message: 'Test alert sent.' }, 202);
}

async function resubmitRun({ env, params, user, url }) {
  const access = await workflowAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can resubmit runs.');
  const stage = String(url?.searchParams?.get('stage') || '');
  if (stage === 'request') return json({ ok: true, stage: 'request' });
  const runRow = await one(env, 'SELECT * FROM runs WHERE id = ? AND workflow_id = ?', Number.parseInt(params.runId, 10) || 0, access.workflow.id);
  if (!runRow) throw httpError(404, 'Run not found for this workflow.');
  if (stage === 'check') return json({ ok: true, stage: 'check', runId: runRow.id });
  const result = await runWebhook(env, access.workflow, { raw: runRow.payload, source: 'resubmit' });
  await broadcastTeam(env, access.workflow.team_id, { type: 'workflow.changed', teamId: access.workflow.team_id, channelId: access.workflow.channel_id, workflowId: access.workflow.id, action: 'resubmitted' });
  if (result.ok) {
    return json({ ok: true, alert: result.alert, runId: result.runId, incidentNumber: result.incidentNumber, status: result.status, message: 'Alert resubmitted.' });
  }
  return json({ ok: false, error: result.error, statusCode: result.code, runId: result.runId });
}

// ---------------------------------------------------------------------------
// Realtime ticket
// ---------------------------------------------------------------------------

async function realtimeTicket({ request, env, user }) {
  const body = await readJson(request, 4096);
  const room = String(body?.room || '');
  if (!room || room !== roomForUser(user.id)) throw httpError(403, 'You cannot subscribe to that room.');
  const origin = env.APP_ORIGIN || new URL(request.url).origin;
  try {
    const ticket = await createRealtimeTicket(env, {
      room, userId: user.id, origin, publish: false, presence: false,
    });
    return json(ticket, 200, { 'Cache-Control': 'private, no-store' });
  } catch (error) {
    console.error('[flowteams] realtime ticket failed:', error?.message || error);
    throw httpError(503, 'Live updates are not available right now.');
  }
}

// ---------------------------------------------------------------------------
// Sign in with Google / GitHub / passkeys and account security routes
// ---------------------------------------------------------------------------

function redirectWith(location, cookie = '') {
  const headers = { Location: location, 'Cache-Control': 'no-store' };
  if (cookie) headers['Set-Cookie'] = cookie;
  return new Response(null, { status: 302, headers });
}

async function oauthProviders({ env }) {
  return json(providersPublic(env), 200, { 'Cache-Control': 'no-store' });
}

async function oauthStart({ request, env, url }) {
  let user = null;
  if (url.searchParams.get('mode') === 'link') user = await userFromRequest(env, request, { touch: false });
  const result = await startOAuth({ request, env, url, user });
  if (result.redirect) return redirectWith(result.redirect);
  if (result.error === 401) return redirectWith('/login');
  return json({ error: result.message || 'Sign-in provider error.' }, result.error || 400, { 'Cache-Control': 'no-store' });
}

async function oauthCallback({ request, env, url }) {
  const result = await finishOAuth({ request, env, url });
  if (result.error) {
    if (result.linkTicket) {
      return redirectWith(`/login?oauthLink=${encodeURIComponent(result.linkTicket)}&provider=${encodeURIComponent(result.provider)}`);
    }
    return redirectWith(`/login?oauthError=${encodeURIComponent(result.message || 'Sign-in failed.')}`);
  }
  if (result.linkTicket) {
    return redirectWith(`/login?oauthLink=${encodeURIComponent(result.linkTicket)}&provider=${encodeURIComponent(result.provider)}`);
  }
  const account = result.account;
  if (!account) return redirectWith('/login?oauthError=Sign-in+failed.');
  if (account.role === 'admin' || account.totp_enabled) {
    return redirectWith(`/login?oauthError=${encodeURIComponent('Use your password and authenticator code to sign in to this account.')}`);
  }
  const provider = String(url.pathname.split('/')[4] || '');
  const ip = requestIp(request) || 'unknown';
  const cookie = await createSession(env, request, account.id, 'user');
  if (result.isNew) {
    await audit(env, null, { id: account.id, name: account.name }, 'auth.signup', 'user', account.id, `Account created with ${provider}`, ip);
    try { await notifyNewAccount(env, { id: account.id, name: account.name, email: account.email, createdAt: Date.now() }); } catch { /* never block sign-in */ }
  }
  await audit(env, null, account, 'auth.oauth_signin', 'user', account.id, `Signed in with ${provider}`, ip);
  try { await account.trackDevice(env, request, account); } catch { /* notice never blocks sign-in */ }
  return redirectWith(result.next || '/app/alerts', cookie);
}

async function oauthLinkConfirm({ request, env, body }) {
  const result = await confirmOAuthLink({ request, env, body, verifyPassword });
  if (result.error) return json({ error: result.message }, result.error, { 'Cache-Control': 'no-store' });
  const accountRow = result.account;
  if (accountRow.role === 'admin' || accountRow.totp_enabled) {
    return json({ error: 'Use your password and authenticator code to sign in to this account.' }, 403, { 'Cache-Control': 'no-store' });
  }
  const ip = requestIp(request) || 'unknown';
  const cookie = await createSession(env, request, accountRow.id, 'user');
  await audit(env, null, accountRow, 'auth.oauth_link', 'user', accountRow.id, `Linked and signed in with ${result.provider}`, ip);
  try { await account.trackDevice(env, request, accountRow); } catch { /* ignore */ }
  return json({ user: userOut(accountRow), next: result.next || '/app/alerts' }, 200, { 'Set-Cookie': cookie, 'Cache-Control': 'no-store' });
}

async function passkeyOptions({ request, env, body }) {
  return json(await passkeyLoginOptions({ request, env, body }), 200, { 'Cache-Control': 'no-store' });
}

async function passkeyLogin({ request, env, body }) {
  await guardAuthRate(env, request, 'login');
  let outcome;
  try {
    outcome = await passkeyLoginVerify({ request, env, body });
  } catch (error) {
    if (error?.expose) return json({ error: error.message }, error.status || 401, { 'Cache-Control': 'no-store' });
    throw error;
  }
  const accountRow = outcome.account;
  if (accountRow.role === 'admin' || accountRow.totp_enabled) {
    return json({ error: 'Use your password and authenticator code to sign in to this account.' }, 403, { 'Cache-Control': 'no-store' });
  }
  const ip = requestIp(request) || 'unknown';
  const cookie = await createSession(env, request, accountRow.id, 'user');
  await audit(env, null, accountRow, 'auth.passkey_signin', 'user', accountRow.id, 'Signed in with a passkey', ip);
  try { await account.trackDevice(env, request, accountRow); } catch { /* ignore */ }
  return json({ user: userOut(accountRow) }, 200, { 'Set-Cookie': cookie, 'Cache-Control': 'no-store' });
}

async function passkeyOptionsForUser({ request, env, user, body }) {
  await account.verifyReauth(env, user, body);
  return json(await passkeyRegisterOptions({ request, env, user }), 200, { 'Cache-Control': 'no-store' });
}

async function passkeyCreate({ request, env, user, body }) {
  const result = await passkeyRegisterVerify({ request, env, user, body });
  await account.notifySecurityEvent(env, user, 'passkey_added', 'New passkey added', `A passkey named "${body?.name || 'Passkey'}" was added to your account.`, request);
  return json(result, 201, { 'Cache-Control': 'no-store' });
}

async function passkeyRemove({ request, env, params, user, body }) {
  await account.verifyReauth(env, user, body);
  const result = await removePasskey({ env, user, id: params.id, passwordCheck: true });
  if (result.error) throw httpError(result.error, result.message);
  await account.notifySecurityEvent(env, user, 'passkey_removed', 'Passkey removed', 'A passkey was removed from your account.', request);
  return json(result);
}

async function listPasskeysForUser({ env, user }) {
  return json({ passkeys: await listPasskeys(env, user.id) }, 200, { 'Cache-Control': 'no-store' });
}

async function unlinkOAuth({ request, env, params, user, body }) {
  await account.verifyReauth(env, user, body);
  const result = await unlinkIdentity({ env, user, provider: params.provider });
  if (result.error) throw httpError(result.error, result.message);
  await account.notifySecurityEvent(env, user, 'signin_method_removed', 'Sign-in method removed', `The ${params.provider} sign-in method was unlinked from your account.`, request);
  return json({ ok: true });
}

async function revokeSession({ request, env, params, user }) {
  const result = await account.revokeSession(env, user, params.id);
  await audit(env, null, user, 'security.session_revoked', 'user', user.id, result.current ? 'Signed out current session' : 'Signed out a device session', requestIp(request));
  const headers = { 'Cache-Control': 'no-store' };
  if (result.current) headers['Set-Cookie'] = await destroySession(env, request);
  return json(result, 200, headers);
}

async function signOutAll({ request, env, user }) {
  const result = await account.signOutEverywhere(env, user);
  await audit(env, null, user, 'security.signout_everywhere', 'user', user.id, `Signed out ${result.removed} session(s) everywhere`, requestIp(request));
  return json(result, 200, { 'Cache-Control': 'no-store', 'Set-Cookie': await destroySession(env, request) });
}

async function exportMe({ request, env, user }) {
  const payload = await account.exportAccountData({ request, env, user });
  return new Response(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="flowteams-my-data.json"',
      'Cache-Control': 'no-store',
    },
  });
}

async function deleteMe({ request, env, user, body }) {
  const result = await account.deleteOwnAccount({ request, env, user, body });
  return json({ ok: true }, 200, { 'Set-Cookie': result.cookie, 'Cache-Control': 'no-store' });
}

async function rotateSigningSecret({ request, env, params, user }) {
  const access = await workflowAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can change webhook security.');
  const body = await readJson(request, 4096);
  await account.verifyReauth(env, user, body);
  const { secret, stored } = await newWebhookSecret(env);
  await run(env, 'UPDATE workflows SET signing_secret = ?, require_signature = 1, updated_at = ? WHERE id = ?', stored, Date.now(), access.workflow.id);
  await audit(env, access.workflow.team_id, user, 'workflow.signing_secret_rotated', 'workflow', access.workflow.id, `Rotated the webhook signing secret for "${access.workflow.name}"`, requestIp(request));
  return json({ ok: true, secret, header: SIGNATURE_HEADER, algorithm: 'HMAC-SHA256' }, 200, { 'Cache-Control': 'no-store' });
}

async function updateIpAllowlist({ request, env, params, user }) {
  const access = await workflowAccess(env, user.id, params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can change webhook security.');
  const body = await readJson(request, 4096);
  const input = Array.isArray(body?.ips) ? body.ips : [];
  const ips = [];
  for (const item of input.slice(0, 20)) {
    const text = String(item || '').trim();
    if (!text) continue;
    if (!/^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(text) && !/^[0-9a-fA-F:]{2,45}$/.test(text)) {
      throw httpError(400, 'Enter IP addresses such as 203.0.113.10 or ranges such as 203.0.113.0/24.');
    }
    if (!ips.includes(text)) ips.push(text);
  }
  await run(env, 'UPDATE workflows SET ip_allowlist = ?, updated_at = ? WHERE id = ?', JSON.stringify(ips), Date.now(), access.workflow.id);
  await audit(env, access.workflow.team_id, user, 'workflow.ip_allowlist_updated', 'workflow', access.workflow.id, ips.length ? `Set an IP allow-list with ${ips.length} entr${ips.length === 1 ? 'y' : 'ies'} for "${access.workflow.name}"` : `Removed the IP allow-list for "${access.workflow.name}"`, requestIp(request));
  return json({ ok: true, ips });
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

function compile(pattern) {
  const keys = [];
  const source = pattern.replace(/:[A-Za-z]+/g, (match) => {
    keys.push(match.slice(1));
    return '([^/]+)';
  });
  return { regex: new RegExp(`^${source}$`), keys };
}

const routes = [];
// Handlers written as ({ ..., body }) read the JSON request body once through this wrapper.
const withBody = (handler) => async (ctx) => handler({
  ...ctx,
  body: ['POST', 'PATCH', 'PUT', 'DELETE'].includes(ctx.request.method.toUpperCase()) ? await readJson(ctx.request) : {},
});
function route(method, pattern, handler, { auth = true } = {}) {
  const { regex, keys } = compile(pattern);
  routes.push({ method, pattern, regex, keys, handler, auth });
}

// Admin routes: session role and database role are checked on the server. Non-admins get a
// generic 403 with no detail. Requests are rate limited per IP.
function adminRoute(handler, { danger = false } = {}) {
  return async (ctx) => {
    const { request, env, user } = ctx;
    if (!user || user.role !== 'admin') {
      return json({ error: 'You do not have permission to do that.' }, 403, { 'Cache-Control': 'no-store' });
    }
    if (!user.twoFactorEnabled && !/^\/api\/admin\/2fa\//.test(new URL(request.url).pathname)) {
      return json({ error: 'Two-factor authentication is required for admins. Set it up in Security first.', code: 'two_factor_setup_required' }, 403, { 'Cache-Control': 'no-store' });
    }
    const limit = danger
      ? (Number(env.ADMIN_DANGER_RATE_LIMIT) > 0 ? Number(env.ADMIN_DANGER_RATE_LIMIT) : 20)
      : (Number(env.ADMIN_RATE_LIMIT) > 0 ? Number(env.ADMIN_RATE_LIMIT) : 180);
    const rate = await checkAuthRate(env, requestIp(request), danger ? 'admin-danger' : 'admin', limit, 15 * 60 * 1000);
    if (!rate.allowed) {
      return json({ error: 'Too many admin requests. Please wait a moment and try again.' }, 429, { 'Cache-Control': 'no-store', 'Retry-After': '900' });
    }
    const method = request.method.toUpperCase();
    const body = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) ? await readJson(request) : {};
    const result = await handler({ ...ctx, body });
    if (result instanceof Response) return result;
    return json(result, 200, { 'Cache-Control': 'no-store' });
  };
}
route('GET', '/api/admin/overview', adminRoute(adminApi.getOverview));
route('GET', '/api/admin/system', adminRoute(adminApi.getSystem));
route('GET', '/api/admin/dashboard', adminRoute(adminApi.getDashboard));
route('GET', '/api/admin/cleanup', adminRoute(adminApi.getCleanup));
route('POST', '/api/admin/cleanup/preview', adminRoute(adminApi.previewCleanupAdmin));
route('POST', '/api/admin/cleanup/run', adminRoute(adminApi.runCleanupAdmin));
route('PATCH', '/api/admin/cleanup/settings', adminRoute(adminApi.updateCleanupSettingsAdmin));
route('PATCH', '/api/admin/alerts/rules', adminRoute(adminApi.updateAlertRulesAdmin));
route('POST', '/api/admin/alerts/evaluate', adminRoute(adminApi.evaluateAlertRulesAdmin));
route('POST', '/api/admin/health-checks/run', adminRoute(adminApi.runHealthCheckAdmin));
route('GET', '/api/admin/cleanup/export', adminRoute(async (ctx) => {
  const payload = await adminApi.exportCleanupAdmin(ctx);
  return new Response(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="flowteams-cleanup-exports.json"',
      'Cache-Control': 'no-store',
    },
  });
}));
route('GET', '/api/admin/logs', adminRoute(adminApi.getLogsAdmin));
route('POST', '/api/admin/logs/preview', adminRoute(adminApi.previewLogsAdmin));
route('PATCH', '/api/admin/logs/settings', adminRoute(adminApi.updateLogSettingsAdmin));
route('POST', '/api/admin/logs/delete', adminRoute(adminApi.runLogsAdmin, { danger: true }));
route('GET', '/api/admin/users', adminRoute(adminApi.listUsers));
route('PATCH', '/api/admin/users/:id', adminRoute(adminApi.updateUser));
route('DELETE', '/api/admin/users/:id', adminRoute(adminApi.deleteUser, { danger: true }));
route('POST', '/api/admin/users/:id/reset-link', adminRoute(adminApi.createResetLink));
route('GET', '/api/admin/workflows', adminRoute(adminApi.listWorkflows));
route('POST', '/api/admin/workflows/:id/toggle', adminRoute(adminApi.toggleWorkflow));
route('POST', '/api/admin/workflows/:id/regenerate', adminRoute(adminApi.regenerateWorkflow));
route('GET', '/api/admin/feedback', adminRoute(adminApi.listFeedback));
route('GET', '/api/admin/feedback.csv', adminRoute(async (ctx) => {
  const { csv, filename } = await adminApi.loadFeedbackCsv(ctx);
  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}));
route('GET', '/api/admin/audit', adminRoute(adminApi.listAudit));
route('GET', '/api/admin/data/:type', adminRoute(adminData.listAdminData));
route('POST', '/api/admin/delete/preview', adminRoute(adminData.previewAdminDelete));
route('POST', '/api/admin/delete', adminRoute(adminData.runAdminDelete, { danger: true }));
route('GET', '/api/admin/2fa/status', adminRoute(account.twoFactorStatus));
route('POST', '/api/admin/2fa/setup', adminRoute(account.twoFactorSetup));
route('POST', '/api/admin/2fa/enable', adminRoute(account.twoFactorEnable));
route('POST', '/api/admin/2fa/disable', adminRoute(account.twoFactorDisable));
route('GET', '/api/auth/providers', oauthProviders, { auth: false });
route('GET', '/api/auth/oauth/:provider/start', oauthStart, { auth: false });
route('GET', '/api/auth/oauth/:provider/callback', oauthCallback, { auth: false });
route('POST', '/api/auth/oauth/link', withBody(oauthLinkConfirm), { auth: false });
route('POST', '/api/auth/passkey/options', withBody(passkeyOptions), { auth: false });
route('POST', '/api/auth/passkey/verify', withBody(passkeyLogin), { auth: false });
route('GET', '/api/me/security', async ({ request, env, user }) => json(await account.getSecurityStatus({ env, request, user }), 200, { 'Cache-Control': 'no-store' }));
route('GET', '/api/me/passkeys', listPasskeysForUser);
route('POST', '/api/me/passkeys/options', withBody(passkeyOptionsForUser));
route('POST', '/api/me/passkeys', withBody(passkeyCreate));
route('DELETE', '/api/me/passkeys/:id', withBody(passkeyRemove));
route('POST', '/api/me/oauth/:provider/unlink', withBody(unlinkOAuth));
route('GET', '/api/me/sessions', async ({ request, env, user }) => json({ sessions: await account.listSessions(env, request, user) }, 200, { 'Cache-Control': 'no-store' }));
route('POST', '/api/me/sessions/signout-all', signOutAll);
route('DELETE', '/api/me/sessions/:id', revokeSession);
route('GET', '/api/me/notices', account.listNotices);
route('POST', '/api/me/notices/read', account.markNoticesRead);
route('GET', '/api/me/export', exportMe);
route('POST', '/api/me/email', withBody(account.changeEmail));
route('POST', '/api/me/delete', withBody(deleteMe));
route('GET', '/api/me/2fa/status', account.twoFactorStatus);
route('POST', '/api/me/2fa/setup', withBody(account.twoFactorSetup));
route('POST', '/api/me/2fa/enable', withBody(account.twoFactorEnable));
route('POST', '/api/me/2fa/disable', withBody(account.twoFactorDisable));
route('POST', '/api/me/2fa/recovery', withBody(account.regenerateRecovery));
route('POST', '/api/workflows/:id/signing-secret', rotateSigningSecret);
route('POST', '/api/workflows/:id/ip-allowlist', updateIpAllowlist);

route('GET', '/api/maintenance/status', maintenanceStatusRoute, { auth: false });
route('POST', '/api/maintenance/subscribe', withBody((ctx) => subscribersApi.subscribeToUpdates(ctx)), { auth: false });
route('GET', '/api/maintenance/confirm', subscribersApi.confirmSubscriptionRoute, { auth: false });
route('GET', '/api/maintenance/unsubscribe', subscribersApi.unsubscribeRoute, { auth: false });
route('POST', '/api/maintenance/unsubscribe', subscribersApi.unsubscribeRoute, { auth: false });
route('GET', '/api/releases', releasesApi.listPublishedReleases);
route('GET', '/api/home/dashboard', homeDashboardRoute);
route('GET', '/api/admin/maintenance', adminRoute(maintenanceApi.getMaintenanceAdmin));
route('PATCH', '/api/admin/maintenance', adminRoute(maintenanceApi.updateMaintenanceAdmin));
route('POST', '/api/admin/maintenance/toggle', adminRoute(maintenanceApi.toggleMaintenanceAdmin));
route('GET', '/api/admin/subscribers', adminRoute(subscribersApi.listSubscribers));
route('GET', '/api/admin/subscribers.csv', adminRoute(async (ctx) => {
  const { csv, filename } = await subscribersApi.loadSubscribersCsv(ctx);
  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}));
route('POST', '/api/admin/subscribers/delete/preview', adminRoute(subscribersApi.previewSubscriberDelete));
route('POST', '/api/admin/subscribers/delete', adminRoute(subscribersApi.deleteSubscribers, { danger: true }));
route('POST', '/api/admin/subscribers/resend-confirmations', adminRoute(subscribersApi.resendConfirmations));
route('POST', '/api/admin/subscribers/send-queue', adminRoute(subscribersApi.processQueueAdmin));
route('GET', '/api/admin/releases', adminRoute(releasesApi.listReleasesAdmin));
route('POST', '/api/admin/releases', adminRoute(releasesApi.createReleaseAdmin));
route('PATCH', '/api/admin/releases/:id', adminRoute(releasesApi.updateReleaseAdmin));
route('POST', '/api/admin/releases/:id/approve', adminRoute(releasesApi.approveReleaseAdmin));
route('POST', '/api/admin/releases/:id/correction', adminRoute(releasesApi.correctionReleaseAdmin));
route('POST', '/api/admin/releases/:id/publish', adminRoute(releasesApi.publishReleaseAdmin));
route('POST', '/api/admin/releases/:id/unpublish', adminRoute(releasesApi.unpublishReleaseAdmin));
route('DELETE', '/api/admin/releases/:id', adminRoute(releasesApi.deleteReleaseAdmin, { danger: true }));

route('POST', '/api/feedback', submitFeedback, { auth: false });
route('POST', '/api/auth/signup', signup, { auth: false });
route('POST', '/api/auth/login', login, { auth: false });
route('POST', '/api/auth/forgot', forgotPassword, { auth: false });
route('POST', '/api/auth/reset', resetPassword, { auth: false });
route('POST', '/api/auth/logout', logout);
route('GET', '/api/auth/me', me);
route('GET', '/api/bootstrap', getBootstrap);
route('PATCH', '/api/me', patchMe);
route('PATCH', '/api/me/preferences', withBody(updatePreferences));
route('POST', '/api/me/password', changePassword);

route('GET', '/api/invites/:token', getInvite, { auth: false });
route('POST', '/api/invites/:token/accept', acceptInvite);

route('POST', '/api/teams', createTeam);
route('PATCH', '/api/teams/:id', renameTeam);
route('GET', '/api/teams/:id/settings', getTeamSettings);
route('DELETE', '/api/teams/:id', deleteTeam);
route('POST', '/api/teams/:id/members', addTeamMember);
route('POST', '/api/teams/:id/invites', createInvite);
route('PATCH', '/api/teams/:id/members/:userId', changeMemberRole);
route('DELETE', '/api/teams/:id/members/:userId', deleteTeamMember);
route('POST', '/api/teams/:id/leave', leaveTeam);
route('GET', '/api/teams/:id/audits', getAudits);

route('POST', '/api/channels', createChannel);
route('PATCH', '/api/channels/:id', updateChannel);
route('DELETE', '/api/channels/:id', deleteChannel);
route('POST', '/api/channels/:id/prefs', updateChannelPrefs);
route('GET', '/api/channels/:id/members', getChannelMembers);
route('POST', '/api/channels/:id/members', addChannelMember);
route('DELETE', '/api/channels/:id/members/:userId', removeChannelMember);
route('GET', '/api/channels/:id/alerts', getChannelAlerts);
route('POST', '/api/channels/:id/test-alert', testAlert);

route('GET', '/api/alerts/:id', getAlert);
route('POST', '/api/alerts/:id/submit', submitAlert);
route('GET', '/api/alerts/:id/reactions', getAlertReactions);
route('POST', '/api/alerts/:id/reactions', withBody(setAlertReaction));
route('POST', '/api/alerts/:id/replies', withBody(addAlertReply));

route('GET', '/api/workflows', listWorkflows);
route('GET', '/api/workflows/setup-options', workflowSetupOptions);
route('POST', '/api/workflows', createWorkflow);
route('GET', '/api/workflows/:id', getWorkflow);
route('PATCH', '/api/workflows/:id', updateWorkflow);
route('DELETE', '/api/workflows/:id', deleteWorkflow);
route('POST', '/api/workflows/:id/toggle', toggleWorkflow);
route('POST', '/api/workflows/:id/regenerate', regenerateWorkflow);
route('POST', '/api/workflows/:id/header', workflowHeader);
route('POST', '/api/workflows/:id/run', runWorkflowNow);
route('POST', '/api/workflows/:id/runs/:runId/resubmit', resubmitRun);

route('POST', '/api/realtime/ticket', realtimeTicket);

export async function handleApi(request, env) {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  // Webhook routes are public and bypass the API guard rails.
  const hookMatch = pathname.match(/^\/api\/hooks\/([^/]+)\/([^/]+)$/);
  if (hookMatch) {
    if (method !== 'POST') {
      return json({ error: 'Use POST to send alerts to this webhook.' }, 405, { Allow: 'POST' });
    }
    const params = {
      workflowId: decodeURIComponent(hookMatch[1]),
      secret: decodeURIComponent(hookMatch[2]),
    };
    return handleWebhook({ request, env, params });
  }

  if (pathname === '/api/health/report') {
    if (method !== 'POST') return json({ error: 'Method not allowed.' }, 405, { Allow: 'POST' });
    let body = {};
    try { body = await readJson(request); } catch { body = {}; }
    const result = await reportExternalHealthCheck(env, { token: request.headers.get('x-health-token') || '', body });
    return json(result.body, result.status, { 'Cache-Control': 'no-store' });
  }

  if (pathname === '/api/health') {
    if (method !== 'GET' && method !== 'HEAD') return json({ error: 'Method not allowed.' }, 405, { Allow: 'GET' });
    try {
      await one(env, 'SELECT 1 AS ok');
      return json({
        status: 'ok', db: 'ok', time: new Date().toISOString(),
        uptime: Math.round((typeof performance !== 'undefined' ? performance.now() : 0) / 1000),
        version: env.APP_VERSION || '1.0.0', realtime: 'freebuff-sites',
      }, 200, { 'Cache-Control': 'public, max-age=10, stale-while-revalidate=30' });
    } catch {
      return json({ status: 'error', db: 'unavailable', time: new Date().toISOString() }, 503, { 'Cache-Control': 'no-store' });
    }
  }

  if (!pathname.startsWith('/api/')) {
    return null;
  }

  // CSRF guard for state-changing API requests. The public feedback and health-report endpoints use no session cookie.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && pathname !== '/api/feedback' && pathname !== '/api/health/report' && pathname !== '/api/maintenance/unsubscribe') {
    const headerOk = request.headers.get('x-requested-with') === 'FlowTeams';
    let originOk = false;
    const origin = request.headers.get('origin');
    if (origin) {
      try { originOk = new URL(origin).host === url.host; } catch { originOk = false; }
    }
    if (!headerOk && !originOk) {
      return json({ error: 'This request was blocked to protect your account. Refresh the page and try again.' }, 403);
    }
  }

  let matched = null;
  let params = {};
  for (const candidate of routes) {
    if (candidate.method !== method) continue;
    const result = pathname.match(candidate.regex);
    if (!result) continue;
    matched = candidate;
    params = {};
    candidate.keys.forEach((key, index) => {
      try {
        params[key] = decodeURIComponent(result[index + 1]);
      } catch {
        params[key] = result[index + 1];
      }
    });
    break;
  }
  if (!matched) {
    return json({ error: 'This API route does not exist.' }, 404);
  }

  const readOnly = pathname === '/api/admin/dashboard' || pathname === '/api/health' || pathname === '/api/home/dashboard';
  const user = await userFromRequest(env, request, { touch: !readOnly });
  const maintenance = await getMaintenanceState(env, request);
  const maintenanceAllowed = pathname === '/api/auth' || pathname.startsWith('/api/auth/') || pathname.startsWith('/api/maintenance/') || pathname === '/api/admin' || pathname.startsWith('/api/admin/');
  if (maintenance.enabled && !maintenanceAllowed && !(user && user.role === 'admin')) {
    return json({
      error: maintenance.message || "FlowTeams is in maintenance mode. Please come back shortly.",
      maintenance: true,
      title: maintenance.title,
      message: maintenance.message,
      estimatedEnd: maintenance.estimatedEnd || null,
      statusLine: maintenance.statusLine || '',
    }, 503, { 'Cache-Control': 'no-store', 'Retry-After': '120' });
  }
  if (matched.auth && !user) {
    return json({ error: errorMessages.auth }, 401);
  }
  const result = await matched.handler({ request, env, params, user, url });
  if (result instanceof Response) return result;
  return json(result, 200, { 'Cache-Control': 'no-store' });
}

export { errorMessages };
