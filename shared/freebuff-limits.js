// Freebuff Sites hosting allowances (docs.freebuff.page/limits-and-invocations).
// Usage is pooled across all sites and environments. Daily counters reset at
// 00:00 UTC; monthly counters reset on the first at 00:00 UTC. Storage does not
// reset on its own. Env overrides let the meter match an account's plan page.

const MB = 1024 * 1024;

function envNumber(env, key, fallback) {
  const value = Number(env?.[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function freebuffLimits(env = {}, writeLimit) {
  return {
    invocationDaily: envNumber(env, 'INVOCATION_DAILY_LIMIT', 10000),
    invocationMonthly: envNumber(env, 'INVOCATION_MONTHLY_LIMIT', 100000),
    writeDaily: writeLimit || envNumber(env, 'WRITE_DAILY_LIMIT', 10000),
    writeMonthly: envNumber(env, 'WRITE_MONTHLY_LIMIT', 100000),
    cpuDailySeconds: envNumber(env, 'CPU_DAILY_LIMIT', 500),
    cpuMonthlySeconds: envNumber(env, 'CPU_MONTHLY_LIMIT', 5000),
    readMonthly: envNumber(env, 'READ_MONTHLY_LIMIT', 50000000),
    storageBytes: envNumber(env, 'DB_STORAGE_LIMIT_BYTES', 100 * MB),
    s3ClassADaily: envNumber(env, 'S3_CLASS_A_DAILY_LIMIT', 2500),
    s3ClassAMonthly: envNumber(env, 'S3_CLASS_A_MONTHLY_LIMIT', 25000),
    s3ClassBMonthly: envNumber(env, 'S3_CLASS_B_MONTHLY_LIMIT', 250000),
  };
}

export function usageStatus(percent) {
  if (percent >= 100) return 'paused';
  if (percent >= 90) return 'low';
  if (percent >= 70) return 'warning';
  return 'normal';
}

function meter(key, label, used, limit, scope, unit, extra = {}) {
  const measured = used != null && Number.isFinite(Number(used));
  const percent = measured && limit > 0 ? Math.round((Number(used) / limit) * 1000) / 10 : null;
  return {
    key, label, scope, unit, used: measured ? Math.round(Number(used)) : null, limit,
    percent, status: percent == null ? 'unavailable' : usageStatus(percent),
    measured, ...extra,
  };
}

export function buildFreebuffUsage({ usage, writeLimit, storage, env = {} }) {
  const limits = freebuffLimits(env, writeLimit);
  const daily = usage?.daily || {};
  const monthly = usage?.monthly || {};
  const storageUsed = storage?.available && storage?.usedBytes != null ? storage.usedBytes : null;
  const meters = [
    meter('invocations', 'Invocations today', daily.invocations || 0, limits.invocationDaily, 'daily', 'count'),
    meter('writes', 'Database rows written today', daily.writes || 0, limits.writeDaily, 'daily', 'count'),
    meter('cpu', 'Compute time today (estimate)', (daily.cpuMs || 0) / 1000, limits.cpuDailySeconds, 'daily', 'seconds'),
    meter('storage', 'Database storage (no reset)', storageUsed, limits.storageBytes, 'current', 'bytes', {
      note: storageUsed == null ? 'Storage size is not reported by this runtime.' : 'All sites share this limit.',
    }),
    meter('invocationsMonth', 'Invocations this month', monthly.invocations || 0, limits.invocationMonthly, 'monthly', 'count'),
    meter('writesMonth', 'Database rows written this month', monthly.writes || 0, limits.writeMonthly, 'monthly', 'count'),
    meter('readsMonth', 'Database row reads this month (estimate)', monthly.reads || 0, limits.readMonthly, 'monthly', 'count'),
    meter('cpuMonth', 'Compute time this month (estimate)', (monthly.cpuMs || 0) / 1000, limits.cpuMonthlySeconds, 'monthly', 'seconds'),
    meter('s3ClassA', 'S3 Class A operations today', 0, limits.s3ClassADaily, 'daily', 'count', { note: 'FlowTeams does not use S3 file operations.' }),
    meter('s3ClassAMonth', 'S3 Class A operations this month', 0, limits.s3ClassAMonthly, 'monthly', 'count', { note: 'FlowTeams does not use S3 file operations.' }),
    meter('s3ClassBMonth', 'S3 Class B operations this month', 0, limits.s3ClassBMonthly, 'monthly', 'count', { note: 'FlowTeams does not use S3 file operations.' }),
  ];
  const measured = meters.filter((item) => item.percent != null);
  const maxPercent = measured.reduce((max, item) => Math.max(max, item.percent), 0);
  const maxDaily = measured.filter((item) => item.scope === 'daily').reduce((max, item) => Math.max(max, item.percent), 0);
  const mode = usageStatus(maxDaily);
  return {
    meters,
    mode,
    warning: maxDaily >= 70,
    lowUsage: maxDaily >= 90,
    paused: measured.some((item) => item.percent >= 100),
    maxPercent,
    thresholds: { warning: 70, lowUsage: 90 },
    resetAt: new Date(Date.now() - (Date.now() % 86400000) + 86400000).toISOString(),
    note: 'Counts are measured by this app and may lag the Freebuff Limits tab. Daily counters reset at 00:00 UTC; monthly on the first. The dashboard is the source of truth.',
  };
}
