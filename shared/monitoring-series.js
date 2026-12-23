// Shared helpers that turn hourly metric_summaries rows into aligned 24-hour and
// 7-day series for the dashboard sparklines. Missing hours/days stay null; the
// dashboard never invents values for time ranges without rows.

export const SERIES_HOURS = 24;
export const SERIES_DAYS = 7;
export const SUMMARY_RETENTION_DAYS = 30;
export const HEALTH_CHECK_RETENTION_DAYS = 7;

export function hourKeyFor(ts) {
  return new Date(ts).toISOString().slice(0, 13);
}

export function dayKeyFor(ts) {
  return new Date(ts).toISOString().slice(0, 10);
}

function errorRateOf(runs, failed) {
  if (runs == null || failed == null || runs <= 0) return null;
  return Math.round((failed / runs) * 1000) / 10;
}

function emptyBucket(key, at) {
  return {
    key,
    at,
    present: false,
    requests: null,
    errors: null,
    webhookRuns: null,
    webhookFailed: null,
    webhookErrorRate: null,
    webhookP95Ms: null,
    alerts: null,
    rowsWritten: null,
    dbLatencyMs: null,
    checksTotal: null,
    checksOk: null,
    storageBytes: null,
  };
}

function fromRow(key, at, row) {
  if (!row) return emptyBucket(key, at);
  return {
    key,
    at,
    present: true,
    requests: row.requests ?? null,
    errors: row.errors ?? null,
    webhookRuns: row.webhook_runs ?? null,
    webhookFailed: row.webhook_failed ?? null,
    webhookErrorRate: errorRateOf(row.webhook_runs, row.webhook_failed),
    webhookP95Ms: row.webhook_p95_ms ?? null,
    alerts: row.alerts ?? null,
    rowsWritten: row.rows_written ?? null,
    dbLatencyMs: row.db_latency_ms ?? null,
    checksTotal: row.checks_total ?? null,
    checksOk: row.checks_ok ?? null,
    storageBytes: row.storage_bytes ?? null,
  };
}

function maxOf(values) {
  const list = values.filter((value) => value != null && Number.isFinite(Number(value)));
  return list.length ? Math.max(...list.map(Number)) : null;
}

function sumOf(values) {
  const list = values.filter((value) => value != null && Number.isFinite(Number(value)));
  return list.length ? list.reduce((total, value) => total + Number(value), 0) : null;
}

export function buildMonitoringSeries(rows = [], now = Date.now()) {
  const byHour = new Map();
  for (const row of rows) {
    if (row && row.hour_key) byHour.set(row.hour_key, row);
  }

  const hourly24 = [];
  const endHour = Math.floor(now / 3600000) * 3600000;
  for (let i = SERIES_HOURS - 1; i >= 0; i -= 1) {
    const at = endHour - i * 3600000;
    const key = hourKeyFor(at);
    hourly24.push(fromRow(key, at, byHour.get(key)));
  }

  const days = new Map();
  for (const row of rows) {
    if (!row || !row.hour_key) continue;
    const day = row.hour_key.slice(0, 10);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(row);
  }
  const startDay = new Date(now);
  startDay.setUTCHours(0, 0, 0, 0);
  const daily7 = [];
  for (let i = SERIES_DAYS - 1; i >= 0; i -= 1) {
    const at = startDay.getTime() - i * 86400000;
    const key = dayKeyFor(at);
    const dayRows = (days.get(key) || []).slice().sort((a, b) => String(a.hour_key).localeCompare(String(b.hour_key)));
    if (!dayRows.length) {
      daily7.push(emptyBucket(key, at));
      continue;
    }
    const last = dayRows[dayRows.length - 1];
    const webhookRuns = sumOf(dayRows.map((row) => row.webhook_runs));
    const webhookFailed = sumOf(dayRows.map((row) => row.webhook_failed));
    daily7.push({
      key,
      at,
      present: true,
      requests: sumOf(dayRows.map((row) => row.requests)),
      errors: sumOf(dayRows.map((row) => row.errors)),
      webhookRuns,
      webhookFailed,
      webhookErrorRate: errorRateOf(webhookRuns, webhookFailed),
      webhookP95Ms: maxOf(dayRows.map((row) => row.webhook_p95_ms)),
      alerts: sumOf(dayRows.map((row) => row.alerts)),
      // rows_written is a daily cumulative counter, so the last hourly value is the day total.
      rowsWritten: last.rows_written ?? maxOf(dayRows.map((row) => row.rows_written)),
      dbLatencyMs: maxOf(dayRows.map((row) => row.db_latency_ms)),
      checksTotal: sumOf(dayRows.map((row) => row.checks_total)),
      checksOk: sumOf(dayRows.map((row) => row.checks_ok)),
      storageBytes: last.storage_bytes ?? maxOf(dayRows.map((row) => row.storage_bytes)),
    });
  }

  return {
    hourly24,
    daily7,
    summaryRows: rows.length,
    retentionDays: SUMMARY_RETENTION_DAYS,
    generatedAt: new Date(now).toISOString(),
    note: 'Hourly rows are written at most once per hour when there is activity. Missing hours show no data. rows_written is the daily cumulative total. p95 is the highest hourly p95 in the bucket.',
  };
}

// Days until storage reaches the limit, from real storage_bytes samples in summary rows.
export function projectStorageGrowth(rows = [], limitBytes = null, now = Date.now()) {
  const samples = rows
    .filter((row) => row && row.storage_bytes != null && Number(row.storage_bytes) > 0)
    .sort((a, b) => String(a.hour_key).localeCompare(String(b.hour_key)));
  if (!Number.isFinite(Number(limitBytes)) || Number(limitBytes) <= 0) {
    return { available: false, reason: 'Storage limit is not reported by this runtime.' };
  }
  if (samples.length < 2) {
    return { available: false, reason: 'Not enough history yet. At least two hourly storage samples are needed.' };
  }
  const first = samples[0];
  const last = samples[samples.length - 1];
  const firstAt = Date.parse(`${first.hour_key}:00:00Z`);
  const lastAt = Date.parse(`${last.hour_key}:00:00Z`);
  const days = (lastAt - firstAt) / 86400000;
  if (!Number.isFinite(days) || days < 0.04) {
    return { available: false, reason: 'Storage samples cover less than one hour.' };
  }
  const fromBytes = Number(first.storage_bytes);
  const toBytes = Number(last.storage_bytes);
  const growthPerDay = (toBytes - fromBytes) / days;
  if (!(growthPerDay > 0)) {
    return {
      available: true,
      daysLeft: null,
      growthPerDayBytes: Math.round(growthPerDay),
      fromBytes,
      toBytes,
      sampleDays: Math.round(days * 10) / 10,
      reason: 'Storage is not growing over the recorded window.',
    };
  }
  const daysLeft = Math.max(0, (Number(limitBytes) - toBytes) / growthPerDay);
  return {
    available: true,
    daysLeft: Math.round(daysLeft * 10) / 10,
    growthPerDayBytes: Math.round(growthPerDay),
    fromBytes,
    toBytes,
    sampleDays: Math.round(days * 10) / 10,
    reason: '',
  };
}
