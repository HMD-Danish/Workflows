const enc = new TextEncoder();

export const SESSION_COOKIE = 'ft_session';
export const SESSION_DAYS = 30;

export function newId(prefix = '') {
  return prefix + crypto.randomUUID();
}

function bytesToB64url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlToBytes(value) {
  const padded = String(value).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (String(value).length % 4)) % 4);
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function newToken(bytes = 32) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return bytesToB64url(data);
}

export async function sha256(value) {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(String(value ?? ''))));
}

export function safeEqual(a, b) {
  const left = enc.encode(String(a ?? ''));
  const right = enc.encode(String(b ?? ''));
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) diff |= (left[i] || 0) ^ (right[i] || 0);
  return diff === 0;
}

// Cloudflare Workers supports PBKDF2 up to 100,000 iterations in WebCrypto.
const PBKDF2_ITERATIONS = 100000;

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const derived = await derive(String(password), salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToB64url(salt)}$${bytesToB64url(derived)}`;
}

export async function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
    const iterations = Number(parts[1]);
    if (!Number.isInteger(iterations) || iterations < 1000 || iterations > 100000) return false;
    const salt = b64urlToBytes(parts[2]);
    const expected = b64urlToBytes(parts[3]);
    const actual = await derive(String(password), salt, iterations);
    let diff = actual.length ^ expected.length;
    const length = Math.max(actual.length, expected.length);
    for (let i = 0; i < length; i += 1) diff |= (actual[i] || 0) ^ (expected[i] || 0);
    return diff === 0;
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

export function requestIp(request) {
  const direct = request.headers.get('cf-connecting-ip');
  if (direct) return direct.trim().slice(0, 80);
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = String(forwarded || '').split(',')[0].trim();
  return ip.slice(0, 80);
}
