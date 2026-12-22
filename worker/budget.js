// Sites Worker write budget. Uses D1's own meta.rows_written when present and
// keeps the daily total in memory, flushing one small counter row every few minutes.
export const DEFAULT_DAILY_LIMIT = 20000;
const FLUSH_MS = 5 * 60 * 1000;
const SYNC_MS = 5 * 60 * 1000;
const WARN_AT = 0.7;
const LOW_AT = 0.9;
const MAX_WRITERS = 16;

let state = null;
let pendingNotice = null;
let suppress = false;
let pendingInvocations = 0;

const INDEXED_COLUMNS = {
  users: [['email']],
  sessions: [['user_id']],
  team_members: [['user_id'], ['team_id']],
  team_invites: [['token']],
  channels: [['team_id', 'created_at']],
  channel_members: [['user_id', 'channel_id']],
  channel_prefs: [['user_id', 'channel_id']],
  workflows: [['team_id', 'updated_at'], ['channel_id', 'created_at']],
  alerts: [['channel_id', 'id']],
  runs: [['workflow_id', 'id']],
  alert_counters: [],
  card_submissions: [],
  audits: [],
  feedback: [],
  write_budget: [],
  cleanup_runs: [],
  cleanup_state: [],
  cleanup_exports: [],
  notification_log: [],
  password_reset_tokens: [],
  metric_summaries: [],
  health_checks: [],
};

function limit(env) {
  const configured = Number(env?.WRITE_DAILY_LIMIT);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : DEFAULT_DAILY_LIMIT;
}

function dayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function resetAt(now = Date.now()) {
  const date = new Date(now);
  date.setUTCHours(24, 0, 0, 0);
  return date.getTime();
}

function parseWriters(value) {
  try {
    const parsed = JSON.parse(value || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writerKeyForSql(sql) {
  const match = String(sql).match(/\b(?:INSERT\s+(?:OR\s+\w+\s+)?INTO|UPDATE|DELETE\s+FROM)\s+([A-Za-z_][\w]*)/i);
  return match ? match[1].toLowerCase() : '';
}

function indexCountFor(table, sql) {
  const indexes = INDEXED_COLUMNS[table] || [];
  if (/^\s*UPDATE\b/i.test(sql)) {
    const setMatch = String(sql).match(/\bSET\b([\s\S]*?)\bWHERE\b/i) || String(sql).match(/\bSET\b([\s\S]*)$/i);
    const setText = setMatch ? setMatch[1] : '';
    const columns = new Set([...setText.matchAll(/([A-Za-z_][\w]*)\s*=/g)].map((m) => m[1].toLowerCase()));
    return indexes.filter((cols) => cols.some((col) => columns.has(String(col).toLowerCase()))).length;
  }
  return indexes.length;
}

// Public estimate used by the cleanup engine to stay inside its 5% write budget.
export function tableWriteCost(table, changes = 1) {
  const name = String(table || '').toLowerCase();
  if (!name || !Number(changes) || changes <= 0) return 0;
  return Number(changes) * (1 + (INDEXED_COLUMNS[name]?.length || 0));
}

export function dailyWriteLimit(env) {
  return limit(env);
}

async function readRow(env) {
  try {
    return await env.DB.prepare('SELECT day, rows, writers, updated_at FROM write_budget WHERE id = 1').first();
  } catch {
    return null;
  }
}

async function ensureState(env, now = Date.now()) {
  const today = dayKey(now);
  if (state && state.day === today) {
    if (now - state.lastSync >= SYNC_MS) {
      state.lastSync = now;
      const row = await readRow(env);
      if (row?.day === today) {
        const dbRows = Number(row.rows) || 0;
        if (dbRows > state.rows) state.rows = dbRows;
        const merged = parseWriters(row.writers);
        for (const [key, value] of Object.entries(state.writers)) {
          merged[key] = Math.max(Number(merged[key]) || 0, Number(value) || 0);
        }
        state.writers = merged;
      }
    }
    return state;
  }
  const row = await readRow(env);
  const sameDay = row && row.day === today;
  const month = today.slice(0, 7);
  const sameMonth = row && String(row.day || '').slice(0, 7) === month;
  const stored = row ? parseWriters(row.writers) : {};
  const carried = sameDay ? stored : (sameMonth
    ? Object.fromEntries(Object.entries(stored).filter(([key]) => key.startsWith('@month') || key === '@month'))
    : {});
  state = {
    day: today,
    rows: sameDay ? Number(row.rows) || 0 : 0,
    local: 0,
    writers: { ...carried, '@month': month, '@invocations': (Number(carried['@invocations']) || 0) + pendingInvocations, '@invocations_month': (Number(carried['@invocations_month']) || 0) + pendingInvocations },
    lastFlush: now,
    lastSync: now,
    warned: false,
    lowNoted: false,
    pending: null,
  };
  pendingInvocations = 0;
  return state;
}

async function flushIfDue(env, now = Date.now(), force = false) {
  const current = await ensureState(env, now);
  if (current.local <= 0) return;
  if (!force && now - current.lastFlush < FLUSH_MS) return;
  const delta = current.local + 1;
  current.rows += 1;
  current.local = 0;
  current.lastFlush = now;
  const reserved = Object.fromEntries(Object.entries(current.writers).filter(([key]) => key.startsWith('@')));
  const topWriters = {
    ...reserved,
    ...Object.fromEntries(
      Object.entries(current.writers).filter(([key]) => !key.startsWith('@')).sort((a, b) => b[1] - a[1]).slice(0, MAX_WRITERS),
    ),
  };
  try {
    suppress = true;
    await env.DB.prepare(`
      INSERT INTO write_budget (id, day, rows, writers, updated_at) VALUES (1, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        day = excluded.day,
        rows = CASE WHEN write_budget.day = excluded.day THEN write_budget.rows + excluded.rows ELSE excluded.rows END,
        writers = excluded.writers,
        updated_at = excluded.updated_at
    `).bind(current.day, delta, JSON.stringify(topWriters), now).run();
  } catch {
    // Keep the in-memory total even if the counter row cannot be written.
    current.local += delta - 1;
  } finally {
    suppress = false;
  }
}

export async function noteD1Result(env, sql, result) {
  if (suppress) return;
  const table = writerKeyForSql(sql);
  if (!table || table === 'write_budget' || /^\s*(SELECT|PRAGMA|CREATE|DROP|ALTER|BEGIN|COMMIT)\b/i.test(sql)) return;
  const metaWritten = Number(result?.meta?.rows_written);
  const changes = Number(result?.meta?.changes ?? result?.meta?.rows_written ?? 0);
  let cost = Number.isFinite(metaWritten) && metaWritten > 0 ? metaWritten : 0;
  if (!cost && changes > 0) cost = changes * (1 + indexCountFor(table, sql));
  if (!cost) return;
  const now = Date.now();
  const current = await ensureState(env, now);
  current.rows += cost;
  current.local += cost;
  current.writers[table] = (Number(current.writers[table]) || 0) + cost;
  current.writers['@writes_month'] = (Number(current.writers['@writes_month']) || 0) + cost;
  const cap = limit(env);
  const percent = current.rows / cap;
  if (percent >= WARN_AT && !current.warned) {
    current.warned = true;
    current.pending = { kind: percent >= LOW_AT ? 'critical' : 'warning', percent: Math.round(percent * 100) };
  }
  if (percent >= LOW_AT && !current.lowNoted) {
    current.lowNoted = true;
    if (!current.pending) current.pending = { kind: 'critical', percent: Math.round(percent * 100) };
  }
  pendingNotice = current.pending;
  await flushIfDue(env, now);
}

export async function budgetSnapshot(env, now = Date.now()) {
  await ensureState(env, now);
  if (now - state.lastSync >= SYNC_MS) {
    state.lastSync = now;
    const row = await readRow(env);
    if (row?.day === state.day) {
      const dbRows = Number(row.rows) || 0;
      if (dbRows > state.rows) state.rows = dbRows;
      const merged = parseWriters(row.writers);
      for (const [key, value] of Object.entries(state.writers)) {
        merged[key] = Math.max(Number(merged[key]) || 0, Number(value) || 0);
      }
      state.writers = merged;
    }
  }
  const cap = limit(env);
  const percent = cap > 0 ? state.rows / cap : 0;
  const mode = percent >= 1 ? 'paused' : percent >= LOW_AT ? 'low' : percent >= WARN_AT ? 'warning' : 'normal';
  const topWriters = Object.entries(state.writers)
    .filter(([name]) => !name.startsWith('@'))
    .map(([name, rows]) => ({ name, rows: Math.round(Number(rows) || 0) }))
    .sort((a, b) => b.rows - a.rows)
    .slice(0, 8);
  const w = state.writers || {};
  return {
    day: state.day,
    rowsWritten: Math.round(state.rows),
    limit: cap,
    percent: Math.round(percent * 1000) / 10,
    mode,
    warning: percent >= WARN_AT,
    lowWrite: percent >= LOW_AT,
    paused: percent >= 1,
    resetsAt: new Date(resetAt(now)).toISOString(),
    retryAfterSeconds: Math.max(1, Math.ceil((resetAt(now) - now) / 1000)),
    topWriters,
    usage: {
      daily: {
        invocations: Number(w['@invocations']) || 0,
        reads: Number(w['@reads']) || 0,
        writes: state.rows,
        cpuMs: Number(w['@cpuMs']) || 0,
      },
      monthly: {
        invocations: Number(w['@invocations_month']) || 0,
        reads: Number(w['@reads_month']) || 0,
        writes: Number(w['@writes_month']) || 0,
        cpuMs: Number(w['@cpuMs_month']) || 0,
      },
    },
    updatedAt: new Date(now).toISOString(),
  };
}

export function noteInvocation(count = 1) {
  if (!state) { pendingInvocations += count; return; }
  state.writers['@invocations'] = (Number(state.writers['@invocations']) || 0) + count;
  state.writers['@invocations_month'] = (Number(state.writers['@invocations_month']) || 0) + count;
}

export function noteReadRows(count = 1) {
  if (!state || !count || count <= 0) return;
  state.writers['@reads'] = (Number(state.writers['@reads']) || 0) + count;
  state.writers['@reads_month'] = (Number(state.writers['@reads_month']) || 0) + count;
}

export function noteCpuMs(ms) {
  const value = Number(ms);
  if (!state || !Number.isFinite(value) || value <= 0) return;
  state.writers['@cpuMs'] = (Number(state.writers['@cpuMs']) || 0) + value;
  state.writers['@cpuMs_month'] = (Number(state.writers['@cpuMs_month']) || 0) + value;
}

export async function isLowWrite(env) {
  const snapshot = await budgetSnapshot(env);
  return snapshot.lowWrite;
}

export async function isPaused(env) {
  const snapshot = await budgetSnapshot(env);
  return snapshot.paused;
}

export function takeBudgetNotice() {
  const notice = pendingNotice;
  pendingNotice = null;
  if (state) state.pending = null;
  return notice;
}

export function retryAfterSeconds(now = Date.now()) {
  return Math.max(1, Math.ceil((resetAt(now) - now) / 1000));
}

export async function flushBudget(env) {
  await flushIfDue(env, Date.now(), true);
}
