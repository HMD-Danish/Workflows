import { ensureSchema } from './db.js';
import { handleApi, HttpError, errorMessages } from './api.js';
import { takeBudgetNotice, noteInvocation, noteCpuMs } from './budget.js';
import { takeCleanupNotices } from './cleanup.js';
import { notifySystemHealth } from './newAccount.js';
import { maybeEvaluateAlertRules } from './alertRules.js';
import { noteHttpRequest, flushHourlySummary } from './metrics.js';

const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "object-src 'none'",
  "media-src 'self'",
].join('; ');

function applySecurityHeaders(headers) {
  headers.set('Content-Security-Policy', CSP);
  headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  headers.delete('X-Powered-By');
}

function jsonError(status, message, extraHeaders = {}) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders },
  });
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
  applySecurityHeaders(headers);
  const contentType = headers.get('content-type') || '';
  if (url.pathname === '/' || url.pathname === '/index.html' || contentType.includes('text/html')) {
    headers.set('Cache-Control', 'no-cache');
  } else if (url.pathname.startsWith('/assets/')) {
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
