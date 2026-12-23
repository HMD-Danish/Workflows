import { one, many, run, parseJson } from './db.js';
import { budgetSnapshot } from './budget.js';
import { cleanupOverview } from './cleanup.js';
import { runWebhook } from './ingest.js';
import { findSystemHealthWorkflow } from './newAccount.js';
import {
  ALERT_RULES_VERSION, SEVERITIES, sanitizeAlertRules, evaluateAlertRuleSet, highestSeverity,
} from '../shared/alert-rules.js';

const RULES_KEY = 'alert_rules';
const STATE_KEY = 'alert_rule_state';
const AUTO_EVAL_INTERVAL_MS = 5 * 60 * 1000;
const DESTINATION_TIMEOUT_MS = 5000;
const MAX_DESTINATIONS = 5;
let lastAutoEvalAt = 0;

async function readConfig(env, key) {
  try {
    const row = await one(env, 'SELECT value FROM app_config WHERE key = ?', key);
    return row?.value ? parseJson(row.value, null) : null;
  } catch {
    return null;
  }
}

async function writeConfig(env, key, value) {
  await run(env, `INSERT INTO app_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, JSON.stringify(value));
}

export async function getAlertRules(env) {
  return sanitizeAlertRules((await readConfig(env, RULES_KEY)) || {});
}

export async function saveAlertRules(env, input) {
  const before = await getAlertRules(env);
  const rules = sanitizeAlertRules(input, before);
  await writeConfig(env, RULES_KEY, { version: ALERT_RULES_VERSION, rules, updatedAt: Date.now() });
  return { before, rules };
}

async function getAlertState(env) {
  const raw = await readConfig(env, STATE_KEY);
  const state = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const open = state.open && typeof state.open === 'object' && Array.isArray(state.open.rules) ? state.open : null;
  return {
    open,
    lastFired: state.lastFired && typeof state.lastFired === 'object' ? state.lastFired : {},
    lastRecovery: state.lastRecovery && typeof state.lastRecovery === 'object' ? state.lastRecovery : null,
    lastDelivery: state.lastDelivery && typeof state.lastDelivery === 'object' ? state.lastDelivery : null,
  };
}

async function saveAlertState(env, state) {
  await writeConfig(env, STATE_KEY, state);
}

// External destinations come from the ALERT_WEBHOOK_URLS environment value:
// a comma-separated list of HTTPS URLs. URLs are never returned to the client or logged.
export function alertDestinations(env = {}) {
  const raw = String(env?.ALERT_WEBHOOK_URLS || '');
  const seen = new Set();
  const list = [];
  for (const part of raw.split(',')) {
    const value = part.trim();
    if (!value || value.length > 500 || seen.has(value)) continue;
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:') continue;
    } catch {
      continue;
    }
    seen.add(value);
    list.push(value);
    if (list.length >= MAX_DESTINATIONS) break;
  }
  return list;
}

async function measureWebhookRuns(env, now) {
  const rows = await many(env, 'SELECT duration_ms, status_code FROM runs WHERE created_at >= ?', now - 86400000).catch(() => []);
  const durations = rows.map((row) => Number(row.duration_ms) || 0).sort((a, b) => a - b);
  const failed = rows.filter((row) => Number(row.status_code) >= 400).length;
  const p95 = durations.length
    ? durations[Math.min(durations.length - 1, Math.floor(0.95 * durations.length))]
    : null;
  return {
    webhookErrorRate: rows.length ? Math.round((failed / rows.length) * 1000) / 10 : 0,
    webhookP95Ms: p95,
    runs24h: rows.length,
    failedRuns24h: failed,
  };
}

async function metricsFor(env, now, override) {
  const source = override && typeof override === 'object' ? override : {};
  let runsInfo;
  if (Array.isArray(source.runs24)) {
    const durations = source.runs24.map((row) => Number(row.duration_ms) || 0).sort((a, b) => a - b);
    const failed = source.runs24.filter((row) => Number(row.status_code) >= 400).length;
    runsInfo = {
      webhookErrorRate: source.runs24.length ? Math.round((failed / source.runs24.length) * 1000) / 10 : 0,
      webhookP95Ms: durations.length ? durations[Math.min(durations.length - 1, Math.floor(0.95 * durations.length))] : null,
      runs24h: source.runs24.length,
      failedRuns24h: failed,
    };
  } else {
    runsInfo = await measureWebhookRuns(env, now);
  }
  const budget = source.dbWritesPercent != null ? null : await budgetSnapshot(env, now);
  const cleanup = source.storagePercent != null ? null : await cleanupOverview(env, now);
  const storage = cleanup?.storage || null;
  return {
    ...runsInfo,
    dbWritesPercent: source.dbWritesPercent != null ? Number(source.dbWritesPercent) : budget.percent,
    storagePercent: source.storagePercent != null ? Number(source.storagePercent) : (storage?.percent ?? null),
    storageReason: storage && !storage.available ? 'Storage size is not reported by this runtime.' : '',
  };
}

export async function getAlertRulesView(env, now = Date.now(), override = null) {
  const rules = await getAlertRules(env);
  const state = await getAlertState(env);
  const evaluated = evaluateAlertRuleSet(rules, await metricsFor(env, now, override), now);
  return {
    rules: evaluated.map((rule) => {
      const fired = Number(state.lastFired?.[rule.key]) || 0;
      return {
        ...rule,
        lastFiredAt: fired || null,
        cooldownUntil: fired ? fired + rule.cooldownMinutes * 60000 : null,
      };
    }),
    severities: [...SEVERITIES],
    incident: state.open,
    lastRecovery: state.lastRecovery,
    lastDelivery: state.lastDelivery,
    destinations: {
      configured: alertDestinations(env).length,
      max: MAX_DESTINATIONS,
      note: 'Set ALERT_WEBHOOK_URLS to a comma-separated list of HTTPS URLs to send grouped incidents to external destinations.',
    },
    note: 'Saved in Admin > System. Grouped incidents and RECOVERY post to #system-health and to ALERT_WEBHOOK_URLS. Evaluation runs on demand and at most every 5 minutes after non-GET API requests; it writes only when an incident opens, updates or recovers.',
    evaluatedAt: new Date(now).toISOString(),
  };
}

async function postToDestination(url, payload) {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(DESTINATION_TIMEOUT_MS) : undefined,
    });
    return Boolean(response?.ok);
  } catch {
    return false;
  }
}

async function deliverAlert(env, payload) {
  let systemHealth;
  try {
    const workflow = await findSystemHealthWorkflow(env);
    if (!workflow) {
      systemHealth = { posted: false, skipped: true, reason: 'system-health workflow not active' };
    } else {
      const result = await runWebhook(env, workflow, { raw: JSON.stringify(payload), source: 'system_health' });
      systemHealth = result?.ok
        ? { posted: true, alertId: result.alert?.id || null }
        : { posted: false, skipped: false, reason: result?.error || 'delivery failed' };
    }
  } catch {
    systemHealth = { posted: false, skipped: false, reason: 'delivery failed' };
  }
  const destinations = alertDestinations(env);
  let delivered = 0;
  let failed = 0;
  for (const url of destinations) {
    if (await postToDestination(url, payload)) delivered += 1;
    else failed += 1;
  }
  return { systemHealth, destinationsConfigured: destinations.length, delivered, failed };
}

function describeRule(rule) {
  const value = rule.value == null ? 'not available' : `${rule.value}${rule.unit === '%' ? '%' : ` ${rule.unit}`}`;
  const threshold = rule.unit === '%' ? `${rule.threshold}%` : `${rule.threshold} ${rule.unit}`;
  return `${rule.label}: ${value} (threshold ${rule.direction === 'below' ? 'at or below' : 'at or above'} ${threshold}, severity ${rule.severity})`;
}

// Evaluate saved rules against real measurements. Only writes app_config and posts
// an alert when an incident opens, gains new rules after cooldown, or recovers.
export async function evaluateAlertRules(env, { trigger = 'manual', now = Date.now() } = {}) {
  const rules = await getAlertRules(env);
  const state = await getAlertState(env);
  const metrics = await metricsFor(env, now, null);
  const evaluated = evaluateAlertRuleSet(rules, metrics, now);
  const breached = evaluated.filter((rule) => rule.enabled && rule.status === 'breached');
  const open = state.open;
  const lastFired = { ...state.lastFired };
  let action = 'none';
  let post = null;
  let updates = null;

  if (breached.length) {
    if (!open) {
      const fresh = breached.filter((rule) => now - (Number(lastFired[rule.key]) || 0) >= rule.cooldownMinutes * 60000);
      if (fresh.length) {
        const incidentNumber = `SYS-INCIDENT-${now.toString(36).toUpperCase()}`;
        const nextOpen = { incidentNumber, openedAt: now, rules: fresh.map((rule) => rule.key) };
        fresh.forEach((rule) => { lastFired[rule.key] = now; });
        post = {
          kind: 'triggered',
          incidentNumber,
          incident_status: 'Triggered',
          title: `Grouped system alert: ${fresh.length} rule(s) breached`,
          severity: highestSeverity(fresh.map((rule) => rule.severity)),
          rules: fresh,
          message: `Grouped incident ${incidentNumber} opened. ${fresh.map(describeRule).join('; ')}.`,
          open: nextOpen,
        };
        updates = { open: nextOpen };
        action = 'triggered';
      }
    } else {
      const joiners = breached.filter((rule) => !open.rules.includes(rule.key)
        && now - (Number(lastFired[rule.key]) || 0) >= rule.cooldownMinutes * 60000);
      if (joiners.length) {
        const nextOpen = { ...open, rules: [...open.rules, ...joiners.map((rule) => rule.key)] };
        joiners.forEach((rule) => { lastFired[rule.key] = now; });
        const incidentNumber = `${open.incidentNumber}-UPD-${now.toString(36).toUpperCase()}`;
        post = {
          kind: 'updated',
          incidentNumber,
          parentIncident: open.incidentNumber,
          incident_status: 'Triggered',
          title: `Grouped system alert updated: ${joiners.length} new rule(s) breached`,
          severity: highestSeverity(joiners.map((rule) => rule.severity)),
          rules: joiners,
          message: `Grouped incident ${open.incidentNumber} has new breached rules. ${joiners.map(describeRule).join('; ')}.`,
          open: nextOpen,
        };
        updates = { open: nextOpen };
        action = 'updated';
      }
    }
  } else if (open) {
    const recoveredRules = evaluated.filter((rule) => open.rules.includes(rule.key));
    const durationMinutes = Math.max(0, Math.round((now - Number(open.openedAt || now)) / 60000));
    const incidentNumber = `${open.incidentNumber}-RECOVERY`;
    post = {
      kind: 'recovery',
      incidentNumber,
      parentIncident: open.incidentNumber,
      incident_status: 'Resolved',
      title: 'Recovery: grouped system alert cleared',
      severity: 'Info',
      rules: recoveredRules,
      recoveredRules: recoveredRules.map((rule) => rule.key),
      durationMinutes,
      message: `Grouped incident ${open.incidentNumber} recovered after ${durationMinutes} minute(s). Every breached rule is back within its threshold.`,
      open: null,
    };
    updates = {
      open: null,
      lastRecovery: { incidentNumber, parentIncident: open.incidentNumber, at: now, rules: [...open.rules] },
    };
    action = 'recovery';
  }

  let delivery = null;
  if (action !== 'none') {
    const payload = {
      source: 'FlowTeams system health',
      incident_number: post.incidentNumber,
      incident_status: post.incident_status,
      title: post.title,
      severity: post.severity,
      message: post.message,
      data: {
        trigger,
        grouped: post.kind !== 'recovery',
        parent_incident: post.parentIncident || null,
        open_incident: post.open ? post.open.incidentNumber : null,
        recovered_rules: post.recoveredRules || [],
        duration_minutes: post.durationMinutes ?? null,
        rules: post.rules.map((rule) => ({
          key: rule.key,
          label: rule.label,
          value: rule.value,
          threshold: rule.threshold,
          unit: rule.unit,
          status: rule.status,
          severity: rule.severity,
        })),
      },
      evaluated_at: new Date(now).toISOString(),
    };
    delivery = await deliverAlert(env, payload);
    await saveAlertState(env, {
      ...state,
      ...updates,
      lastFired,
      lastDelivery: {
        at: now,
        action,
        incidentNumber: post.incidentNumber,
        severity: post.severity,
        ...delivery,
      },
    });
  }

  return {
    action,
    incidentNumber: post?.incidentNumber || null,
    evaluatedAt: new Date(now).toISOString(),
    breachedRules: breached.map((rule) => rule.key),
    rules: evaluated.map((rule) => ({ key: rule.key, value: rule.value, threshold: rule.threshold, status: rule.status, severity: rule.severity })),
    delivery,
    view: await getAlertRulesView(env, now, null),
  };
}

// Called after non-GET API responses at most once every 5 minutes. Never throws.
export async function maybeEvaluateAlertRules(env, options = {}) {
  const now = options.now || Date.now();
  if (now - lastAutoEvalAt < AUTO_EVAL_INTERVAL_MS) return { skipped: true, reason: 'cooldown window' };
  lastAutoEvalAt = now;
  try {
    return await evaluateAlertRules(env, { trigger: options.trigger || 'auto', now });
  } catch {
    return { action: 'none', error: true };
  }
}
