// Alert reactions and replies. Every write is user-scoped and checked on the server.
// Reactions are idempotent (PUT-like add/remove by desired state). Replies are plain text.
import { many, one, run } from './db.js';
import { channelAccess, alertAccess } from './access.js';
import { broadcastChannel } from './realtime.js';
import { cleanText, requestIp } from './security.js';

export const MAX_REACTION_KINDS = 12;
export const MAX_REPLY_LENGTH = 280;

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

// Small per-user, per-isolate sliding limiter: no database writes for rate limiting.
const buckets = new Map();
const RATE_WINDOW = 60 * 1000;

function rateLimit(userId, kind, limit) {
  const key = `${kind}:${userId}`;
  const now = Date.now();
  const list = (buckets.get(key) || []).filter((time) => now - time < RATE_WINDOW);
  if (list.length >= limit) {
    buckets.set(key, list);
    return false;
  }
  list.push(now);
  buckets.set(key, list);
  if (buckets.size > 5000) {
    for (const [entryKey, times] of buckets) {
      if (!times.length || now - times[times.length - 1] > RATE_WINDOW) buckets.delete(entryKey);
    }
  }
  return true;
}

function graphemes(value) {
  try {
    return [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(value)].map((part) => part.segment);
  } catch {
    return [...value];
  }
}

// Accept exactly one emoji grapheme: pictographs, flag pairs and keycap emoji.
export function isEmoji(value) {
  if (typeof value !== 'string') return false;
  const text = value;
  if (!text || text.length > 32) return false;
  if (/[\s\u0000-\u001f\u007f]/.test(text)) return false;
  if (graphemes(text).length !== 1) return false;
  if (/\p{Extended_Pictographic}/u.test(text)) return true;
  if (/^\p{Regional_Indicator}{2}$/u.test(text)) return true;
  if (/^[0-9#*]\uFE0F?\u20E3$/u.test(text)) return true;
  return false;
}

const placeholders = (count) => Array(count).fill('?').join(',');

export async function loadSocial(env, alertIds, viewerId) {
  const ids = [...new Set((alertIds || []).map(Number).filter((id) => Number.isFinite(id) && id > 0))];
  const reactionMap = new Map();
  const replyMap = new Map();
  if (ids.length === 0) return { reactionMap, replyMap };

  // Query in chunks so large IN lists stay small.
  for (let at = 0; at < ids.length; at += 40) {
    const chunk = ids.slice(at, at + 40);
    const marks = placeholders(chunk.length);
    const reactionRows = await many(env, `
      SELECT ar.alert_id, ar.emoji, ar.user_id, u.name
      FROM alert_reactions ar JOIN users u ON u.id = ar.user_id
      WHERE ar.alert_id IN (${marks})
      ORDER BY ar.created_at ASC, ar.rowid ASC
    `, ...chunk);
    for (const row of reactionRows) {
      if (!reactionMap.has(row.alert_id)) reactionMap.set(row.alert_id, new Map());
      const byEmoji = reactionMap.get(row.alert_id);
      if (!byEmoji.has(row.emoji)) byEmoji.set(row.emoji, { emoji: row.emoji, count: 0, users: [] });
      const entry = byEmoji.get(row.emoji);
      entry.count += 1;
      entry.users.push({ id: row.user_id, name: row.name });
    }
    const replyRows = await many(env, `
      SELECT r.id, r.alert_id, r.user_id, r.body, r.created_at, u.name
      FROM alert_replies r JOIN users u ON u.id = r.user_id
      WHERE r.alert_id IN (${marks})
      ORDER BY r.id ASC
    `, ...chunk);
    for (const row of replyRows) {
      if (!replyMap.has(row.alert_id)) replyMap.set(row.alert_id, []);
      replyMap.get(row.alert_id).push({
        id: row.id, alertId: row.alert_id, userId: row.user_id, name: row.name, text: row.body, createdAt: row.created_at,
      });
    }
  }

  const normalizeReactions = (alertId) => {
    const byEmoji = reactionMap.get(alertId);
    if (!byEmoji) return [];
    return [...byEmoji.values()].map((entry) => ({
      emoji: entry.emoji,
      count: entry.count,
      mine: entry.users.some((person) => person.id === viewerId),
      users: entry.users.map((person) => ({ id: person.id, name: person.name })),
    }));
  };

  return { normalizeReactions, replyMap };
}

export async function attachSocial(env, alerts, viewerId) {
  const list = Array.isArray(alerts) ? alerts : [alerts];
  const ids = list.map((alert) => alert?.id).filter(Boolean);
  const { normalizeReactions, replyMap } = await loadSocial(env, ids, viewerId);
  for (const alert of list) {
    if (!alert) continue;
    alert.reactions = normalizeReactions(alert.id);
    alert.replies = replyMap.get(alert.id) || [];
  }
  return alerts;
}

async function reactionsFor(env, alertId, viewerId) {
  const { normalizeReactions } = await loadSocial(env, [alertId], viewerId);
  return normalizeReactions(alertId);
}

// POST /api/alerts/:id/reactions { emoji, active }
// Same desired state twice is a no-op, so double-clicks never double-count.
export async function setAlertReaction({ request, env, params, user, body }) {
  const access = await alertAccess(env, user.id, Number.parseInt(params.id, 10) || 0);
  if (!access) throw httpError(404, 'Alert not found, or you do not have access.');
  const emoji = body?.emoji;
  if (!isEmoji(emoji)) throw httpError(400, 'Choose a valid emoji reaction.');
  const active = body?.active === true;
  if (!rateLimit(user.id, 'react', 60)) throw httpError(429, 'Too many reactions. Please wait a moment and try again.');

  const alertId = access.alert.id;
  const channelId = access.alert.channel_id;
  const existing = await one(env, 'SELECT 1 AS ok FROM alert_reactions WHERE alert_id = ? AND user_id = ? AND emoji = ?', alertId, user.id, emoji);

  if (active) {
    if (!existing) {
      const kinds = await many(env, 'SELECT DISTINCT emoji FROM alert_reactions WHERE alert_id = ?', alertId);
      if (kinds.length >= MAX_REACTION_KINDS && !kinds.some((row) => row.emoji === emoji)) {
        throw httpError(400, `This alert already has the maximum of ${MAX_REACTION_KINDS} different emoji reactions.`);
      }
      await run(env, 'INSERT OR IGNORE INTO alert_reactions (alert_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)', alertId, user.id, emoji, Date.now());
    }
  } else if (existing) {
    await run(env, 'DELETE FROM alert_reactions WHERE alert_id = ? AND user_id = ? AND emoji = ?', alertId, user.id, emoji);
  }

  const reactions = await reactionsFor(env, alertId, user.id);
  if (Boolean(existing) !== active) {
    await broadcastChannel(env, channelId, { type: 'alert.reactions', channelId, alertId, reactions });
  }
  return { ok: true, alertId, reactions };
}

// GET /api/alerts/:id/reactions — used by tests and clients that need a fresh list.
export async function getAlertReactions({ env, params, user }) {
  const access = await alertAccess(env, user.id, Number.parseInt(params.id, 10) || 0);
  if (!access) throw httpError(404, 'Alert not found, or you do not have access.');
  return { alertId: access.alert.id, reactions: await reactionsFor(env, access.alert.id, user.id) };
}

// POST /api/alerts/:id/replies { text }
export async function addAlertReply({ request, env, params, user, body }) {
  const access = await alertAccess(env, user.id, Number.parseInt(params.id, 10) || 0);
  if (!access) throw httpError(404, 'Alert not found, or you do not have access.');
  // Only channel members: public channels include all team members; private channels need a membership row.
  const channel = await channelAccess(env, user.id, access.alert.channel_id);
  if (!channel) throw httpError(403, 'Only members of this channel can reply.');
  const raw = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!raw) throw httpError(400, 'Write a reply before sending.');
  if (raw.length > MAX_REPLY_LENGTH) throw httpError(400, `A reply can be at most ${MAX_REPLY_LENGTH} characters.`);
  const text = cleanText(raw, MAX_REPLY_LENGTH);
  if (!rateLimit(user.id, 'reply', 20)) throw httpError(429, 'Too many replies. Please wait a moment and try again.');

  const now = Date.now();
  const inserted = await run(env, 'INSERT INTO alert_replies (alert_id, user_id, body, created_at) VALUES (?, ?, ?, ?)', access.alert.id, user.id, text, now);
  const id = Number(inserted?.meta?.last_row_id || 0);
  const row = id ? await one(env, 'SELECT r.id, r.alert_id, r.user_id, r.body, r.created_at, u.name FROM alert_replies r JOIN users u ON u.id = r.user_id WHERE r.id = ?', id) : null;
  const reply = {
    id: row?.id || id,
    alertId: access.alert.id,
    userId: user.id,
    name: row?.name || user.name,
    text: row?.body || text,
    createdAt: now,
  };
  await broadcastChannel(env, access.alert.channel_id, { type: 'alert.reply', channelId: access.alert.channel_id, alertId: access.alert.id, reply });
  return { ok: true, reply };
}

// PATCH /api/me/preferences { notifications, theme, onboarded }
export async function updatePreferences({ env, user, body }) {
  const current = await one(env, 'SELECT notifications_enabled, theme_preference, onboarded FROM users WHERE id = ?', user.id);
  const currentNotif = current ? (Number(current.notifications_enabled) ? 1 : 0) : 1;
  const currentTheme = current?.theme_preference || 'system';
  const currentOnboarded = current ? (Number(current.onboarded) ? 1 : 0) : 1;
  let nextNotif = currentNotif;
  let nextTheme = currentTheme;
  let nextOnboarded = currentOnboarded;
  if (body?.notifications !== undefined) nextNotif = body.notifications ? 1 : 0;
  if (body?.theme !== undefined) {
    if (!['system', 'light', 'dark'].includes(body.theme)) throw httpError(400, 'Choose system, light or dark.');
    nextTheme = body.theme;
  }
  // One-way flag: set once when setup is completed or skipped.
  if (body?.onboarded === true) nextOnboarded = 1;
  if (nextNotif !== currentNotif) {
    await run(env, 'UPDATE users SET notifications_enabled = ? WHERE id = ?', nextNotif, user.id);
  }
  if (nextTheme !== currentTheme) {
    await run(env, 'UPDATE users SET theme_preference = ? WHERE id = ?', nextTheme, user.id);
  }
  if (nextOnboarded !== currentOnboarded) {
    await run(env, 'UPDATE users SET onboarded = 1 WHERE id = ? AND onboarded = 0', user.id);
  }
  return { ok: true, preferences: { notifications: !!nextNotif, theme: nextTheme, onboarded: !!nextOnboarded } };
}

export { requestIp };
