// Shared allow-list for Admin > System > Data and logs ("Delete logs").
// The tables and predicates are hardcoded here for both the Node server and the
// Sites Worker. A browser can only choose a period (30, 60 or 90 days) and a
// subset of the log types below; it can never add a table or change a predicate.

export const LOG_CLEANUP_VERSION = '2026-12-23-logs-v1';
export const LOG_PERIODS = Object.freeze([30, 60, 90]);
export const LOG_BATCH_SIZE = 100;
export const LOG_WRITE_RESERVE = 3; // room for the audit row and state rows

// Data that Delete logs must never remove. Only tables named in LOG_TYPES are touched.
export const LOG_PROTECTED_TABLES = Object.freeze([
  'users',
  'sessions',
  'teams',
  'team_members',
  'team_invites',
  'channels',
  'channel_members',
  'channel_prefs',
  'workflows',
  'alerts',
  'runs_attached_alerts', // alerts are never deleted by logs cleanup
  'card_submissions',
  'feedback',
  'app_config',
  'write_budget',
  'cleanup_runs',
  'cleanup_state',
  'cleanup_exports',
  'password_reset_tokens',
]);

// Each type maps to one or more tables with a primary key, a timestamp column and
// an eligibility predicate. Audit rows are only eligible when action is security.*,
// so admin/role/team/channel/workflow audit entries are always kept.
export const LOG_TYPES = Object.freeze([
  Object.freeze({
    key: 'security',
    label: 'Security events and IP records',
    icon: 'ShieldCheck',
    description: 'Old security audit events (security.* only) and expired IP rate-limit records. Admin audit entries are never deleted.',
    tables: Object.freeze([
      Object.freeze({ table: 'audits', pk: 'id', date: 'created_at', where: "action LIKE 'security.%'" }),
      Object.freeze({ table: 'auth_rate', pk: 'key', date: 'window_start', where: '1 = 1' }),
      Object.freeze({ table: 'webhook_rate', pk: 'workflow_id', date: 'window_start', where: '1 = 1' }),
    ]),
  }),
  Object.freeze({
    key: 'notifications',
    label: 'Notification delivery logs',
    icon: 'Bell',
    description: 'Old notification delivery log rows (skipped when the table does not exist).',
    tables: Object.freeze([
      Object.freeze({ table: 'notification_log', pk: 'id', date: 'created_at', where: '1 = 1' }),
    ]),
  }),
  Object.freeze({
    key: 'run_history',
    label: 'Webhook run history',
    icon: 'Webhook',
    description: 'Successful webhook run history. Failed attempts are handled by their own log type.',
    tables: Object.freeze([
      Object.freeze({ table: 'runs', pk: 'id', date: 'created_at', where: "status_code < 400 AND COALESCE(error, '') = ''" }),
    ]),
  }),
  Object.freeze({
    key: 'failed_webhooks',
    label: 'Failed webhook attempts',
    icon: 'AlertTriangle',
    description: 'Webhook runs that failed (HTTP 4xx/5xx or an error message).',
    tables: Object.freeze([
      Object.freeze({ table: 'runs', pk: 'id', date: 'created_at', where: "(status_code >= 400 OR COALESCE(error, '') <> '')" }),
    ]),
  }),
  Object.freeze({
    key: 'system_health',
    label: 'System and health logs',
    icon: 'Activity',
    description: 'Old health check results and hourly system summary rows.',
    tables: Object.freeze([
      Object.freeze({ table: 'health_checks', pk: 'id', date: 'checked_at', where: '1 = 1' }),
      Object.freeze({ table: 'metric_summaries', pk: 'hour_key', date: 'updated_at', where: '1 = 1' }),
    ]),
  }),
]);

export const LOG_TYPE_KEYS = Object.freeze(LOG_TYPES.map((type) => type.key));

export const DEFAULT_LOG_SETTINGS = Object.freeze({
  periodDays: 30,
  types: LOG_TYPE_KEYS,
  weeklyAuto: false,
  killSwitch: false,
});

export function isLogType(key) {
  return typeof key === 'string' && LOG_TYPE_KEYS.includes(key);
}

export function normalizeLogTypes(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const key of value) {
    if (isLogType(key) && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

export function isLogPeriod(value) {
  return LOG_PERIODS.includes(Number(value));
}

export function sanitizeLogSettings(input, base = DEFAULT_LOG_SETTINGS) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {
    periodDays: DEFAULT_LOG_SETTINGS.periodDays,
    types: [...DEFAULT_LOG_SETTINGS.types],
    weeklyAuto: false,
    killSwitch: false,
    ...(base || {}),
  };
  out.types = normalizeLogTypes(out.types.length ? out.types : DEFAULT_LOG_SETTINGS.types);
  if (Object.prototype.hasOwnProperty.call(source, 'periodDays')) {
    const period = Number(source.periodDays);
    if (isLogPeriod(period)) out.periodDays = period;
  }
  if (Object.prototype.hasOwnProperty.call(source, 'types')) {
    // Unknown keys are dropped by the allow-list; an explicit empty list is allowed.
    out.types = normalizeLogTypes(source.types);
  }
  if (Object.prototype.hasOwnProperty.call(source, 'weeklyAuto')) {
    out.weeklyAuto = source.weeklyAuto === true || source.weeklyAuto === 1 || source.weeklyAuto === 'true';
  }
  if (Object.prototype.hasOwnProperty.call(source, 'killSwitch')) {
    out.killSwitch = source.killSwitch === true || source.killSwitch === 1 || source.killSwitch === 'true';
  }
  return out;
}

export function logTypesForClient() {
  return LOG_TYPES.map((type) => ({
    key: type.key,
    label: type.label,
    icon: type.icon,
    description: type.description,
  }));
}
