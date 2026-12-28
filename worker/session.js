import { one, run } from './db.js';
import { SESSION_COOKIE, SESSION_DAYS, SESSION_IDLE_MS, newToken, sha256, requestIp } from './security.js';

export function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (!key) return;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  });
  return out;
}

function isHttps(request) {
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return true;
  }
}

let lastSessionCleanup = 0;
const SESSION_CLEANUP_MS = 15 * 60 * 1000;
const TOUCH_MS = 30 * 60 * 1000;

export function sessionSid(tokenHash) {
  return String(tokenHash || '').slice(0, 16);
}

export function deviceFromRequest(request) {
  const ua = String(request.headers.get('user-agent') || '').slice(0, 300);
  const cf = request.cf || {};
  const city = String(cf.city || request.headers.get('cf-ipcity') || '').slice(0, 80);
  const country = String(cf.country || request.headers.get('cf-ipcountry') || '').slice(0, 4);
  return { ip: requestIp(request) || '', userAgent: ua, city, country };
}

export async function createSession(env, request, userId, role = 'user') {
  const token = newToken(32);
  const now = Date.now();
  const expiresAt = now + SESSION_DAYS * 24 * 60 * 60 * 1000;
  const tokenHash = await sha256(token);
  const sessionRole = role === 'admin' ? 'admin' : 'user';
  const device = deviceFromRequest(request);
  // Session rotation: remove any session token the browser already had (sign-in only).
  const previous = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
  if (previous) await run(env, 'DELETE FROM sessions WHERE token_hash = ?', await sha256(previous));
  // Expired-session cleanup runs at most every 15 minutes, never on page loads.
  if (now - lastSessionCleanup >= SESSION_CLEANUP_MS) {
    lastSessionCleanup = now;
    await run(env, 'DELETE FROM sessions WHERE expires_at < ?', now);
  }
  await run(env, `
    INSERT INTO sessions (token_hash, user_id, role, created_at, expires_at, ip, user_agent, city, country, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, tokenHash, userId, sessionRole, now, expiresAt, device.ip, device.userAgent, device.city, device.country, now);
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_DAYS * 24 * 60 * 60}`,
  ];
  if (isHttps(request)) parts.push('Secure');
  return parts.join('; ');
}

export async function userFromRequest(env, request, { touch = true } = {}) {
  const cookies = parseCookies(request.headers.get('cookie'));
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await one(env, `
    SELECT u.id, u.email, u.name, u.created_at AS createdAt, u.role AS userRole, u.disabled AS userDisabled,
      u.totp_enabled AS totpEnabled, u.notifications_enabled AS notificationsEnabled, u.theme_preference AS themePreference, u.onboarded AS onboarded,
      s.role AS sessionRole, s.expires_at AS expiresAt,
      s.created_at AS sessionCreatedAt, s.last_seen_at AS lastSeenAt
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `, tokenHash);
  if (!row) return null;
  // Read-only session checks: invalid sessions are rejected without writing to the database.
  const now = Date.now();
  if (row.expiresAt <= now) return null;
  const lastSeen = Number(row.lastSeenAt) || Number(row.sessionCreatedAt) || 0;
  // Short idle timeout (12 hours) on top of the absolute 30-day expiry.
  if (lastSeen && now - lastSeen > SESSION_IDLE_MS) return null;
  if (row.userDisabled) return null;
  // A session carries the role it was created with. A role change requires a fresh sign-in.
  if ((row.userRole || 'user') !== (row.sessionRole || 'user')) return null;
  // Last-active marker: write at most once every 30 minutes, and never on read-only monitoring.
  if (touch && now - lastSeen > TOUCH_MS) {
    try {
      await run(env, 'UPDATE sessions SET last_seen_at = ? WHERE token_hash = ? AND last_seen_at < ?', now, tokenHash, now - TOUCH_MS);
    } catch { /* never fail a request for a touch */ }
  }
  return {
    id: row.id, email: row.email, name: row.name, createdAt: row.createdAt,
    role: row.userRole === 'admin' ? 'admin' : 'user',
    twoFactorEnabled: !!row.totpEnabled,
    notificationsEnabled: row.notificationsEnabled === undefined ? 1 : row.notificationsEnabled,
    themePreference: row.themePreference || 'system',
    onboarded: row.onboarded,
    sid: sessionSid(tokenHash),
  };
}

export async function destroySession(env, request) {
  const cookies = parseCookies(request.headers.get('cookie'));
  const token = cookies[SESSION_COOKIE];
  if (token) await run(env, 'DELETE FROM sessions WHERE token_hash = ?', await sha256(token));
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isHttps(request)) parts.push('Secure');
  return parts.join('; ');
}
