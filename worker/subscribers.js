import { one, many, run, appSecretMaterial } from './db.js';
import { newId, newToken, sha256, safeEqual, normalizeEmail, isValidEmail, requestIp } from './security.js';
import { audit } from './access.js';
import { verifyAdminReauth } from './admin.js';
import { resetOrigin } from './reset.js';
import { sendEmail, getDailyUsage, emailConfigured, dailyEmailCap } from './mailer.js';
import {
  SUBSCRIBE_HONEYPOT_FIELD, SUBSCRIBE_GENERIC_MESSAGE, SUBSCRIBE_NOT_CONFIGURED_NOTICE, SUBSCRIBE_CAP_NOTICE,
  SUBSCRIBE_INVALID_MESSAGE, PENDING_SUBSCRIBER_TTL_MS, SUBSCRIBE_IP_LIMIT, SUBSCRIBE_EMAIL_LIMIT,
  SUBSCRIBE_RATE_WINDOW_MS, MAX_SUBSCRIBERS_DEFAULT, EMAIL_BATCH_SIZE, EMAIL_MAX_PER_RUN,
  confirmationEmail, maintenanceEndedEmail, releaseEmail, pageShell,
} from '../shared/maintenance-policy.js';

function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

function b64url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmacValue(env, value) {
  const material = await appSecretMaterial(env);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(material)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(value)));
  return b64url(new Uint8Array(mac));
}

// Unsubscribe tokens are derived from the subscriber id and the server key; only the
// SHA-256 hash of the token is stored in the database.
export async function unsubscribeTokenFor(env, subscriberId) {
  return `${subscriberId}.${await hmacValue(env, subscriberId)}`;
}

export async function unsubscribeHashFor(env, subscriberId) {
  return sha256(await unsubscribeTokenFor(env, subscriberId));
}

async function checkSubscribeRate(env, kind, rawKey, limit) {
  const now = Date.now();
  const windowStart = Math.floor(now / SUBSCRIBE_RATE_WINDOW_MS) * SUBSCRIBE_RATE_WINDOW_MS;
  const rowKey = `subscribe:${kind}:${(await sha256(rawKey)).slice(0, 32)}`;
  const existing = await one(env, 'SELECT window_start, count FROM auth_rate WHERE key = ?', rowKey);
  const count = existing?.window_start === windowStart ? Number(existing.count) || 0 : 0;
  if (count >= limit) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((windowStart + SUBSCRIBE_RATE_WINDOW_MS - now) / 1000)) };
  }
  await run(env, 'INSERT INTO auth_rate (key, window_start, count) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = excluded.count', rowKey, windowStart, count + 1);
  return { allowed: true };
}

export async function maxSubscribersFor(env) {
  const envValue = Number.parseInt(String(env?.MAX_SUBSCRIBERS || ''), 10);
  const row = await one(env, 'SELECT max_subscribers FROM maintenance_settings WHERE id = 1');
  const stored = Number(row?.max_subscribers) || 0;
  if (stored > 0) return stored;
  return Number.isFinite(envValue) && envValue > 0 ? envValue : MAX_SUBSCRIBERS_DEFAULT;
}

export async function subscriberCounts(env) {
  const total = await one(env, 'SELECT COUNT(*) AS n FROM subscribers');
  const confirmed = await one(env, "SELECT COUNT(*) AS n FROM subscribers WHERE status = 'confirmed'");
  const pending = await one(env, "SELECT COUNT(*) AS n FROM subscribers WHERE status = 'pending'");
  const queue = await one(env, 'SELECT COUNT(*) AS n FROM subscriber_queue');
  return {
    total: Number(total?.n) || 0,
    confirmed: Number(confirmed?.n) || 0,
    pending: Number(pending?.n) || 0,
    queue: Number(queue?.n) || 0,
  };
}

async function confirmationLinks(env, request, subscriberId, confirmToken) {
  const origin = resetOrigin(env, new URL(request.url).origin);
  const confirmUrl = `${origin}/api/maintenance/confirm?token=${encodeURIComponent(confirmToken)}`;
  const unsubscribeUrl = `${origin}/api/maintenance/unsubscribe?token=${encodeURIComponent(await unsubscribeTokenFor(env, subscriberId))}`;
  return { origin, confirmUrl, unsubscribeUrl, logoUrl: `${origin}/logo-mark.svg` };
}

async function sendConfirmation(env, request, { subscriberId, email }) {
  const confirmToken = newToken(32);
  const confirmHash = await sha256(confirmToken);
  await run(env, 'UPDATE subscribers SET confirm_token_hash = ? WHERE id = ?', confirmHash, subscriberId);
  const links = await confirmationLinks(env, request, subscriberId, confirmToken);
  const mail = confirmationEmail({ confirmUrl: links.confirmUrl, unsubscribeUrl: links.unsubscribeUrl, logoUrl: links.logoUrl });
  return sendEmail(env, {
    to: email, subject: mail.subject, html: mail.html, text: mail.text,
    headers: {
      'List-Unsubscribe': `<${links.unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
}

export async function subscribeToUpdates({ request, env, body }) {
  const honeypot = typeof body?.[SUBSCRIBE_HONEYPOT_FIELD] === 'string' ? body[SUBSCRIBE_HONEYPOT_FIELD].trim() : '';
  if (honeypot) return jsonResponse({ ok: true, message: SUBSCRIBE_GENERIC_MESSAGE });

  const email = normalizeEmail(body?.email);
  if (!isValidEmail(email)) return jsonResponse({ error: 'Enter a valid email address.' }, 400);
  const notifyReleases = body?.notifyReleases === true || body?.notifyReleases === 1 || body?.notifyReleases === 'true';

  const ip = requestIp(request) || 'unknown';
  const ipRate = await checkSubscribeRate(env, 'ip', ip, SUBSCRIBE_IP_LIMIT);
  if (!ipRate.allowed) {
    return jsonResponse({ error: 'Too many subscription requests. Please try again later.' }, 429, { 'Retry-After': String(ipRate.retryAfter) });
  }
  const emailRate = await checkSubscribeRate(env, 'email', email, SUBSCRIBE_EMAIL_LIMIT);
  if (!emailRate.allowed) {
    return jsonResponse({ error: 'Too many subscription requests. Please try again later.' }, 429, { 'Retry-After': String(emailRate.retryAfter) });
  }

  const now = Date.now();
  // Remove unconfirmed addresses older than 3 days. This runs only on a write request.
  await run(env, "DELETE FROM subscribers WHERE status = 'pending' AND created_at < ?", now - PENDING_SUBSCRIBER_TTL_MS);

  const max = await maxSubscribersFor(env);
  const total = Number((await one(env, 'SELECT COUNT(*) AS n FROM subscribers'))?.n) || 0;
  const existing = await one(env, 'SELECT * FROM subscribers WHERE email = ?', email);
  if ((!existing || existing.status !== 'confirmed') && total >= max) {
    return jsonResponse({ error: 'The updates list is full right now. Please try again later.' }, 409);
  }

  const configured = emailConfigured(env);
  const usage = await getDailyUsage(env);
  const capFull = configured && usage.count >= usage.cap;
  const notice = !configured ? SUBSCRIBE_NOT_CONFIGURED_NOTICE : capFull ? SUBSCRIBE_CAP_NOTICE : '';
  const base = { ok: true, message: SUBSCRIBE_GENERIC_MESSAGE, emailConfigured: configured };
  if (notice) base.notice = notice;

  if (existing && existing.status === 'confirmed') {
    return jsonResponse(base);
  }

  let subscriberId;
  if (existing) {
    subscriberId = existing.id;
    await run(env, 'UPDATE subscribers SET notify_releases = ? WHERE id = ?', notifyReleases ? 1 : Number(existing.notify_releases) || 0, subscriberId);
  } else {
    subscriberId = newId('sub_');
    const unsubscribeHash = await unsubscribeHashFor(env, subscriberId);
    await run(env, 'INSERT INTO subscribers (id, email, status, notify_releases, created_at, confirmed_at, confirm_token_hash, unsubscribe_token_hash) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)',
      subscriberId, email, 'pending', notifyReleases ? 1 : 0, now, '', unsubscribeHash);
  }

  if (!configured || capFull) return jsonResponse(base);

  const sent = await sendConfirmation(env, request, { subscriberId, email });
  if (sent?.reason === 'daily_cap') {
    return jsonResponse({ ...base, notice: SUBSCRIBE_CAP_NOTICE });
  }
  return jsonResponse(base);
}

export async function confirmSubscription(env, token) {
  const raw = String(token || '').trim();
  if (!raw) return { ok: false, message: SUBSCRIBE_INVALID_MESSAGE };
  const hash = await sha256(raw);
  const row = await one(env, "SELECT id, status FROM subscribers WHERE confirm_token_hash = ? AND status = 'pending'", hash);
  if (!row) return { ok: false, message: SUBSCRIBE_INVALID_MESSAGE };
  await run(env, "UPDATE subscribers SET status = 'confirmed', confirmed_at = ?, confirm_token_hash = '' WHERE id = ?", Date.now(), row.id);
  return { ok: true, message: 'Your subscription is confirmed. You will get FlowTeams updates.' };
}

export async function unsubscribeByToken(env, token) {
  const raw = String(token || '').trim();
  if (!raw) return { ok: false, message: SUBSCRIBE_INVALID_MESSAGE };
  const hash = await sha256(raw);
  const row = await one(env, 'SELECT id FROM subscribers WHERE unsubscribe_token_hash = ?', hash);
  if (!row) return { ok: false, message: SUBSCRIBE_INVALID_MESSAGE };
  await run(env, 'DELETE FROM subscriber_queue WHERE subscriber_id = ?', row.id);
  await run(env, 'DELETE FROM subscribers WHERE id = ?', row.id);
  return { ok: true, message: 'You are unsubscribed. You will not get FlowTeams update emails.' };
}

function wantsJson(request, url) {
  const accept = String(request.headers.get('accept') || '');
  return accept.includes('application/json') || url.searchParams.get('format') === 'json';
}

export async function confirmSubscriptionRoute({ request, env, url }) {
  const result = await confirmSubscription(env, url.searchParams.get('token') || '');
  if (wantsJson(request, url)) return jsonResponse(result, result.ok ? 200 : 400);
  const title = result.ok ? 'Subscription confirmed' : 'Link not valid';
  return new Response(pageShell(title, result.message), {
    status: result.ok ? 200 : 400,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function unsubscribeRoute({ request, env, url }) {
  const result = await unsubscribeByToken(env, url.searchParams.get('token') || '');
  if (wantsJson(request, url)) return jsonResponse(result, result.ok ? 200 : 400);
  const title = result.ok ? 'You are unsubscribed' : 'Link not valid';
  return new Response(pageShell(title, result.message), {
    status: result.ok ? 200 : 400,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

// ---------------------------------------------------------------------------
// Notification queue: small batches within provider limits and the daily cap.
// ---------------------------------------------------------------------------

export async function enqueueNotification(env, { kind, releaseId = '', releasesOnly = false }) {
  const now = Date.now();
  const rows = releasesOnly
    ? await many(env, "SELECT id FROM subscribers WHERE status = 'confirmed' AND notify_releases = 1")
    : await many(env, "SELECT id FROM subscribers WHERE status = 'confirmed'");
  for (const row of rows) {
    await run(env, 'INSERT INTO subscriber_queue (subscriber_id, kind, release_id, created_at, attempts, last_error) VALUES (?, ?, ?, ?, 0, ?)', row.id, kind, releaseId, now, '');
  }
  return rows.length;
}

async function queueRemaining(env) {
  const row = await one(env, 'SELECT COUNT(*) AS n FROM subscriber_queue');
  return Number(row?.n) || 0;
}

function releaseWithItems(env, releaseId) {
  return (async () => {
    const release = await one(env, "SELECT * FROM releases WHERE id = ? AND status = 'published' AND hidden = 0", releaseId);
    if (!release) return null;
    const items = await many(env, 'SELECT category, text, description FROM release_items WHERE release_id = ? ORDER BY position ASC, id ASC', releaseId);
    return {
      id: release.id, version: release.version, title: release.title, date: release.date,
      items: items.map((item) => ({ category: item.category, text: item.text, description: item.description || '' })),
    };
  })();
}

export async function processQueue(env, { origin, limit = EMAIL_MAX_PER_RUN } = {}) {
  const result = { sent: 0, failed: 0, remaining: 0, capReached: false, reason: '' };
  if (!emailConfigured(env)) {
    result.remaining = await queueRemaining(env);
    result.reason = 'not_configured';
    return result;
  }
  const batch = Math.max(1, Math.min(EMAIL_MAX_PER_RUN, Number(limit) || EMAIL_MAX_PER_RUN));
  let processed = 0;
  while (processed < batch) {
    const item = await one(env, `
      SELECT q.id AS queueId, q.kind, q.release_id AS releaseId, s.id AS subscriberId, s.email
      FROM subscriber_queue q JOIN subscribers s ON s.id = q.subscriber_id AND s.status = 'confirmed'
      ORDER BY q.id ASC LIMIT 1
    `);
    if (!item) break;
    processed += 1;
    const usage = await getDailyUsage(env);
    if (usage.count >= usage.cap) {
      result.capReached = true;
      break;
    }
    const unsubscribeUrl = `${origin}/api/maintenance/unsubscribe?token=${encodeURIComponent(await unsubscribeTokenFor(env, item.subscriberId))}`;
    let mail = null;
    if (item.kind === 'maintenance_back') {
      mail = maintenanceEndedEmail({ origin, unsubscribeUrl, logoUrl: `${origin}/logo-mark.svg` });
    } else if (item.kind === 'release') {
      const release = await releaseWithItems(env, item.releaseId);
      if (!release) {
        await run(env, 'DELETE FROM subscriber_queue WHERE id = ?', item.queueId);
        continue;
      }
      mail = releaseEmail({ release, origin, unsubscribeUrl, logoUrl: `${origin}/logo-mark.svg` });
    }
    if (!mail) {
      await run(env, 'DELETE FROM subscriber_queue WHERE id = ?', item.queueId);
      continue;
    }
    const sent = await sendEmail(env, {
      to: item.email, subject: mail.subject, html: mail.html, text: mail.text,
      headers: {
        'List-Unsubscribe': `<${unsubscribeUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });
    if (sent.sent) {
      await run(env, 'DELETE FROM subscriber_queue WHERE id = ?', item.queueId);
      result.sent += 1;
    } else if (sent.reason === 'daily_cap') {
      result.capReached = true;
      break;
    } else {
      await run(env, 'UPDATE subscriber_queue SET attempts = attempts + 1, last_error = ? WHERE id = ?', String(sent.reason || 'send_failed').slice(0, 120), item.queueId);
      result.failed += 1;
      result.reason = sent.reason || 'send_failed';
      break;
    }
  }
  result.remaining = await queueRemaining(env);
  return result;
}

export async function notifyMaintenanceEnded(env, origin) {
  const queued = await enqueueNotification(env, { kind: 'maintenance_back' });
  const processed = await processQueue(env, { origin, limit: EMAIL_MAX_PER_RUN });
  return { queued, ...processed };
}

export async function notifyReleasePublished(env, { releaseId, origin }) {
  const queued = await enqueueNotification(env, { kind: 'release', releaseId, releasesOnly: true });
  const processed = await processQueue(env, { origin, limit: EMAIL_MAX_PER_RUN });
  return { queued, ...processed };
}

// ---------------------------------------------------------------------------
// Admin > Subscribers
// ---------------------------------------------------------------------------

function likeValue(value) {
  return `%${String(value).toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
}

function publicSubscriber(row) {
  return {
    id: row.id,
    email: row.email,
    status: row.status === 'confirmed' ? 'confirmed' : 'pending',
    notifyReleases: !!row.notify_releases,
    createdAt: Number(row.created_at) || 0,
    confirmedAt: row.confirmed_at ? Number(row.confirmed_at) : null,
  };
}

export async function listSubscribers({ env, request }) {
  const url = new URL(request.url);
  const search = String(url.searchParams.get('search') || '').trim().slice(0, 120);
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(5, Number.parseInt(url.searchParams.get('limit') || '25', 10) || 25));
  const offset = (page - 1) * pageSize;
  const where = search ? "WHERE email LIKE ? ESCAPE '\\'" : '';
  const params = search ? [likeValue(search)] : [];
  const rows = await many(env, `SELECT id, email, status, notify_releases, created_at, confirmed_at FROM subscribers ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...params, pageSize + 1, offset);
  const hasMore = rows.length > pageSize;
  const usage = await getDailyUsage(env);
  return {
    rows: rows.slice(0, pageSize).map(publicSubscriber),
    page,
    pageSize,
    hasMore,
    search,
    counts: await subscriberCounts(env),
    limits: {
      dailyCap: usage.cap,
      dailyUsed: usage.count,
      maxSubscribers: await maxSubscribersFor(env),
      batchSize: EMAIL_BATCH_SIZE,
    },
  };
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export async function loadSubscribersCsv({ env }) {
  const rows = await many(env, 'SELECT email, status, created_at, confirmed_at, notify_releases FROM subscribers ORDER BY created_at DESC');
  const lines = ['email,status,created_at,confirmed_at,notify_releases'];
  for (const row of rows) {
    lines.push([
      csvCell(row.email),
      csvCell(row.status),
      row.created_at ? new Date(Number(row.created_at)).toISOString() : '',
      row.confirmed_at ? new Date(Number(row.confirmed_at)).toISOString() : '',
      row.notify_releases ? 'yes' : 'no',
    ].join(','));
  }
  return { csv: `${lines.join('\r\n')}\r\n`, filename: 'flowteams-subscribers.csv', count: rows.length };
}

function cleanIds(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((id) => String(id || '').trim()).filter(Boolean))].slice(0, 500);
}

async function subscribersByIds(env, ids) {
  if (ids.length === 0) return [];
  const marks = ids.map(() => '?').join(',');
  return many(env, `SELECT id, email, status, notify_releases, created_at, confirmed_at FROM subscribers WHERE id IN (${marks}) ORDER BY created_at DESC`, ...ids);
}

export async function previewSubscriberDelete({ env, body }) {
  const ids = cleanIds(body?.ids);
  const rows = await subscribersByIds(env, ids);
  return {
    count: rows.length,
    rows: rows.map(publicSubscriber),
    note: 'This preview deletes nothing. Deletion is permanent and cannot be undone.',
  };
}

export async function deleteSubscribers({ env, user, body, request }) {
  await verifyAdminReauth(env, user, body);
  if (body?.confirm !== true) throw httpError(400, 'Confirm that you want to delete these subscribers.');
  if (String(body?.confirmText || '').trim().toUpperCase() !== 'DELETE') throw httpError(400, 'Type DELETE to confirm.');
  const ids = cleanIds(body?.ids);
  if (ids.length === 0) throw httpError(400, 'Choose at least one subscriber to delete.');
  const rows = await subscribersByIds(env, ids);
  let deleted = 0;
  for (const row of rows) {
    await run(env, 'DELETE FROM subscriber_queue WHERE subscriber_id = ?', row.id);
    await run(env, 'DELETE FROM subscribers WHERE id = ?', row.id);
    deleted += 1;
  }
  await audit(env, null, user, 'admin.subscribers.deleted', 'subscribers', 'subscribers', `Deleted ${deleted} subscriber(s)`, requestIp(request));
  return { deleted, counts: await subscriberCounts(env) };
}

export async function resendConfirmations({ env, body, request }) {
  const ids = cleanIds(body?.ids);
  const rows = ids.length > 0
    ? await many(env, `SELECT id, email FROM subscribers WHERE status = 'pending' AND id IN (${ids.map(() => '?').join(',')})`, ...ids)
    : await many(env, "SELECT id, email FROM subscribers WHERE status = 'pending' ORDER BY created_at ASC LIMIT ?", EMAIL_MAX_PER_RUN);
  const result = { attempted: rows.length, sent: 0, skipped: 0, reason: '' };
  if (!emailConfigured(env)) {
    result.skipped = rows.length; result.reason = 'not_configured'; return result;
  }
  for (const row of rows) {
    const usage = await getDailyUsage(env);
    if (usage.count >= usage.cap) { result.skipped = rows.length - result.sent; result.reason = 'daily_cap'; break; }
    const sent = await sendConfirmation(env, request, { subscriberId: row.id, email: row.email });
    if (sent.sent) result.sent += 1;
    else { result.skipped += 1; result.reason = sent.reason || 'send_failed'; if (sent.reason === 'daily_cap') break; }
  }
  return result;
}

export async function processQueueAdmin({ env, request }) {
  const origin = resetOrigin(env, new URL(request.url).origin);
  const processed = await processQueue(env, { origin, limit: EMAIL_MAX_PER_RUN });
  return { ...processed, limits: { dailyCap: dailyEmailCap(env), batchSize: EMAIL_BATCH_SIZE } };
}
