import { db } from './db.js';

// Freebuff Sites currently meters D1 rows written against a 20,000/day allowance
// (docs list 10,000/day; the live account allowance is 20,000). Both reset at 00:00 UTC.
export const DEFAULT_DAILY_LIMIT = 20000;
const FLUSH_MS = Number(process.env.WRITE_BUDGET_FLUSH_MS) > 0 ? Number(process.env.WRITE_BUDGET_FLUSH_MS) : 5 * 60 * 1000;
const WARN_AT = 0.7;
const LOW_AT = 0.9;
const MAX_WRITERS = 16;

let rawPrepare = null;
let tracking = false;
let state = null;
let pendingNotice = null;

// Indexed columns per table after the index cleanup. Used only on the Node/SQLite
// side; the Sites Worker uses D1's own meta.rows_written value.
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

function limit() {
  const configured = Number(process.env.WRITE_DAILY_LIMIT);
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

function readRow() {
  try {
    return rawPrepare('SELECT day, rows, writers, updated_at FROM write_budget WHERE id = 1').get();
  } catch {
    return null;
  }
}

function ensureState(now = Date.now()) {
  const today = dayKey(now);
  const month = today.slice(0, 7);
  if (state && state.day === today) return state;
  const row = readRow();
  const sameDay = row && row.day === today;
  const sameMonth = row && String(row.day || '').slice(0, 7) === month;
  const stored = row ? parseWriters(row.writers) : {};
  const carried = sameDay ? stored : (sameMonth
    ? Object.fromEntries(Object.entries(stored).filter(([key]) => key.startsWith('@month') || key === '@month'))
    : {});
  const writers = { ...carried, '@month': month };
  state = {
    day: today,
    rows: sameDay ? Number(row.rows) || 0 : 0,
    local: 0,
    writers,
    lastFlush: now,
    warned: false,
    lowNoted: false,
    pending: null,
  };
  return state;
}

function writerKeyForSql(sql) {
  const match = String(sql).match(/\b(?:INSERT\s+(?:OR\s+\w+\s+)?INTO|UPDATE|DELETE\s+FROM)\s+([A-Za-z_][\w]*)/i);
  return match ? match[1].toLowerCase() : '';
}

function indexCountFor(table, sql, params = []) {
  const indexes = INDEXED_COLUMNS[table] || [];
  if (/^\s*UPDATE\b/i.test(sql)) {
    const setMatch = String(sql).match(/\bSET\b([\s\S]*?)\bWHERE\b/i) || String(sql).match(/\bSET\b([\s\S]*)$/i);
    const setText = setMatch ? setMatch[1] : '';
    const columns = new Set([...setText.matchAll(/([A-Za-z_][\w]*)\s*=/g)].map((m) => m[1].toLowerCase()));
    return indexes.filter((cols) => cols.some((col) => columns.has(String(col).toLowerCase()))).length;
  }
  return indexes.length;
}

function estimateCost(sql, changes, table) {
  if (!table || !changes || changes <= 0) return 0;
  if (/^\s*(SELECT|PRAGMA|CREATE|DROP|ALTER|BEGIN|COMMIT)\b/i.test(sql)) return 0;
  return changes * (1 + indexCountFor(table, sql));
}

// Public estimate used by the cleanup engine to stay inside its 5% write budget.
export function tableWriteCost(table, changes = 1) {
  const name = String(table || '').toLowerCase();
  if (!name || !Number(changes) || changes <= 0) return 0;
  return Number(changes) * (1 + (INDEXED_COLUMNS[name]?.length || 0));
}

export function dailyWriteLimit() {
  return limit();
}

export function noteWriteCost(table, cost) {
  if (!cost || cost <= 0) return;
  const now = Date.now();
  const current = ensureState(now);
  current.rows += cost;
  current.local += cost;
  if (table) current.writers[table] = (Number(current.writers[table]) || 0) + cost;
  current.writers['@writes_month'] = (Number(current.writers['@writes_month']) || 0) + cost;
  const total = limit();
  const percent = current.rows / total;
  if (percent >= WARN_AT && !current.warned) {
    current.warned = true;
    current.pending = { kind: percent >= LOW_AT ? 'critical' : 'warning', percent: Math.round(percent * 100) };
  }
  if (percent >= LOW_AT && !current.lowNoted) {
    current.lowNoted = true;
    if (!current.pending) current.pending = { kind: 'critical', percent: Math.round(percent * 100) };
  }
  pendingNotice = current.pending;
  flushIfDue(now);
}

function flushIfDue(now = Date.now(), force = false) {
  if (!tracking || !rawPrepare) return;
  const current = ensureState(now);
  if (current.local <= 0) return;
  if (!force && now - current.lastFlush < FLUSH_MS) return;
  // The counter row itself is one write. Count it, then write one small row.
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
    rawPrepare(`
      INSERT INTO write_budget (id, day, rows, writers, updated_at) VALUES (1, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        day = excluded.day,
        rows = CASE WHEN write_budget.day = excluded.day THEN write_budget.rows + excluded.rows ELSE excluded.rows END,
        writers = excluded.writers,
        updated_at = excluded.updated_at
    `).run(current.day, delta, JSON.stringify(topWriters), now);
  } catch {
    // Keep the in-memory total even if the counter row cannot be written.
    current.local += delta - 1;
  }
}

export function flushBudget() {
  flushIfDue(Date.now(), true);
}

export function enableBudgetTracking() {
  if (tracking) return;
  rawPrepare = db.prepare.bind(db);
  tracking = true;
  db.prepare = (sql) => {
    const statement = rawPrepare(sql);
    const table = writerKeyForSql(sql);
    const isWrite = Boolean(table) && table !== 'write_budget';
    return new Proxy(statement, {
      get(target, property) {
        if (property === 'run') {
          return (...args) => {
            const result = target.run(...args);
            if (isWrite) {
              const cost = estimateCost(sql, Number(result?.changes) || 0, table);
              if (cost > 0) noteWriteCost(table, cost);
            }
            return result;
          };
        }
        if (property === 'get' || property === 'all' || property === 'iterate') {
          return (...args) => {
            const result = target[property](...args);
            if (/^\s*SELECT\b/i.test(sql)) {
              const rows = property === 'all' ? (Array.isArray(result) ? result.length : 0) : 1;
              noteReadRows(rows);
            }
            return result;
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  };
}

export function noteInvocation(count = 1) {
  const current = ensureState();
  current.writers['@invocations'] = (Number(current.writers['@invocations']) || 0) + count;
  current.writers['@invocations_month'] = (Number(current.writers['@invocations_month']) || 0) + count;
}

export function noteReadRows(count = 1) {
  if (!count || count <= 0) return;
  const current = ensureState();
  current.writers['@reads'] = (Number(current.writers['@reads']) || 0) + count;
  current.writers['@reads_month'] = (Number(current.writers['@reads_month']) || 0) + count;
}

export function noteCpuMs(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return;
  const current = ensureState();
  current.writers['@cpuMs'] = (Number(current.writers['@cpuMs']) || 0) + value;
  current.writers['@cpuMs_month'] = (Number(current.writers['@cpuMs_month']) || 0) + value;
}

function usageFromState(current) {
  const w = current.writers || {};
  return {
    daily: {
      invocations: Number(w['@invocations']) || 0,
      reads: Number(w['@reads']) || 0,
      writes: current.rows,
      cpuMs: Number(w['@cpuMs']) || 0,
    },
    monthly: {
      invocations: Number(w['@invocations_month']) || 0,
      reads: Number(w['@reads_month']) || 0,
      writes: Number(w['@writes_month']) || 0,
      cpuMs: Number(w['@cpuMs_month']) || 0,
    },
  };
}

export function isLowWrite() {
  if (!tracking) return false;
  const current = ensureState();
  return current.rows / limit() >= LOW_AT;
}

export function isPaused() {
  if (!tracking) return false;
  const current = ensureState();
  return current.rows / limit() >= 1;
}

export function retryAfterSeconds(now = Date.now()) {
  return Math.max(1, Math.ceil((resetAt(now) - now) / 1000));
}

export function snapshotBudget(now = Date.now()) {
  ensureState(now);
  const current = state;
  const cap = limit();
  const percent = cap > 0 ? current.rows / cap : 0;
  const mode = percent >= 1 ? 'paused' : percent >= LOW_AT ? 'low' : percent >= WARN_AT ? 'warning' : 'normal';
  const topWriters = Object.entries(current.writers)
    .filter(([name]) => !name.startsWith('@'))
    .map(([name, rows]) => ({ name, rows: Math.round(Number(rows) || 0) }))
    .sort((a, b) => b.rows - a.rows)
    .slice(0, 8);
  return {
    day: current.day,
    rowsWritten: Math.round(current.rows),
    limit: cap,
    percent: Math.round(percent * 1000) / 10,
    mode,
    warning: percent >= WARN_AT,
    lowWrite: percent >= LOW_AT,
    paused: percent >= 1,
    resetsAt: new Date(resetAt(now)).toISOString(),
    retryAfterSeconds: retryAfterSeconds(now),
    topWriters,
    usage: usageFromState(current),
    updatedAt: new Date(now).toISOString(),
  };
}

export function takeBudgetNotice() {
  const notice = pendingNotice;
  pendingNotice = null;
  if (state) state.pending = null;
  return notice;
}
