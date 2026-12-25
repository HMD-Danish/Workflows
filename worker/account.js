// Account security: 2FA with recovery codes, passkey/OAuth sign-in methods, devices,
// notices by email and in-app, re-authentication, data export and self-service deletion.
import { one, many, run, encryptSecret, decryptSecret, parseJson } from './db.js';
import {
  newToken, sha256, verifyPassword, normalizeEmail, isValidEmail, cleanText, requestIp, safeEqual,
} from './security.js';
import { generateTotpSecret, verifyTotp, otpauthUrl } from './totp.js';
import { audit } from './access.js';
import { emailConfigured } from './reset.js';
import { RESET_SENDER } from '../shared/reset-policy.js';
import { parseCookies, sessionSid, destroySession } from './session.js';
import { SESSION_COOKIE } from './security.js';
import { passkeyCount, listPasskeys } from './passkeys.js';
import { listIdentities } from './oauth.js';

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

export async function decryptTotp(env, stored) {
  const value = String(stored || '');
  if (!value) return '';
  if (!value.startsWith('v1.')) return value;
  return decryptSecret(env, value);
}

function newRecoveryCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let out = '';
  for (let i = 0; i < 8; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

export async function generateRecoveryCodes() {
  const codes = [];
  const hashes = [];
  for (let i = 0; i < 10; i += 1) {
    const code = newRecoveryCode();
    codes.push(code);
    hashes.push(await sha256(code.replace(/-/g, '').toUpperCase()));
  }
  return { codes, stored: JSON.stringify(hashes) };
}

function parseRecovery(stored) {
  const parsed = parseJson(stored, []);
  return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
}

/** Check a TOTP code or a one-time recovery code. Consumes a recovery code when used. */
export async function consumeSecondFactor(env, userRow, code) {
  const input = String(code || '').trim();
  if (!input) return { ok: false };
  const row = userRow.totp_secret !== undefined && userRow.totp_recovery !== undefined
    ? userRow
    : await one(env, 'SELECT totp_secret, totp_recovery, totp_enabled FROM users WHERE id = ?', userRow.id);
  if (!row?.totp_enabled) return { ok: false };
  if (/^\d{6}$/.test(input)) {
    const secret = await decryptTotp(env, row.totp_secret);
    if (secret && (await verifyTotp(secret, input))) return { ok: true, kind: 'totp' };
  }
  const normalized = input.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (/^[A-Z0-9]{8}$/.test(normalized)) {
    const hash = await sha256(normalized);
    const list = parseRecovery(row.totp_recovery);
    const index = list.findIndex((item) => safeEqual(item, hash));
    if (index >= 0) {
      list.splice(index, 1);
      await run(env, 'UPDATE users SET totp_recovery = ? WHERE id = ?', JSON.stringify(list), row.id || userRow.id);
      return { ok: true, kind: 'recovery', remaining: list.length };
    }
  }
  return { ok: false };
}

/** Re-authentication before sensitive actions: current password, or a 2FA / recovery code. */
export async function verifyReauth(env, user, body) {
  const row = await one(env, 'SELECT * FROM users WHERE id = ?', user.id);
  if (!row || row.disabled) throw fail(403, 'You do not have permission to do that.');
  const password = typeof body?.reauthPassword === 'string' ? body.reauthPassword
    : typeof body?.password === 'string' ? body.password
      : typeof body?.currentPassword === 'string' ? body.currentPassword : '';
  const code = String(body?.reauthCode || body?.code || body?.totp || '').trim();
  if (password) {
    if (password.length <= 200 && (await verifyPassword(password, row.password_hash))) return row;
    if (!code) throw fail(403, 'Your password is incorrect.');
  }
  if (code && row.totp_enabled) {
    const result = await consumeSecondFactor(env, row, code);
    if (result.ok) return row;
    throw fail(403, 'The code or password is incorrect.');
  }
  throw fail(403, 'Confirm your identity to continue.');
}

export async function verifyAdminPasswordOrCode(env, user, body) {
  const row = await one(env, 'SELECT * FROM users WHERE id = ?', user.id);
  if (!row || row.role !== 'admin' || row.disabled) throw fail(403, 'You do not have permission to do that.');
  const password = typeof body?.password === 'string' ? body.password : '';
  if (password && password.length <= 200 && (await verifyPassword(password, row.password_hash))) return row;
  throw fail(403, 'Your password is incorrect.');
}

export function parseDevice(userAgent) {
  const ua = String(userAgent || '');
  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && /Version\//i.test(ua)) browser = 'Safari';
  else if (/curl\//i.test(ua)) browser = 'curl';
  else if (!ua) browser = 'Unknown browser';
  let os = 'Unknown system';
  if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  return { browser, os, label: `${browser} on ${os}` };
}

export async function sendAccountEmail(env, user, subject, text) {
  const key = String(env?.RESEND_API_KEY || '').trim();
  if (!key || !user?.email) return { sent: false };
  const from = String(env?.EMAIL_FROM || RESET_SENDER || 'FlowTeams <onboarding@resend.dev>').trim();
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [user.email], subject, text }),
    });
    return { sent: response.ok };
  } catch {
    return { sent: false };
  }
}

export async function addNotice(env, userId, { kind = 'security', title, body = '' }) {
  const now = Date.now();
  const inserted = await run(env, 'INSERT INTO notices (user_id, kind, title, body, created_at) VALUES (?, ?, ?, ?, ?)',
    userId, kind, cleanText(title, 160), cleanText(body, 500), now);
  return Number(inserted?.meta?.last_row_id || 0);
}

export async function notifySecurityEvent(env, user, kind, title, body = '', request = null, extra = {}) {
  try {
    await addNotice(env, user.id, { kind, title, body });
    await sendAccountEmail(env, user, `FlowTeams security: ${title}`, `${body}\n\nIf this was not you, change your password and sign out everywhere in Settings → Security.`);
    await audit(env, null, user, `security.${kind}`, 'user', user.id, `${title}. ${body}`.trim(), request ? requestIp(request) : '');
  } catch { /* notices never block the main action */ }
  return extra;
}

export async function trackDevice(env, request, user) {
  const device = parseDevice(request.headers.get('user-agent') || '');
  const ip = requestIp(request) || '';
  const fingerprint = (await sha256(`${request.headers.get('user-agent') || ''}|${request.headers.get('accept-language') || ''}`)).slice(0, 32);
  const existing = await one(env, 'SELECT * FROM known_devices WHERE user_id = ? AND fingerprint = ?', user.id, fingerprint);
  const now = Date.now();
  if (existing) {
    await run(env, 'UPDATE known_devices SET last_seen_at = ?, label = ? WHERE id = ?', now, device.label, existing.id);
    return { isNew: false, ...device };
  }
  const cf = request.cf || {};
  const city = String(cf.city || request.headers.get('cf-ipcity') || '').slice(0, 80);
  await run(env, 'INSERT INTO known_devices (id, user_id, fingerprint, label, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)',
    `dev_${newToken(10)}`, user.id, fingerprint, device.label, now, now);
  const where = city ? ` near ${city}` : '';
  await notifySecurityEvent(env, user, 'new_device', 'New sign-in from a new device',
    `${device.label}${where} signed in just now. IP: ${ip || 'unknown'}.`, request);
  return { isNew: true, ...device };
}

export async function listSessions(env, request, user) {
  const token = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
  const current = token ? sessionSid(await sha256(token)) : '';
  const rows = await many(env, `
    SELECT substr(token_hash, 1, 16) AS id, created_at AS createdAt, expires_at AS expiresAt,
      last_seen_at AS lastSeenAt, ip, user_agent AS userAgent, city, country, role
    FROM sessions WHERE user_id = ? ORDER BY created_at DESC
  `, user.id);
  return rows.map((row) => ({
    id: row.id,
    current: row.id === current,
    ...parseDevice(row.userAgent),
    ip: row.ip || '',
    city: row.city || '',
    country: row.country || '',
    createdAt: row.createdAt,
    lastActive: row.lastSeenAt || row.createdAt,
    expiresAt: row.expiresAt,
  }));
}

export async function revokeSession(env, user, sid) {
  const id = String(sid || '').trim();
  if (!/^[a-f0-9]{16}$/i.test(id)) throw fail(400, 'That session is not valid.');
  const result = await run(env, 'DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ?', user.id, id);
  return { ok: true, removed: Number(result?.meta?.changes || 0), current: id === user.sid };
}

export async function signOutEverywhere(env, user) {
  const result = await run(env, 'DELETE FROM sessions WHERE user_id = ?', user.id);
  return { ok: true, removed: Number(result?.meta?.changes || 0) };
}

export async function getSecurityStatus({ env, request, user }) {
  const [row, passkeys, identities, notices, sessions] = await Promise.all([
    one(env, 'SELECT password_hash, totp_enabled, totp_recovery FROM users WHERE id = ?', user.id),
    passkeyCount(env, user.id),
    listIdentities(env, user.id),
    one(env, 'SELECT COUNT(*) AS n FROM notices WHERE user_id = ? AND read_at IS NULL', user.id),
    one(env, 'SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', user.id),
  ]);
  const hasPassword = String(row?.password_hash || '').startsWith('pbkdf2$');
  return {
    twoFactorEnabled: !!row?.totp_enabled,
    recoveryCodesLeft: parseRecovery(row?.totp_recovery).length,
    passkeys,
    identities: identities.map((item) => ({ provider: item.provider, email: item.email, linkedAt: item.createdAt })),
    hasPassword,
    emailConfigured: emailConfigured(env),
    unreadNotices: Number(notices?.n) || 0,
    sessions: Number(sessions?.n) || 0,
    providers: {
      google: hasPassword || identities.some((item) => item.provider !== 'google'),
      github: hasPassword || identities.some((item) => item.provider !== 'github'),
    },
  };
}

export async function twoFactorStatus({ env, user }) {
  const row = await one(env, 'SELECT totp_enabled, totp_recovery FROM users WHERE id = ?', user.id);
  return { enabled: !!row?.totp_enabled, recoveryCodesLeft: parseRecovery(row?.totp_recovery).length };
}

export async function twoFactorSetup({ request, env, user, body }) {
  const row = await verifyReauth(env, user, body);
  if (row.totp_enabled) throw fail(400, 'Two-factor authentication is already on. Turn it off first to set a new key.');
  const secret = generateTotpSecret();
  const stored = await encryptSecret(env, secret);
  await run(env, "UPDATE users SET totp_pending = ?, totp_secret = '' WHERE id = ?", stored, row.id);
  await audit(env, null, row, 'security.2fa_setup_started', 'user', row.id, 'Started two-factor authentication setup', requestIp(request));
  return { secret, otpauthUrl: otpauthUrl(row.email, secret) };
}

export async function twoFactorEnable({ request, env, user, body }) {
  const fresh = await one(env, 'SELECT * FROM users WHERE id = ?', user.id);
  if (fresh?.totp_enabled) throw fail(400, 'Two-factor authentication is already on.');
  if (!fresh?.totp_pending) throw fail(400, 'Start two-factor authentication setup first.');
  const code = String(body?.code || '').trim();
  const secret = await decryptTotp(env, fresh.totp_pending);
  if (!secret || !(await verifyTotp(secret, code))) throw fail(400, 'That code is not valid. Check your authenticator app and try again.');
  const recovery = await generateRecoveryCodes();
  await run(env, "UPDATE users SET totp_secret = totp_pending, totp_pending = '', totp_enabled = 1, totp_recovery = ? WHERE id = ?",
    recovery.stored, fresh.id);
  await notifySecurityEvent(env, fresh, '2fa_enabled', 'Two-factor authentication turned on', 'A 6-digit authenticator code is now required at sign-in. Recovery codes were generated.', request);
  return { ok: true, enabled: true, recoveryCodes: recovery.codes };
}

export async function twoFactorDisable({ request, env, user, body }) {
  const row = await verifyReauth(env, user, { password: body?.password });
  if (!row.totp_enabled) throw fail(400, 'Two-factor authentication is not on.');
  const result = await consumeSecondFactor(env, row, body?.code);
  if (!result.ok) throw fail(400, 'That code is not valid. Check your authenticator app and try again.');
  if (row.role === 'admin') throw fail(400, 'Two-factor authentication is required for admins and cannot be turned off.');
  await run(env, "UPDATE users SET totp_secret = '', totp_pending = '', totp_enabled = 0, totp_recovery = '[]' WHERE id = ?", row.id);
  await notifySecurityEvent(env, row, '2fa_disabled', 'Two-factor authentication turned off', 'Two-factor authentication was turned off for your account.', request);
  return { ok: true, enabled: false };
}

export async function regenerateRecovery({ request, env, user, body }) {
  const row = await verifyReauth(env, user, { password: body?.password });
  if (!row.totp_enabled) throw fail(400, 'Turn on two-factor authentication first.');
  const result = await consumeSecondFactor(env, row, body?.code);
  if (!result.ok) throw fail(400, 'That code or recovery code is not valid.');
  const recovery = await generateRecoveryCodes();
  await run(env, 'UPDATE users SET totp_recovery = ? WHERE id = ?', recovery.stored, row.id);
  await notifySecurityEvent(env, row, 'recovery_regenerated', 'New recovery codes created', 'Your old recovery codes no longer work.', request);
  return { ok: true, recoveryCodes: recovery.codes };
}

export async function changeEmail({ request, env, user, body }) {
  const email = normalizeEmail(body?.newEmail ?? body?.email);
  if (!isValidEmail(email)) throw fail(400, 'Enter a valid email address.');
  const row = await verifyReauth(env, user, body);
  if (email === row.email) throw fail(400, 'That is already your email address.');
  const taken = await one(env, 'SELECT id FROM users WHERE email = ? AND id != ?', email, user.id);
  if (taken) throw fail(409, 'We could not use that email address.');
  await run(env, 'UPDATE users SET email = ? WHERE id = ?', email, user.id);
  await notifySecurityEvent(env, { ...row, email }, 'email_changed', 'Email address changed', `Your sign-in email is now ${email}.`, request);
  return { ok: true, email };
}

export async function listNotices({ env, user }) {
  const rows = await many(env, 'SELECT id, kind, title, body, created_at AS createdAt, read_at AS readAt FROM notices WHERE user_id = ? ORDER BY id DESC LIMIT 50', user.id);
  return { notices: rows };
}

export async function markNoticesRead({ env, user }) {
  await run(env, 'UPDATE notices SET read_at = ? WHERE user_id = ? AND read_at IS NULL', Date.now(), user.id);
  return { ok: true };
}

export async function exportAccountData({ request, env, user }) {
  const [account, teams, channels, feedback, sessions, passkeys, identities, notices, prefs, audits] = await Promise.all([
    one(env, 'SELECT id, email, name, role, created_at FROM users WHERE id = ?', user.id),
    many(env, 'SELECT t.id, t.name, t.description, t.privacy, t.created_at, tm.role FROM teams t JOIN team_members tm ON tm.team_id = t.id WHERE tm.user_id = ?', user.id),
    many(env, 'SELECT c.id, c.team_id, c.name, c.visibility, c.created_at FROM channels c WHERE c.created_by = ?', user.id),
    many(env, 'SELECT id, rating, comment, created_at, delivered_at FROM feedback WHERE lower(email) = lower(?)', user.email),
    listSessions(env, request, user),
    listPasskeys(env, user.id),
    listIdentities(env, user.id),
    many(env, 'SELECT id, kind, title, body, created_at, read_at FROM notices WHERE user_id = ? ORDER BY id DESC LIMIT 200', user.id),
    many(env, 'SELECT channel_id, muted, hidden, notification_level FROM channel_prefs WHERE user_id = ?', user.id),
    many(env, 'SELECT id, action, detail, created_at FROM audits WHERE actor_user_id = ? ORDER BY id DESC LIMIT 500', user.id),
  ]);
  await audit(env, null, user, 'account.exported', 'user', user.id, 'Exported own account data as JSON', requestIp(request));
  return {
    exportedAt: new Date().toISOString(),
    account: {
      id: account.id, email: account.email, name: account.name, role: account.role,
      createdAt: account.created_at, twoFactorEnabled: user.twoFactorEnabled,
    },
    teams, channels, feedback, sessions: sessions.map(({ id, ...rest }) => rest), passkeys, signInMethods: identities, notices, channelPreferences: prefs, auditEntries: audits,
  };
}

export async function deleteOwnAccount({ request, env, user, body }) {
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!password) throw fail(400, 'Enter your password to delete your account.');
  const row = await one(env, 'SELECT * FROM users WHERE id = ?', user.id);
  if (!row || !(await verifyPassword(password, row.password_hash))) throw fail(403, 'Your password is incorrect.');
  if (row.role === 'admin') {
    const admins = await one(env, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0");
    if ((Number(admins?.n) || 0) <= 1) throw fail(400, 'You are the last admin. Make another admin first.');
  }
  const ownedTeams = (await many(env, `
    SELECT t.id, t.name, (SELECT COUNT(*) FROM team_members m2 WHERE m2.team_id = t.id) AS members
    FROM teams t JOIN team_members tm ON tm.team_id = t.id
    WHERE tm.user_id = ? AND tm.role = 'Owner'
  `, row.id)).filter((team) => Number(team.members) > 1);
  if (ownedTeams.length) {
    throw fail(409, `Transfer ownership first. You are the only Owner of ${ownedTeams.map((team) => team.name).join(', ')}.`);
  }
  const soloTeams = await many(env, `
    SELECT t.id FROM teams t JOIN team_members tm ON tm.team_id = t.id
    WHERE tm.user_id = ? AND (SELECT COUNT(*) FROM team_members m2 WHERE m2.team_id = t.id) = 1
  `, row.id);
  const feedbackCount = (await one(env, 'SELECT COUNT(*) AS n FROM feedback WHERE lower(email) = lower(?)', row.email))?.n ?? 0;
  const statements = [
    ...soloTeams.map((team) => env.DB.prepare('DELETE FROM teams WHERE id = ?').bind(team.id)),
    env.DB.prepare('UPDATE feedback SET email = ? WHERE lower(email) = lower(?)').bind('deleted-user@deleted.invalid', row.email),
    env.DB.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM oauth_identities WHERE user_id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM passkeys WHERE user_id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM notices WHERE user_id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM known_devices WHERE user_id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM channel_prefs WHERE user_id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM channel_members WHERE user_id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM team_members WHERE user_id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(row.id),
  ];
  await env.DB.batch(statements);
  await audit(env, null, { id: null, name: row.name }, 'account.deleted', 'user', row.id,
    `Self-service account deletion; removed ${soloTeams.length} solo team(s); anonymised ${feedbackCount} feedback email(s)`, requestIp(request));
  const cookie = await destroySession(env, request);
  return { ok: true, cookie, teamsDeleted: soloTeams.length, feedbackAnonymised: feedbackCount };
}
