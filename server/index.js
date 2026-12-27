import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, parseJson } from './db.js';
import {
  newId, newToken, safeEqual, hashPassword, verifyPassword, normalizeEmail, isValidEmail,
  cleanName, cleanText, isHttpUrl, requestIp, sha256, isWeakPassword,
} from './security.js';
import {
  alertAccess, audit, channelAccess, isTeamOwner, teamMembership, visibleChannelsForUser, workflowAccess, workflowUrl,
} from './access.js';
import { createSession, destroySession, userFromRequest } from './session.js';
import {
  MAX_WEBHOOK_BYTES, WEBHOOK_HEADER, buildTestPayload, checkWebhookRate, checkWebhookIpRate, newHeaderSecret,
  newWebhookSecret, noteWebhookAbuse, recordRun, runWebhook, serializeAlertRow, serializeRunRow, serializeWorkflow,
  verifyWebhookHeader, verifyWebhookSecret, webhookIpLocked,
} from './ingest.js';
import { attachRealtime, broadcastChannel, broadcastTeam, broadcastTeams, closeRealtime, connectionCount } from './realtime.js';
import { checkFeedback, processFeedback, retryPendingFeedback } from './feedback.js';
import { notifyNewAccount, notifySystemHealth } from './newAccount.js';
import {
  enableBudgetTracking, isPaused, retryAfterSeconds, snapshotBudget, takeBudgetNotice, flushBudget,
  noteInvocation, noteCpuMs,
} from './budget.js';
import * as adminApi from './admin.js';
import { verifyTotp } from './totp.js';
import { runDailyCleanup, takeCleanupNotices } from './cleanup.js';
import { maybeRunWeeklyLogCleanup } from './logs.js';
import { maybeEvaluateAlertRules } from './alertRules.js';
import { noteHttpRequest, flushHourlySummary, reportExternalHealthCheck } from './metrics.js';
import {
  resetLinkFor, resetOrigin, sendResetEmail, checkResetRate, applyPasswordReset, notifySecurityAlert, emailConfigured,
} from './reset.js';
import { FORGOT_MESSAGE, RESET_HONEYPOT_FIELD } from '../shared/reset-policy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

enableBudgetTracking();

export const app = express();
app.disable('x-powered-by');
// Use req.ip (and never raw X-Forwarded-For) so clients cannot spoof the address
// used for rate limits and lockouts. TRUST_PROXY is the number of proxy hops (default 1 for Render);
// set TRUST_PROXY=0 when the server is reachable directly by clients.
const trustProxyEnv = process.env.TRUST_PROXY;
const trustProxy = trustProxyEnv === undefined || trustProxyEnv === '' ? 1 : (Number.isFinite(Number(trustProxyEnv)) ? Number(trustProxyEnv) : trustProxyEnv);
app.set('trust proxy', trustProxy);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'https:'],
      fontSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", 'ws:', 'wss:'],
      frameAncestors: ["'none'"],
      formAction: ["'self'"],
      objectSrc: ["'none'"],
      mediaSrc: ["'self'"],
      upgradeInsecureRequests: null,
    },
  },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'same-origin' },
  referrerPolicy: { policy: 'no-referrer' },
  strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true },
  xFrameOptions: { action: 'deny' },
}));
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(compression());
app.use(cookieParser());

// Freebuff invocation and approximate compute-time counters (in memory, flushed with writes).
app.use((req, res, next) => {
  noteInvocation();
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    try { noteCpuMs(Number(process.hrtime.bigint() - started) / 1e6); } catch { /* ignore */ }
    try { noteHttpRequest(res.statusCode); } catch { /* ignore */ }
    // Summary rows are batched (at most every 5 minutes). Dashboard and health reads never trigger a write.
    if (req.path !== '/api/admin/dashboard' && req.path !== '/api/health' && req.path !== '/api/health/report') {
      try { flushHourlySummary({ force: false }); } catch { /* ignore */ }
    }
  });
  next();
});

const errorMessages = {
  internal: 'Something went wrong on our side. Please try again.',
  auth: 'Please sign in to continue.',
  access: 'You do not have permission to do that.',
  missing: 'The item you requested could not be found.',
};

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

function validId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9-]{8,80}$/.test(value);
}

function cleanChannelName(value) {
  return cleanName(String(value ?? '').replace(/^#+/, ''), 80);
}

function publicBase(req) {
  const configured = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL;
  return (configured || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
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

// ---------------------------------------------------------------------------
// Webhook endpoint — no login, no CSRF header, raw body with a strict 256 KB limit.
// ---------------------------------------------------------------------------

function readLimitedBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settled = true;
        req.resume();
        const error = new Error('Payload too large');
        error.code = 'TOO_LARGE';
        reject(error);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

app.post('/api/hooks/:workflowId/:secret', async (req, res) => {
  // Request timeout: slow or stalled senders are cut off after 15 seconds.
  req.setTimeout(15000, () => { try { req.destroy(); } catch { /* ignore */ } });
  const ip = requestIp(req) || 'unknown';
  res.set('Cache-Control', 'no-store');

  if (isPaused()) {
    res.set('Retry-After', String(retryAfterSeconds()));
    return res.status(503).json({ error: 'Alert delivery is temporarily paused because the daily database write budget is full. Retry after the UTC reset.' });
  }

  if (webhookIpLocked(ip)) {
    res.set('Retry-After', '900');
    return res.status(429).json({ error: 'Too many failed attempts. Please try again later.' });
  }

  const workflow = db.prepare('SELECT * FROM workflows WHERE id = ?').get(String(req.params.workflowId || ''));
  // Same generic error for an unknown workflow and a wrong signature; secrets are compared by hash.
  const secretOk = workflow ? verifyWebhookSecret(workflow, req.params.secret || '') : false;
  const headerOk = workflow ? verifyWebhookHeader(workflow, req.get(WEBHOOK_HEADER) || '') : false;
  if (!workflow || !secretOk || !headerOk) {
    noteWebhookAbuse(ip);
    return res.status(401).json({ error: 'Invalid webhook URL or signature.' });
  }

  const ipRate = checkWebhookIpRate(ip);
  if (!ipRate.allowed) {
    recordRun(workflow.id, {
      source: 'webhook', method: 'POST', statusCode: 429, payload: '[rate limited]',
      error: 'IP rate limit exceeded. Try again later.',
    });
    res.set('Retry-After', String(ipRate.retryAfter));
    return res.status(429).json({ error: 'Too many alerts from this address. Please retry shortly.' });
  }

  const contentType = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    recordRun(workflow.id, {
      source: 'webhook', method: 'POST', statusCode: 415, payload: '',
      error: 'Unsupported Content-Type. Use application/json.',
    });
    return res.status(415).json({ error: 'Send a JSON body with Content-Type: application/json.' });
  }

  const rate = checkWebhookRate(workflow.id);
  res.set('X-RateLimit-Limit', String(rate.limit));
  res.set('X-RateLimit-Remaining', String(rate.remaining));
  if (!rate.allowed) {
    recordRun(workflow.id, {
      source: 'webhook', method: 'POST', statusCode: 429, payload: '[rate limited]',
      error: 'Rate limit exceeded. Try again later.',
    });
    res.set('Retry-After', String(rate.retryAfter));
    return res.status(429).json({ error: 'Too many alerts for this workflow. Please retry shortly.' });
  }

  let raw;
  try {
    raw = await readLimitedBody(req, MAX_WEBHOOK_BYTES);
  } catch (error) {
    if (error?.code === 'TOO_LARGE') {
      noteWebhookAbuse(ip);
      recordRun(workflow.id, {
        source: 'webhook', method: 'POST', statusCode: 413, payload: '[payload too large]',
        error: 'Payload is larger than 256 KB.',
      });
      res.set('Connection', 'close');
      return res.status(413).json({ error: 'The payload is larger than 256 KB.' });
    }
    recordRun(workflow.id, { source: 'webhook', method: 'POST', statusCode: 400, payload: '', error: 'Could not read the request body.' });
    return res.status(400).json({ error: 'Could not read the request body.' });
  }

  let result;
  try {
    result = runWebhook(workflow, { raw, source: 'webhook', method: 'POST' });
  } catch (error) {
    if (/quota|rows? written|daily|limit|exhaust/i.test(String(error?.message || ''))) {
      res.set('Retry-After', String(retryAfterSeconds()));
      return res.status(503).json({ error: 'Alert delivery is temporarily paused because the daily database write budget is full. Retry after the UTC reset.' });
    }
    throw error;
  }
  if (result.ok) {
    return res.status(202).json({
      ok: true, message: result.message, alertId: result.alert.id, runId: result.runId,
      incidentNumber: result.incidentNumber, status: result.status, alert: result.alert,
    });
  }
  if (result.code === 400) noteWebhookAbuse(ip);
  return res.status(result.code).json({ error: result.error, runId: result.runId });
});

app.all('/api/hooks/:workflowId/:secret', (req, res) => {
  res.set('Allow', 'POST');
  res.status(405).json({ error: 'Use POST to send alerts to this webhook.' });
});

// ---------------------------------------------------------------------------
// API middleware
// ---------------------------------------------------------------------------

app.use('/api', express.json({ limit: '512kb' }));

// A write-budget threshold notice is posted once after the response, never on GET.
app.use('/api', (req, res, next) => {
  res.on('finish', () => {
    try {
      const notice = takeBudgetNotice();
      if (notice) notifySystemHealth(notice);
      for (const cleanupNotice of takeCleanupNotices()) notifySystemHealth(cleanupNotice);
      // Rules are evaluated only after non-GET API calls, at most once every 5 minutes.
      if (req.method !== 'GET' && req.method !== 'HEAD') maybeEvaluateAlertRules({ trigger: 'request' }).catch(() => {});
    } catch { /* never affect the response */ }
  });
  next();
});

// External uptime monitors can push their result here with the HEALTH_REPORT_TOKEN secret.
app.post('/api/health/report', (req, res) => {
  const result = reportExternalHealthCheck({ token: req.get('x-health-token') || '', body: req.body || {} });
  res.set('Cache-Control', 'no-store');
  res.status(result.status).json(result.body);
});

app.get('/api/health', (req, res) => {
  try {
    db.prepare('SELECT 1 AS ok').get();
    res.set('Cache-Control', 'public, max-age=10, stale-while-revalidate=30');
    res.json({
      status: 'ok', db: 'ok', uptime: Math.round(process.uptime()), time: new Date().toISOString(),
      version: pkg.version, realtime: connectionCount(),
    });
  } catch {
    res.status(503).json({ status: 'error', db: 'unavailable', time: new Date().toISOString() });
  }
});

app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  // Public feedback and external health-report endpoints use no session cookie, so CSRF does not apply.
  if (req.path === '/feedback' || req.path === '/health/report') return next();
  const headerOk = req.get('x-requested-with') === 'FlowTeams';
  let originOk = false;
  const origin = req.get('origin');
  if (origin) {
    try { originOk = new URL(origin).host === req.get('host'); } catch { originOk = false; }
  }
  if (!headerOk && !originOk) {
    return res.status(403).json({ error: 'This request was blocked to protect your account. Refresh the page and try again.' });
  }
  return next();
});

app.use('/api', (req, res, next) => {
  req.user = userFromRequest(req);
  next();
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.API_RATE_LIMIT) > 0 ? Number(process.env.API_RATE_LIMIT) : 1500,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and try again.' },
});
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 80,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Please wait a few minutes and try again.' },
});
app.use('/api', apiLimiter);

// Public feedback relay: validate, rate-limit, store, forward to FEEDBACK_WEBHOOK_URL.
app.post('/api/feedback', async (req, res) => {
  const result = req.query?.stage === 'check'
    ? checkFeedback({ body: req.body })
    : await processFeedback({ body: req.body, ip: requestIp(req) });
  res.set('Cache-Control', 'no-store');
  if (result.status === 429 && result.retryAfter) res.set('Retry-After', String(result.retryAfter));
  res.status(result.status).json(result.body);
});

// Admin area. Every route is checked against the session role and the database role on the
// server; non-admins get a generic 403 and no admin data. Requests are rate limited.
const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.ADMIN_RATE_LIMIT) > 0 ? Number(process.env.ADMIN_RATE_LIMIT) : 180,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many admin requests. Please wait a moment and try again.' },
});
// Extra limit for destructive admin actions (delete user, delete logs).
const adminDangerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.ADMIN_DANGER_RATE_LIMIT) > 0 ? Number(process.env.ADMIN_DANGER_RATE_LIMIT) : 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many sensitive admin requests. Please wait a moment and try again.' },
});
function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: errorMessages.auth });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'You do not have permission to do that.' });
  res.set('Cache-Control', 'no-store');
  return next();
}
app.use('/api/admin', adminLimiter, requireAdmin);
app.get('/api/admin/overview', (req, res) => res.json(adminApi.getOverview(req)));
app.get('/api/admin/system', (req, res) => res.json(adminApi.getSystem(req)));
app.get('/api/admin/dashboard', (req, res) => res.json(adminApi.getDashboard(req)));
app.get('/api/admin/cleanup', (req, res) => res.json(adminApi.getCleanup(req)));
app.post('/api/admin/cleanup/preview', (req, res) => res.json(adminApi.previewCleanupAdmin(req)));
app.post('/api/admin/cleanup/run', (req, res) => res.json(adminApi.runCleanupAdmin(req)));
app.patch('/api/admin/cleanup/settings', (req, res) => res.json(adminApi.updateCleanupSettingsAdmin(req)));
app.patch('/api/admin/alerts/rules', (req, res) => res.json(adminApi.updateAlertRulesAdmin(req)));
app.post('/api/admin/alerts/evaluate', async (req, res) => res.json(await adminApi.evaluateAlertRulesAdmin(req)));
app.post('/api/admin/health-checks/run', async (req, res) => res.json(await adminApi.runHealthCheckAdmin(req)));
app.get('/api/admin/cleanup/export', (req, res) => {
  const payload = adminApi.exportCleanupAdmin(req);
  res.set('Content-Type', 'application/json; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="flowteams-cleanup-exports.json"');
  res.send(JSON.stringify(payload, null, 2));
});
app.get('/api/admin/logs', (req, res) => res.json(adminApi.getLogsAdmin(req)));
app.post('/api/admin/logs/preview', (req, res) => res.json(adminApi.previewLogsAdmin(req)));
app.patch('/api/admin/logs/settings', (req, res) => res.json(adminApi.updateLogSettingsAdmin(req)));
app.post('/api/admin/logs/delete', adminDangerLimiter, (req, res) => res.json(adminApi.runLogsAdmin(req)));
app.get('/api/admin/users', (req, res) => res.json(adminApi.listUsers(req)));
app.patch('/api/admin/users/:id', (req, res) => res.json(adminApi.updateUser(req)));
app.delete('/api/admin/users/:id', adminDangerLimiter, (req, res) => res.json(adminApi.deleteUser(req)));
app.post('/api/admin/users/:id/reset-link', async (req, res) => {
  const admin = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!admin || admin.role !== 'admin' || admin.disabled) throw httpError(403, 'You do not have permission to do that.');
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password || !verifyPassword(password, admin.password_hash)) throw httpError(400, 'Your password is incorrect.');
  if (admin.totp_enabled) {
    const totp = typeof req.body?.totp === 'string' ? req.body.totp.trim() : '';
    if (!verifyTotp(admin.totp_secret, totp)) throw httpError(400, 'The authenticator code is incorrect.');
  }
  const target = db.prepare('SELECT id, email, name, disabled FROM users WHERE id = ?').get(String(req.params.id || ''));
  if (!target) throw httpError(404, 'User not found.');
  const link = resetLinkFor(target.id, requestIp(req) || 'admin', process.env, `${req.protocol}://${req.get('host')}`);
  audit(null, admin, 'admin.password_reset_link_created', 'user', target.id, `Created a one-time reset link for ${target.name}`, requestIp(req));
  notifySecurityAlert('admin_reset_link', 'An admin created a one-time password reset link for a user.');
  res.set('Cache-Control', 'no-store');
  res.json({ url: link.url, expiresAt: link.expiresAt, expiresMinutes: link.expiresMinutes });
});

app.get('/api/admin/workflows', (req, res) => res.json(adminApi.listWorkflows(req)));
app.post('/api/admin/workflows/:id/toggle', (req, res) => res.json(adminApi.toggleWorkflow(req)));
app.post('/api/admin/workflows/:id/regenerate', (req, res) => res.json(adminApi.regenerateWorkflow(req)));
app.get('/api/admin/feedback', (req, res) => res.json(adminApi.listFeedback(req)));
app.get('/api/admin/feedback.csv', (req, res) => {
  const { csv, filename } = adminApi.loadFeedbackCsv(req);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
});
app.get('/api/admin/audit', (req, res) => res.json(adminApi.listAudit(req)));
app.get('/api/admin/2fa/status', (req, res) => res.json(adminApi.twoFactorStatus(req)));
app.post('/api/admin/2fa/setup', (req, res) => res.json(adminApi.twoFactorSetup(req)));
app.post('/api/admin/2fa/enable', (req, res) => res.json(adminApi.twoFactorEnable(req)));
app.post('/api/admin/2fa/disable', (req, res) => res.json(adminApi.twoFactorDisable(req)));

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: errorMessages.auth });
  return next();
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

function userOut(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    createdAt: user.createdAt,
    role: user.role === 'admin' ? 'admin' : 'user',
    twoFactorEnabled: Boolean(user.twoFactorEnabled ?? user.totp_enabled),
  };
}

// Failed sign-in lockout with backoff. Keyed by IP + e-mail hash; expires after 15 minutes.
const loginFailures = new Map();
function loginKey(req, email) {
  return `${requestIp(req) || 'unknown'}|${sha256(email).slice(0, 24)}`;
}
function loginLocked(key) {
  const rec = loginFailures.get(key);
  if (!rec) return false;
  const now = Date.now();
  if (rec.lockedUntil && rec.lockedUntil > now) return true;
  if (rec.windowStart + 15 * 60 * 1000 < now) loginFailures.delete(key);
  return false;
}
function noteLoginFailure(key, req) {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  let rec = loginFailures.get(key);
  if (!rec || rec.windowStart !== windowStart) rec = { windowStart, count: 0, lockedUntil: 0, eventSent: false };
  rec.count += 1;
  if (rec.count >= 5) {
    rec.lockedUntil = now + Math.min(windowMs, 60000 * (2 ** Math.min(4, rec.count - 5)));
    if (!rec.eventSent) {
      rec.eventSent = true;
      try {
        audit(null, null, 'security.login_locked', 'ip', '', 'Failed sign-in threshold reached; sign-in temporarily locked', requestIp(req));
      } catch { /* security logging must never block the response */ }
    }
  }
  loginFailures.set(key, rec);
  if (loginFailures.size > 5000) {
    for (const [entryKey, value] of loginFailures) if (value.windowStart !== windowStart) loginFailures.delete(entryKey);
  }
}

app.post('/api/auth/signup', authLimiter, (req, res) => {
  const name = cleanName(req.body?.name, 80);
  const email = normalizeEmail(req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!name) throw httpError(400, 'Enter your name.');
  if (!isValidEmail(email)) throw httpError(400, 'Enter a valid email address, like name@company.com.');
  if (password.length < 8) throw httpError(400, 'Your password must have at least 8 characters.');
  if (password.length > 200) throw httpError(400, 'Your password is too long.');
  if (isWeakPassword(password, email, name)) {
    throw httpError(400, 'Choose a stronger password with letters and numbers. Do not use common words or your name or e-mail.');
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) throw httpError(409, 'We could not create an account with those details. Try signing in instead.');

  const id = newId('usr_');
  const now = Date.now();
  try {
    db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(id, email, name, hashPassword(password), now);
  } catch (error) {
    if (String(error?.code || '').includes('SQLITE_CONSTRAINT')) {
      throw httpError(409, 'We could not create an account with those details. Try signing in instead.');
    }
    throw error;
  }
  // Sign-up always creates a normal user session, never an admin.
  createSession(req, res, id, 'user');
  audit(null, { id, name }, 'auth.signup', 'user', id, 'Account created', requestIp(req));
  // Post the new-account alert to #new-accounts. A missing/disabled workflow must not block sign-up.
  try {
    notifyNewAccount({ id, name, email, createdAt: now });
  } catch (error) {
    console.warn('[flowteams] new-account alert failed:', error?.message || 'error');
  }
  res.status(201).json({ user: userOut({ id, email, name, createdAt: now, role: 'user' }) });
});

app.post('/api/auth/login', authLimiter, (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!email || !password) throw httpError(400, 'Enter your email and password.');
  const key = loginKey(req, email);
  if (loginLocked(key)) {
    throw httpError(429, 'Too many sign-in attempts. Please wait a few minutes and try again.');
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    noteLoginFailure(key, req);
    throw httpError(401, 'Email or password is incorrect.');
  }
  if (user.disabled) throw httpError(403, 'This account has been disabled.');
  if (user.role === 'admin' && user.totp_enabled) {
    const totp = typeof req.body?.totp === 'string' ? req.body.totp.trim() : '';
    if (!totp) {
      return res.status(401).json({ error: 'Enter the 6-digit code from your authenticator app.', twoFactorRequired: true });
    }
    if (!verifyTotp(user.totp_secret, totp)) {
      noteLoginFailure(key, req);
      return res.status(401).json({ error: 'The authenticator code is incorrect.', twoFactorRequired: true });
    }
  }
  loginFailures.delete(key);
  createSession(req, res, user.id, user.role === 'admin' ? 'admin' : 'user');
  audit(null, user, 'auth.signin', 'user', user.id, user.role === 'admin' ? 'Signed in as admin' : 'Signed in', requestIp(req));
  res.json({ user: userOut(user) });
});

// Password reset: forgot always gives the same answer and a similar delay.
app.post('/api/auth/forgot', authLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const started = Date.now();
  const email = normalizeEmail(req.body?.email);
  const ip = requestIp(req) || 'unknown';
  const honeypot = typeof req.body?.[RESET_HONEYPOT_FIELD] === 'string' ? req.body[RESET_HONEYPOT_FIELD].trim() : '';
  const wait = async () => {
    const remaining = 450 - (Date.now() - started);
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
  };
  if (honeypot) { await wait(); return res.json({ message: FORGOT_MESSAGE }); }
  const ipRate = checkResetRate('ip', ip);
  if (!ipRate.allowed) {
    await wait();
    res.set('Retry-After', String(ipRate.retryAfter));
    return res.status(429).json({ error: 'Too many reset requests. Try again later.' });
  }
  if (isValidEmail(email)) {
    const emailRate = checkResetRate('email', email);
    if (!emailRate.allowed) {
      await wait();
      res.set('Retry-After', String(emailRate.retryAfter));
      return res.status(429).json({ error: 'Too many reset requests. Try again later.' });
    }
    const user = db.prepare('SELECT id, email, name, disabled FROM users WHERE email = ?').get(email);
    if (user && !user.disabled) {
      if (emailConfigured(process.env)) {
        const origin = resetOrigin(process.env, `${req.protocol}://${req.get('host')}`);
        const link = resetLinkFor(user.id, ip, process.env, `${req.protocol}://${req.get('host')}`);
        await sendResetEmail({ to: user.email, url: link.url, expiresMinutes: link.expiresMinutes, origin, env: process.env });
        audit(null, { id: user.id, name: user.name }, 'auth.password_reset_requested', 'user', user.id, 'Password reset requested', ip);
        notifySecurityAlert('reset_requested', 'A password reset was requested for an account.');
      } else {
        // Do not replace an existing reset link or log a request that cannot be delivered.
        console.warn('[flowteams] password reset skipped: no email provider key is set');
      }
    }
  }
  await wait();
  return res.json({ message: FORGOT_MESSAGE });
});

app.post('/api/auth/reset', authLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const ip = requestIp(req) || 'unknown';
  const ipRate = checkResetRate('reset-ip', ip);
  if (!ipRate.allowed) {
    res.set('Retry-After', String(ipRate.retryAfter));
    return res.status(429).json({ error: 'Too many reset attempts. Try again later.' });
  }
  try {
    await applyPasswordReset(String(req.body?.token || ''), typeof req.body?.password === 'string' ? req.body.password : '', ip);
    return res.json({ ok: true, message: 'Password updated. Sign in with your new password.' });
  } catch (error) {
    if (error?.expose) return res.status(error.status || 400).json({ error: error.message });
    return res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new link.' });
  }
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  audit(null, req.user, 'auth.signout', 'user', req.user.id, 'Signed out', requestIp(req));
  destroySession(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ user: userOut(req.user) });
});

// The browser client asks for a realtime ticket on every deployment. On this Node
// server the ticket just points back at the same-origin /ws socket, which checks
// the session cookie on upgrade. Freebuff Sites uses its managed realtime rooms.
app.post('/api/realtime/ticket', requireAuth, (req, res) => {
  const room = typeof req.body?.room === 'string' ? req.body.room : '';
  if (room && room !== `user:${req.user.id}`) return res.status(403).json({ error: 'You cannot subscribe to that room.' });
  const proto = req.protocol === 'https' ? 'wss' : 'ws';
  res.set('Cache-Control', 'private, no-store');
  return res.json({ ticket: newToken(16), expiresAt: Date.now() + 30000, websocketUrl: `${proto}://${req.get('host')}/ws` });
});

function bootstrapFor(req) {
  const teams = db.prepare(`
    SELECT t.id, t.name, t.description, t.privacy, t.avatar_color AS avatarColor, t.created_by AS createdBy, t.created_at AS createdAt, tm.role,
      (SELECT COUNT(*) FROM team_members x WHERE x.team_id = t.id) AS memberCount
    FROM teams t JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = ?
    ORDER BY t.created_at ASC
  `).all(req.user.id);
  const channels = visibleChannelsForUser(req.user.id);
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
      isManager: team.role === 'Owner' || channel.created_by === req.user.id,
      isOwner: team.role === 'Owner',
      canCreate: team.role === 'Owner',
      memberCount: channel.member_count ?? undefined,
    });
  }
  return { user: userOut(req.user), teams: [...teamMap.values()] };
}

app.get('/api/bootstrap', requireAuth, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(bootstrapFor(req));
});

app.patch('/api/me', requireAuth, (req, res) => {
  const name = cleanName(req.body?.name, 80);
  if (!name) throw httpError(400, 'Enter your name.');
  if (name !== req.user.name) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, req.user.id);
  res.json({ user: { ...userOut(req.user), name } });
});

app.post('/api/me/password', requireAuth, authLimiter, (req, res) => {
  const current = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const next = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (!current || !next) throw httpError(400, 'Enter your current password and a new password.');
  if (next.length < 8) throw httpError(400, 'Your new password must have at least 8 characters.');
  if (next.length > 200) throw httpError(400, 'Your new password is too long.');
  if (isWeakPassword(next, req.user.email, req.user.name)) {
    throw httpError(400, 'Choose a stronger password with letters and numbers. Do not use common words or your name or e-mail.');
  }
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!row || !verifyPassword(current, row.password_hash)) throw httpError(400, 'Your current password is incorrect.');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), req.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user.id);
  createSession(req, res, req.user.id, req.user.role === 'admin' ? 'admin' : 'user');
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

function findInvite(token) {
  return db.prepare(`
    SELECT i.*, t.name AS team_name,
      (SELECT COUNT(*) FROM team_members tm WHERE tm.team_id = t.id) AS member_count
    FROM team_invites i JOIN teams t ON t.id = i.team_id
    WHERE i.token = ?
  `).get(String(token || ''));
}

function inviteIsValid(invite) {
  return !!invite && !invite.revoked_at && invite.expires_at > Date.now();
}

app.get('/api/invites/:token', (req, res) => {
  const invite = findInvite(req.params.token);
  if (!inviteIsValid(invite)) throw httpError(404, 'This invite link is invalid or has expired. Ask a team Owner for a new link.');
  res.json({ teamName: invite.team_name, memberCount: invite.member_count, expiresAt: invite.expires_at });
});

app.post('/api/invites/:token/accept', requireAuth, (req, res) => {
  const invite = findInvite(req.params.token);
  if (!inviteIsValid(invite)) throw httpError(404, 'This invite link is invalid or has expired. Ask a team Owner for a new link.');
  const existing = teamMembership(invite.team_id, req.user.id);
  if (existing) return res.json({ ok: true, teamId: invite.team_id, teamName: invite.team_name, alreadyMember: true });
  db.prepare('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(invite.team_id, req.user.id, 'Member', Date.now());
  audit(invite.team_id, req.user, 'member.joined', 'user', req.user.id, `${req.user.name} joined by invite`, requestIp(req));
  broadcastTeam(invite.team_id, { type: 'team.changed', teamId: invite.team_id, reason: 'member_joined' });
  return res.json({ ok: true, teamId: invite.team_id, teamName: invite.team_name, alreadyMember: false });
});

// ---------------------------------------------------------------------------
// Teams and members
// ---------------------------------------------------------------------------

function requireTeamMember(req, teamId) {
  const member = teamMembership(teamId, req.user.id);
  if (!member) throw httpError(404, 'Team not found, or you are not a member.');
  return member;
}

function requireTeamOwner(req, teamId) {
  const member = teamMembership(teamId, req.user.id);
  if (!member) throw httpError(404, 'Team not found, or you are not a member.');
  if (member.role !== 'Owner') throw httpError(403, 'Only team Owners can do that.');
  return member;
}

function teamNameTaken(userId, name, exceptId = '') {
  return !!db.prepare(`
    SELECT 1 FROM teams t JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = ?
    WHERE lower(t.name) = lower(?) AND t.id != ?
  `).get(userId, name, exceptId);
}

function cleanTeamFields(body, fallback = {}) {
  const description = body?.description !== undefined ? cleanText(body.description, 300) : (fallback.description || '');
  const privacy = body?.privacy !== undefined ? (body.privacy === 'public' ? 'public' : 'private') : (fallback.privacy || 'private');
  const rawColor = body?.avatarColor !== undefined ? String(body.avatarColor || '') : (fallback.avatar_color || '');
  const avatarColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor.toLowerCase() : '';
  return { description, privacy, avatarColor };
}

app.post('/api/teams', requireAuth, (req, res) => {
  const name = cleanName(req.body?.name, 80);
  if (!name) throw httpError(400, 'Enter a team name.');
  if (teamNameTaken(req.user.id, name)) throw httpError(409, 'You already have a team with this name.');
  const fields = cleanTeamFields(req.body);
  const id = newId('team_');
  const now = Date.now();
  const channelNameInput = req.body?.channelName === undefined ? '' : cleanChannelName(req.body.channelName || 'General') || 'General';
  let firstChannel = null;
  let inviteToken = null;
  const memberSpecs = Array.isArray(req.body?.members) ? req.body.members.slice(0, 50) : [];
  let addedMembers = 0;
  db.transaction(() => {
    db.prepare('INSERT INTO teams (id, name, description, privacy, avatar_color, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, name, fields.description, fields.privacy, fields.avatarColor, req.user.id, now);
    db.prepare('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(id, req.user.id, 'Owner', now);
    if (channelNameInput) {
      const cid = newId('chn_');
      db.prepare('INSERT INTO channels (id, team_id, name, description, visibility, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(cid, id, channelNameInput, '', 'public', req.user.id, now, now);
      db.prepare('INSERT OR IGNORE INTO channel_members (channel_id, user_id, added_at) VALUES (?, ?, ?)').run(cid, req.user.id, now);
      firstChannel = { id: cid, teamId: id, name: channelNameInput, visibility: 'public' };
    }
    for (const spec of memberSpecs) {
      const memberEmail = normalizeEmail(spec?.email);
      if (!memberEmail || !isValidEmail(memberEmail)) continue;
      const target = db.prepare('SELECT id, name FROM users WHERE email = ?').get(memberEmail);
      if (!target || target.id === req.user.id) continue;
      const role = spec?.role === 'Owner' ? 'Owner' : 'Member';
      const resInsert = db.prepare('INSERT OR IGNORE INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(id, target.id, role, now);
      if (resInsert.changes) addedMembers += 1;
    }
    if (req.body?.inviteEmails?.length || req.body?.generateInvite) {
      inviteToken = newToken(24);
      db.prepare('UPDATE team_invites SET revoked_at = ? WHERE team_id = ? AND revoked_at IS NULL').run(now, id);
      db.prepare('INSERT INTO team_invites (id, team_id, token, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(newId('inv_'), id, inviteToken, req.user.id, now, now + 7 * 24 * 60 * 60 * 1000);
    }
    audit(id, req.user, 'team.created', 'team', id, `Created ${fields.privacy} team "${name}"${firstChannel ? ` with #${firstChannel.name}` : ''}`, requestIp(req));
  })();
  const teamChannels = firstChannel ? [firstChannel] : [];
  res.status(201).json({ team: { id, name, description: fields.description, privacy: fields.privacy, avatarColor: fields.avatarColor, role: 'Owner', createdAt: now, memberCount: 1 + addedMembers, channels: teamChannels }, inviteUrl: inviteToken ? `${publicBase(req)}/join/${inviteToken}` : null });
});

app.patch('/api/teams/:id', requireAuth, (req, res) => {
  requireTeamOwner(req, req.params.id);
  const current = db.prepare('SELECT * FROM teams WHERE id = ?').get(req.params.id);
  if (!current) throw httpError(404, 'Team not found, or you are not a member.');
  const name = req.body?.name !== undefined ? cleanName(req.body.name, 80) : current.name;
  if (!name) throw httpError(400, 'Enter a team name.');
  if (teamNameTaken(req.user.id, name, req.params.id)) throw httpError(409, 'You already have a team with this name.');
  const fields = cleanTeamFields(req.body, current);
  db.prepare('UPDATE teams SET name = ?, description = ?, privacy = ?, avatar_color = ? WHERE id = ?').run(name, fields.description, fields.privacy, fields.avatarColor, req.params.id);
  audit(req.params.id, req.user, 'team.updated', 'team', req.params.id, `Updated team "${name}"`, requestIp(req));
  broadcastTeam(req.params.id, { type: 'team.changed', teamId: req.params.id, reason: 'updated' });
  res.json({ ok: true, name, team: { id: req.params.id, name, description: fields.description, privacy: fields.privacy, avatarColor: fields.avatarColor } });
});

app.delete('/api/teams/:id', requireAuth, (req, res) => {
  requireTeamOwner(req, req.params.id);
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(req.params.id);
  if (!team) throw httpError(404, 'Team not found, or you are not a member.');
  if (cleanName(req.body?.confirmName, 80) !== team.name) throw httpError(400, 'Type the team name exactly to delete it.');
  broadcastTeam(req.params.id, { type: 'team.changed', teamId: req.params.id, reason: 'deleted' });
  db.prepare('DELETE FROM teams WHERE id = ?').run(req.params.id);
  audit(null, req.user, 'team.deleted', 'team', req.params.id, `Deleted team "${team.name}"`, requestIp(req));
  res.json({ ok: true });
});

app.post('/api/teams/:id/members', requireAuth, (req, res) => {
  requireTeamOwner(req, req.params.id);
  const email = normalizeEmail(req.body?.email);
  if (!isValidEmail(email)) throw httpError(400, 'Enter a valid email address.');
  const target = db.prepare('SELECT id, name, email FROM users WHERE email = ?').get(email);
  if (!target) throw httpError(404, 'No account uses that email. Create an invite link instead.');
  if (teamMembership(req.params.id, target.id)) throw httpError(409, 'That person is already in this team.');
  const role = req.body?.role === 'Owner' ? 'Owner' : 'Member';
  db.prepare('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(req.params.id, target.id, role, Date.now());
  audit(req.params.id, req.user, 'member.added', 'user', target.id, `Added ${target.name} as ${role}`, requestIp(req));
  broadcastTeam(req.params.id, { type: 'team.changed', teamId: req.params.id, reason: 'member_added' });
  res.status(201).json({ ok: true, user: { id: target.id, name: target.name, email: target.email, role } });
});

app.get('/api/teams/:id/settings', requireAuth, (req, res) => {
  const membership = requireTeamMember(req, req.params.id);
  const team = db.prepare('SELECT id, name, description, privacy, avatar_color AS avatarColor, created_by AS createdBy, created_at AS createdAt FROM teams WHERE id = ?').get(req.params.id);
  const members = db.prepare(`
    SELECT u.id, u.name, u.email, tm.role, tm.joined_at AS joinedAt
    FROM team_members tm JOIN users u ON u.id = tm.user_id
    WHERE tm.team_id = ? ORDER BY CASE tm.role WHEN 'Owner' THEN 0 ELSE 1 END, u.name COLLATE NOCASE ASC
  `).all(req.params.id);
  let invite = null;
  if (membership.role === 'Owner') {
    const row = db.prepare('SELECT token, expires_at AS expiresAt FROM team_invites WHERE team_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1').get(req.params.id, Date.now());
    if (row) invite = { url: `${publicBase(req)}/join/${row.token}`, expiresAt: row.expiresAt };
  }
  res.json({
    team: { ...team, role: membership.role },
    members,
    invite,
    canManage: membership.role === 'Owner',
  });
});

app.post('/api/teams/:id/invites', requireAuth, (req, res) => {
  requireTeamOwner(req, req.params.id);
  const token = newToken(24);
  const now = Date.now();
  const expiresAt = now + 7 * 24 * 60 * 60 * 1000;
  db.transaction(() => {
    db.prepare('UPDATE team_invites SET revoked_at = ? WHERE team_id = ? AND revoked_at IS NULL').run(now, req.params.id);
    db.prepare('INSERT INTO team_invites (id, team_id, token, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(newId('inv_'), req.params.id, token, req.user.id, now, expiresAt);
    audit(req.params.id, req.user, 'invite.created', 'team', req.params.id, 'Created a new invite link', requestIp(req));
  })();
  res.status(201).json({ url: `${publicBase(req)}/join/${token}`, token, expiresAt });
});

app.patch('/api/teams/:id/members/:userId', requireAuth, (req, res) => {
  requireTeamOwner(req, req.params.id);
  const role = req.body?.role;
  if (!['Owner', 'Member'].includes(role)) throw httpError(400, 'Choose the Owner or Member role.');
  const target = teamMembership(req.params.id, req.params.userId);
  if (!target) throw httpError(404, 'That member is not in this team.');
  if (target.role === 'Owner' && role === 'Member') {
    const owners = db.prepare("SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = 'Owner'").get(req.params.id).n;
    if (owners <= 1) throw httpError(400, 'A team must keep at least one Owner. Make another member an Owner first.');
  }
  db.prepare('UPDATE team_members SET role = ? WHERE team_id = ? AND user_id = ?').run(role, req.params.id, req.params.userId);
  const targetUser = db.prepare('SELECT name FROM users WHERE id = ?').get(req.params.userId);
  audit(req.params.id, req.user, 'member.role_changed', 'user', req.params.userId, `${targetUser?.name || 'Member'} is now ${role}`, requestIp(req));
  broadcastTeam(req.params.id, { type: 'team.changed', teamId: req.params.id, reason: 'role_changed' });
  res.json({ ok: true, role });
});

function removeTeamMember(teamId, userId) {
  const channelIds = db.prepare('SELECT id FROM channels WHERE team_id = ?').all(teamId).map((r) => r.id);
  db.transaction(() => {
    for (const channelId of channelIds) {
      db.prepare('DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?').run(channelId, userId);
      db.prepare('DELETE FROM channel_prefs WHERE channel_id = ? AND user_id = ?').run(channelId, userId);
    }
    db.prepare('DELETE FROM team_members WHERE team_id = ? AND user_id = ?').run(teamId, userId);
  })();
}

app.delete('/api/teams/:id/members/:userId', requireAuth, (req, res) => {
  requireTeamOwner(req, req.params.id);
  const target = teamMembership(req.params.id, req.params.userId);
  if (!target) throw httpError(404, 'That member is not in this team.');
  if (target.role === 'Owner') {
    const owners = db.prepare("SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = 'Owner'").get(req.params.id).n;
    if (owners <= 1) throw httpError(400, 'A team must keep at least one Owner. Make another member an Owner first.');
  }
  const targetUser = db.prepare('SELECT name FROM users WHERE id = ?').get(req.params.userId);
  removeTeamMember(req.params.id, req.params.userId);
  audit(req.params.id, req.user, 'member.removed', 'user', req.params.userId, `Removed ${targetUser?.name || 'a member'} from the team`, requestIp(req));
  broadcastTeam(req.params.id, { type: 'team.changed', teamId: req.params.id, reason: 'member_removed' });
  res.json({ ok: true });
});

app.post('/api/teams/:id/leave', requireAuth, (req, res) => {
  const member = requireTeamMember(req, req.params.id);
  if (member.role === 'Owner') {
    const owners = db.prepare("SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = 'Owner'").get(req.params.id).n;
    if (owners <= 1) throw httpError(400, 'You are the last Owner. Make another member an Owner before you leave.');
  }
  removeTeamMember(req.params.id, req.user.id);
  audit(req.params.id, req.user, 'member.left', 'user', req.user.id, `${req.user.name} left the team`, requestIp(req));
  broadcastTeam(req.params.id, { type: 'team.changed', teamId: req.params.id, reason: 'member_left' });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

function channelNameTaken(teamId, name, exceptId = '') {
  return !!db.prepare('SELECT 1 FROM channels WHERE team_id = ? AND lower(name) = lower(?) AND id != ?').get(teamId, name, exceptId);
}

app.post('/api/channels', requireAuth, (req, res) => {
  const teamId = String(req.body?.teamId || '');
  const membership = teamMembership(teamId, req.user.id);
  if (!membership) throw httpError(404, 'Team not found, or you are not a member.');
  if (membership.role !== 'Owner') throw httpError(403, 'Only team Owners and admins can create channels.');
  const name = cleanChannelName(req.body?.name);
  const description = cleanText(req.body?.description, 300);
  const visibility = req.body?.visibility === 'private' ? 'private' : 'public';
  const postPermission = req.body?.postPermission === 'owners' ? 'owners' : 'everyone';
  if (!name) throw httpError(400, 'Enter a channel name.');
  if (name.length > 80) throw httpError(400, 'Channel names can have at most 80 characters.');
  if (channelNameTaken(teamId, name)) throw httpError(409, 'A channel with this name already exists in the team.');
  const id = newId('chn_');
  const now = Date.now();
  const createWorkflow = Boolean(req.body?.createWorkflow);
  let createdWorkflow = null;
  db.transaction(() => {
    db.prepare('INSERT INTO channels (id, team_id, name, description, visibility, post_permission, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, teamId, name, description, visibility, postPermission, req.user.id, now, now);
    db.prepare('INSERT OR IGNORE INTO channel_members (channel_id, user_id, added_at) VALUES (?, ?, ?)').run(id, req.user.id, now);
    if (createWorkflow) {
      const wfId = newId('wf_');
      const { secret, stored, hash } = newWebhookSecret();
      db.prepare('INSERT INTO workflows (id, team_id, channel_id, name, secret, secret_hash, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)').run(wfId, teamId, id, 'Send webhook alerts to a channel', stored, hash, req.user.id, now, now);
      createdWorkflow = { id: wfId, name: 'Send webhook alerts to a channel', url: workflowUrl(req, { id: wfId, secret }) };
    }
    audit(teamId, req.user, 'channel.created', 'channel', id, `Created ${visibility} channel #${name}${createWorkflow ? ' with webhook workflow' : ''}`, requestIp(req));
  })();
  const access = channelAccess(req.user.id, id);
  const channel = db.prepare('SELECT c.*, (SELECT COUNT(*) FROM channel_members cm WHERE cm.channel_id = c.id) AS member_count FROM channels c WHERE c.id = ?').get(id);
  broadcastTeam(teamId, { type: 'channel.changed', teamId, channelId: id, action: 'created' });
  res.status(201).json({
    channel: mapChannel({ ...channel, muted: 0, hidden: 0, notification_level: 'all' }, { ...access, userId: req.user.id }),
    workflow: createdWorkflow,
  });
});

app.patch('/api/channels/:id', requireAuth, (req, res) => {
  const access = channelAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  if (!access.isOwner && access.channel.created_by !== req.user.id) throw httpError(403, 'Only team Owners and admins can rename this channel.');
  const channel = access.channel;
  const name = req.body?.name !== undefined ? cleanChannelName(req.body.name) : channel.name;
  const description = req.body?.description !== undefined ? cleanText(req.body.description, 300) : channel.description;
  const postPermission = req.body?.postPermission !== undefined ? (req.body.postPermission === 'owners' ? 'owners' : 'everyone') : (channel.post_permission || 'everyone');
  const archived = req.body?.archived !== undefined ? (req.body.archived ? 1 : 0) : Number(channel.archived || 0);
  if (!name) throw httpError(400, 'Enter a channel name.');
  if (name.length > 80) throw httpError(400, 'Channel names can have at most 80 characters.');
  if (channelNameTaken(channel.team_id, name, channel.id)) throw httpError(409, 'A channel with this name already exists in the team.');
  db.prepare('UPDATE channels SET name = ?, description = ?, post_permission = ?, archived = ?, updated_at = ? WHERE id = ?').run(name, description, postPermission, archived, Date.now(), channel.id);
  audit(channel.team_id, req.user, 'channel.updated', 'channel', channel.id, `Updated channel #${name}`, requestIp(req));
  broadcastTeam(channel.team_id, { type: 'channel.changed', teamId: channel.team_id, channelId: channel.id, action: 'updated' });
  res.json({ ok: true, channel: { id: channel.id, name, description, postPermission, archived: !!archived } });
});

app.delete('/api/channels/:id', requireAuth, (req, res) => {
  const access = channelAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  if (!access.isOwner && access.channel.created_by !== req.user.id) throw httpError(403, 'Only team Owners and admins can delete this channel.');
  const channel = access.channel;
  const workflowCount = db.prepare('SELECT COUNT(*) AS n FROM workflows WHERE channel_id = ?').get(channel.id).n;
  audit(channel.team_id, req.user, 'channel.deleted', 'channel', channel.id, `Deleted channel #${channel.name} (${workflowCount} workflow${workflowCount === 1 ? '' : 's'} removed)`, requestIp(req));
  db.prepare('DELETE FROM channels WHERE id = ?').run(channel.id);
  broadcastTeam(channel.team_id, { type: 'channel.changed', teamId: channel.team_id, channelId: channel.id, action: 'deleted' });
  res.json({ ok: true });
});

app.post('/api/channels/:id/prefs', requireAuth, (req, res) => {
  const access = channelAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  const current = db.prepare('SELECT muted, hidden, notification_level FROM channel_prefs WHERE channel_id = ? AND user_id = ?').get(req.params.id, req.user.id) || { muted: 0, hidden: 0, notification_level: 'all' };
  const requestedLevel = ['all', 'mentions', 'mute'].includes(req.body?.notificationLevel) ? req.body.notificationLevel : null;
  const level = requestedLevel || (req.body?.muted !== undefined ? (req.body.muted ? 'mute' : 'all') : (current.notification_level || 'all'));
  const muted = level === 'mute' ? 1 : 0;
  const hidden = req.body?.hidden === undefined ? current.hidden : req.body.hidden ? 1 : 0;
  if (Number(current.muted) === Number(muted) && Number(current.hidden) === Number(hidden) && (current.notification_level || 'all') === level) {
    return res.json({ ok: true, muted: !!muted, hidden: !!hidden, notificationLevel: level });
  }
  db.prepare(`
    INSERT INTO channel_prefs (user_id, channel_id, muted, hidden, notification_level, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, channel_id) DO UPDATE SET muted = excluded.muted, hidden = excluded.hidden, notification_level = excluded.notification_level, updated_at = excluded.updated_at
  `).run(req.user.id, req.params.id, muted, hidden, level, Date.now());
  res.json({ ok: true, muted: !!muted, hidden: !!hidden, notificationLevel: level });
});

app.get('/api/channels/:id/members', requireAuth, (req, res) => {
  const access = channelAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  if (!access.isManager) throw httpError(403, 'Only the channel creator or a team Owner can manage members.');
  const members = db.prepare(`
    SELECT u.id, u.name, u.email, tm.role AS teamRole,
      CASE WHEN cm.user_id IS NULL THEN 0 ELSE 1 END AS inChannel
    FROM team_members tm
    JOIN users u ON u.id = tm.user_id
    LEFT JOIN channel_members cm ON cm.channel_id = ? AND cm.user_id = tm.user_id
    WHERE tm.team_id = ?
    ORDER BY CASE tm.role WHEN 'Owner' THEN 0 ELSE 1 END, u.name COLLATE NOCASE ASC
  `).all(req.params.id, access.channel.team_id);
  res.json({
    channel: { id: access.channel.id, name: access.channel.name, visibility: access.channel.visibility, teamId: access.channel.team_id, createdBy: access.channel.created_by },
    members,
  });
});

app.post('/api/channels/:id/members', requireAuth, (req, res) => {
  const access = channelAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  if (!access.isManager) throw httpError(403, 'Only the channel creator or a team Owner can manage members.');
  if (access.channel.visibility !== 'private') throw httpError(400, 'Public channels already include everyone in the team.');
  const userId = String(req.body?.userId || '');
  if (!teamMembership(access.channel.team_id, userId)) throw httpError(404, 'That person is not a member of the team.');
  db.prepare('INSERT OR IGNORE INTO channel_members (channel_id, user_id, added_at) VALUES (?, ?, ?)').run(req.params.id, userId, Date.now());
  const target = db.prepare('SELECT name FROM users WHERE id = ?').get(userId);
  audit(access.channel.team_id, req.user, 'channel.member_added', 'channel', req.params.id, `Added ${target?.name || 'a member'} to private channel #${access.channel.name}`, requestIp(req));
  broadcastTeam(access.channel.team_id, { type: 'channel.changed', teamId: access.channel.team_id, channelId: req.params.id, action: 'members' });
  res.json({ ok: true });
});

app.delete('/api/channels/:id/members/:userId', requireAuth, (req, res) => {
  const access = channelAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  if (!access.isManager) throw httpError(403, 'Only the channel creator or a team Owner can manage members.');
  if (access.channel.visibility !== 'private') throw httpError(400, 'Public channels already include everyone in the team.');
  if (req.params.userId === access.channel.created_by) throw httpError(400, 'The channel creator cannot be removed.');
  if (req.params.userId === req.user.id) throw httpError(400, 'You cannot remove yourself from the channel.');
  const target = db.prepare('SELECT name FROM users WHERE id = ?').get(req.params.userId);
  db.prepare('DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?').run(req.params.id, req.params.userId);
  audit(access.channel.team_id, req.user, 'channel.member_removed', 'channel', req.params.id, `Removed ${target?.name || 'a member'} from private channel #${access.channel.name}`, requestIp(req));
  broadcastTeam(access.channel.team_id, { type: 'channel.changed', teamId: access.channel.team_id, channelId: req.params.id, action: 'members' });
  res.json({ ok: true });
});

app.get('/api/channels/:id/alerts', requireAuth, (req, res) => {
  const access = channelAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
  const before = Number.parseInt(req.query.before, 10);
  const rows = Number.isFinite(before) && before > 0
    ? db.prepare('SELECT * FROM alerts WHERE channel_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(req.params.id, before, limit + 1)
    : db.prepare('SELECT * FROM alerts WHERE channel_id = ? ORDER BY id DESC LIMIT ?').all(req.params.id, limit + 1);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  res.set('Cache-Control', 'no-store');
  res.json({ alerts: page.map(serializeAlertRow), hasMore });
});

app.post('/api/channels/:id/test-alert', requireAuth, (req, res) => {
  const access = channelAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Channel not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can send test alerts. Webhook links are visible to Owners only.');
  const stage = String(req.query?.stage || '');
  if (stage === 'request') return res.status(202).json({ ok: true, stage: 'request' });
  const workflow = db.prepare('SELECT * FROM workflows WHERE channel_id = ? AND active = 1 ORDER BY created_at ASC LIMIT 1').get(req.params.id);
  if (!workflow) throw httpError(409, 'This channel has no active workflow. Create one or turn its workflow on first.');
  if (stage === 'workflow' || stage === 'check') {
    return res.json({ ok: true, stage: 'workflow', workflowId: workflow.id, workflowName: workflow.name });
  }
  const testPayload = buildTestPayload(workflow.name, access.channel.name);
  const result = runWebhook(workflow, { raw: JSON.stringify(testPayload), source: 'test' });
  if (!result.ok) return res.status(result.code === 403 ? 409 : result.code).json({ error: result.error });
  return res.status(202).json({ ok: true, alert: result.alert, runId: result.runId, message: 'Test alert sent.' });
});

app.post('/api/alerts/:id/submit', requireAuth, (req, res) => {
  const access = alertAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Alert not found, or you do not have access.');
  const actionId = cleanText(req.body?.actionId, 100) || 'submit';
  const data = req.body?.data && typeof req.body.data === 'object' && !Array.isArray(req.body.data) ? req.body.data : {};
  const dataJson = JSON.stringify(data);
  if (dataJson.length > 32 * 1024) throw httpError(413, 'The form response is too large.');
  const inserted = db.prepare('INSERT INTO card_submissions (alert_id, user_id, action_id, data, created_at) VALUES (?, ?, ?, ?, ?)').run(access.alert.id, req.user.id, actionId, dataJson, Date.now());
  res.status(201).json({ ok: true, submissionId: Number(inserted.lastInsertRowid) });
});

// ---------------------------------------------------------------------------
// Workflows
// ---------------------------------------------------------------------------

function workflowWithNames(workflowId) {
  return db.prepare(`
    SELECT w.*, t.name AS team_name, c.name AS channel_name, c.visibility AS channel_visibility
    FROM workflows w JOIN teams t ON t.id = w.team_id JOIN channels c ON c.id = w.channel_id
    WHERE w.id = ?
  `).get(workflowId);
}

function listWorkflowsForUser(userId, req, { teamId = '', channelId = '', q = '' } = {}) {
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
  const rows = db.prepare(`
    SELECT w.*, t.name AS team_name, c.name AS channel_name, c.visibility AS channel_visibility, tm.role AS team_role
    FROM workflows w
    JOIN channels c ON c.id = w.channel_id
    JOIN teams t ON t.id = w.team_id
    JOIN team_members tm ON tm.team_id = w.team_id AND tm.user_id = ?
    WHERE ${conditions.join(' AND ')}
    ORDER BY w.created_at DESC
    LIMIT 100
  `).all(userId, ...params);
  return rows.map((row) => {
    const canManage = row.team_role === 'Owner';
    return serializeWorkflow(row, { includeUrl: { canManage, url: canManage ? workflowUrl(req, row) : null } });
  });
}

function accessibleChannelsForSetup(req, teamId) {
  const membership = teamMembership(teamId, req.user.id);
  if (!membership || membership.role !== 'Owner') return [];
  const rows = db.prepare(`
    SELECT c.id, c.name, c.visibility FROM channels c
    WHERE c.team_id = ? AND (c.visibility = 'public' OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?))
    ORDER BY c.name COLLATE NOCASE ASC
  `).all(teamId, req.user.id);
  return rows.map((r) => ({ id: r.id, name: r.name, visibility: r.visibility }));
}

app.get('/api/workflows', requireAuth, (req, res) => {
  const channelId = String(req.query.channelId || '');
  if (channelId && !channelAccess(req.user.id, channelId)) throw httpError(404, 'Channel not found, or you do not have access.');
  res.set('Cache-Control', 'no-store');
  res.json({ workflows: listWorkflowsForUser(req.user.id, req, { teamId: String(req.query.teamId || ''), channelId, q: cleanText(req.query.q, 80) }) });
});

app.get('/api/workflows/setup-options', requireAuth, (req, res) => {
  const teams = db.prepare(`
    SELECT t.id, t.name FROM teams t JOIN team_members tm ON tm.team_id = t.id
    WHERE tm.user_id = ? AND tm.role = 'Owner' ORDER BY t.name COLLATE NOCASE ASC
  `).all(req.user.id);
  const channelsByTeam = {};
  for (const team of teams) channelsByTeam[team.id] = accessibleChannelsForSetup(req, team.id);
  res.json({ teams, channelsByTeam });
});

app.post('/api/workflows', requireAuth, (req, res) => {
  const teamId = String(req.body?.teamId || '');
  const channelId = String(req.body?.channelId || '');
  if (!teamId || !channelId) throw httpError(400, 'Choose a team and a channel for this workflow.');
  const membership = teamMembership(teamId, req.user.id);
  if (!membership) throw httpError(404, 'Team not found, or you are not a member.');
  if (membership.role !== 'Owner') throw httpError(403, 'Only team Owners can set up workflows. Ask an Owner to create it.');
  const access = channelAccess(req.user.id, channelId);
  if (!access || access.channel.team_id !== teamId) throw httpError(404, 'That channel is not available in the selected team.');
  const name = cleanName(req.body?.name, 80) || 'Send webhook alerts to a channel';
  const id = newId('wf_');
  const { secret, stored, hash } = newWebhookSecret();
  const now = Date.now();
  db.transaction(() => {
    db.prepare('INSERT INTO workflows (id, team_id, channel_id, name, secret, secret_hash, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)').run(id, teamId, channelId, name, stored, hash, req.user.id, now, now);
    audit(teamId, req.user, 'workflow.created', 'workflow', id, `Created workflow "${name}" for #${access.channel.name}`, requestIp(req));
  })();
  const workflow = workflowWithNames(id);
  broadcastTeam(teamId, { type: 'workflow.changed', teamId, channelId, workflowId: id, action: 'created' });
  res.status(201).json({
    workflow: serializeWorkflow(workflow, { includeUrl: { canManage: true, url: workflowUrl(req, { id, secret }) } }),
  });
});

app.get('/api/workflows/:id', requireAuth, (req, res) => {
  const access = workflowAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  const workflow = workflowWithNames(req.params.id);
  const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
  const before = Number.parseInt(req.query.before, 10);
  const rows = Number.isFinite(before) && before > 0
    ? db.prepare('SELECT * FROM runs WHERE workflow_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(req.params.id, before, limit + 1)
    : db.prepare('SELECT * FROM runs WHERE workflow_id = ? ORDER BY id DESC LIMIT ?').all(req.params.id, limit + 1);
  const hasMore = rows.length > limit;
  const runs = rows.slice(0, limit).map(serializeRunRow);
  res.set('Cache-Control', 'no-store');
  res.json({
    workflow: serializeWorkflow(workflow, { includeUrl: { canManage: access.isOwner, url: access.isOwner ? workflowUrl(req, access.workflow) : null } }),
    runs,
    runsHasMore: hasMore,
  });
});

app.patch('/api/workflows/:id', requireAuth, (req, res) => {
  const access = workflowAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can edit workflows.');
  const current = access.workflow;
  const nextTeamId = String(req.body?.teamId || current.team_id);
  const nextChannelId = String(req.body?.channelId || current.channel_id);
  const nextName = req.body?.name !== undefined ? cleanName(req.body.name, 80) : current.name;
  if (!nextName) throw httpError(400, 'Enter a workflow name.');
  if (nextTeamId !== current.team_id && !isTeamOwner(nextTeamId, req.user.id)) {
    throw httpError(403, 'You can only move a workflow to a team where you are an Owner.');
  }
  const nextAccess = channelAccess(req.user.id, nextChannelId);
  if (!nextAccess || nextAccess.channel.team_id !== nextTeamId) throw httpError(404, 'That channel is not available in the selected team.');
  if (nextTeamId === current.team_id && nextChannelId === current.channel_id && nextName === current.name) {
    const unchanged = workflowWithNames(current.id);
    return res.json({ workflow: serializeWorkflow(unchanged, { includeUrl: { canManage: isTeamOwner(nextTeamId, req.user.id), url: isTeamOwner(nextTeamId, req.user.id) ? workflowUrl(req, unchanged) : null } }) });
  }
  const now = Date.now();
  db.prepare('UPDATE workflows SET team_id = ?, channel_id = ?, name = ?, updated_at = ? WHERE id = ?').run(nextTeamId, nextChannelId, nextName, now, current.id);
  audit(nextTeamId, req.user, 'workflow.updated', 'workflow', current.id, `Updated workflow "${nextName}" for #${nextAccess.channel.name}`, requestIp(req));
  broadcastTeams([current.team_id, nextTeamId], { type: 'workflow.changed', teamId: nextTeamId, channelId: nextChannelId, workflowId: current.id, action: 'updated' });
  const workflow = workflowWithNames(current.id);
  res.json({
    workflow: serializeWorkflow(workflow, {
      includeUrl: { canManage: isTeamOwner(nextTeamId, req.user.id), url: isTeamOwner(nextTeamId, req.user.id) ? workflowUrl(req, workflow) : null },
    }),
  });
});

app.delete('/api/workflows/:id', requireAuth, (req, res) => {
  const access = workflowAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can delete workflows.');
  const workflow = access.workflow;
  db.prepare('DELETE FROM workflows WHERE id = ?').run(workflow.id);
  audit(workflow.team_id, req.user, 'workflow.deleted', 'workflow', workflow.id, `Deleted workflow "${workflow.name}". Its webhook URL stopped working.`, requestIp(req));
  broadcastTeams([workflow.team_id], { type: 'workflow.changed', teamId: workflow.team_id, channelId: workflow.channel_id, workflowId: workflow.id, action: 'deleted' });
  res.json({ ok: true });
});

app.post('/api/workflows/:id/toggle', requireAuth, (req, res) => {
  const access = workflowAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can turn workflows on or off.');
  const next = access.workflow.active ? 0 : 1;
  db.prepare('UPDATE workflows SET active = ?, updated_at = ? WHERE id = ?').run(next, Date.now(), access.workflow.id);
  const workflow = workflowWithNames(access.workflow.id);
  audit(access.workflow.team_id, req.user, next ? 'workflow.turned_on' : 'workflow.turned_off', 'workflow', workflow.id, `${next ? 'Turned on' : 'Turned off'} workflow "${workflow.name}"`, requestIp(req));
  broadcastTeam(access.workflow.team_id, { type: 'workflow.changed', teamId: access.workflow.team_id, channelId: access.workflow.channel_id, workflowId: workflow.id, action: next ? 'turned_on' : 'turned_off' });
  res.json({
    workflow: serializeWorkflow(workflow, {
      includeUrl: { canManage: true, url: workflowUrl(req, { id: workflow.id, secret: access.workflow.secret }) },
    }),
  });
});

app.post('/api/workflows/:id/regenerate', requireAuth, (req, res) => {
  const access = workflowAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can regenerate a webhook link.');
  const { secret, stored, hash } = newWebhookSecret();
  db.prepare('UPDATE workflows SET secret = ?, secret_hash = ?, updated_at = ? WHERE id = ?').run(stored, hash, Date.now(), access.workflow.id);
  audit(access.workflow.team_id, req.user, 'workflow.url_regenerated', 'workflow', access.workflow.id, `Regenerated the webhook URL for "${access.workflow.name}"`, requestIp(req));
  broadcastTeam(access.workflow.team_id, { type: 'workflow.changed', teamId: access.workflow.team_id, channelId: access.workflow.channel_id, workflowId: access.workflow.id, action: 'url_regenerated' });
  res.json({ url: workflowUrl(req, { id: access.workflow.id, secret }) });
});

// Optional per-workflow secret header: when enabled, the URL alone is not enough.
app.post('/api/workflows/:id/header', requireAuth, (req, res) => {
  const access = workflowAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can change webhook security.');
  const enabled = req.body?.enabled !== false;
  if (!enabled) {
    db.prepare('UPDATE workflows SET require_header = 0, header_secret_hash = \'\', updated_at = ? WHERE id = ?').run(Date.now(), access.workflow.id);
    audit(access.workflow.team_id, req.user, 'workflow.header_disabled', 'workflow', access.workflow.id, `Disabled the required secret header for "${access.workflow.name}"`, requestIp(req));
    return res.json({ enabled: false, header: WEBHOOK_HEADER });
  }
  const header = newHeaderSecret();
  db.prepare('UPDATE workflows SET require_header = 1, header_secret_hash = ?, updated_at = ? WHERE id = ?').run(header.hash, Date.now(), access.workflow.id);
  audit(access.workflow.team_id, req.user, 'workflow.header_enabled', 'workflow', access.workflow.id, `Enabled a required secret header for "${access.workflow.name}"`, requestIp(req));
  return res.json({ enabled: true, header: WEBHOOK_HEADER, token: header.secret });
});

app.post('/api/workflows/:id/run', requireAuth, (req, res) => {
  const access = workflowAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can run workflows.');
  const stage = String(req.query?.stage || '');
  if (stage === 'request') return res.status(202).json({ ok: true, stage: 'request' });
  if (!access.workflow.active) throw httpError(409, 'Turn on the workflow before running it.');
  if (stage === 'workflow' || stage === 'check') {
    return res.json({ ok: true, stage: 'workflow', workflowId: access.workflow.id, channelName: access.channel.name });
  }
  const payload = buildTestPayload(access.workflow.name, access.channel.name);
  const result = runWebhook(access.workflow, { raw: JSON.stringify(payload), source: 'run_now' });
  if (!result.ok) return res.status(result.code === 403 ? 409 : result.code).json({ error: result.error });
  broadcastTeam(access.workflow.team_id, { type: 'workflow.changed', teamId: access.workflow.team_id, channelId: access.workflow.channel_id, workflowId: access.workflow.id, action: 'ran' });
  return res.status(202).json({ ok: true, alert: result.alert, runId: result.runId, incidentNumber: result.incidentNumber, message: 'Test alert sent.' });
});

app.post('/api/workflows/:id/runs/:runId/resubmit', requireAuth, (req, res) => {
  const access = workflowAccess(req.user.id, req.params.id);
  if (!access) throw httpError(404, 'Workflow not found, or you do not have access.');
  if (!access.isOwner) throw httpError(403, 'Only team Owners can resubmit runs.');
  const stage = String(req.query?.stage || '');
  if (stage === 'request') return res.json({ ok: true, stage: 'request' });
  const run = db.prepare('SELECT * FROM runs WHERE id = ? AND workflow_id = ?').get(Number.parseInt(req.params.runId, 10) || 0, access.workflow.id);
  if (!run) throw httpError(404, 'Run not found for this workflow.');
  if (stage === 'check') return res.json({ ok: true, stage: 'check', runId: run.id });
  const result = runWebhook(access.workflow, { raw: run.payload, source: 'resubmit' });
  broadcastTeam(access.workflow.team_id, { type: 'workflow.changed', teamId: access.workflow.team_id, channelId: access.workflow.channel_id, workflowId: access.workflow.id, action: 'resubmitted' });
  if (result.ok) {
    return res.json({ ok: true, alert: result.alert, runId: result.runId, incidentNumber: result.incidentNumber, status: result.status, message: 'Alert resubmitted.' });
  }
  return res.json({ ok: false, error: result.error, statusCode: result.code, runId: result.runId });
});

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

app.get('/api/teams/:id/audits', requireAuth, (req, res) => {
  requireTeamOwner(req, req.params.id);
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
  const before = Number.parseInt(req.query.before, 10);
  const rows = Number.isFinite(before) && before > 0
    ? db.prepare('SELECT id, actor_user_id AS actorUserId, actor_name AS actorName, action, target_type AS targetType, target_id AS targetId, detail, created_at AS createdAt FROM audits WHERE team_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(req.params.id, before, limit + 1)
    : db.prepare('SELECT id, actor_user_id AS actorUserId, actor_name AS actorName, action, target_type AS targetType, target_id AS targetId, detail, created_at AS createdAt FROM audits WHERE team_id = ? ORDER BY id DESC LIMIT ?').all(req.params.id, limit + 1);
  const hasMore = rows.length > limit;
  res.json({ audits: rows.slice(0, limit), hasMore });
});

// ---------------------------------------------------------------------------
// API 404 and error handling
// ---------------------------------------------------------------------------

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'This API route does not exist.' });
});

// ---------------------------------------------------------------------------
// Static client + SPA fallback
// ---------------------------------------------------------------------------

const assetsDir = path.join(distDir, 'assets');
if (fs.existsSync(assetsDir)) {
  app.use('/assets', express.static(assetsDir, { immutable: true, maxAge: '1y', fallthrough: true }));
}
app.use(express.static(distDir, { index: false, maxAge: '7d', setHeaders: (res, filePath) => {
  if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
  else res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
} }));

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path.startsWith('/api') || req.path.startsWith('/ws')) return next();
  const indexPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    return res.status(503).type('text/plain').send('FlowTeams is not built yet. Run "npm run build" and restart the server.');
  }
  if (!req.accepts('html')) return next();
  res.set('Cache-Control', 'no-cache');
  return res.sendFile(indexPath);
});

app.use((req, res) => {
  res.status(404).type('text/plain').send('Not found');
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'The request is too large.' });
  }
  if (error?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'The request body is not valid JSON.' });
  }
  if (error?.type === 'charset.unsupported' || error?.type === 'encoding.unsupported') {
    return res.status(400).json({ error: 'The request uses an unsupported text encoding.' });
  }
  const status = Number(error?.status) >= 400 && Number(error?.status) < 600 ? Number(error.status) : 500;
  if (status >= 500) console.error('[flowteams] request failed:', error);
  return res.status(status).json({ error: status >= 500 ? errorMessages.internal : (error?.expose ? error.message : errorMessages.internal) });
});

// ---------------------------------------------------------------------------
// Server startup
// ---------------------------------------------------------------------------

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';

if (process.env.NODE_ENV !== 'test') {
  const server = app.listen(port, host, () => {
    console.log(`FlowTeams listening on http://${host}:${port}`);
  });
  attachRealtime(server);
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 70000;

  // Retry feedback forwards that failed while the webhook was unreachable.
  const feedbackRetryMs = Number(process.env.FEEDBACK_RETRY_MS) > 0 ? Number(process.env.FEEDBACK_RETRY_MS) : 60000;
  const feedbackRetryTimer = setInterval(() => {
    retryPendingFeedback(3).catch(() => {});
  }, feedbackRetryMs);
  feedbackRetryTimer.unref?.();
  retryPendingFeedback(5).catch(() => {});

  // Safe automatic cleanup check: cheap in-memory day guard, runs at most once per UTC day.
  const cleanupTimer = setInterval(() => {
    try { runDailyCleanup(Date.now(), { trigger: 'scheduled' }); } catch { /* never crash the server */ }
    try { maybeRunWeeklyLogCleanup(Date.now()); } catch { /* never crash the server */ }
  }, 15 * 60 * 1000);
  cleanupTimer.unref?.();

  const shutdown = (signal) => {
    console.log(`FlowTeams received ${signal}. Closing.`);
    closeRealtime();
    server.close(() => {
      try { flushBudget(); } catch { /* ignore */ }
      try { flushHourlySummary({ force: true }); } catch { /* ignore */ }
      try { db.close(); } catch { /* ignore */ }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 4000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
