import { one, many, run } from './db.js';
import { newId, newToken, sha256, hashPassword, verifyPassword, isWeakPassword, passwordPolicyError } from './security.js';
import { runWebhook } from './ingest.js';
import { audit } from './access.js';
import {
  RESET_TTL_MS, RESET_TTL_MINUTES, RESET_GENERIC_ERROR, RESET_RATE_LIMIT, RESET_RATE_WINDOW_MS, RESET_SENDER,
  normalizeResetOrigin, buildResetUrl, passwordResetEmail, resetPasswordProblem,
} from '../shared/reset-policy.js';

export function emailConfigured(env) {
  return Boolean(String(env?.RESEND_API_KEY || '').trim());
}

export function resetOrigin(env, requestOrigin = '') {
  const configured = normalizeResetOrigin(env?.APP_ORIGIN || env?.PUBLIC_URL || '');
  if (configured) return configured;
  const request = normalizeResetOrigin(requestOrigin);
  if (request) return request;
  return 'http://localhost:3000';
}

export async function createResetToken(env, userId, ip = '', now = Date.now()) {
  const token = newToken(32);
  const tokenHash = await sha256(token);
  const id = newId('prt_');
  const expiresAt = now + RESET_TTL_MS;
  await run(env, 'DELETE FROM password_reset_tokens WHERE user_id = ?', userId);
  await run(env, 'INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at, requested_ip) VALUES (?, ?, ?, ?, ?, ?)', id, userId, tokenHash, expiresAt, now, String(ip || '').slice(0, 80));
  return { token, expiresAt, id };
}

export async function resetLinkFor(env, userId, ip, requestOrigin) {
  const created = await createResetToken(env, userId, ip);
  return { ...created, url: buildResetUrl(resetOrigin(env, requestOrigin), created.token), expiresMinutes: RESET_TTL_MINUTES };
}

export async function sendResetEmail(env, { to, url, expiresMinutes, origin }) {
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
      console.warn(`[flowteams] reset email failed with HTTP ${response.status}`);
      let providerError = '';
      try {
        const data = await response.json();
        providerError = [data?.name, data?.message].filter(Boolean).join(': ')
          .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '<email>')
          .replace(/https?:\/\/\S+/g, '<url>')
          .slice(0, 200);
      } catch { /* not JSON */ }
      return { sent: false, reason: 'send_failed', providerStatus: response.status, providerError };
    }
    return { sent: true, providerStatus: response.status };
  } catch {
    console.warn('[flowteams] reset email failed: network error');
    return { sent: false, reason: 'send_failed', providerStatus: 0, providerError: 'network error' };
  }
}

export async function notifySecurityAlert(env, kind, message, incidentNumber = '') {
  try {
    const workflow = await one(env, `SELECT w.* FROM workflows w JOIN channels c ON c.id = w.channel_id WHERE lower(c.name) = 'security-alerts' AND w.active = 1 ORDER BY w.created_at ASC LIMIT 1`);
    if (!workflow) return { ok: false, skipped: true };
    const day = new Date().toISOString().slice(0, 10);
    const incident = incidentNumber || `SEC-${String(kind || 'event').toUpperCase()}-${day}`;
    const existing = await one(env, 'SELECT id FROM alerts WHERE workflow_id = ? AND incident_number = ? LIMIT 1', workflow.id, incident);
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
    const result = await runWebhook(env, workflow, { raw: JSON.stringify(payload), source: 'security_alert' });
    return { ok: Boolean(result?.ok), alertId: result?.alert?.id || null };
  } catch { return { ok: false }; }
}

export async function checkResetRate(env, kind, key, now = Date.now()) {
  const windowStart = Math.floor(now / RESET_RATE_WINDOW_MS) * RESET_RATE_WINDOW_MS;
  const rowKey = `reset:${kind}:${(await sha256(key)).slice(0, 32)}`;
  const existing = await one(env, 'SELECT window_start, count FROM auth_rate WHERE key = ?', rowKey);
  const count = existing?.window_start === windowStart ? Number(existing.count) || 0 : 0;
  if (count >= RESET_RATE_LIMIT) {
    await notifySecurityAlert(env, 'reset_rate_limited', `Many password reset requests for one ${kind}. Requests are rate limited for a while.`, `SEC-RESET-RATE-${kind}-${(await sha256(key)).slice(0, 8)}`);
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((windowStart + RESET_RATE_WINDOW_MS - now) / 1000)) };
  }
  await run(env, `INSERT INTO auth_rate (key, window_start, count) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = excluded.count`, rowKey, windowStart, count + 1);
  return { allowed: true, remaining: RESET_RATE_LIMIT - count - 1 };
}

export async function applyPasswordReset(env, token, newPassword, ip = '', now = Date.now()) {
  const raw = String(token || '');
  if (!raw) throw httpErrorGeneric();
  const tokenHash = await sha256(raw);
  const row = await one(env, `SELECT t.*, u.email, u.name, u.password_hash, u.disabled FROM password_reset_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?`, tokenHash);
  if (!row || row.used_at || row.expires_at <= now || row.disabled) throw httpErrorGeneric();
  const problem = resetPasswordProblem(newPassword);
  if (problem) throw Object.assign(new Error(problem), { expose: true, status: 400 });
  const reused = await verifyPassword(newPassword, row.password_hash);
  if (reused) throw Object.assign(new Error('Choose a password you have not used for this account before.'), { expose: true, status: 400 });
  const policyProblem = await passwordPolicyError(newPassword, { email: row.email, name: row.name });
  if (policyProblem && !isWeakPassword(newPassword, row.email, row.name)) {
    throw Object.assign(new Error(policyProblem), { expose: true, status: 400 });
  }
  if (isWeakPassword(newPassword, row.email, row.name)) {
    throw Object.assign(new Error('Choose a stronger password. Use at least 12 characters and do not use common words, your name or your e-mail.'), { expose: true, status: 400 });
  }
  const passwordHash = await hashPassword(newPassword);
  await run(env, 'UPDATE users SET password_hash = ? WHERE id = ?', passwordHash, row.user_id);
  await run(env, 'UPDATE password_reset_tokens SET used_at = ? WHERE id = ?', now, row.id);
  await run(env, 'DELETE FROM password_reset_tokens WHERE user_id = ? AND id != ?', row.user_id, row.id);
  await run(env, 'DELETE FROM sessions WHERE user_id = ?', row.user_id);
  await audit(env, null, { id: row.user_id, name: row.name }, 'auth.password_reset', 'user', row.user_id, 'Password reset with one-time link; all sessions signed out', ip);
  await notifySecurityAlert(env, 'reset_completed', 'A user completed a password reset. All existing sessions were signed out.');
  return { ok: true, email: row.email };
}

function httpErrorGeneric() {
  return Object.assign(new Error(RESET_GENERIC_ERROR), { expose: true, status: 400 });
}
