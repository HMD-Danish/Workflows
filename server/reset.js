import { db } from './db.js';
import { newId, newToken, sha256, hashPassword, verifyPassword, isWeakPassword, normalizeEmail } from './security.js';
import { runWebhook } from './ingest.js';
import { audit } from './access.js';
import {
  RESET_TTL_MS, RESET_TTL_MINUTES, RESET_GENERIC_ERROR, RESET_RATE_LIMIT, RESET_RATE_WINDOW_MS, RESET_SENDER,
  normalizeResetOrigin, buildResetUrl, passwordResetEmail, resetPasswordProblem,
} from '../shared/reset-policy.js';

export function emailConfigured(env = process.env) {
  return Boolean(String(env?.RESEND_API_KEY || '').trim());
}

export function resetOrigin(env, requestOrigin = '') {
  const configured = normalizeResetOrigin(env?.APP_ORIGIN || env?.PUBLIC_URL || env?.RENDER_EXTERNAL_URL || '');
  if (configured) return configured;
  const request = normalizeResetOrigin(requestOrigin);
  if (request) return request;
  // Local development only. Production links never fall back to plain HTTP.
  return 'http://localhost:3000';
}

export function createResetToken(userId, ip = '', now = Date.now()) {
  const token = newToken(32);
  const tokenHash = sha256(token);
  const id = newId('prt_');
  const expiresAt = now + RESET_TTL_MS;
  db.transaction(() => {
    db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(userId);
    db.prepare('INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at, requested_ip) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, userId, tokenHash, expiresAt, now, String(ip || '').slice(0, 80));
  })();
  return { token, expiresAt, id };
}

export function resetLinkFor(userId, ip, env, requestOrigin) {
  const created = createResetToken(userId, ip);
  return { ...created, url: buildResetUrl(resetOrigin(env, requestOrigin), created.token), expiresMinutes: RESET_TTL_MINUTES };
}

export async function sendResetEmail({ to, url, expiresMinutes, origin, env = process.env }) {
  const key = String(env?.RESEND_API_KEY || '').trim();
  if (!key) {
    console.warn('[flowteams] reset email skipped: RESEND_API_KEY is not set');
    return { sent: false, reason: 'not_configured' };
  }
  const from = String(env?.EMAIL_FROM || RESET_SENDER).trim();
  const logoUrl = `${String(origin || '').replace(/\/+$/, '')}/logo-mark.svg`;
  const mail = passwordResetEmail({ resetUrl: url, logoUrl, expiresMinutes });
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject: mail.subject, html: mail.html, text: mail.text }),
    });
    if (!response.ok) {
      // Never log the recipient, token, URL or response body.
      console.warn(`[flowteams] reset email failed with HTTP ${response.status}`);
      return { sent: false, reason: 'send_failed' };
    }
    return { sent: true };
  } catch {
    console.warn('[flowteams] reset email failed: network error');
    return { sent: false, reason: 'send_failed' };
  }
}

export function checkResetRate(kind, key, now = Date.now()) {
  const windowStart = Math.floor(now / RESET_RATE_WINDOW_MS) * RESET_RATE_WINDOW_MS;
  const rowKey = `reset:${kind}:${sha256(key).slice(0, 32)}`;
  const existing = db.prepare('SELECT window_start, count FROM auth_rate WHERE key = ?').get(rowKey);
  const count = existing?.window_start === windowStart ? Number(existing.count) || 0 : 0;
  if (count >= RESET_RATE_LIMIT) {
    notifySecurityAlert('reset_rate_limited', `Many password reset requests for one ${kind}. Requests are rate limited for a while.`, `SEC-RESET-RATE-${kind}-${sha256(key).slice(0, 8)}`);
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((windowStart + RESET_RATE_WINDOW_MS - now) / 1000)) };
  }
  db.prepare(`
    INSERT INTO auth_rate (key, window_start, count) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = excluded.count
  `).run(rowKey, windowStart, count + 1);
  return { allowed: true, remaining: RESET_RATE_LIMIT - count - 1 };
}

export function findSecurityAlertWorkflow() {
  return db.prepare(`
    SELECT w.* FROM workflows w JOIN channels c ON c.id = w.channel_id
    WHERE lower(c.name) = 'security-alerts' AND w.active = 1
    ORDER BY w.created_at ASC LIMIT 1
  `).get();
}

export function notifySecurityAlert(kind, message, incidentNumber = '') {
  try {
    const workflow = findSecurityAlertWorkflow();
    if (!workflow) return { ok: false, skipped: true };
    const day = new Date().toISOString().slice(0, 10);
    const incident = incidentNumber || `SEC-${String(kind || 'event').toUpperCase()}-${day}`;
    const existing = db.prepare('SELECT id FROM alerts WHERE workflow_id = ? AND incident_number = ? LIMIT 1').get(workflow.id, incident);
    if (existing) return { ok: true, skipped: true, reason: 'already posted' };
    const titles = {
      reset_requested: 'Password reset requested',
      reset_completed: 'Password reset completed',
      reset_rate_limited: 'Many password reset requests',
      admin_reset_link: 'Admin created a password reset link',
      user_deleted: 'User deleted',
    };
    const payload = {
      source: 'FlowTeams security',
      incident_number: incident,
      incident_status: 'Triggered',
      title: titles[kind] || 'Security event',
      severity: kind === 'reset_rate_limited' ? 'Warning' : 'Info',
      message: message || 'A password reset security event occurred.',
    };
    const result = runWebhook(workflow, { raw: JSON.stringify(payload), source: 'security_alert' });
    return { ok: Boolean(result?.ok), alertId: result?.alert?.id || null };
  } catch { return { ok: false }; }
}

export function applyPasswordReset(token, newPassword, ip = '', now = Date.now()) {
  const raw = String(token || '');
  if (!raw) throw new Error(RESET_GENERIC_ERROR);
  const row = db.prepare(`
    SELECT t.*, u.email, u.name, u.password_hash, u.disabled
    FROM password_reset_tokens t JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = ?
  `).get(sha256(raw));
  if (!row || row.used_at || row.expires_at <= now || row.disabled) throw new Error(RESET_GENERIC_ERROR);
  const problem = resetPasswordProblem(newPassword);
  if (problem) {
    const error = new Error(problem);
    error.expose = true;
    error.status = 400;
    throw error;
  }
  if (isWeakPassword(newPassword, row.email, row.name) || verifyPassword(newPassword, row.password_hash)) {
    throw Object.assign(new Error(verifyPassword(newPassword, row.password_hash)
      ? 'Choose a password you have not used for this account before.'
      : 'Choose a stronger password with letters and numbers. Do not use common words or your name or e-mail.'), { expose: true, status: 400 });
  }
  const passwordHash = hashPassword(newPassword);
  db.transaction(() => {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, row.user_id);
    db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(now, row.id);
    db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ? AND id != ?').run(row.user_id, row.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
  })();
  audit(null, { id: row.user_id, name: row.name }, 'auth.password_reset', 'user', row.user_id, 'Password reset with one-time link; all sessions signed out', ip);
  notifySecurityAlert('reset_completed', 'A user completed a password reset. All existing sessions were signed out.');
  return { ok: true, email: normalizeEmail(row.email) };
}
