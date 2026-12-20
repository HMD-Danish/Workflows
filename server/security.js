import crypto from 'node:crypto';

export const SESSION_COOKIE = 'ft_session';
export const SESSION_DAYS = 30;

export function newId(prefix = '') {
  return prefix + crypto.randomUUID();
}

export function newToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  if (left.length !== right.length) {
    // Still do a comparison so the timing does not depend on the length check.
    crypto.timingSafeEqual(left, left);
    return false;
  }
  return crypto.timingSafeEqual(left, right);
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const N = 32768;
  const r = 8;
  const p = 1;
  const derived = crypto.scryptSync(password, salt, 64, { N, r, p, maxmem: 128 * 1024 * 1024 });
  return `scrypt$${N}$${r}$${p}$${salt}$${derived.toString('hex')}`;
}

const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password12', 'password123', 'password1234', 'passw0rd', 'p@ssw0rd',
  '12345678', '123456789', '1234567890', '87654321', '11111111', '00000000', 'qwerty123',
  'qwertyuiop', 'letmein123', 'welcome123', 'admin123', 'iloveyou', 'abc12345', 'changeme',
  'flowteams', 'flowteams1', 'flowteams123', 'letmein1', 'welcome1', 'admin1234',
]);

// Weak password check: length, common passwords, repeated or sequential characters,
// and passwords that contain the e-mail local part or the user name.
export function isWeakPassword(password, email = '', name = '') {
  const raw = String(password || '');
  const lower = raw.toLowerCase();
  if (raw.length < 8) return true;
  if (COMMON_PASSWORDS.has(lower)) return true;
  if (/^(.)\1{7,}$/.test(raw)) return true;
  if (/^(01234567|12345678|87654321|abcdefgh)/i.test(raw)) return true;
  if (!/[a-zA-Z]/.test(raw) || !/[0-9]/.test(raw)) return true;
  const local = String(email || '').split('@')[0].toLowerCase();
  if (local.length >= 4 && lower.includes(local)) return true;
  const cleanName = String(name || '').toLowerCase().replace(/\s+/g, '');
  if (cleanName.length >= 4 && lower.includes(cleanName)) return true;
  return false;
}

export function verifyPassword(password, stored) {
  try {
    const parts = String(stored).split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, n, r, p, salt, hash] = parts;
    const expected = Buffer.from(hash, 'hex');
    const derived = crypto.scryptSync(password, salt, expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: 64 * 1024 * 1024,
    });
    return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
  } catch {
    return false;
  }
}

export function normalizeEmail(email) {
  return String(email ?? '').trim().toLowerCase();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

export function cleanName(value, max = 80) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function cleanText(value, max = 500) {
  return String(value ?? '').trim().slice(0, max);
}

export function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function requestIp(req) {
  // Express resolves req.ip from the socket and only trusts X-Forwarded-For hops allowed by `trust proxy`.
  // Do not read X-Forwarded-For directly here: the left-most entry is client-controlled and would bypass limits.
  return String(req.ip || req.socket?.remoteAddress || '').trim().slice(0, 80);
}
