import { localPasswordProblem, PASSWORD_MIN_LENGTH } from '../shared/password-policy.js';

const enc = new TextEncoder();

export const SESSION_COOKIE = 'ft_session';
export const SESSION_DAYS = 30;
export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
export { PASSWORD_MIN_LENGTH };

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

// Weak password check: minimum length (12), common passwords, repeated or sequential
// characters, and passwords that contain the e-mail local part or the user name.
// There are no composition rules (no required symbols or capital letters).
export function isWeakPassword(password, email = '', name = '') {
  return localPasswordProblem(password, { email, name }) !== '';
}

// Breached-password check through the Have I Been Pwned k-anonymity range API.
// Only the first 5 characters of the SHA-1 hash leave the server. On a network
// error the local policy still applies and the check is reported as skipped.
export async function breachedPassword(password) {
  const raw = String(password || '');
  if (!raw) return { breached: false, checked: false };
  try {
    const digest = await crypto.subtle.digest('SHA-1', enc.encode(raw));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    const prefix = hex.slice(0, 5);
    const suffix = hex.slice(5);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    let response;
    try {
      response = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
        headers: { 'Add-Padding': 'true', 'User-Agent': 'FlowTeams' },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) return { breached: false, checked: false };
    const text = await response.text();
    const hit = text.split('\n').find((line) => line.split(':')[0].trim().toUpperCase() === suffix);
    return { breached: Boolean(hit), checked: true };
  } catch {
    return { breached: false, checked: false };
  }
}

/** Local policy first, then the breached-password check. Returns a readable error or ''. */
export async function passwordPolicyError(password, { email = '', name = '' } = {}) {
  const local = localPasswordProblem(password, { email, name });
  if (local) return local;
  const result = await breachedPassword(password);
  if (result.breached) return 'This password has appeared in a data breach. Choose a different password.';
  return '';
}

export function requestIp(request) {
  const direct = request.headers.get('cf-connecting-ip');
  if (direct) return direct.trim().slice(0, 80);
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = String(forwarded || '').split(',')[0].trim();
  return ip.slice(0, 80);
}
