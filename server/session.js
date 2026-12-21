import { db } from './db.js';
import { SESSION_COOKIE, SESSION_DAYS, newToken, sha256, safeEqual } from './security.js';

function cookieOptions(req) {
  const https = req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: https,
    path: '/',
  };
}

let lastSessionCleanup = 0;
const SESSION_CLEANUP_MS = 15 * 60 * 1000;

export function createSession(req, res, userId, role = 'user') {
  const token = newToken(32);
  const now = Date.now();
  const expiresAt = now + SESSION_DAYS * 24 * 60 * 60 * 1000;
  const sessionRole = role === 'admin' ? 'admin' : 'user';
  // Session rotation: remove any session token the browser already had (sign-in only).
  const previous = req.cookies?.[SESSION_COOKIE];
  if (previous) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(previous));
  // Expired-session cleanup runs at most every 15 minutes, never on page loads.
  if (now - lastSessionCleanup >= SESSION_CLEANUP_MS) {
    lastSessionCleanup = now;
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  }
  db.prepare('INSERT INTO sessions (token_hash, user_id, role, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(sha256(token), userId, sessionRole, now, expiresAt);
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(req), maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000 });
  return token;
}

export function userFromToken(token) {
  if (!token) return null;
  const hash = sha256(token);
  const row = db.prepare(`
    SELECT u.id, u.email, u.name, u.created_at AS createdAt, u.role AS userRole, u.disabled AS userDisabled,
      u.totp_enabled AS totpEnabled, s.role AS sessionRole, s.expires_at AS expiresAt
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(hash);
  if (!row) return null;
  // Read-only session checks: invalid sessions are rejected without writing to the database.
  if (row.expiresAt <= Date.now()) return null;
  if (row.userDisabled) return null;
  // A session carries the role it was created with. A role change requires a fresh sign-in.
  if ((row.userRole || 'user') !== (row.sessionRole || 'user')) return null;
  return {
    id: row.id, email: row.email, name: row.name, createdAt: row.createdAt,
    role: row.userRole === 'admin' ? 'admin' : 'user',
    twoFactorEnabled: !!row.totpEnabled,
  };
}

export function userFromRequest(req) {
  return userFromToken(req.cookies?.[SESSION_COOKIE]);
}

export function destroySession(req, res) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.clearCookie(SESSION_COOKIE, cookieOptions(req));
}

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

export { SESSION_COOKIE, safeEqual };
