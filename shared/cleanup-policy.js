// Shared cleanup policy for the Node server and the Sites Worker.
// This file is intentionally hardcoded: the protected allow-list and the
// cleanable tables cannot be changed from the browser. Settings only change
// retention periods (never to zero), the kill switch and the 24-hour alert
// exception.

export const CLEANUP_VERSION = '2026-12-21-cleanup-v1';

// Tables that cleanup must never delete from. New tables are protected by
// default because only tables in CLEANABLE_TABLE_RULES below are ever touched.
export const PROTECTED_TABLES = Object.freeze([
  'users',
  'teams',
  'team_members',
  'team_invites',
  'channels',
  'channel_members',
  'channel_prefs',
  'workflows',
  'feedback',
  'app_config',
  'write_budget',
  'cleanup_runs',
  'cleanup_state',
]);

// New-account records are alerts in a #new-accounts channel or from a workflow
// named new-account. They are protected by predicate in every alert rule.
export const NEW_ACCOUNTS_CHANNEL = 'new-accounts';
export const NEW_ACCOUNT_WORKFLOW = 'new-account';

// Audit rows are protected except old security.* events. Admin actions, role
// changes, sign-ins, team/channel/workflow audit entries are never deleted.
export const PROTECTED_AUDIT_PREFIXES = Object.freeze([
  'admin.',
  'member.role_changed',
  'member.removed',
  'channel.deleted',
  'workflow.deleted',
  'team.',
  'workflow.',
  'channel.',
  'invite.',
]);

export const CLEANABLE_TABLE_RULES = Object.freeze({
  alerts: Object.freeze(['old_alerts', 'test_data', 'orphan_rows']),
  runs: Object.freeze(['old_runs', 'failed_webhook_attempts', 'test_data', 'orphan_rows']),
  card_submissions: Object.freeze(['old_card_submissions', 'orphan_rows']),
  audits: Object.freeze(['security_events']),
  auth_rate: Object.freeze(['ip_counters']),
  webhook_rate: Object.freeze(['ip_counters', 'orphan_rows']),
  feedback_rate: Object.freeze(['rate_limit_rows']),
  alert_counters: Object.freeze(['alert_counters', 'orphan_rows']),
  sessions: Object.freeze(['expired_sessions']),
  notification_log: Object.freeze(['notification_delivery_logs']),
  password_reset_tokens: Object.freeze(['expired_password_reset_tokens']),
  cleanup_exports: Object.freeze(['old_cleanup_exports']),
});

export function isCleanableTable(table) {
  return Object.prototype.hasOwnProperty.call(CLEANABLE_TABLE_RULES, table);
}

export function isProtectedTable(table) {
  return PROTECTED_TABLES.includes(table);
}

export const KEEP_NEWEST_ALERTS_PER_CHANNEL = 200;
export const CLEANUP_BATCH_SIZE = 200;
export const CLEANUP_BUDGET_PERCENT = 0.05;
export const PRESSURE_AT_PERCENT = 80;
export const TARGET_BELOW_PERCENT = 70;
export const RECENT_ALERT_HOURS = 24;
export const DEFAULT_STORAGE_LIMIT_BYTES = 100 * 1024 * 1024;
export const EXPORT_MAX_BYTES = 64 * 1024;

// Only these keys are accepted from Admin > System. Every integer/period has a
// minimum of at least 1 (or 0.25 day for alerts), so none can be set to zero.
export const SETTING_DEFS = Object.freeze({
  alertDays: Object.freeze({ label: 'Old alerts', unit: 'days', default: 30, min: 0.25, max: 3650, step: 0.25, kind: 'float' }),
  runHistoryDays: Object.freeze({ label: 'Run history and card submissions', unit: 'days', default: 30, min: 1, max: 3650, kind: 'int' }),
  failedAttemptDays: Object.freeze({ label: 'Failed webhook attempts', unit: 'days', default: 14, min: 1, max: 365, kind: 'int' }),
  securityDays: Object.freeze({ label: 'Security events and IP counters', unit: 'days', default: 30, min: 1, max: 3650, kind: 'int' }),
  notificationDays: Object.freeze({ label: 'Notification delivery logs', unit: 'days', default: 7, min: 1, max: 365, kind: 'int' }),
  rateLimitDays: Object.freeze({ label: 'Rate-limit and grouping rows', unit: 'days', default: 1, min: 1, max: 365, kind: 'int' }),
  testDataDays: Object.freeze({ label: 'Test and demo alerts', unit: 'days', default: 7, min: 1, max: 365, kind: 'int' }),
  orphanDays: Object.freeze({ label: 'Orphan rows', unit: 'days', default: 7, min: 1, max: 365, kind: 'int' }),
  exportDays: Object.freeze({ label: 'Deleted-alert exports', unit: 'days', default: 7, min: 1, max: 90, kind: 'int' }),
});

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  allowRecentAlerts: false,
  ...Object.fromEntries(Object.entries(SETTING_DEFS).map(([key, def]) => [key, def.default])),
});

export function sanitizeCleanupSettings(input, base = DEFAULT_SETTINGS) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = { ...DEFAULT_SETTINGS, ...(base || {}) };
  // Unknown keys (including any attempt to change the allow-list) are ignored.
  if (Object.prototype.hasOwnProperty.call(source, 'enabled')) out.enabled = source.enabled !== false && source.enabled !== 0 && source.enabled !== 'false';
  if (Object.prototype.hasOwnProperty.call(source, 'allowRecentAlerts')) out.allowRecentAlerts = source.allowRecentAlerts === true || source.allowRecentAlerts === 1 || source.allowRecentAlerts === 'true';
  for (const [key, def] of Object.entries(SETTING_DEFS)) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    const raw = Number(source[key]);
    if (!Number.isFinite(raw)) continue;
    let value = Math.min(def.max, Math.max(def.min, raw));
    value = def.kind === 'int' ? Math.round(value) : Math.round(value * 100) / 100;
    // Never allow a zero or negative period, even from a malformed request.
    if (value < def.min) value = def.min;
    out[key] = value;
  }
  return out;
}

export function cleanupRuleList() {
  return [
    {
      key: 'old_alerts',
      label: 'Old alerts',
      table: 'alerts',
      setting: 'alertDays',
      description: 'Alerts older than the alert retention period, keeping the newest 200 per channel and never touching new-account alerts. Alerts newer than 24 hours stay unless an admin allows recent-alert deletion.',
      exports: true,
    },
    {
      key: 'old_runs',
      label: 'Old run history',
      table: 'runs',
      setting: 'runHistoryDays',
      description: 'Run rows older than the run-history period, except runs attached to kept alerts.',
    },
    {
      key: 'failed_webhook_attempts',
      label: 'Failed webhook attempts',
      table: 'runs',
      setting: 'failedAttemptDays',
      description: 'Runs with a 4xx/5xx status or an error, older than the failed-attempt period.',
    },
    {
      key: 'old_card_submissions',
      label: 'Old card submissions',
      table: 'card_submissions',
      setting: 'runHistoryDays',
      description: 'Adaptive Card form submissions older than the run-history period.',
    },
    {
      key: 'security_events',
      label: 'Old security events',
      table: 'audits',
      setting: 'securityDays',
      description: 'Only audits with action security.* older than the security period. Admin, role, sign-in and team audit rows are always kept.',
    },
    {
      key: 'ip_counters',
      label: 'Old IP counters',
      table: 'auth_rate,webhook_rate',
      setting: 'securityDays',
      description: 'Expired auth and webhook rate counter rows older than the security period.',
    },
    {
      key: 'rate_limit_rows',
      label: 'Old rate-limit rows',
      table: 'feedback_rate',
      setting: 'rateLimitDays',
      description: 'Stale feedback rate-limit rows older than the rate-limit period.',
    },
    {
      key: 'alert_counters',
      label: 'Old alert grouping counters',
      table: 'alert_counters',
      setting: 'rateLimitDays',
      description: 'Old hourly/minute alert grouping counter rows.',
    },
    {
      key: 'notification_delivery_logs',
      label: 'Old notification delivery logs',
      table: 'notification_log',
      setting: 'notificationDays',
      description: 'Optional notification_log rows older than the notification period (skipped when this table does not exist).',
    },
    {
      key: 'expired_password_reset_tokens',
      label: 'Expired password-reset tokens',
      table: 'password_reset_tokens',
      setting: null,
      description: 'Expired password_reset_tokens rows, deleted as soon as expires_at is in the past (skipped when this table does not exist).',
    },
    {
      key: 'expired_sessions',
      label: 'Expired sessions',
      table: 'sessions',
      setting: null,
      description: 'Sessions whose expires_at is in the past. Active sessions are never touched.',
    },
    {
      key: 'test_data',
      label: 'Old test and demo alerts',
      table: 'alerts,runs',
      setting: 'testDataDays',
      description: 'Test-marked alerts and runs (TEST- incident numbers, flood-test markers) older than the test-data period; newest 200 alerts per channel stay and new-account records are protected.',
      exports: true,
    },
    {
      key: 'orphan_rows',
      label: 'Orphan rows',
      table: 'alerts,runs,card_submissions,alert_counters,webhook_rate',
      setting: 'orphanDays',
      description: 'Cleanable rows whose parent channel, workflow or alert no longer exists, older than the orphan period.',
    },
    {
      key: 'old_cleanup_exports',
      label: 'Old deleted-alert exports',
      table: 'cleanup_exports',
      setting: 'exportDays',
      description: 'Compact deleted-alert export payloads older than the export period.',
    },
  ];
}

export const CLEANUP_RULES = Object.freeze(cleanupRuleList());

export function ruleByKey(key) {
  return CLEANUP_RULES.find((rule) => rule.key === key) || null;
}

export function cleanupBudgetFor(limit, override) {
  const forced = Number(override);
  if (Number.isFinite(forced) && forced > 0) return Math.floor(forced);
  return Math.max(1, Math.floor(Number(limit) * CLEANUP_BUDGET_PERCENT));
}

export function dayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

export function settingsForClient(settings) {
  return {
    values: { ...settings },
    defs: Object.fromEntries(Object.entries(SETTING_DEFS).map(([key, def]) => [key, { ...def }])),
    protectedTables: [...PROTECTED_TABLES],
    cleanableTables: Object.keys(CLEANABLE_TABLE_RULES),
    keepNewestAlertsPerChannel: KEEP_NEWEST_ALERTS_PER_CHANNEL,
    batchSize: CLEANUP_BATCH_SIZE,
    cleanupBudgetPercent: Math.round(CLEANUP_BUDGET_PERCENT * 100),
    pressureAtPercent: PRESSURE_AT_PERCENT,
    targetBelowPercent: TARGET_BELOW_PERCENT,
    recentAlertHours: RECENT_ALERT_HOURS,
    rules: CLEANUP_RULES.map((rule) => ({ ...rule })),
  };
}
