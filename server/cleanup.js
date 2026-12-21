import { db, parseJson } from './db.js';
import { dailyWriteLimit, snapshotBudget, tableWriteCost } from './budget.js';
import {
  CLEANUP_BATCH_SIZE, CLEANUP_BUDGET_PERCENT, CLEANUP_RULES, CLEANABLE_TABLE_RULES, DEFAULT_SETTINGS,
  EXPORT_MAX_BYTES, KEEP_NEWEST_ALERTS_PER_CHANNEL, NEW_ACCOUNTS_CHANNEL, NEW_ACCOUNT_WORKFLOW,
  PRESSURE_AT_PERCENT, PROTECTED_TABLES, RECENT_ALERT_HOURS, SETTING_DEFS, TARGET_BELOW_PERCENT,
  cleanupBudgetFor, cleanupRuleList, dayKey, isCleanableTable, isProtectedTable, ruleByKey,
  sanitizeCleanupSettings, settingsForClient,
} from '../shared/cleanup-policy.js';

const SETTINGS_KEY = 'cleanup_settings';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const LOG_RESERVE = 2; // reserve one log row + one state row
let running = false;
let dailyState = { day: '' };
let pendingNotices = [];
let schemaTables = null;

function tableList() {
  if (!schemaTables) {
    try {
      schemaTables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));
    } catch {
      schemaTables = new Set();
    }
  }
  return schemaTables;
}

function tableExists(name) {
  return tableList().has(name);
}

export function storageInfo() {
  const configured = Number(process.env.DB_STORAGE_LIMIT_BYTES);
  const limitBytes = Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 100 * 1024 * 1024;
  try {
    const pageCount = Number(db.prepare('PRAGMA page_count').get()?.page_count || 0);
    const pageSize = Number(db.prepare('PRAGMA page_size').get()?.page_size || 0);
    const freeCount = Number(db.prepare('PRAGMA freelist_count').get()?.freelist_count || 0);
    const usedPages = Math.max(1, pageCount - Math.min(pageCount, freeCount));
    const usedBytes = usedPages * pageSize;
    const physicalBytes = pageCount * pageSize;
    return {
      available: true,
      usedBytes,
      physicalBytes,
      limitBytes,
      percent: Math.round((usedBytes / limitBytes) * 1000) / 10,
      source: 'sqlite-live-pages',
    };
  } catch {
    return { available: false, usedBytes: null, physicalBytes: null, limitBytes, percent: null, source: 'unavailable' };
  }
}

export function getCleanupSettings() {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(SETTINGS_KEY);
    const parsed = row?.value ? parseJson(row.value, {}) : {};
    return sanitizeCleanupSettings(parsed, DEFAULT_SETTINGS);
  } catch {
    return sanitizeCleanupSettings({}, DEFAULT_SETTINGS);
  }
}

export function saveCleanupSettings(input) {
  const before = getCleanupSettings();
  const next = sanitizeCleanupSettings(input, before);
  db.prepare(`
    INSERT INTO app_config (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(SETTINGS_KEY, JSON.stringify(next));
  return { before, settings: next };
}

function readCleanupState() {
  try {
    return db.prepare('SELECT * FROM cleanup_state WHERE id = 1').get() || null;
  } catch {
    return null;
  }
}

function writeCleanupState(day, writes, lastStatus, now) {
  db.prepare(`
    INSERT INTO cleanup_state (id, day, writes, last_run_at, last_status, updated_at)
    VALUES (1, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      day = excluded.day,
      writes = excluded.writes,
      last_run_at = excluded.last_run_at,
      last_status = excluded.last_status,
      updated_at = excluded.updated_at
  `).run(day, writes, now, lastStatus, now);
}

function newAccountExclusion(alias = 'a') {
  return `${alias}.workflow_name IS NOT NULL AND lower(${alias}.workflow_name) <> '${NEW_ACCOUNT_WORKFLOW}'
    AND NOT EXISTS (SELECT 1 FROM channels c WHERE c.id = ${alias}.channel_id AND lower(c.name) = '${NEW_ACCOUNTS_CHANNEL}')
    AND NOT EXISTS (SELECT 1 FROM workflows w WHERE w.id = ${alias}.workflow_id AND lower(w.name) = '${NEW_ACCOUNT_WORKFLOW}')`;
}

function keptAlertPredicate(alias = 'a') {
  return `(
    ${alias}.id IN (SELECT a2.id FROM alerts a2 WHERE a2.channel_id = ${alias}.channel_id ORDER BY a2.created_at DESC, a2.id DESC LIMIT ${KEEP_NEWEST_ALERTS_PER_CHANNEL})
    OR (${alias}.workflow_name IS NOT NULL AND lower(${alias}.workflow_name) = '${NEW_ACCOUNT_WORKFLOW}')
    OR EXISTS (SELECT 1 FROM channels c WHERE c.id = ${alias}.channel_id AND lower(c.name) = '${NEW_ACCOUNTS_CHANNEL}')
    OR EXISTS (SELECT 1 FROM workflows w WHERE w.id = ${alias}.workflow_id AND lower(w.name) = '${NEW_ACCOUNT_WORKFLOW}')
  )`;
}

function alertEligibility(alias = 'a') {
  return `${alias}.created_at < ? AND ${newAccountExclusion(alias)}
    AND ${alias}.id NOT IN (SELECT a2.id FROM alerts a2 WHERE a2.channel_id = ${alias}.channel_id ORDER BY a2.created_at DESC, a2.id DESC LIMIT ${KEEP_NEWEST_ALERTS_PER_CHANNEL})`;
}

function runKeepAttachment(alias = 'r') {
  return `(${alias}.alert_id IS NULL OR NOT EXISTS (SELECT 1 FROM alerts a WHERE a.id = ${alias}.alert_id AND ${keptAlertPredicate('a')}))`;
}

function alertCutoff(now, settings, days) {
  let cutoff = now - Number(days) * DAY_MS;
  if (!settings.allowRecentAlerts) cutoff = Math.min(cutoff, now - RECENT_ALERT_HOURS * HOUR_MS);
  return cutoff;
}

function ruleSpecs(ruleKey, settings, now) {
  const day = DAY_MS;
  const present = (name) => tableExists(name);
  switch (ruleKey) {
    case 'old_alerts': {
      const cut = alertCutoff(now, settings, settings.alertDays);
      return [{
        table: 'alerts', alias: 'a', pk: ['id'], exportsAlerts: true,
        where: alertEligibility('a'), params: [cut], orderBy: 'a.created_at ASC, a.id ASC', oldestExpr: 'a.created_at',
      }];
    }
    case 'old_runs': {
      const cut = now - settings.runHistoryDays * day;
      return [{
        table: 'runs', alias: 'r', pk: ['id'],
        where: `r.created_at < ? AND ${runKeepAttachment('r')}`, params: [cut],
        orderBy: 'r.created_at ASC, r.id ASC', oldestExpr: 'r.created_at',
      }];
    }
    case 'failed_webhook_attempts': {
      const cut = now - settings.failedAttemptDays * day;
      return [{
        table: 'runs', alias: 'r', pk: ['id'],
        where: `r.created_at < ? AND (r.status_code >= 400 OR (r.error IS NOT NULL AND r.error <> '')) AND ${runKeepAttachment('r')}`,
        params: [cut], orderBy: 'r.created_at ASC, r.id ASC', oldestExpr: 'r.created_at',
      }];
    }
    case 'old_card_submissions': {
      const cut = now - settings.runHistoryDays * day;
      return [{
        table: 'card_submissions', alias: 'cs', pk: ['id'],
        where: `cs.created_at < ? AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.id = cs.alert_id AND ${keptAlertPredicate('a')})`,
        params: [cut], orderBy: 'cs.created_at ASC, cs.id ASC', oldestExpr: 'cs.created_at',
      }];
    }
    case 'security_events': {
      const cut = now - settings.securityDays * day;
      return [{
        table: 'audits', alias: 'au', pk: ['id'],
        where: "au.action LIKE 'security.%' AND au.created_at < ?", params: [cut],
        orderBy: 'au.created_at ASC, au.id ASC', oldestExpr: 'au.created_at',
      }];
    }
    case 'ip_counters': {
      const cut = now - settings.securityDays * day;
      const specs = [];
      if (present('auth_rate')) specs.push({ table: 'auth_rate', alias: 'ar', pk: ['key'], where: 'ar.window_start < ?', params: [cut], orderBy: 'ar.window_start ASC, ar.key ASC', oldestExpr: 'ar.window_start' });
      if (present('webhook_rate')) specs.push({ table: 'webhook_rate', alias: 'wr', pk: ['workflow_id'], where: 'wr.window_start < ?', params: [cut], orderBy: 'wr.window_start ASC, wr.workflow_id ASC', oldestExpr: 'wr.window_start' });
      return specs;
    }
    case 'rate_limit_rows': {
      const cut = now - settings.rateLimitDays * day;
      if (!present('feedback_rate')) return [];
      return [{ table: 'feedback_rate', alias: 'fr', pk: ['key'], where: 'fr.window_start < ?', params: [cut], orderBy: 'fr.window_start ASC, fr.key ASC', oldestExpr: 'fr.window_start' }];
    }
    case 'alert_counters': {
      const cut = now - settings.rateLimitDays * day;
      return [{
        table: 'alert_counters', alias: 'ac', pk: ['workflow_id', 'fingerprint', 'window_start'],
        where: 'ac.updated_at < ?', params: [cut], orderBy: 'ac.updated_at ASC, ac.workflow_id ASC', oldestExpr: 'ac.updated_at',
      }];
    }
    case 'notification_delivery_logs': {
      if (!present('notification_log')) return [];
      const cut = now - settings.notificationDays * day;
      return [{ table: 'notification_log', alias: 'nl', pk: ['id'], where: 'nl.created_at < ?', params: [cut], orderBy: 'nl.created_at ASC, nl.id ASC', oldestExpr: 'nl.created_at' }];
    }
    case 'expired_password_reset_tokens': {
      if (!present('password_reset_tokens')) return [];
      return [{ table: 'password_reset_tokens', alias: 'pr', pk: ['token_hash'], where: 'pr.expires_at < ?', params: [now], orderBy: 'pr.expires_at ASC, pr.token_hash ASC', oldestExpr: 'pr.expires_at' }];
    }
    case 'expired_sessions': {
      return [{ table: 'sessions', alias: 's', pk: ['token_hash'], where: 's.expires_at < ?', params: [now], orderBy: 's.expires_at ASC, s.token_hash ASC', oldestExpr: 's.expires_at' }];
    }
    case 'test_data': {
      const cut = alertCutoff(now, settings, settings.testDataDays);
      const specs = [];
      specs.push({
        table: 'alerts', alias: 'a', pk: ['id'], exportsAlerts: true,
        where: `${alertEligibility('a')} AND (a.incident_number LIKE 'TEST-%' OR lower(a.title) LIKE '%flood-test%' OR a.payload LIKE '%flood-test%')`,
        params: [cut], orderBy: 'a.created_at ASC, a.id ASC', oldestExpr: 'a.created_at',
      });
      specs.push({
        table: 'runs', alias: 'r', pk: ['id'],
        where: `r.created_at < ? AND ${runKeepAttachment('r')} AND (r.payload LIKE '%flood-test%' OR r.error LIKE '%flood-test%' OR r.payload LIKE '%FlowTeams test alert%' OR r.alert_id IN (SELECT a.id FROM alerts a WHERE a.incident_number LIKE 'TEST-%'))`,
        params: [cut], orderBy: 'r.created_at ASC, r.id ASC', oldestExpr: 'r.created_at',
      });
      return specs;
    }
    case 'orphan_rows': {
      const cut = now - settings.orphanDays * day;
      const specs = [];
      if (present('alerts')) specs.push({ table: 'alerts', alias: 'a', pk: ['id'], exportsAlerts: true, where: 'a.created_at < ? AND NOT EXISTS (SELECT 1 FROM channels c WHERE c.id = a.channel_id)', params: [cut], orderBy: 'a.created_at ASC, a.id ASC', oldestExpr: 'a.created_at' });
      if (present('runs')) specs.push({ table: 'runs', alias: 'r', pk: ['id'], where: 'r.created_at < ? AND (NOT EXISTS (SELECT 1 FROM workflows w WHERE w.id = r.workflow_id) OR (r.alert_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.id = r.alert_id)))', params: [cut], orderBy: 'r.created_at ASC, r.id ASC', oldestExpr: 'r.created_at' });
      if (present('card_submissions')) specs.push({ table: 'card_submissions', alias: 'cs', pk: ['id'], where: 'cs.created_at < ? AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.id = cs.alert_id)', params: [cut], orderBy: 'cs.created_at ASC, cs.id ASC', oldestExpr: 'cs.created_at' });
      if (present('alert_counters')) specs.push({ table: 'alert_counters', alias: 'ac', pk: ['workflow_id', 'fingerprint', 'window_start'], where: 'ac.updated_at < ? AND (NOT EXISTS (SELECT 1 FROM workflows w WHERE w.id = ac.workflow_id) OR (ac.alert_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.id = ac.alert_id)))', params: [cut], orderBy: 'ac.updated_at ASC, ac.workflow_id ASC', oldestExpr: 'ac.updated_at' });
      if (present('webhook_rate')) specs.push({ table: 'webhook_rate', alias: 'wr', pk: ['workflow_id'], where: 'wr.window_start < ? AND NOT EXISTS (SELECT 1 FROM workflows w WHERE w.id = wr.workflow_id)', params: [cut], orderBy: 'wr.window_start ASC, wr.workflow_id ASC', oldestExpr: 'wr.window_start' });
      return specs;
    }
    case 'old_cleanup_exports': {
      const cut = now - settings.exportDays * day;
      return [{ table: 'cleanup_exports', alias: 'ce', pk: ['id'], where: 'ce.created_at < ?', params: [cut], orderBy: 'ce.created_at ASC, ce.id ASC', oldestExpr: 'ce.created_at' }];
    }
    default:
      return [];
  }
}

function buildAlertSummary(row) {
  return {
    id: row.id,
    channelId: row.channel_id,
    workflowName: row.workflow_name,
    incidentNumber: row.incident_number,
    status: row.status,
    title: String(row.title || '').slice(0, 200),
    severity: row.severity,
    createdAt: row.created_at,
  };
}

function previewRule(rule, settings, now) {
  const specs = ruleSpecs(rule.key, settings, now);
  let rows = 0;
  let oldest = null;
  let newest = null;
  let estimatedWrites = 0;
  let exports = false;
  let present = specs.length > 0;
  for (const spec of specs) {
    const whereAlias = `${spec.alias}`;
    if (!tableExists(spec.table)) continue;
    try {
      const stats = db.prepare(`SELECT COUNT(*) AS n, MIN(${spec.oldestExpr}) AS oldest, MAX(${spec.oldestExpr}) AS newest FROM ${spec.table} ${whereAlias} WHERE ${spec.where}`).get(...spec.params) || {};
      const count = Number(stats.n || 0);
      rows += count;
      if (count > 0) {
        if (stats.oldest != null && (oldest == null || stats.oldest < oldest)) oldest = stats.oldest;
        if (stats.newest != null && (newest == null || stats.newest > newest)) newest = stats.newest;
      }
      estimatedWrites += tableWriteCost(spec.table, count);
      if (spec.exportsAlerts && count > 0) exports = true;
    } catch {
      present = false;
    }
  }
  if (exports) estimatedWrites += 1;
  let reason = '';
  if (rule.setting) {
    const value = settings[rule.setting];
    reason = `${rule.key === 'old_alerts' ? `alerts older than ${value} day(s)` : `${rule.label.toLowerCase()} older than ${value} day(s)`}`;
  } else if (rule.key === 'expired_sessions') {
    reason = 'sessions with expires_at in the past';
  } else if (rule.key === 'expired_password_reset_tokens') {
    reason = 'password-reset tokens with expires_at in the past';
  } else {
    reason = rule.description;
  }
  return {
    rule: rule.key,
    label: rule.label,
    table: rule.table,
    setting: rule.setting,
    description: rule.description,
    rows,
    oldest: rows ? oldest : null,
    newest: rows ? newest : null,
    estimatedWrites,
    requiresExport: exports,
    present,
    reason,
  };
}

export function previewCleanup(now = Date.now(), settingsOverride = null) {
  const settings = settingsOverride || getCleanupSettings();
  const rules = CLEANUP_RULES.map((rule) => previewRule(rule, settings, now));
  const totalRows = rules.reduce((sum, item) => sum + item.rows, 0);
  const estimatedWrites = rules.reduce((sum, item) => sum + item.estimatedWrites, 0);
  const storage = storageInfo();
  const budget = snapshotBudget(now);
  const cleanupLimit = cleanupBudgetFor(dailyWriteLimit(), process.env.CLEANUP_WRITE_BUDGET);
  const state = readCleanupState();
  const writesUsed = state && state.day === dayKey(now) ? Number(state.writes || 0) : 0;
  const canStoreExports = storage.usedBytes == null || storage.usedBytes < storage.limitBytes * 0.95;
  const alertRows = rules.filter((item) => item.requiresExport).reduce((sum, item) => sum + item.rows, 0);
  const permanentWarning = alertRows > 0 && !canStoreExports;
  return {
    generatedAt: new Date(now).toISOString(),
    dryRun: true,
    enabled: settings.enabled,
    allowRecentAlerts: settings.allowRecentAlerts,
    rules,
    totalRows,
    estimatedWrites,
    storage,
    dailyWriteLimit: budget.limit,
    rowsWrittenToday: budget.rowsWritten,
    cleanupBudget: {
      limit: cleanupLimit,
      percentOfDailyLimit: CLEANUP_BUDGET_PERCENT * 100,
      usedToday: writesUsed,
      remainingToday: Math.max(0, cleanupLimit - writesUsed),
    },
    canStoreExports,
    permanentWarning,
    alertRows,
    keepNewestAlertsPerChannel: KEEP_NEWEST_ALERTS_PER_CHANNEL,
    pressureAtPercent: PRESSURE_AT_PERCENT,
    targetBelowPercent: TARGET_BELOW_PERCENT,
    recentAlertNote: settings.allowRecentAlerts
      ? 'Recent-alert deletion is allowed; alerts still follow the alert retention period and newest-200-per-channel rule.'
      : `Alerts newer than ${RECENT_ALERT_HOURS} hours are never deleted.`,
    permanentNote: permanentWarning
      ? 'Storage is nearly full, so deleted alerts cannot be exported. Alert deletion is permanent for this run.'
      : 'Before alerts are deleted, a compact JSON summary of deleted alerts is kept for ' + settings.exportDays + ' days.',
  };
}

function deleteBatch(rule, spec, now, settings, maxRows) {
  const tx = db.transaction(() => {
    const selectSql = `SELECT ${spec.alias}.* FROM ${spec.table} ${spec.alias} WHERE ${spec.where} ORDER BY ${spec.orderBy} LIMIT ?`;
    const candidates = db.prepare(selectSql).all(...spec.params, maxRows);
    if (!candidates.length) return { deleted: 0, writesCost: 0, exportId: null, permanent: false, exportSkipped: false, exportFailed: false };
    // Re-read each row by primary key with the full eligibility predicate right before deleting.
    const pkSql = spec.pk.map((col) => `${spec.alias}.${col} = ?`).join(' AND ');
    const recheck = db.prepare(`SELECT ${spec.alias}.* FROM ${spec.table} ${spec.alias} WHERE ${pkSql} AND (${spec.where})`);
    const eligible = [];
    for (const row of candidates) {
      const pkParams = spec.pk.map((col) => row[col]);
      const fresh = recheck.get(...pkParams, ...spec.params);
      if (fresh) eligible.push(fresh);
    }
    if (!eligible.length) return { deleted: 0, writesCost: 0, exportId: null, permanent: false, exportSkipped: false, exportFailed: false };

    let exportId = null;
    let exportBytes = 0;
    let permanent = false;
    let exportSkipped = false;
    const storage = storageInfo();
    const canStore = storage.usedBytes == null || storage.usedBytes < storage.limitBytes * 0.95;
    if (spec.exportsAlerts) {
      if (!canStore) {
        permanent = true;
        exportSkipped = true;
      } else {
        const summaries = eligible.map(buildAlertSummary);
        const payload = JSON.stringify(summaries);
        const bytes = Buffer.byteLength(payload, 'utf8');
        if (bytes > EXPORT_MAX_BYTES) {
          return { deleted: 0, writesCost: 0, exportId: null, permanent: false, exportSkipped: false, exportFailed: true };
        }
        try {
          const inserted = db.prepare('INSERT INTO cleanup_exports (created_at, day, rule, rows, bytes, format, payload) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(now, dayKey(now), rule.key, summaries.length, bytes, 'json', payload);
          exportId = Number(inserted.lastInsertRowid);
          exportBytes = bytes;
        } catch {
          // The compact export is required before alerts are deleted when storage allows it.
          return { deleted: 0, writesCost: 0, exportId: null, permanent: false, exportSkipped: false, exportFailed: true };
        }
      }
    }

    const delSql = `DELETE FROM ${spec.table} WHERE ${spec.pk.map((col) => `${col} = ?`).join(' AND ')}`;
    const del = db.prepare(delSql);
    let deleted = 0;
    let dependentDeleted = 0;
    let dependentWrites = 0;
    if (spec.table === 'alerts') {
      // Remove linked card submissions and run rows explicitly by primary key so
      // foreign-key cascade / SET NULL writes are visible to the cleanup budget.
      const alertIds = eligible.map((row) => row.id);
      const marks = alertIds.map(() => '?').join(',');
      const linkedCards = db.prepare(`SELECT id FROM card_submissions WHERE alert_id IN (${marks})`).all(...alertIds);
      const linkedRuns = db.prepare(`SELECT id FROM runs WHERE alert_id IN (${marks})`).all(...alertIds);
      const delCard = db.prepare('DELETE FROM card_submissions WHERE id = ?');
      const delRun = db.prepare('DELETE FROM runs WHERE id = ?');
      for (const row of linkedCards) dependentDeleted += Number(delCard.run(row.id).changes || 0);
      for (const row of linkedRuns) dependentDeleted += Number(delRun.run(row.id).changes || 0);
      dependentWrites = tableWriteCost('card_submissions', linkedCards.length) + tableWriteCost('runs', linkedRuns.length);
    }
    for (const row of eligible) {
      const pkParams = spec.pk.map((col) => row[col]);
      const result = del.run(...pkParams);
      deleted += Number(result.changes || 0);
    }
    const writesCost = tableWriteCost(spec.table, deleted) + dependentWrites + (exportId ? 1 : 0);
    return { deleted: deleted + dependentDeleted, writesCost, exportId, exportBytes, permanent, exportSkipped, exportFailed: false };
  });
  return tx();
}

function persistState(day, writes, status, now) {
  writeCleanupState(day, writes, status, now);
}

function logRunRow(now, day, trigger, mode, ruleKey, tableName, rowsDeleted, reason, writesUsed, status) {
  const result = db.prepare(`
    INSERT INTO cleanup_runs (ran_at, day, trigger, mode, rule, table_name, rows_deleted, reason, dry_run, writes_used, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(now, day, trigger, mode, ruleKey, tableName, rowsDeleted, String(reason || '').slice(0, 500), writesUsed, status);
  return Number(result.lastInsertRowid || 0);
}

export function runCleanupNow(now = Date.now(), { trigger = 'manual' } = {}) {
  if (running) return { ran: false, busy: true, reason: 'Cleanup is already running.' };
  running = true;
  try {
    const settings = getCleanupSettings();
    if (!settings.enabled) {
      return { ran: false, disabled: true, reason: 'Automatic cleanup is off (kill switch). No rows were deleted.' };
    }
    const budgetSnap = snapshotBudget(now);
    if (budgetSnap.paused) {
      return { ran: false, skipped: true, reason: 'Daily write budget is paused. Cleanup waits for the next UTC day.', budgetPaused: true };
    }
    const day = dayKey(now);
    const cleanupLimit = cleanupBudgetFor(dailyWriteLimit(), process.env.CLEANUP_WRITE_BUDGET);
    const state = readCleanupState();
    const startWrites = state && state.day === day ? Number(state.writes || 0) : 0;
    if (cleanupLimit < 2) {
      return { ran: false, budgetReached: true, reason: 'Cleanup write budget is too small to log a run.', cleanupBudget: cleanupLimit, writesUsed: startWrites };
    }
    if (cleanupLimit - startWrites < 3) {
      return { ran: false, budgetReached: true, reason: 'Daily cleanup write budget reached; cleanup continues the next UTC day.', cleanupBudget: cleanupLimit, writesUsed: startWrites };
    }

    let writesToday = startWrites;
    const storageBefore = storageInfo();
    const budgetBefore = snapshotBudget(now);
    const storagePressure = storageBefore.available && storageBefore.percent != null && storageBefore.percent >= PRESSURE_AT_PERCENT;
    const writePressure = !storageBefore.available && budgetBefore.percent >= PRESSURE_AT_PERCENT;
    const pressure = storagePressure || writePressure;
    const mode = pressure ? 'pressure' : 'daily';
    const baseReason = storagePressure
      ? `storage pressure ${storageBefore.percent}% >= ${PRESSURE_AT_PERCENT}%`
      : writePressure
        ? `daily write pressure ${budgetBefore.percent}% >= ${PRESSURE_AT_PERCENT}%`
        : `daily job (${trigger})`;

    const beforePreview = previewCleanup(now, settings);
    const ordered = pressure
      ? [...beforePreview.rules].sort((a, b) => (a.oldest ?? Number.MAX_SAFE_INTEGER) - (b.oldest ?? Number.MAX_SAFE_INTEGER))
      : beforePreview.rules;
    const ruleResults = [];
    let totalDeleted = 0;
    let budgetReached = false;
    let stoppedReason = '';
    let permanentAlertDeletion = false;
    let exportIds = [];
    let anyError = false;

    const roomForDeletion = () => cleanupLimit - writesToday - LOG_RESERVE;
    const addLog = (ruleKey, tableName, rowsDeleted, reason, status) => {
      if (writesToday + LOG_RESERVE > cleanupLimit) return false;
      writesToday += 1;
      logRunRow(now, day, trigger, mode, ruleKey, tableName, rowsDeleted, reason, writesToday, status);
      // LOG_RESERVE keeps one more row for the final cleanup_state write.
      return true;
    };

    for (const entry of ordered) {
      if (budgetReached) break;
      if (roomForDeletion() <= 0) {
        budgetReached = true;
        stoppedReason = 'cleanup write budget reached';
        break;
      }
      const rule = ruleByKey(entry.rule);
      if (!rule) continue;
      const specs = ruleSpecs(rule.key, settings, now);
      let ruleDeleted = 0;
      let ruleWrites = 0;
      let ruleStatus = 'ok';
      let ruleReason = baseReason;
      let batchCount = 0;
      let ruleStoppedByBudget = false;

      // Daily mode: one batch per cleanable table spec (spread over days).
      // Pressure mode: repeat oldest-first batches until storage is under 70% or the budget ends.
      const maxRounds = pressure ? 100000 : 1;
      for (let round = 0; round < maxRounds; round += 1) {
        let roundDeleted = 0;
        for (const spec of specs) {
          if (roomForDeletion() <= 0) {
            ruleStoppedByBudget = true;
            budgetReached = true;
            stoppedReason = 'cleanup write budget reached';
            break;
          }
          const perRow = Math.max(1, tableWriteCost(spec.table, 1));
          const maxRows = Math.min(CLEANUP_BATCH_SIZE, Math.max(0, Math.floor(roomForDeletion() / perRow)));
          if (maxRows <= 0) {
            ruleStoppedByBudget = true;
            budgetReached = true;
            stoppedReason = 'cleanup write budget reached';
            break;
          }
          const result = deleteBatch(rule, spec, now, settings, maxRows);
          batchCount += 1;
          if (result.exportFailed) {
            ruleStatus = 'export_failed';
            ruleReason = `${baseReason}; compact alert export failed, so alerts were kept`;
            anyError = true;
            continue;
          }
          if (result.permanent) permanentAlertDeletion = true;
          if (result.exportId) exportIds.push(result.exportId);
          if (result.deleted > 0) {
            ruleDeleted += result.deleted;
            ruleWrites += result.writesCost;
            writesToday += result.writesCost;
            roundDeleted += result.deleted;
            totalDeleted += result.deleted;
          }
        }
        if (ruleStoppedByBudget) break;
        if (pressure && storagePressure) {
          const nowStorage = storageInfo();
          if (nowStorage.available && nowStorage.percent != null && nowStorage.percent < TARGET_BELOW_PERCENT) break;
        }
        if (roundDeleted === 0) break;
        if (pressure && writePressure) {
          // Rows written today cannot go down; the cleanup budget still bounds this run.
          if (roomForDeletion() <= 0) break;
        }
        if (!pressure) break;
      }

      if (ruleDeleted > 0 || ruleStatus !== 'ok') {
        ruleResults.push({
          rule: rule.key,
          label: rule.label,
          table: rule.table,
          rowsDeleted: ruleDeleted,
          rowsWritten: ruleWrites,
          status: ruleStatus,
          reason: ruleReason,
          batches: batchCount,
        });
        if (!addLog(rule.key, rule.table, ruleDeleted, ruleReason, ruleStatus)) {
          budgetReached = true;
          stoppedReason = 'cleanup write budget reached';
          break;
        }
      }
      if (ruleStoppedByBudget) break;
    }

    const afterPreview = previewCleanup(now, settings);
    const storageAfter = storageInfo();
    const stillAboveTarget = storagePressure && storageAfter.available && storageAfter.percent != null && storageAfter.percent >= TARGET_BELOW_PERCENT;
    const behind = (budgetReached && afterPreview.totalRows > 0) || stillAboveTarget;
    if (budgetReached && !stoppedReason) stoppedReason = 'cleanup write budget reached';

    if (ruleResults.length === 0 && !anyError) {
      ruleResults.push({ rule: 'none', label: 'No eligible rows', table: '', rowsDeleted: 0, rowsWritten: 0, status: 'ok', reason: baseReason, batches: 0 });
      addLog('none', '', 0, `${baseReason}; no eligible rows`, 'ok');
    }

    // Final state row (reserved LOG_RESERVE is one row write).
    const finalStatus = behind ? 'behind' : anyError ? 'error' : budgetReached ? 'budget' : 'ok';
    if (writesToday + 1 <= cleanupLimit) {
      writesToday += 1;
      persistState(day, writesToday, finalStatus, now);
    }

    const summary = {
      kind: behind ? 'cleanup_warning' : 'cleanup',
      day,
      rowsDeleted: totalDeleted,
      writesUsed: writesToday,
      cleanupBudget: cleanupLimit,
      mode,
      storagePercent: storageAfter.percent,
      permanentAlertDeletion,
      stoppedReason: stoppedReason || (behind ? 'cleanup cannot keep up yet' : ''),
      behind,
      remainingEligible: afterPreview.totalRows,
    };
    if (totalDeleted > 0 || behind || anyError || budgetReached) pendingNotices.push(summary);

    return {
      ran: true,
      dryRun: false,
      day,
      trigger,
      mode,
      reason: baseReason,
      totalDeleted,
      writesUsed: writesToday,
      startWrites,
      cleanupBudget: cleanupLimit,
      cleanupBudgetPercent: CLEANUP_BUDGET_PERCENT * 100,
      budgetReached,
      stoppedReason,
      behind,
      permanentAlertDeletion,
      exportIds,
      rules: ruleResults,
      remainingEligible: afterPreview.totalRows,
      storageBefore,
      storageAfter,
      generatedAt: new Date(now).toISOString(),
    };
  } catch (error) {
    console.warn('[flowteams] cleanup skipped:', error?.message || error);
    return { ran: false, error: true, reason: 'Cleanup failed and was skipped.', detail: error?.message || String(error) };
  } finally {
    running = false;
  }
}

export function runDailyCleanup(now = Date.now(), { trigger = 'auto' } = {}) {
  const today = dayKey(now);
  if (dailyState.day === today) return { ran: false, skipped: true, reason: 'daily cleanup already checked today' };
  dailyState.day = today;
  return runCleanupNow(now, { trigger });
}

export function resetCleanupState() {
  running = false;
  dailyState = { day: '' };
  pendingNotices = [];
  schemaTables = null;
}

export function takeCleanupNotices() {
  const notices = pendingNotices;
  pendingNotices = [];
  return notices;
}

export function cleanupOverview(now = Date.now()) {
  const settings = getCleanupSettings();
  const storage = storageInfo();
  const budget = snapshotBudget(now);
  const cleanupLimit = cleanupBudgetFor(dailyWriteLimit(), process.env.CLEANUP_WRITE_BUDGET);
  const day = dayKey(now);
  const state = readCleanupState();
  const writesToday = state && state.day === day ? Number(state.writes || 0) : 0;
  const runs = (() => {
    try {
      return db.prepare('SELECT id, ran_at AS ranAt, day, trigger, mode, rule, table_name AS tableName, rows_deleted AS rowsDeleted, reason, writes_used AS writesUsed, status FROM cleanup_runs ORDER BY id DESC LIMIT 30').all();
    } catch { return []; }
  })();
  const exportsList = (() => {
    try {
      return db.prepare('SELECT id, created_at AS createdAt, day, rule, rows, bytes, format FROM cleanup_exports ORDER BY id DESC LIMIT 14').all();
    } catch { return []; }
  })();
  return {
    settings,
    settingsMeta: settingsForClient(settings),
    protectedTables: [...PROTECTED_TABLES],
    cleanableTables: Object.keys(CLEANABLE_TABLE_RULES),
    storage,
    cleanupBudget: {
      limit: cleanupLimit,
      percentOfDailyLimit: CLEANUP_BUDGET_PERCENT * 100,
      usedToday: writesToday,
      remainingToday: Math.max(0, cleanupLimit - writesToday),
      percentUsed: cleanupLimit > 0 ? Math.round((writesToday / cleanupLimit) * 1000) / 10 : 0,
      day,
    },
    dailyWriteLimit: budget.limit,
    rowsWrittenToday: budget.rowsWritten,
    lastState: state ? { day: state.day, writes: Number(state.writes || 0), lastRunAt: state.last_run_at, lastStatus: state.last_status } : null,
    canStoreExports: storage.usedBytes == null || storage.usedBytes < storage.limitBytes * 0.95,
    recentRuns: runs,
    exports: exportsList,
    rules: cleanupRuleList(),
    generatedAt: new Date(now).toISOString(),
  };
}

export function getCleanupExports() {
  const rows = db.prepare('SELECT id, created_at, day, rule, rows, bytes, format, payload FROM cleanup_exports ORDER BY id DESC LIMIT 60').all();
  return {
    generatedAt: new Date().toISOString(),
    retentionDays: getCleanupSettings().exportDays,
    exports: rows.map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      day: row.day,
      rule: row.rule,
      rows: row.rows,
      bytes: row.bytes,
      format: row.format,
      summary: parseJson(row.payload, []),
    })),
  };
}
