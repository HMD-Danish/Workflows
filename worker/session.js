import { one, run } from './db.js';
import { SESSION_COOKIE, SESSION_DAYS, newToken, sha256 } from './security.js';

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

export async function createSession(env, request, userId) {
  const token = newToken(32);
  const now = Date.now();
  const expiresAt = now + SESSION_DAYS * 24 * 60 * 60 * 1000;
  const tokenHash = await sha256(token);
  // Session rotation: remove any session token the browser already had.
  const previous = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
  if (previous) await run(env, 'DELETE FROM sessions WHERE token_hash = ?', await sha256(previous));
  await run(env, 'DELETE FROM sessions WHERE expires_at < ?', now);
  await run(env, 'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', tokenHash, userId, now, expiresAt);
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

export async function userFromRequest(env, request) {
  const cookies = parseCookies(request.headers.get('cookie'));
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await one(env, `
    SELECT u.id, u.email, u.name, u.created_at AS createdAt, s.expires_at AS expiresAt
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `, tokenHash);
  if (!row) return null;
  if (row.expiresAt <= Date.now()) {
    await run(env, 'DELETE FROM sessions WHERE token_hash = ?', tokenHash);
    return null;
  }
  return { id: row.id, email: row.email, name: row.name, createdAt: row.createdAt };
}

export async function destroySession(env, request) {
  const cookies = parseCookies(request.headers.get('cookie'));
  const token = cookies[SESSION_COOKIE];
  if (token) await run(env, 'DELETE FROM sessions WHERE token_hash = ?', await sha256(token));
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isHttps(request)) parts.push('Secure');
  return parts.join('; ');
}
