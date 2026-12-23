// Admin > System > Data and logs: Delete logs by time period (Node/SQLite).
// The allow-list lives in shared/log-cleanup-policy.js. This module only builds
// queries for those fixed tables and never accepts a table name from a request.
import { db, parseJson } from './db.js';
import { audit } from './access.js';
import { snapshotBudget, tableWriteCost } from './budget.js';
import {
  DEFAULT_LOG_SETTINGS, LOG_BATCH_SIZE, LOG_PERIODS, LOG_PROTECTED_TABLES, LOG_TYPES,
  LOG_WRITE_RESERVE, isLogPeriod, logTypesForClient, normalizeLogTypes, sanitizeLogSettings,
} from '../shared/log-cleanup-policy.js';

export { LOG_PERIODS, LOG_TYPES } from '../shared/log-cleanup-policy.js';

const SETTINGS_KEY = 'log_cleanup_settings';
const STATE_KEY = 'log_cleanup_state';
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
let running = false;

function readConfig(key, fallback) {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(key);
    return row?.value ? parseJson(row.value, fallback) : fallback;
  } catch {
    return fallback;
  }
}

function writeConfig(key, value) {
  db.prepare(`
    INSERT INTO app_config (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, JSON.stringify(value));
}

export function getLogSettings() {
  return sanitizeLogSettings(readConfig(SETTINGS_KEY, {}), DEFAULT_LOG_SETTINGS);
}

export function saveLogSettings(input) {
  const before = getLogSettings();
  const settings = sanitizeLogSettings(input, before);
  writeConfig(SETTINGS_KEY, settings);
  return { before, settings };
}

export function getLogState() {
  const state = readConfig(STATE_KEY, {});
  return {
    lastRunAt: Number(state?.lastRunAt) > 0 ? Number(state.lastRunAt) : null,
    lastResult: state?.lastResult && typeof state.lastResult === 'object' ? state.lastResult : null,
  };
}

function saveLogState(next) {
  writeConfig(STATE_KEY, next);
}

function tableExists(name) {
  try {
    return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
  } catch {
    return false;
  }
}

function budgetInfo(now = Date.now()) {
  const snapshot = snapshotBudget(now);
  const override = Number(process.env.LOG_CLEANUP_WRITE_BUDGET);
  const cap = Number.isFinite(override) && override > 0
    ? Math.floor(override)
    : Math.max(0, snapshot.limit - snapshot.rowsWritten);
  return {
    dailyLimit: snapshot.limit,
    rowsWrittenToday: snapshot.rowsWritten,
    remainingDaily: Math.max(0, snapshot.limit - snapshot.rowsWritten),
    writeCap: cap,
    writeBudget: Math.max(0, cap - LOG_WRITE_RESERVE),
  };
}

function countTable(spec, cutoff) {
  if (!tableExists(spec.table)) return { table: spec.table, present: false, count: 0, oldest: null, newest: null };
  try {
    const row = db.prepare(`
      SELECT COUNT(*) AS n, MIN(${spec.date}) AS oldest, MAX(${spec.date}) AS newest
      FROM ${spec.table} WHERE ${spec.date} < ? AND (${spec.where})
    `).get(cutoff);
    const count = Number(row?.n) || 0;
    return {
      table: spec.table,
      present: true,
      count,
      oldest: count > 0 ? (row?.oldest ?? null) : null,
      newest: count > 0 ? (row?.newest ?? null) : null,
    };
  } catch {
    return { table: spec.table, present: false, count: 0, oldest: null, newest: null };
  }
}

export function countLogs(periodDays, selectedTypes, now = Date.now()) {
  const period = isLogPeriod(periodDays) ? Number(periodDays) : DEFAULT_LOG_SETTINGS.periodDays;
  const cutoff = now - period * DAY_MS;
  const wanted = selectedTypes ? normalizeLogTypes(selectedTypes) : null;
  let totalRows = 0;
  let oldest = null;
  let newest = null;
  const types = LOG_TYPES.filter((type) => !wanted || wanted.includes(type.key)).map((type) => {
    let count = 0;
    let typeOldest = null;
    let typeNewest = null;
    let present = false;
    const tables = [];
    for (const spec of type.tables) {
      const result = countTable(spec, cutoff);
      tables.push({ table: result.table, present: result.present, count: result.count });
      if (result.present) present = true;
      if (result.count > 0) {
        count += result.count;
        if (typeOldest == null || result.oldest < typeOldest) typeOldest = result.oldest;
        if (typeNewest == null || result.newest > typeNewest) typeNewest = result.newest;
      }
    }
    totalRows += count;
    if (count > 0) {
      if (oldest == null || typeOldest < oldest) oldest = typeOldest;
      if (newest == null || typeNewest > newest) newest = typeNewest;
    }
    return {
      key: type.key,
      label: type.label,
      icon: type.icon,
      description: type.description,
      count,
      oldest: count > 0 ? typeOldest : null,
      newest: count > 0 ? typeNewest : null,
      present,
      tables,
    };
  });
  return {
    periodDays: period,
    cutoff,
    cutoffIso: new Date(cutoff).toISOString(),
    types,
    totalRows,
    dateRange: totalRows > 0 ? { from: oldest, to: newest } : null,
    protectedTables: [...LOG_PROTECTED_TABLES],
  };
}

export function getLogOverview(periodDays, now = Date.now()) {
  const settings = getLogSettings();
  const wanted = isLogPeriod(periodDays) ? Number(periodDays) : settings.periodDays;
  return {
    settings,
    state: getLogState(),
    ...countLogs(wanted, null, now),
    budget: budgetInfo(now),
    periods: [...LOG_PERIODS],
    availableTypes: logTypesForClient(),
  };
}

export function previewLogCleanup({ periodDays, types }, now = Date.now()) {
  return {
    periodDays: Number(periodDays),
    ...countLogs(periodDays, types, now),
    budget: budgetInfo(now),
    note: 'No rows are changed by this preview. Only the selected log types older than the cutoff are counted.',
  };
}

function deleteBatch(spec, cutoff, maxRows) {
  const tx = db.transaction(() => {
    const candidates = db.prepare(`
      SELECT ${spec.pk} AS pk FROM ${spec.table}
      WHERE ${spec.date} < ? AND (${spec.where})
      ORDER BY ${spec.date} ASC, ${spec.pk} ASC LIMIT ?
    `).all(cutoff, maxRows);
    if (!candidates.length) return 0;
    // Re-check every row by primary key with the full eligibility predicate right before deleting.
    const recheck = db.prepare(`
      SELECT ${spec.pk} AS pk FROM ${spec.table}
      WHERE ${spec.pk} = ? AND ${spec.date} < ? AND (${spec.where})
    `);
    const del = db.prepare(`DELETE FROM ${spec.table} WHERE ${spec.pk} = ?`);
    let deleted = 0;
    for (const row of candidates) {
      if (!recheck.get(row.pk, cutoff)) continue;
      deleted += Number(del.run(row.pk).changes || 0);
    }
    return deleted;
  });
  return tx();
}

export function runLogCleanupNow({ periodDays, types, now = Date.now(), trigger = 'manual' }) {
  if (running) return { ran: false, busy: true, reason: 'Log deletion is already running.' };
  running = true;
  try {
    const settings = getLogSettings();
    if (settings.killSwitch) {
      return { ran: false, killSwitch: true, reason: 'Log deletion is off (kill switch). No rows were deleted.' };
    }
    const period = Number(periodDays);
    const selected = types === undefined || types === null ? settings.types : normalizeLogTypes(types);
    const cutoff = now - period * DAY_MS;
    const budget = budgetInfo(now);
    let writesLeft = budget.writeBudget;
    let writesUsed = 0;
    let rowsDeleted = 0;
    let stoppedByBudget = false;
    const startedAt = Date.now();
    const byType = [];

    for (const type of LOG_TYPES.filter((entry) => selected.includes(entry.key))) {
      let typeDeleted = 0;
      for (const spec of type.tables) {
        if (!tableExists(spec.table)) continue;
        const perRow = Math.max(1, tableWriteCost(spec.table, 1));
        for (;;) {
          const room = writesLeft - writesUsed;
          const maxRows = Math.min(LOG_BATCH_SIZE, Math.floor(room / perRow));
          if (maxRows <= 0) {
            if (countTable(spec, cutoff).count > 0) stoppedByBudget = true;
            break;
          }
          const deleted = deleteBatch(spec, cutoff, maxRows);
          if (deleted <= 0) break;
          rowsDeleted += deleted;
          typeDeleted += deleted;
          writesUsed += deleted * perRow;
          if (deleted < maxRows) break;
        }
        if (writesLeft - writesUsed < perRow && countTable(spec, cutoff).count > 0) stoppedByBudget = true;
      }
      byType.push({ key: type.key, label: type.label, rowsDeleted: typeDeleted });
    }

    const durationMs = Math.max(0, Date.now() - startedAt);
    const after = countLogs(period, selected, now);
    const remaining = after.totalRows;
    const stoppedReason = stoppedByBudget
      ? 'Daily write budget reached. Remaining rows can be deleted on the next run or after the UTC reset.'
      : '';
    const result = {
      ran: true,
      trigger,
      periodDays: period,
      types: selected,
      rowsDeleted,
      rowsDeletedByType: byType,
      durationMs,
      remaining,
      stoppedByBudget,
      stoppedReason,
      writesUsed,
      writeBudget: budget.writeBudget,
      dailyWriteLimit: budget.dailyLimit,
      rowsWrittenToday: budget.rowsWrittenToday,
      ranAt: now,
      dateRange: after.dateRange,
    };
    saveLogState({ lastRunAt: now, lastResult: result });
    return result;
  } finally {
    running = false;
  }
}

function describeRun(result, prefix = '') {
  const types = result.types.join(', ');
  return `${prefix}Deleted ${result.rowsDeleted} log row(s) older than ${result.periodDays} days (${types}) in ${result.durationMs} ms; ${result.remaining} row(s) left${result.stoppedByBudget ? '; stopped at daily write budget' : ''}`;
}

export function logRunDetail(result, prefix = '') {
  return describeRun(result, prefix);
}

// Weekly automatic run: uses the saved period and log types. If a run stopped at
// the daily write budget, it tries again after one UTC day until finished.
export function maybeRunWeeklyLogCleanup(now = Date.now()) {
  try {
    const settings = getLogSettings();
    if (!settings.weeklyAuto || settings.killSwitch || !settings.types.length) return { ran: false, skipped: true };
    const state = getLogState();
    const weeklyDue = !state.lastRunAt || now - state.lastRunAt >= WEEK_MS;
    const continueDue = Boolean(state.lastResult?.stoppedByBudget) && Number(state.lastResult?.remaining || 0) > 0 && state.lastRunAt && now - state.lastRunAt >= DAY_MS;
    if (!weeklyDue && !continueDue) return { ran: false, skipped: true };
    const result = runLogCleanupNow({ periodDays: settings.periodDays, types: settings.types, now, trigger: 'weekly' });
    if (result.ran) {
      audit(null, { id: null, name: 'Weekly schedule' }, 'admin.logs.deleted', 'system', 'logs', describeRun(result, 'Weekly automatic run: '), '');
    }
    return result;
  } catch {
    return { ran: false, error: true };
  }
}
