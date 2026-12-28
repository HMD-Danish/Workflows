// Sign in with Google and GitHub: authorisation code flow with PKCE, state and nonce.
// Tokens are verified on the server. Accounts are linked only to verified emails.
import { one, many, run, encryptSecret } from './db.js';
import { newToken, sha256, safeEqual, normalizeEmail, cleanName } from './security.js';

const enc = new TextEncoder();
const PROVIDERS = ['google', 'github'];
const STATE_TTL_MS = 10 * 60 * 1000;
const LINK_TTL_MS = 10 * 60 * 1000;

function b64url(bytes) {
  let binary = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlBytes(value) {
  const padded = String(value || '').replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (String(value).length % 4)) % 4);
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function b64urlJson(value) {
  try { return JSON.parse(new TextDecoder().decode(b64urlBytes(value))); } catch { return null; }
}

export function oauthBase(env, request) {
  const configured = env?.PUBLIC_URL || env?.APP_ORIGIN || '';
  const origin = configured ? String(configured) : new URL(request.url).origin;
  return origin.replace(/\/+$/, '');
}

export function redirectUriFor(env, request, provider) {
  return `${oauthBase(env, request)}/api/auth/oauth/${provider}/callback`;
}

export function providerConfig(env, provider) {
  if (provider === 'google') {
    const clientId = String(env?.GOOGLE_CLIENT_ID || '').trim();
    const clientSecret = String(env?.GOOGLE_CLIENT_SECRET || '').trim();
    // Google stays hidden until GOOGLE_OAUTH_ENABLED is true and the client values look real.
    const enabled = /^(1|true|yes)$/i.test(String(env?.GOOGLE_OAUTH_ENABLED || '').trim());
    const validId = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/i.test(clientId);
    return enabled && validId && clientSecret ? { clientId, clientSecret } : null;
  }
  if (provider === 'github') {
    const clientId = String(env?.GITHUB_CLIENT_ID || '').trim();
    const clientSecret = String(env?.GITHUB_CLIENT_SECRET || '').trim();
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  }
  return null;
}

/** Which OAuth providers are configured. The app hides the others. */
export function providersPublic(env) {
  return {
    google: Boolean(providerConfig(env, 'google')),
    github: Boolean(providerConfig(env, 'github')),
    passkeys: true,
  };
}

export function isProvider(value) {
  return PROVIDERS.includes(value);
}

function safeNext(value) {
  const text = String(value || '');
  if (!text.startsWith('/app/')) return '/app/alerts';
  if (text.startsWith('//')) return '/app/alerts';
  return text.slice(0, 200);
}

export async function startOAuth({ request, env, url, user = null }) {
  const provider = String(url.pathname.split('/')[4] || '');
  if (!isProvider(provider)) return { error: 404 };
  const config = providerConfig(env, provider);
  if (!config) return { error: 400, message: 'This sign-in provider is not configured.' };
  const mode = url.searchParams.get('mode') === 'link' ? 'link' : 'login';
  if (mode === 'link' && !user) return { error: 401, message: 'Sign in first.' };
  const next = safeNext(url.searchParams.get('next'));
  const state = newToken(32);
  const verifier = newToken(48);
  const nonce = newToken(24);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
  const now = Date.now();
  await run(env, 'DELETE FROM oauth_states WHERE expires_at < ?', now).catch(() => {});
  await run(env, `
    INSERT INTO oauth_states (state_hash, provider, verifier, nonce, mode, user_id, next, payload, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?)
  `, await sha256(state), provider, verifier, nonce, mode, user?.id || '', next, now + STATE_TTL_MS, now);
  const redirectUri = redirectUriFor(env, request, provider);
  let target;
  if (provider === 'google') {
    const params = new URLSearchParams({
      client_id: config.clientId, redirect_uri: redirectUri, response_type: 'code',
      scope: 'openid email profile', state, code_challenge: challenge, code_challenge_method: 'S256',
      nonce, prompt: 'select_account',
    });
    target = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  } else {
    const params = new URLSearchParams({
      client_id: config.clientId, redirect_uri: redirectUri, state,
      scope: 'read:user user:email', code_challenge: challenge, code_challenge_method: 'S256',
    });
    target = `https://github.com/login/oauth/authorize?${params.toString()}`;
  }
  return { redirect: target };
}

async function exchangeCode(env, provider, request, code, verifier) {
  const config = providerConfig(env, provider);
  const redirectUri = redirectUriFor(env, request, provider);
  if (provider === 'google') {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        code, client_id: config.clientId, client_secret: config.clientSecret,
        redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier,
      }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.id_token) return null;
    return { idToken: data.id_token, accessToken: data.access_token || '' };
  }
  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      code, client_id: config.clientId, client_secret: config.clientSecret,
      redirect_uri: redirectUri, code_verifier: verifier,
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.access_token) return null;
  return { accessToken: data.access_token };
}

async function verifyGoogleIdToken(idToken, { clientId, nonce }) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) return null;
  const header = b64urlJson(parts[0]);
  const payload = b64urlJson(parts[1]);
  if (!header || !payload || header.alg !== 'RS256') return null;
  const keysResponse = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  const keys = await keysResponse.json().catch(() => null);
  const jwk = keys?.keys?.find((key) => key.kid === header.kid) || keys?.keys?.[0];
  if (!jwk) return null;
  const key = await crypto.subtle.importKey(
    'jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
  );
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`),
  ).catch(() => false);
  if (!ok) return null;
  const now = Math.floor(Date.now() / 1000);
  const issuer = payload.iss;
  if (issuer !== 'accounts.google.com' && issuer !== 'https://accounts.google.com') return null;
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(clientId)) return null;
  if (Number(payload.exp) <= now - 30) return null;
  if (!payload.nonce || !safeEqual(payload.nonce, nonce)) return null;
  if (payload.email_verified !== true && payload.email_verified !== 'true') return null;
  if (!payload.sub || !payload.email) return null;
  return {
    providerUserId: String(payload.sub),
    email: normalizeEmail(payload.email),
    emailVerified: true,
    name: cleanName(payload.name || String(payload.email).split('@')[0], 80),
    accessToken: '',
  };
}

async function verifyGitHub(accessToken, expectedNonceUnused) {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'FlowTeams',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const userResponse = await fetch('https://api.github.com/user', { headers });
  const profile = await userResponse.json().catch(() => null);
  if (!userResponse.ok || !profile?.id) return null;
  const emailsResponse = await fetch('https://api.github.com/user/emails', { headers });
  const emails = await emailsResponse.json().catch(() => []);
  const verified = Array.isArray(emails)
    ? emails.find((item) => item.primary && item.verified) || emails.find((item) => item.verified)
    : null;
  if (!verified?.email) return null;
  return {
    providerUserId: String(profile.id),
    email: normalizeEmail(verified.email),
    emailVerified: true,
    name: cleanName(profile.name || profile.login || String(verified.email).split('@')[0], 80),
    accessToken,
  };
}

/**
 * Handle the provider callback. Returns one of:
 *   { redirect }                         signed in or settings redirect
 *   { linkTicket, provider }             existing account needs password confirmation
 *   { error, message }
 */
export async function finishOAuth({ request, env, url, user = null }) {
  const provider = String(url.pathname.split('/')[4] || '');
  if (!isProvider(provider)) return { error: 404, message: 'Unknown sign-in provider.' };
  const config = providerConfig(env, provider);
  if (!config) return { error: 400, message: 'This sign-in provider is not configured.' };
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code') || '';
  if (url.searchParams.get('error')) return { error: 400, message: 'Sign-in was cancelled.' };
  if (!state || !code) return { error: 400, message: 'The sign-in response is incomplete.' };
  const stateRow = await one(env, 'SELECT * FROM oauth_states WHERE state_hash = ?', await sha256(state));
  if (!stateRow || stateRow.provider !== provider || stateRow.expires_at < Date.now()) {
    return { error: 400, message: 'This sign-in request expired. Please try again.' };
  }
  await run(env, 'DELETE FROM oauth_states WHERE state_hash = ?', stateRow.state_hash);
  let exchanged;
  try {
    exchanged = await exchangeCode(env, provider, request, code, stateRow.verifier);
  } catch {
    exchanged = null;
  }
  if (!exchanged) return { error: 400, message: 'We could not complete the sign-in with this provider.' };
  let identity;
  try {
    identity = provider === 'google'
      ? await verifyGoogleIdToken(exchanged.idToken, { clientId: config.clientId, nonce: stateRow.nonce })
      : await verifyGitHub(exchanged.accessToken);
  } catch {
    identity = null;
  }
  if (!identity || !identity.emailVerified) {
    return { error: 400, message: 'The provider did not confirm a verified email address.' };
  }
  identity.accessToken = exchanged.accessToken || '';
  const encryptedToken = identity.accessToken ? await encryptSecret(env, identity.accessToken) : '';
  const now = Date.now();

  // Mode link: an already signed-in user connects this provider from Settings.
  if (stateRow.mode === 'link') {
    if (!user || user.id !== stateRow.user_id) return { error: 401, message: 'Sign in again to link this provider.' };
    const existing = await one(env, 'SELECT * FROM oauth_identities WHERE provider = ? AND provider_user_id = ?', provider, identity.providerUserId);
    if (existing && existing.user_id !== user.id) return { error: 409, message: 'This provider account is linked to another FlowTeams account.' };
    const other = await one(env, 'SELECT id FROM oauth_identities WHERE provider = ? AND user_id = ?', provider, user.id);
    if (other && other.id !== existing?.id) return { error: 409, message: `Another ${provider === 'google' ? 'Google' : 'GitHub'} account is already linked.` };
    if (!existing) {
      await run(env, `
        INSERT INTO oauth_identities (id, user_id, provider, provider_user_id, email, email_verified, access_token, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
      `, `oid_${newToken(12)}`, user.id, provider, identity.providerUserId, identity.email, encryptedToken, now, now);
      await run(env, "UPDATE users SET oauth_notice = ? WHERE id = ?", '', user.id).catch(() => {});
    }
    return { redirect: '/app/settings/security?linked=' + provider };
  }

  // Mode login.
  let linked = await one(env, 'SELECT * FROM oauth_identities WHERE provider = ? AND provider_user_id = ?', provider, identity.providerUserId);
  if (linked) {
    await run(env, 'UPDATE oauth_identities SET email = ?, access_token = ?, updated_at = ? WHERE id = ?', identity.email, encryptedToken, now, linked.id);
  }
  let account = linked ? await one(env, 'SELECT * FROM users WHERE id = ?', linked.user_id) : null;
  if (!account) {
    const byEmail = await one(env, 'SELECT * FROM users WHERE email = ?', identity.email);
    if (byEmail) {
      // Never link silently: ask for the password on the existing account.
      const ticket = newToken(32);
      const payload = JSON.stringify({
        provider, providerUserId: identity.providerUserId, email: identity.email,
        name: identity.name, encryptedToken,
      });
      await run(env, `
        INSERT INTO oauth_states (state_hash, provider, verifier, nonce, mode, user_id, next, payload, expires_at, created_at)
        VALUES (?, ?, '', '', 'link_confirm', ?, ?, ?, ?, ?)
      `, await sha256(ticket), provider, byEmail.id, stateRow.next || '/app/alerts', payload, now + LINK_TTL_MS, now);
      return { linkTicket: ticket, provider };
    }
    // New account from a verified provider email. Never an admin.
    const id = `usr_${crypto.randomUUID()}`;
    const unusableHash = `oauth$${newToken(24)}`;
    try {
      await run(env, 'INSERT INTO users (id, email, name, password_hash, created_at, role, onboarded) VALUES (?, ?, ?, ?, ?, ?, 0)',
        id, identity.email, identity.name, unusableHash, now, 'user');
    } catch (error) {
      if (/UNIQUE|constraint/i.test(String(error?.message || ''))) {
        return { error: 409, message: 'We could not create an account with this email. Try signing in with your password.' };
      }
      throw error;
    }
    await run(env, `
      INSERT INTO oauth_identities (id, user_id, provider, provider_user_id, email, email_verified, access_token, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
    `, `oid_${newToken(12)}`, id, provider, identity.providerUserId, identity.email, encryptedToken, now, now);
    account = await one(env, 'SELECT * FROM users WHERE id = ?', id);
    await run(env, 'UPDATE users SET totp_recovery = totp_recovery WHERE id = ?', id).catch(() => {});
    return { account, identity, next: stateRow.next || '/app/alerts', isNew: true };
  }
  if (account.disabled) return { error: 403, message: 'This account has been disabled.' };
  return { account, identity, next: stateRow.next || '/app/alerts', isNew: false };
}

/** Confirm a pending link for an existing account with the account password. */
export async function confirmOAuthLink({ request, env, body, verifyPassword }) {
  const ticket = String(body?.ticket || '');
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!ticket || !password) return { error: 400, message: 'Enter your password to link this sign-in method.' };
  const row = await one(env, 'SELECT * FROM oauth_states WHERE state_hash = ?', await sha256(ticket));
  if (!row || row.mode !== 'link_confirm' || row.expires_at < Date.now()) {
    return { error: 400, message: 'This link request expired. Start again.' };
  }
  const account = await one(env, 'SELECT * FROM users WHERE id = ?', row.user_id);
  if (!account || account.disabled) return { error: 403, message: 'This account cannot be used.' };
  if (!(await verifyPassword(password, account.password_hash))) {
    return { error: 401, message: 'Email or password is incorrect.' };
  }
  let payload = null;
  try { payload = JSON.parse(row.payload || '{}'); } catch { payload = null; }
  if (!payload?.providerUserId || !payload?.email) return { error: 400, message: 'This link request is not valid.' };
  const existing = await one(env, 'SELECT * FROM oauth_identities WHERE provider = ? AND provider_user_id = ?', payload.provider, payload.providerUserId);
  if (existing && existing.user_id !== account.id) return { error: 409, message: 'This provider account is linked to another FlowTeams account.' };
  const now = Date.now();
  await run(env, 'DELETE FROM oauth_states WHERE state_hash = ?', row.state_hash);
  if (!existing) {
    await run(env, `
      INSERT INTO oauth_identities (id, user_id, provider, provider_user_id, email, email_verified, access_token, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
    `, `oid_${newToken(12)}`, account.id, payload.provider, payload.providerUserId, payload.email, payload.encryptedToken || '', now, now);
  }
  return { account, provider: payload.provider, next: row.next || '/app/alerts' };
}

export async function listIdentities(env, userId) {
  return many(env, 'SELECT provider, email, created_at AS createdAt FROM oauth_identities WHERE user_id = ? ORDER BY created_at ASC', userId);
}

export async function unlinkIdentity({ env, user, provider }) {
  if (!isProvider(provider)) return { error: 400, message: 'Unknown sign-in provider.' };
  const row = await one(env, 'SELECT * FROM oauth_identities WHERE user_id = ? AND provider = ?', user.id, provider);
  if (!row) return { error: 404, message: 'That sign-in method is not linked.' };
  const [account, passkeys, identities] = await Promise.all([
    one(env, 'SELECT password_hash FROM users WHERE id = ?', user.id),
    one(env, 'SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', user.id),
    one(env, 'SELECT COUNT(*) AS n FROM oauth_identities WHERE user_id = ?', user.id),
  ]);
  const hasPassword = String(account?.password_hash || '').startsWith('pbkdf2$');
  const methods = (hasPassword ? 1 : 0) + (Number(passkeys?.n) || 0) + (Number(identities?.n) || 0);
  if (methods <= 1) return { error: 400, message: 'You cannot remove your last sign-in method.' };
  await run(env, 'DELETE FROM oauth_identities WHERE id = ?', row.id);
  return { ok: true };
}
