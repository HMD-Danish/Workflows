// Admin > System > Data and logs: Delete logs by time period (Sites Worker/D1).
// Same fixed allow-list as the Node server (shared/log-cleanup-policy.js).
import { one, many, parseJson } from './db.js';
import { audit } from './access.js';
import { budgetSnapshot, noteD1Result, tableWriteCost } from './budget.js';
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

async function readConfig(env, key, fallback) {
  try {
    const row = await one(env, 'SELECT value FROM app_config WHERE key = ?', key);
    return row?.value ? parseJson(row.value, fallback) : fallback;
  } catch {
    return fallback;
  }
}

async function writeConfig(env, key, value) {
  await env.DB.prepare(`
    INSERT INTO app_config (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).bind(key, JSON.stringify(value)).run();
}

export async function getLogSettings(env) {
  return sanitizeLogSettings(await readConfig(env, SETTINGS_KEY, {}), DEFAULT_LOG_SETTINGS);
}

export async function saveLogSettings(env, input) {
  const before = await getLogSettings(env);
  const settings = sanitizeLogSettings(input, before);
  await writeConfig(env, SETTINGS_KEY, settings);
  return { before, settings };
}

export async function getLogState(env) {
  const state = await readConfig(env, STATE_KEY, {});
  return {
    lastRunAt: Number(state?.lastRunAt) > 0 ? Number(state.lastRunAt) : null,
    lastResult: state?.lastResult && typeof state.lastResult === 'object' ? state.lastResult : null,
  };
}

async function saveLogState(env, next) {
  await writeConfig(env, STATE_KEY, next);
}

async function tableExists(env, name) {
  try {
    const row = await one(env, "SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?", name);
    return Boolean(row);
  } catch {
    return false;
  }
}

async function budgetInfo(env, now = Date.now()) {
  const snapshot = await budgetSnapshot(env, now);
  const override = Number(env?.LOG_CLEANUP_WRITE_BUDGET);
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

async function countTable(env, spec, cutoff) {
  if (!(await tableExists(env, spec.table))) return { table: spec.table, present: false, count: 0, oldest: null, newest: null };
  try {
    const row = await one(env, `
      SELECT COUNT(*) AS n, MIN(${spec.date}) AS oldest, MAX(${spec.date}) AS newest
      FROM ${spec.table} WHERE ${spec.date} < ? AND (${spec.where})
    `, cutoff);
    return {
      table: spec.table,
      present: true,
      count: Number(row?.n) || 0,
      oldest: Number(row?.n) > 0 ? (row?.oldest ?? null) : null,
      newest: Number(row?.n) > 0 ? (row?.newest ?? null) : null,
    };
  } catch {
    return { table: spec.table, present: false, count: 0, oldest: null, newest: null };
  }
}

export async function countLogs(env, periodDays, selectedTypes, now = Date.now()) {
  const period = isLogPeriod(periodDays) ? Number(periodDays) : DEFAULT_LOG_SETTINGS.periodDays;
  const cutoff = now - period * DAY_MS;
  const wanted = selectedTypes ? normalizeLogTypes(selectedTypes) : null;
  let totalRows = 0;
  let oldest = null;
  let newest = null;
  const types = [];
  for (const type of LOG_TYPES.filter((entry) => !wanted || wanted.includes(entry.key))) {
    let count = 0;
    let typeOldest = null;
    let typeNewest = null;
    let present = false;
    const tables = [];
    for (const spec of type.tables) {
      const result = await countTable(env, spec, cutoff);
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
    types.push({
      key: type.key,
      label: type.label,
      icon: type.icon,
      description: type.description,
      count,
      oldest: count > 0 ? typeOldest : null,
      newest: count > 0 ? typeNewest : null,
      present,
      tables,
    });
  }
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

export async function getLogOverview(env, periodDays, now = Date.now()) {
  const settings = await getLogSettings(env);
  const wanted = isLogPeriod(periodDays) ? Number(periodDays) : settings.periodDays;
  return {
    settings,
    state: await getLogState(env),
    ...(await countLogs(env, wanted, null, now)),
    budget: await budgetInfo(env, now),
    periods: [...LOG_PERIODS],
    availableTypes: logTypesForClient(),
  };
}

export async function previewLogCleanup(env, { periodDays, types }, now = Date.now()) {
  return {
    periodDays: Number(periodDays),
    ...(await countLogs(env, periodDays, types, now)),
    budget: await budgetInfo(env, now),
    note: 'No rows are changed by this preview. Only the selected log types older than the cutoff are counted.',
  };
}

async function deleteBatch(env, spec, cutoff, maxRows) {
  const candidates = await many(env, `
    SELECT ${spec.pk} AS pk FROM ${spec.table}
    WHERE ${spec.date} < ? AND (${spec.where})
    ORDER BY ${spec.date} ASC, ${spec.pk} ASC LIMIT ?
  `, cutoff, maxRows);
  if (!candidates.length) return 0;
  // Re-check every row by primary key with the full eligibility predicate right before deleting.
  const recheckSql = `
    SELECT ${spec.pk} AS pk FROM ${spec.table}
    WHERE ${spec.pk} = ? AND ${spec.date} < ? AND (${spec.where})
  `;
  const eligible = [];
  for (const row of candidates) {
    const fresh = await one(env, recheckSql, row.pk, cutoff);
    if (fresh) eligible.push(row.pk);
  }
  if (!eligible.length) return 0;
  // One D1 batch is atomic (a transaction) and only deletes the re-checked primary keys.
  const deleteSql = `DELETE FROM ${spec.table} WHERE ${spec.pk} = ?`;
  const results = await env.DB.batch(eligible.map((pk) => env.DB.prepare(deleteSql).bind(pk)));
  let deleted = 0;
  for (const result of results) deleted += Number(result?.meta?.changes ?? result?.changes ?? 0);
  if (deleted > 0) {
    const perRow = Math.max(1, tableWriteCost(spec.table, 1));
    try {
      await noteD1Result(env, deleteSql, { meta: { changes: deleted, rows_written: deleted * perRow } });
    } catch { /* budget estimate must not undo a successful delete */ }
  }
  return deleted;
}

export async function runLogCleanupNow(env, { periodDays, types, now = Date.now(), trigger = 'manual' }) {
  if (running) return { ran: false, busy: true, reason: 'Log deletion is already running.' };
  running = true;
  try {
    const settings = await getLogSettings(env);
    if (settings.killSwitch) {
      return { ran: false, killSwitch: true, reason: 'Log deletion is off (kill switch). No rows were deleted.' };
    }
    const period = Number(periodDays);
    const selected = types === undefined || types === null ? settings.types : normalizeLogTypes(types);
    const cutoff = now - period * DAY_MS;
    const budget = await budgetInfo(env, now);
    const writesLeft = budget.writeBudget;
    let writesUsed = 0;
    let rowsDeleted = 0;
    let stoppedByBudget = false;
    const startedAt = Date.now();
    const byType = [];

    for (const type of LOG_TYPES.filter((entry) => selected.includes(entry.key))) {
      let typeDeleted = 0;
      for (const spec of type.tables) {
        if (!(await tableExists(env, spec.table))) continue;
        const perRow = Math.max(1, tableWriteCost(spec.table, 1));
        for (;;) {
          const room = writesLeft - writesUsed;
          const maxRows = Math.min(LOG_BATCH_SIZE, Math.floor(room / perRow));
          if (maxRows <= 0) {
            if ((await countTable(env, spec, cutoff)).count > 0) stoppedByBudget = true;
            break;
          }
          const deleted = await deleteBatch(env, spec, cutoff, maxRows);
          if (deleted <= 0) break;
          rowsDeleted += deleted;
          typeDeleted += deleted;
          writesUsed += deleted * perRow;
          if (deleted < maxRows) break;
        }
        if (writesLeft - writesUsed < perRow && (await countTable(env, spec, cutoff)).count > 0) stoppedByBudget = true;
      }
      byType.push({ key: type.key, label: type.label, rowsDeleted: typeDeleted });
    }

    const durationMs = Math.max(0, Date.now() - startedAt);
    const after = await countLogs(env, period, selected, now);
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
    await saveLogState(env, { lastRunAt: now, lastResult: result });
    return result;
  } finally {
    running = false;
  }
}

export function logRunDetail(result, prefix = '') {
  const types = result.types.join(', ');
  return `${prefix}Deleted ${result.rowsDeleted} log row(s) older than ${result.periodDays} days (${types}) in ${result.durationMs} ms; ${result.remaining} row(s) left${result.stoppedByBudget ? '; stopped at daily write budget' : ''}`;
}

// Weekly automatic run: uses the saved period and log types. If a run stopped at
// the daily write budget, it tries again after one UTC day until finished.
export async function maybeRunWeeklyLogCleanup(env, now = Date.now()) {
  try {
    const settings = await getLogSettings(env);
    if (!settings.weeklyAuto || settings.killSwitch || !settings.types.length) return { ran: false, skipped: true };
    const state = await getLogState(env);
    const weeklyDue = !state.lastRunAt || now - state.lastRunAt >= WEEK_MS;
    const continueDue = Boolean(state.lastResult?.stoppedByBudget) && Number(state.lastResult?.remaining || 0) > 0 && state.lastRunAt && now - state.lastRunAt >= DAY_MS;
    if (!weeklyDue && !continueDue) return { ran: false, skipped: true };
    const result = await runLogCleanupNow(env, { periodDays: settings.periodDays, types: settings.types, now, trigger: 'weekly' });
    if (result.ran) {
      await audit(env, null, { id: null, name: 'Weekly schedule' }, 'admin.logs.deleted', 'system', 'logs', logRunDetail(result, 'Weekly automatic run: '), '');
    }
    return result;
  } catch {
    return { ran: false, error: true };
  }
}
