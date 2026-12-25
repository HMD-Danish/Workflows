// Local Worker harness for tests: a D1-compatible adapter over better-sqlite3 and an
// in-memory Resend capture. No production secrets and no network calls are used.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../worker/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function normalizeParam(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'bigint') return Number(value);
  return value;
}

function makeStatement(sqlite, sql, params = []) {
  return {
    __sql: sql,
    __params: params,
    bind(...values) { return makeStatement(sqlite, sql, values.map(normalizeParam)); },
    async first(column) {
      const row = sqlite.prepare(sql).get(...params);
      if (!row) return null;
      return column ? row[column] : row;
    },
    async all() {
      const results = sqlite.prepare(sql).all(...params);
      return { results, success: true, meta: { changes: 0, rows_read: results.length, rows_written: 0 } };
    },
    async run() {
      const info = sqlite.prepare(sql).run(...params);
      return { success: true, meta: { changes: info.changes, last_row_id: Number(info.lastInsertRowid), rows_written: info.changes } };
    },
  };
}

export function createEnv(extra = {}) {
  const sqlite = new Database(':memory:');
  const DB = {
    prepare(sql) { return makeStatement(sqlite, sql, []); },
    async batch(statements) {
      const out = [];
      for (const statement of statements) {
        if (/^\s*(SELECT|PRAGMA)/i.test(statement.__sql)) out.push(await statement.all());
        else out.push(await statement.run());
      }
      return out;
    },
  };
  const maintenanceHtml = fs.readFileSync(path.join(root, 'public/maintenance.html'), 'utf8');
  const ASSETS = {
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === '/maintenance.html') return new Response(maintenanceHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
      if (url.pathname === '/index.html') return new Response('<!doctype html><html><head></head><body>app</body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
      return new Response('not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    },
  };
  return {
    sqlite,
    env: {
      DB,
      ASSETS,
      APP_SECRET: 'zz-test-app-secret',
      RESEND_API_KEY: 'zz-test-resend-key',
      APP_ORIGIN: 'https://preview.local',
      ...extra,
    },
  };
}

export function mockResend() {
  const realFetch = globalThis.fetch;
  const state = { sent: [], mode: 'ok' };
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target === 'https://api.resend.com/emails') {
      if (state.mode === 'fail') return new Response(JSON.stringify({ name: 'validation_error', message: 'zz test failure' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
      const body = JSON.parse(String(options.body || '{}'));
      state.sent.push(body);
      return new Response(JSON.stringify({ id: `zz-mail-${state.sent.length}` }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return realFetch(url, options);
  };
  return {
    state,
    restore() { globalThis.fetch = realFetch; },
  };
}

export function createClient(env, base = 'https://preview.local') {
  let cookie = '';
  const client = {
    get cookie() { return cookie; },
    set cookie(value) { cookie = value; },
    async request(method, pathName, { body, headers = {}, rawBody } = {}) {
      const h = new Headers({ Accept: 'application/json', 'User-Agent': 'FlowTeams ZZ-TEST Runner', ...headers });
      if (body !== undefined || rawBody !== undefined) h.set('Content-Type', 'application/json');
      if (method !== 'GET' && method !== 'HEAD' && pathName.startsWith('/api')) h.set('X-Requested-With', 'FlowTeams');
      if (cookie) h.set('Cookie', cookie);
      const request = new Request(pathName.startsWith('http') ? pathName : `${base}${pathName}`, {
        method, headers: h,
        body: rawBody !== undefined ? rawBody : (body !== undefined ? JSON.stringify(body) : undefined),
      });
      const response = await worker.fetch(request, env);
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) {
        const pair = setCookie.split(';')[0];
        cookie = pair === 'ft_session=' ? '' : pair;
      }
      const text = await response.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: response.status, json, text, headers: response.headers };
    },
    get(pathName, options) { return this.request('GET', pathName, options); },
    post(pathName, body = {}, options = {}) { return this.request('POST', pathName, { ...options, body }); },
    patch(pathName, body = {}, options = {}) { return this.request('PATCH', pathName, { ...options, body }); },
    delete(pathName, body = {}, options = {}) { return this.request('DELETE', pathName, { ...options, body }); },
  };
  return client;
}
