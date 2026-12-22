// Shared alert-rule policy for the Node server and the Sites Worker.
// Rules are saved in app_config (key "alert_rules"). Thresholds, cooldowns and
// severities can be changed by admins. Evaluation uses real measurements only.

export const ALERT_RULES_VERSION = '2026-12-22-alert-rules-v1';

export const SEVERITIES = Object.freeze(['Info', 'Warning', 'High', 'Critical']);

// direction: 'above' means the rule breaches when value >= threshold;
// 'below' means it breaches when value <= threshold.
export const ALERT_RULE_DEFS = Object.freeze({
  webhook_error_rate: Object.freeze({
    label: 'Webhook error rate',
    description: 'Share of webhook runs with a 4xx or 5xx result in the last 24 hours.',
    unit: '%',
    direction: 'above',
    defaultThreshold: 5,
    min: 0.1,
    max: 100,
    step: 0.1,
    defaultCooldownMinutes: 60,
    defaultSeverity: 'Warning',
  }),
  webhook_p95_ms: Object.freeze({
    label: 'Webhook delivery p95',
    description: '95th-percentile webhook delivery time in the last 24 hours, from the runs table.',
    unit: 'ms',
    direction: 'above',
    defaultThreshold: 2000,
    min: 50,
    max: 60000,
    step: 50,
    defaultCooldownMinutes: 60,
    defaultSeverity: 'Warning',
  }),
  db_writes_percent: Object.freeze({
    label: 'Daily database writes',
    description: 'Rows written today as a share of the daily write limit.',
    unit: '%',
    direction: 'above',
    defaultThreshold: 80,
    min: 10,
    max: 100,
    step: 1,
    defaultCooldownMinutes: 60,
    defaultSeverity: 'High',
  }),
  storage_percent: Object.freeze({
    label: 'Database storage',
    description: 'Database size as a share of the storage limit.',
    unit: '%',
    direction: 'above',
    defaultThreshold: 80,
    min: 10,
    max: 100,
    step: 1,
    defaultCooldownMinutes: 60,
    defaultSeverity: 'High',
  }),
  tls_expiry_days: Object.freeze({
    label: 'TLS certificate expiry',
    description: 'Days left before the TLS certificate expires (breaches at or below the threshold).',
    unit: 'days',
    direction: 'below',
    defaultThreshold: 14,
    min: 1,
    max: 90,
    step: 1,
    defaultCooldownMinutes: 720,
    defaultSeverity: 'Warning',
    unavailableReason: 'TLS certificate expiry is managed by the host and not exposed on this plan.',
  }),
});

export const ALERT_RULE_KEYS = Object.freeze(Object.keys(ALERT_RULE_DEFS));

export const DEFAULT_ALERT_RULES = Object.freeze(Object.fromEntries(
  Object.entries(ALERT_RULE_DEFS).map(([key, def]) => [key, Object.freeze({
    enabled: true,
    threshold: def.defaultThreshold,
    cooldownMinutes: def.defaultCooldownMinutes,
    severity: def.defaultSeverity,
  })]),
));

export const MIN_COOLDOWN_MINUTES = 5;
export const MAX_COOLDOWN_MINUTES = 1440;

function round(value, step) {
  const decimals = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function boolValue(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string') return !['false', '0', 'off', 'no'].includes(value.toLowerCase());
  return Boolean(value);
}

// Accepts { rules: { key: {...} } } or a flat { key: {...} } object. Unknown keys are ignored.
export function sanitizeAlertRules(input, base = DEFAULT_ALERT_RULES) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const rulesInput = source.rules && typeof source.rules === 'object' && !Array.isArray(source.rules) ? source.rules : source;
  const out = {};
  for (const key of ALERT_RULE_KEYS) {
    const def = ALERT_RULE_DEFS[key];
    const fallback = (base && base[key]) || DEFAULT_ALERT_RULES[key];
    const raw = rulesInput[key] && typeof rulesInput[key] === 'object' ? rulesInput[key] : {};
    const thresholdRaw = Number(raw.threshold);
    const threshold = Number.isFinite(thresholdRaw)
      ? Math.min(def.max, Math.max(def.min, round(thresholdRaw, def.step)))
      : fallback.threshold;
    const cooldownRaw = Number(raw.cooldownMinutes);
    const cooldownMinutes = Number.isFinite(cooldownRaw)
      ? Math.min(MAX_COOLDOWN_MINUTES, Math.max(MIN_COOLDOWN_MINUTES, Math.round(cooldownRaw)))
      : fallback.cooldownMinutes;
    const severity = SEVERITIES.includes(raw.severity) ? raw.severity : fallback.severity;
    out[key] = {
      enabled: boolValue(raw.enabled, fallback.enabled),
      threshold,
      cooldownMinutes,
      severity,
    };
  }
  return out;
}

function statusOf(def, value, threshold) {
  if (value == null || !Number.isFinite(Number(value))) return 'unavailable';
  const number = Number(value);
  if (def.direction === 'below') return number <= threshold ? 'breached' : 'ok';
  return number >= threshold ? 'breached' : 'ok';
}

// Build the evaluated rule list from saved rules and real metrics.
// metrics: { webhookErrorRate, webhookP95Ms, dbWritesPercent, storagePercent,
//            runs24h, failedRuns24h, storageReason }
export function evaluateAlertRuleSet(rulesInput, metrics = {}, now = Date.now()) {
  const rules = sanitizeAlertRules(rulesInput);
  const evaluatedAt = new Date(now).toISOString();
  return ALERT_RULE_KEYS.map((key) => {
    const def = ALERT_RULE_DEFS[key];
    const rule = rules[key];
    let value = null;
    let reason = '';
    if (key === 'webhook_error_rate') {
      const runs = Number(metrics.runs24h);
      value = Number.isFinite(runs) && runs > 0
        ? Math.round((Number(metrics.failedRuns24h || 0) / runs) * 1000) / 10
        : 0;
      if (metrics.runs24h == null) reason = 'Run counts are not available.';
    } else if (key === 'webhook_p95_ms') {
      value = Number.isFinite(Number(metrics.webhookP95Ms)) ? Number(metrics.webhookP95Ms) : null;
      if (value == null) reason = 'No webhook runs in the last 24 hours.';
    } else if (key === 'db_writes_percent') {
      value = Number.isFinite(Number(metrics.dbWritesPercent)) ? Number(metrics.dbWritesPercent) : null;
      if (value == null) reason = 'Daily write usage is not available.';
    } else if (key === 'storage_percent') {
      value = Number.isFinite(Number(metrics.storagePercent)) ? Number(metrics.storagePercent) : null;
      if (value == null) reason = metrics.storageReason || 'Storage size is not reported by this runtime.';
    } else if (key === 'tls_expiry_days') {
      value = Number.isFinite(Number(metrics.tlsDaysLeft)) ? Number(metrics.tlsDaysLeft) : null;
      if (value == null) reason = def.unavailableReason || 'Not available on this plan.';
    }
    const status = key === 'webhook_error_rate' && metrics.runs24h == null
      ? 'unavailable'
      : statusOf(def, value, rule.threshold);
    return {
      key,
      label: def.label,
      description: def.description,
      unit: def.unit,
      direction: def.direction,
      min: def.min,
      max: def.max,
      step: def.step,
      enabled: rule.enabled,
      threshold: rule.threshold,
      cooldownMinutes: rule.cooldownMinutes,
      severity: rule.severity,
      value,
      status,
      breached: rule.enabled && status === 'breached',
      reason: status === 'unavailable' ? reason : '',
      evaluatedAt,
    };
  });
}

export function highestSeverity(list) {
  let best = 'Info';
  for (const item of list || []) {
    const rank = SEVERITIES.indexOf(item);
    if (rank > SEVERITIES.indexOf(best)) best = item;
  }
  return best;
}
