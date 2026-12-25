// Passkeys (WebAuthn) for FlowTeams: registration and assertion verification on the server.
// No external library: COSE key parsing, DER signature conversion and WebCrypto verification.
import { one, many, run } from './db.js';
import { newToken, sha256, safeEqual } from './security.js';
import { oauthBase } from './oauth.js';

const enc = new TextEncoder();
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function b64url(bytes) {
  let binary = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlBytes(value) {
  const text = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(text + '='.repeat((4 - (text.length % 4)) % 4));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function concatBytes(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

// Minimal CBOR decoder (definite lengths only, enough for WebAuthn structures).
function cborDecode(bytes, start = 0) {
  let offset = start;
  const readUint = (info) => {
    if (info < 24) return [bytes[offset++], 0];
    if (info === 24) { const v = bytes[offset++]; return [v, 0]; }
    if (info === 25) { const v = (bytes[offset] << 8) | bytes[offset + 1]; offset += 2; return [v, 0]; }
    if (info === 26) { const v = ((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3]; offset += 4; return [v, 0]; }
    if (info === 27) {
      let v = 0;
      for (let i = 0; i < 8; i += 1) v = v * 256 + bytes[offset++];
      return [v, 0];
    }
    throw new Error('Unsupported CBOR length');
  };
  const info = bytes[offset] & 31;
  const major = bytes[offset] >> 5;
  offset += 1;
  if (major === 0) { const [v] = readUint(info); return { value: v, offset }; }
  if (major === 1) { const [v] = readUint(info); return { value: -1 - v, offset }; }
  if (major === 2) {
    const [len] = readUint(info);
    const value = bytes.slice(offset, offset + len);
    offset += len;
    return { value, offset };
  }
  if (major === 3) {
    const [len] = readUint(info);
    const value = new TextDecoder().decode(bytes.slice(offset, offset + len));
    offset += len;
    return { value, offset };
  }
  if (major === 4) {
    const [len] = readUint(info);
    const value = [];
    for (let i = 0; i < len; i += 1) { const item = cborDecode(bytes, offset); value.push(item.value); offset = item.offset; }
    return { value, offset };
  }
  if (major === 5) {
    const [len] = readUint(info);
    const value = new Map();
    for (let i = 0; i < len; i += 1) {
      const key = cborDecode(bytes, offset); offset = key.offset;
      const val = cborDecode(bytes, offset); offset = val.offset;
      value.set(key.value, val.value);
    }
    return { value, offset };
  }
  if (major === 7) {
    if (info === 20) return { value: false, offset };
    if (info === 21) return { value: true, offset };
    if (info === 22) return { value: null, offset };
    return { value: undefined, offset };
  }
  throw new Error('Unsupported CBOR type');
}

function coseToJwk(coseMap) {
  const kty = coseMap.get(1);
  const alg = coseMap.get(3);
  if (kty === 2 && (alg === -7 || alg === -7 || alg === -7)) {
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array)) return null;
    return { kty: 'EC', crv: 'P-256', alg: 'ES256', x: b64url(x), y: b64url(y) };
  }
  if (kty === 3 && alg === -257) {
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array)) return null;
    return { kty: 'RSA', alg: 'RS256', n: b64url(n), e: b64url(e) };
  }
  return null;
}

/** Convert an ASN.1 DER ECDSA signature to the raw r||s form WebCrypto expects. */
function derToRawEs256(der) {
  let offset = 0;
  if (der[offset++] !== 0x30) return null;
  const seqLen = der[offset++];
  if (seqLen & 0x80) {
    const count = seqLen & 0x7f;
    offset += count;
  }
  if (der[offset++] !== 0x02) return null;
  let rLen = der[offset++];
  let r = der.slice(offset, offset + rLen);
  offset += rLen;
  if (der[offset++] !== 0x02) return null;
  let sLen = der[offset++];
  let s = der.slice(offset, offset + sLen);
  const trim = (value) => {
    let out = value;
    while (out.length > 32 && out[0] === 0) out = out.slice(1);
    if (out.length < 32) {
      const padded = new Uint8Array(32);
      padded.set(out, 32 - out.length);
      return padded;
    }
    return out;
  };
  r = trim(r);
  s = trim(s);
  if (r.length !== 32 || s.length !== 32) return null;
  return concatBytes(r, s);
}

async function sha256Bytes(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(text))));
}

async function expectedOrigin(env, request) {
  return oauthBase(env, request);
}

function rpIdFor(env, request) {
  try { return new URL(oauthBase(env, request)).hostname; } catch { return new URL(request.url).hostname; }
}

async function verifyJwk(jwk, alg, signature, data) {
  if (jwk.kty === 'EC') {
    const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const raw = derToRawEs256(signature);
    if (!raw) return false;
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, raw, data).catch(() => false);
  }
  if (jwk.kty === 'RSA') {
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, data).catch(() => false);
  }
  return false;
}

export async function passkeyCount(env, userId) {
  const row = await one(env, 'SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', userId);
  return Number(row?.n) || 0;
}

export async function listPasskeys(env, userId) {
  return many(env, 'SELECT id, name, transports, created_at AS createdAt, last_used_at AS lastUsedAt, backed_up AS backedUp FROM passkeys WHERE user_id = ? ORDER BY created_at ASC', userId);
}

export async function passkeyRegisterOptions({ request, env, user }) {
  const existing = await many(env, 'SELECT credential_id FROM passkeys WHERE user_id = ?', user.id);
  const challenge = newToken(32);
  const id = newToken(16);
  const now = Date.now();
  await run(env, 'DELETE FROM webauthn_challenges WHERE expires_at < ?', now);
  await run(env, 'INSERT INTO webauthn_challenges (id, kind, challenge, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    id, 'register', challenge, user.id, now, now + CHALLENGE_TTL_MS);
  const rpId = rpIdFor(env, request);
  const userIdBytes = enc.encode(user.id);
  return {
    challengeId: id,
    options: {
      challenge,
      rp: { name: 'FlowTeams', id: rpId },
      user: { id: b64url(userIdBytes), name: user.email, displayName: user.name },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      timeout: 60000,
      attestation: 'none',
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      excludeCredentials: existing.map((row) => ({ type: 'public-key', id: row.credential_id })),
    },
  };
}

export async function passkeyRegisterVerify({ request, env, user, body }) {
  const challengeId = String(body?.challengeId || '');
  const credential = body?.credential;
  const name = String(body?.name || 'Passkey').trim().slice(0, 60) || 'Passkey';
  if (!challengeId || !credential?.id || !credential?.response?.clientDataJSON || !credential?.response?.attestationObject) {
    const error = new Error('The passkey response is incomplete.'); error.status = 400; error.expose = true; throw error;
  }
  const row = await one(env, 'SELECT * FROM webauthn_challenges WHERE id = ?', challengeId);
  if (!row || row.kind !== 'register' || row.user_id !== user.id || row.expires_at < Date.now()) {
    const error = new Error('The passkey request expired. Try again.'); error.status = 400; error.expose = true; throw error;
  }
  await run(env, 'DELETE FROM webauthn_challenges WHERE id = ?', challengeId);
  let clientData;
  let attestation;
  try {
    clientData = JSON.parse(new TextDecoder().decode(b64urlBytes(credential.response.clientDataJSON)));
    attestation = cborDecode(b64urlBytes(credential.response.attestationObject)).value;
  } catch {
    const error = new Error('The passkey data could not be read.'); error.status = 400; error.expose = true; throw error;
  }
  const origin = await expectedOrigin(env, request);
  const rpId = rpIdFor(env, request);
  if (clientData?.type !== 'webauthn.create' || !safeEqual(clientData?.challenge || '', row.challenge)) {
    const error = new Error('The passkey challenge did not match.'); error.status = 400; error.expose = true; throw error;
  }
  if (String(clientData?.origin || '') !== origin) {
    const error = new Error('The passkey origin did not match.'); error.status = 400; error.expose = true; throw error;
  }
  const authData = attestation?.authData;
  if (!(authData instanceof Uint8Array) || authData.length < 37) {
    const error = new Error('The passkey attestation is not valid.'); error.status = 400; error.expose = true; throw error;
  }
  const rpIdHash = authData.slice(0, 32);
  if (!bytesEqual(rpIdHash, await sha256Bytes(rpId))) {
    const error = new Error('The passkey was created for a different site.'); error.status = 400; error.expose = true; throw error;
  }
  const flags = authData[32];
  if (!(flags & 0x01) || !(flags & 0x40)) {
    const error = new Error('The passkey was not verified by the device.'); error.status = 400; error.expose = true; throw error;
  }
  const signCount = ((authData[33] << 24) | (authData[34] << 16) | (authData[35] << 8) | authData[36]) >>> 0;
  const credIdLen = (authData[37] << 8) | authData[38];
  const credId = authData.slice(53, 53 + credIdLen);
  const cose = cborDecode(authData, 53 + credIdLen).value;
  if (!(cose instanceof Map)) {
    const error = new Error('The passkey public key could not be read.'); error.status = 400; error.expose = true; throw error;
  }
  const jwk = coseToJwk(cose);
  if (!jwk) {
    const error = new Error('This passkey algorithm is not supported. Use Face ID, Touch ID, Windows Hello or a security key.'); error.status = 400; error.expose = true; throw error;
  }
  const credentialId = b64url(credId);
  const existing = await one(env, 'SELECT id FROM passkeys WHERE credential_id = ?', credentialId);
  if (existing) {
    const error = new Error('This passkey is already registered.'); error.status = 409; error.expose = true; throw error;
  }
  const id = `pky_${newToken(10)}`;
  const now = Date.now();
  const transports = Array.isArray(credential.response.transports) ? credential.response.transports.join(',') : (Array.isArray(credential.transports) ? credential.transports.join(',') : '');
  await run(env, `
    INSERT INTO passkeys (id, user_id, credential_id, public_key, counter, transports, name, backed_up, created_at, last_used_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `, id, user.id, credentialId, JSON.stringify(jwk), signCount, transports.slice(0, 60), name, now, now);
  return { ok: true, passkey: { id, name, createdAt: now } };
}

export async function passkeyLoginOptions({ request, env, body }) {
  const email = String(body?.email || '').trim().toLowerCase();
  let user = null;
  if (email) user = await one(env, 'SELECT id FROM users WHERE email = ?', email);
  const allow = user ? await many(env, 'SELECT credential_id, transports FROM passkeys WHERE user_id = ?', user.id) : [];
  const challenge = newToken(32);
  const id = newToken(16);
  const now = Date.now();
  await run(env, 'DELETE FROM webauthn_challenges WHERE expires_at < ?', now);
  await run(env, 'INSERT INTO webauthn_challenges (id, kind, challenge, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    id, 'login', challenge, user?.id || '', now, now + CHALLENGE_TTL_MS);
  return {
    challengeId: id,
    options: {
      challenge,
      rpId: rpIdFor(env, request),
      timeout: 60000,
      userVerification: 'preferred',
      allowCredentials: allow.map((row) => ({
        type: 'public-key', id: row.credential_id, transports: row.transports ? row.transports.split(',').filter(Boolean) : undefined,
      })),
    },
  };
}

export async function passkeyLoginVerify({ request, env, body }) {
  const challengeId = String(body?.challengeId || '');
  const credential = body?.credential;
  if (!challengeId || !credential?.id || !credential?.response?.clientDataJSON) {
    const error = new Error('The passkey response is incomplete.'); error.status = 400; error.expose = true; throw error;
  }
  const row = await one(env, 'SELECT * FROM webauthn_challenges WHERE id = ?', challengeId);
  if (!row || row.kind !== 'login' || row.expires_at < Date.now()) {
    const error = new Error('The passkey request expired. Try again.'); error.status = 400; error.expose = true; throw error;
  }
  await run(env, 'DELETE FROM webauthn_challenges WHERE id = ?', challengeId);
  const passkey = await one(env, 'SELECT * FROM passkeys WHERE credential_id = ?', String(credential.id));
  if (!passkey) {
    const error = new Error('This passkey is not registered on FlowTeams.'); error.status = 401; error.expose = true; throw error;
  }
  let clientData;
  try {
    clientData = JSON.parse(new TextDecoder().decode(b64urlBytes(credential.response.clientDataJSON)));
  } catch {
    const error = new Error('The passkey data could not be read.'); error.status = 400; error.expose = true; throw error;
  }
  const origin = await expectedOrigin(env, request);
  if (clientData?.type !== 'webauthn.get' || !safeEqual(clientData?.challenge || '', row.challenge)) {
    const error = new Error('The passkey challenge did not match.'); error.status = 401; error.expose = true; throw error;
  }
  if (String(clientData?.origin || '') !== origin) {
    const error = new Error('The passkey origin did not match.'); error.status = 401; error.expose = true; throw error;
  }
  const authData = b64urlBytes(credential.response.authenticatorData || '');
  const signature = b64urlBytes(credential.response.signature || '');
  if (authData.length < 37 || !signature.length) {
    const error = new Error('The passkey signature is missing.'); error.status = 401; error.expose = true; throw error;
  }
  if (!bytesEqual(authData.slice(0, 32), await sha256Bytes(rpIdFor(env, request)))) {
    const error = new Error('The passkey was created for a different site.'); error.status = 401; error.expose = true; throw error;
  }
  const flags = authData[32];
  if (!(flags & 0x01)) {
    const error = new Error('The passkey was not verified by the device.'); error.status = 401; error.expose = true; throw error;
  }
  const signCount = ((authData[33] << 24) | (authData[34] << 16) | (authData[35] << 8) | authData[36]) >>> 0;
  let jwk;
  try { jwk = JSON.parse(passkey.public_key); } catch { jwk = null; }
  if (!jwk) {
    const error = new Error('The stored passkey could not be used.'); error.status = 400; error.expose = true; throw error;
  }
  const clientHash = new Uint8Array(await crypto.subtle.digest('SHA-256', b64urlBytes(credential.response.clientDataJSON)));
  const signed = concatBytes(authData, clientHash);
  const valid = await verifyJwk(jwk, jwk.alg, signature, signed);
  if (!valid) {
    const error = new Error('The passkey signature is not valid.'); error.status = 401; error.expose = true; throw error;
  }
  if (Number(passkey.counter) > 0 && signCount > 0 && signCount <= Number(passkey.counter)) {
    const error = new Error('This passkey may have been copied. Sign in with another method.'); error.status = 401; error.expose = true; throw error;
  }
  const now = Date.now();
  await run(env, 'UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?', signCount, now, passkey.id);
  const account = await one(env, 'SELECT * FROM users WHERE id = ?', passkey.user_id);
  if (!account || account.disabled) {
    const error = new Error('This account has been disabled.'); error.status = 403; error.expose = true; throw error;
  }
  return { account, passkey };
}

export async function removePasskey({ env, user, id, passwordCheck }) {
  const passkey = await one(env, 'SELECT * FROM passkeys WHERE id = ? AND user_id = ?', String(id || ''), user.id);
  if (!passkey) return { error: 404, message: 'Passkey not found.' };
  const [account, passkeys, identities] = await Promise.all([
    one(env, 'SELECT password_hash FROM users WHERE id = ?', user.id),
    one(env, 'SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', user.id),
    one(env, 'SELECT COUNT(*) AS n FROM oauth_identities WHERE user_id = ?', user.id),
  ]);
  const hasPassword = String(account?.password_hash || '').startsWith('pbkdf2$');
  const methods = (hasPassword ? 1 : 0) + (Number(passkeys?.n) || 0) + (Number(identities?.n) || 0);
  if (methods <= 1) return { error: 400, message: 'You cannot remove your last sign-in method.' };
  if (!passwordCheck) return { error: 403, message: 'Confirm your identity to remove a passkey.' };
  await run(env, 'DELETE FROM passkeys WHERE id = ?', passkey.id);
  return { ok: true };
}
