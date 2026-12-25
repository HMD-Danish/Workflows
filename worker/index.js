import { ensureSchema } from './db.js';
import { handleApi, HttpError, errorMessages } from './api.js';
import { takeBudgetNotice, noteInvocation, noteCpuMs } from './budget.js';
import { takeCleanupNotices } from './cleanup.js';
import { notifySystemHealth } from './newAccount.js';
import { getMaintenanceState } from './maintenance.js';
import { userFromRequest } from './session.js';
import { maybeEvaluateAlertRules } from './alertRules.js';
import { noteHttpRequest, flushHourlySummary } from './metrics.js';

function buildCsp(nonce = '') {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    nonce ? `script-src 'self' 'nonce-${nonce}'` : "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "object-src 'none'",
    "media-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "require-trusted-types-for 'script'",
    "trusted-types 'allow-duplicates' *",
  ].join('; ');
}

function applySecurityHeaders(headers, nonce = '') {
  headers.set('Content-Security-Policy', buildCsp(nonce));
  headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  headers.delete('X-Powered-By');
}

const TRUSTED_TYPES_POLICY = "if(window.trustedTypes&&window.trustedTypes.createPolicy){try{window.trustedTypes.createPolicy('default',{createHTML:s=>s,createScriptURL:s=>s,createScript:s=>s});}catch(e){}}";

function injectNonce(html, nonce) {
  // Trusted Types default policy (nonced), then a nonce on every script tag.
  let out = String(html).replace(/<script(\s|>)/g, `<script nonce="${nonce}"$1`);
  const policy = `<script nonce="${nonce}">${TRUSTED_TYPES_POLICY}</script>`;
  out = out.includes('</head>') ? out.replace('</head>', `${policy}</head>`) : `${policy}${out}`;
  return out;
}

function newNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/=+$/, '');
}

function jsonError(status, message, extraHeaders = {}) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders },
  });
}

const FALLBACK_MAINTENANCE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FlowTeams maintenance</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f5f5f7;color:#1d1d1f;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',Roboto,Helvetica,Arial,sans-serif}.card{max-width:520px;margin:24px;padding:40px 34px;border-radius:28px;background:rgba(255,255,255,.8);box-shadow:0 20px 60px rgba(0,0,0,.12);border:1px solid rgba(255,255,255,.7);text-align:center}h1{font-size:28px;letter-spacing:-.02em;margin:0 0 12px}p{margin:0;color:#6e6e73;line-height:1.55}@media(prefers-color-scheme:dark){body{background:#000;color:#f5f5f7}.card{background:rgba(28,28,30,.8);border-color:rgba(255,255,255,.08)}p{color:#98989d}}</style></head><body><main class="card"><h1>FlowTeams is being updated</h1><p>Some changes are being made by Danish, the builder. Please wait. We'll be back shortly.</p></main></body></html>`;

function isAdminPath(pathname) {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

function isDocumentRequest(request, url) {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return false;
  const accept = request.headers.get('accept') || '';
  if (!accept.includes('text/html') && accept !== '*/*') return false;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/assets/')) return false;
  if (isAdminPath(url.pathname) || url.pathname === '/maintenance.html') return false;
  const last = url.pathname.split('/').pop() || '';
  if (/\.[A-Za-z0-9]{1,8}$/.test(last)) return false;
  return true;
}

async function serveMaintenancePage(request, env, url, { cacheable = false } = {}) {
  let html = '';
  try {
    const asset = await env.ASSETS.fetch(new Request(new URL('/maintenance.html', url).toString(), { method: 'GET', headers: { Accept: 'text/html' } }));
    if (asset.ok) html = await asset.text();
  } catch { /* fall back to the built-in page below */ }
  if (!html) html = FALLBACK_MAINTENANCE_HTML;
  const nonce = newNonce();
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    // The static /maintenance.html asset can be cached. A page URL that shows the
    // maintenance screen must not be cached, so turning maintenance off shows the app at once.
    'Cache-Control': cacheable ? 'public, max-age=15, stale-while-revalidate=60' : 'no-store',
  });
  applySecurityHeaders(headers, nonce);
  headers.delete('content-length');
  const method = request.method.toUpperCase();
  return new Response(method === 'HEAD' ? null : injectNonce(html, nonce), { status: 200, headers });
}

async function requestIsAdmin(env, request) {
  try {
    const user = await userFromRequest(env, request, { touch: false });
    return Boolean(user && user.role === 'admin');
  } catch {
    return false;
  }
}

async function serveStatic(request, env, url) {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  let response = await env.ASSETS.fetch(request);
  const accept = request.headers.get('accept') || '';
  const acceptsHtml = accept.includes('text/html') || accept === '*/*';
  const looksLikeFile = /\.[A-Za-z0-9]{1,8}$/.test(url.pathname);
  if (response.status === 404 && (acceptsHtml || url.pathname === '/' || !looksLikeFile)) {
    const indexUrl = new URL('/index.html', url);
    const indexRequest = new Request(indexUrl.toString(), { method: 'GET', headers: request.headers });
    const fallback = await env.ASSETS.fetch(indexRequest);
    if (fallback.ok) response = fallback;
  }
  const headers = new Headers(response.headers);
  const contentType = headers.get('content-type') || '';
  const isHtml = contentType.includes('text/html');
  if (url.pathname === '/' || url.pathname === '/index.html' || isHtml) {
    const nonce = newNonce();
    applySecurityHeaders(headers, nonce);
    headers.set('Cache-Control', 'no-cache');
    const html = await response.text();
    headers.delete('content-length');
    return new Response(method === 'HEAD' ? null : injectNonce(html, nonce), {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
  applySecurityHeaders(headers);
  if (url.pathname.startsWith('/assets/')) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (response.ok) {
    // Logo, icons, manifest and OG image: cache for a week instead of re-fetching.
    headers.set('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
  }
  return new Response(method === 'HEAD' ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env) {
    noteInvocation();
    const startedAt = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        await ensureSchema(env);
        const response = await handleApi(request, env);
        if (response) {
          noteHttpRequest(response.status);
          const notice = takeBudgetNotice();
          if (notice) {
            try { await notifySystemHealth(env, notice); } catch { /* never affect the API response */ }
          }
          for (const cleanupNotice of takeCleanupNotices()) {
            try { await notifySystemHealth(env, cleanupNotice); } catch { /* never affect the API response */ }
          }
          // Rules are evaluated only after non-GET API calls, at most once every 5 minutes.
          if (request.method !== 'GET' && request.method !== 'HEAD') {
            try { await maybeEvaluateAlertRules(env, { trigger: 'request' }); } catch { /* never affect the API response */ }
          }
          // Batched summary rows; dashboard and health reads never trigger a write.
          if (url.pathname !== '/api/admin/dashboard' && url.pathname !== '/api/health' && url.pathname !== '/api/health/report') {
            try { await flushHourlySummary(env, { force: false }); } catch { /* never affect the API response */ }
          }
          applySecurityHeaders(response.headers);
          return response;
        }
        return jsonError(404, 'This API route does not exist.');
      }

      // Unknown WebSocket upgrade paths and non-GET requests outside the API.
      if (url.pathname === '/ws' || request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
        return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }

      // Static, cached maintenance screen. Admins bypass it through /admin or with an admin session.
      // The state check reads one small database row, so on/off applies at once in every isolate.
      if (url.pathname === '/maintenance.html') {
        return await serveMaintenancePage(request, env, url, { cacheable: true });
      }
      if (isDocumentRequest(request, url)) {
        const state = await getMaintenanceState(env, request);
        if (state.enabled && !(await requestIsAdmin(env, request))) {
          return await serveMaintenancePage(request, env, url);
        }
      }
      return await serveStatic(request, env, url);
    } catch (error) {
      if (error instanceof HttpError || (Number(error?.status) >= 400 && Number(error?.status) < 600 && error?.expose)) {
        const status = Number(error.status);
        const message = status >= 500 ? errorMessages.internal : error.message;
        return jsonError(status, message);
      }
      if (error?.status === 413 || error?.status === 400) {
        return jsonError(error.status, error?.expose ? error.message : 'The request could not be processed.');
      }
      console.error('[flowteams] request failed:', error?.stack || error);
      return jsonError(500, errorMessages.internal);
    } finally {
      const endedAt = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
      noteCpuMs(endedAt - startedAt);
    }
  },
};
