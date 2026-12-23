import { one, many, run } from './db.js';
import { isValidEmail, normalizeEmail, sha256 } from './security.js';

export const FEEDBACK_WINDOW_MS = 10 * 60 * 1000;
export const FEEDBACK_EMAIL_LIMIT = 3;
export const FEEDBACK_IP_LIMIT = 30;
export const FEEDBACK_MIN_FILL_MS = 1500;
export const FEEDBACK_MAX_AGE_MS = 2 * 60 * 60 * 1000;
export const FEEDBACK_MAX_ATTEMPTS = 3;
const feedbackBuckets = new Map();
const feedbackRetryState = new Map();
const ALLOWED_FIELDS = new Set(['rating', 'email', 'comment', 'website', 'startedAt']);
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

async function shortHash(value) {
  return (await sha256(String(value ?? ''))).slice(0, 40);
}

// Remove HTML tags (repeat for nested fragments) and control characters.
export function stripHtml(value) {
  let text = String(value ?? '');
  for (let i = 0; i < 4; i += 1) {
    const next = text.replace(/<[^>]*>/g, '').replace(/<[^>]*$/g, '');
    if (next === text) break;
    text = next;
  }
  return text.replace(CONTROL_CHARS, '');
}

// Escape text that Adaptive Cards may render as Markdown. Keeps e-mail characters readable.
export function escapeCardText(value) {
  return String(value ?? '')
    .replace(CONTROL_CHARS, '')
    .replace(/[<>]/g, '')
    .replace(/([\\`*_{}\[\]()#|~])/g, '\\$1');
}

export function formatUtc(timestamp) {
  const iso = new Date(Number(timestamp) || Date.now()).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export function buildFeedbackCard({ rating, email, comment, createdAt }) {
  const score = Math.min(5, Math.max(1, Number(rating) || 1));
  const stars = '★'.repeat(score) + '☆'.repeat(5 - score);
  const facts = [
    { title: 'Email', value: escapeCardText(email) },
    { title: 'Rating', value: `${score}/5` },
  ];
  const cleanComment = stripHtml(comment || '').replace(/\r\n/g, '\n').trim();
  if (cleanComment) facts.push({ title: 'Comment', value: escapeCardText(cleanComment) });
  facts.push({ title: 'Time (UTC)', value: formatUtc(createdAt) });
  return {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
        type: 'AdaptiveCard',
        version: '1.4',
        body: [
          { type: 'TextBlock', text: `**New feedback: ${stars} (${score}/5)**`, weight: 'Bolder', size: 'Medium', wrap: true },
          { type: 'FactSet', facts },
        ],
      },
    }],
  };
}

/**
 * Validate the raw JSON body. Returns { ok: true, value } or { ok: false, error }.
 * Unknown fields are rejected. The honeypot and time-to-submit check run first.
 */
export function validateFeedback(body, now = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Send a JSON object with your feedback.' };
  }
  for (const key of Object.keys(body)) {
    if (!ALLOWED_FIELDS.has(key)) {
      return { ok: false, error: 'The feedback form contained an unexpected field.' };
    }
  }

  if (typeof body.website === 'string' && body.website.trim() !== '') {
    return { ok: false, error: 'Your feedback could not be sent. Please try again.' };
  }
  if (body.website !== undefined && typeof body.website !== 'string') {
    return { ok: false, error: 'Your feedback could not be sent. Please try again.' };
  }

  const startedAt = Number(body.startedAt);
  if (!Number.isFinite(startedAt) || startedAt <= 0) {
    return { ok: false, error: 'This form is missing its start time. Close the form and open it again.' };
  }
  const elapsed = now - startedAt;
  if (elapsed < 0) {
    return { ok: false, error: 'The form time is not valid. Close the form and open it again.' };
  }
  if (elapsed < FEEDBACK_MIN_FILL_MS) {
    return { ok: false, error: 'Please wait a moment before sending your feedback.' };
  }
  if (elapsed > FEEDBACK_MAX_AGE_MS) {
    return { ok: false, error: 'This form has expired. Close the form and open it again.' };
  }

  if (typeof body.rating !== 'number' || !Number.isInteger(body.rating) || body.rating < 1 || body.rating > 5) {
    return { ok: false, error: 'Choose a rating from 1 to 5.' };
  }

  if (typeof body.email !== 'string') {
    return { ok: false, error: 'Enter a valid email address so we can follow up.' };
  }
  const email = normalizeEmail(body.email);
  if (email.length > 254 || !isValidEmail(email)) {
    return { ok: false, error: 'Enter a valid email address, like name@company.com.' };
  }

  let comment = '';
  if (body.comment !== undefined && body.comment !== null) {
    if (typeof body.comment !== 'string') {
      return { ok: false, error: 'Your comment must be text.' };
    }
    if (body.comment.length > 5000) {
      return { ok: false, error: 'Your comment can be at most 500 characters.' };
    }
    comment = stripHtml(body.comment)
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (comment.length > 500) {
      return { ok: false, error: 'Your comment can be at most 500 characters.' };
    }
  }

  return { ok: true, value: { rating: body.rating, email, comment } };
}

/**
 * Per-IP and per-email rate limit kept in memory. No database row per request.
 * Returns { allowed, retryAfter }.
 */
export async function checkFeedbackRate(env, ip, email, now = Date.now()) {
  const windowStart = Math.floor(now / FEEDBACK_WINDOW_MS) * FEEDBACK_WINDOW_MS;
  const keys = [
    { key: `fb-ip:${await shortHash(ip || 'unknown')}`, limit: FEEDBACK_IP_LIMIT },
    { key: `fb-email:${await shortHash(email)}`, limit: FEEDBACK_EMAIL_LIMIT },
  ];
  const retryAfter = Math.max(1, Math.ceil((windowStart + FEEDBACK_WINDOW_MS - now) / 1000));
  for (const item of keys) {
    const rec = feedbackBuckets.get(item.key);
    const count = rec && rec.windowStart === windowStart ? rec.count : 0;
    if (count >= item.limit) return { allowed: false, retryAfter };
  }
  for (const item of keys) {
    const rec = feedbackBuckets.get(item.key);
    feedbackBuckets.set(item.key, {
      windowStart,
      count: rec && rec.windowStart === windowStart ? rec.count + 1 : 1,
    });
  }
  if (feedbackBuckets.size > 5000) {
    for (const [key, value] of feedbackBuckets) if (value.windowStart !== windowStart) feedbackBuckets.delete(key);
  }
  return { allowed: true };
}

function webhookTarget(env) {
  const raw = env.FEEDBACK_WEBHOOK_URL || '';
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return url.toString();
  } catch {
    return '';
  }
}

async function postFeedbackCard(env, card, deliverSameOrigin = null) {
  const target = webhookTarget(env);
  if (!target) return { ok: false, error: 'Feedback webhook is not configured.' };
  // A FlowTeams webhook on this same Worker cannot be reached with fetch (same-host
  // subrequest fails). Deliver it in-process through the webhook handler instead.
  if (deliverSameOrigin) {
    try {
      const internal = await deliverSameOrigin(target, card);
      if (internal) return internal;
    } catch { /* fall through to the network fetch */ }
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(card),
      signal: controller.signal,
      redirect: 'manual',
    });
    if (response.status < 200 || response.status >= 300) {
      return { ok: false, error: `Feedback webhook returned HTTP ${response.status}.` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error?.name === 'AbortError' ? 'Feedback webhook timed out.' : 'Feedback webhook could not be reached.' };
  } finally {
    clearTimeout(timer);
  }
}

function retryDelayMs(attempts) {
  return Math.min(60 * 60 * 1000, 60 * 1000 * (2 ** Math.max(0, attempts - 1)));
}

async function deliverStoredFeedback(env, row, deliverSameOrigin = null) {
  const card = buildFeedbackCard({
    rating: row.rating, email: row.email, comment: row.comment, createdAt: row.created_at,
  });
  const result = await postFeedbackCard(env, card, deliverSameOrigin);
  const now = Date.now();
  const attempts = Number(row.attempts || 0) + 1;
  if (result.ok) {
    feedbackRetryState.delete(row.id);
    await run(env, 'UPDATE feedback SET delivered_at = ?, attempts = attempts + 1, last_error = ? WHERE id = ?', now, '', row.id);
  } else {
    if (attempts < FEEDBACK_MAX_ATTEMPTS) feedbackRetryState.set(row.id, now + retryDelayMs(attempts));
    else feedbackRetryState.delete(row.id);
    await run(env, 'UPDATE feedback SET attempts = attempts + 1, last_error = ? WHERE id = ?', String(result.error).slice(0, 300), row.id);
  }
  return result;
}

/** Retry feedback rows whose forward failed. Never throws; returns the number delivered. */
export async function retryPendingFeedback(env, limit = 3, skipId = '', deliverSameOrigin = null, { force = false } = {}) {
  if (!webhookTarget(env)) return 0;
  let rows = [];
  try {
    rows = await many(env, `
      SELECT id, rating, email, comment, created_at, attempts FROM feedback
      WHERE delivered_at IS NULL AND attempts < ? AND id != ?
      ORDER BY created_at ASC LIMIT ?
    `, FEEDBACK_MAX_ATTEMPTS, skipId, Math.max(1, Math.min(10, limit)));
  } catch {
    return 0;
  }
  const now = Date.now();
  let delivered = 0;
  for (const row of rows) {
    const nextAt = feedbackRetryState.get(row.id);
    if (!force && nextAt && nextAt > now) continue;
    try {
      const result = await deliverStoredFeedback(env, row, deliverSameOrigin);
      if (result.ok) delivered += 1;
    } catch { /* keep the row for the next retry */ }
  }
  return delivered;
}

/**
 * Validate one feedback submission without storing or consuming its rate limit.
 * Used by the step-flow check stage; the final submit still validates and rate-limits.
 */
export function checkFeedback({ body, now = Date.now() } = {}) {
  const validated = validateFeedback(body, now);
  if (!validated.ok) return { status: 400, body: { error: validated.error } };
  return { status: 200, body: { ok: true, checked: true } };
}

/**
 * Validate, rate-limit, store and forward one feedback submission.
 * Returns { status, body } for the HTTP layer. Never includes the webhook URL.
 */
export async function processFeedback(env, { body, ip, now = Date.now(), deliverSameOrigin = null }) {
  const validated = validateFeedback(body, now);
  if (!validated.ok) return { status: 400, body: { error: validated.error } };
  const { rating, email, comment } = validated.value;

  const rate = await checkFeedbackRate(env, ip, email, now);
  if (!rate.allowed) {
    return {
      status: 429,
      retryAfter: rate.retryAfter,
      body: { error: 'You have sent feedback recently. Please wait a few minutes and try again.' },
    };
  }

  const id = `fb_${crypto.randomUUID()}`;
  await run(env, 'INSERT INTO feedback (id, rating, email, comment, created_at) VALUES (?, ?, ?, ?, ?)', id, rating, email, comment, now);
  const row = { id, rating, email, comment, created_at: now, attempts: 0 };

  let forwarded = false;
  if (webhookTarget(env)) {
    try {
      const result = await deliverStoredFeedback(env, row, deliverSameOrigin);
      forwarded = result.ok;
    } catch { /* stored; retry later */ }
    // Opportunistic retry of older failed forwards (bounded by max attempts).
    try { await retryPendingFeedback(env, 2, id, deliverSameOrigin, { force: true }); } catch { /* ignore */ }
  }

  return {
    status: 201,
    body: {
      ok: true,
      stored: true,
      forwarded,
      message: 'Thank you. Your feedback was sent.',
    },
  };
}
