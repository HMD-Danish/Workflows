import { many, one } from './db.js';
import { visibleChannelsForUser } from './access.js';
import { getMaintenanceState } from './maintenance.js';

// Read-only home dashboard. Every query is a SELECT and the response is cached for
// 30 seconds. All data is limited to teams, channels and workflows the signed-in
// user can access. No other user's alerts, e-mails or IP addresses are returned.

const DAY = 86400000;

function placeholders(count) {
  return new Array(count).fill('?').join(', ');
}

function utcDayStart(now) {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

async function safely(fn, fallback = null) {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

function inClause(ids) {
  return placeholders(ids.length);
}

export async function getUserDashboard({ env, request, user }) {
  const now = Date.now();
  const todayStart = utcDayStart(now);
  const d1 = now - DAY;
  const d7 = now - 7 * DAY;
  const sparkStart = todayStart - 6 * DAY;

  const channels = await safely(() => visibleChannelsForUser(env, user.id), null);
  const channelIds = Array.isArray(channels) ? channels.map((channel) => channel.id) : [];

  // --- Alerts -------------------------------------------------------------
  let alerts = null;
  if (channels) {
    try {
      if (channelIds.length === 0) {
        alerts = {
          today: 0, last24h: 0, last7d: 0,
          sparkline: [0, 0, 0, 0, 0, 0, 0],
          byStatus: { triggered: 0, acknowledged: 0, resolved: 0 },
          latest: [],
        };
      } else {
        const inSql = inClause(channelIds);
        const today = Number((await one(env, `SELECT COUNT(*) AS n FROM alerts WHERE channel_id IN (${inSql}) AND created_at >= ?`, ...channelIds, todayStart))?.n) || 0;
        const last24h = Number((await one(env, `SELECT COUNT(*) AS n FROM alerts WHERE channel_id IN (${inSql}) AND created_at >= ?`, ...channelIds, d1))?.n) || 0;
        const last7d = Number((await one(env, `SELECT COUNT(*) AS n FROM alerts WHERE channel_id IN (${inSql}) AND created_at >= ?`, ...channelIds, d7))?.n) || 0;
        const statusRows = await many(env, `SELECT status, COUNT(*) AS n FROM alerts WHERE channel_id IN (${inSql}) GROUP BY status`, ...channelIds);
        const byStatus = { triggered: 0, acknowledged: 0, resolved: 0 };
        for (const row of statusRows) {
          if (row.status in byStatus) byStatus[row.status] = Number(row.n) || 0;
        }
        const sparkRows = await many(env, `SELECT CAST((created_at - ?) / ${DAY} AS INTEGER) AS bucket, COUNT(*) AS n FROM alerts WHERE channel_id IN (${inSql}) AND created_at >= ? GROUP BY bucket`, sparkStart, ...channelIds, sparkStart);
        const sparkline = [0, 0, 0, 0, 0, 0, 0];
        for (const row of sparkRows) {
          const index = Number(row.bucket);
          if (index >= 0 && index < 7) sparkline[index] = Number(row.n) || 0;
        }
        const latestRows = await many(env, `
          SELECT a.id, a.channel_id AS channelId, a.title, a.status, a.created_at AS createdAt, c.name AS channelName
          FROM alerts a JOIN channels c ON c.id = a.channel_id
          WHERE a.channel_id IN (${inSql})
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT 5
        `, ...channelIds);
        alerts = {
          today, last24h, last7d, sparkline, byStatus,
          latest: latestRows.map((row) => ({
            id: Number(row.id),
            channelId: row.channelId,
            channelName: row.channelName || '',
            title: String(row.title || ''),
            status: row.status,
            createdAt: Number(row.createdAt) || 0,
          })),
        };
      }
    } catch {
      alerts = null;
    }
  }

  // --- Workflows ----------------------------------------------------------
  let workflows = null;
  let workflowRows = [];
  try {
    workflowRows = await many(env, `
      SELECT w.id, w.name, w.channel_id AS channelId, w.active, c.name AS channelName, tm.role AS teamRole, w.created_at AS createdAt
      FROM workflows w
      JOIN channels c ON c.id = w.channel_id
      JOIN teams t ON t.id = w.team_id
      JOIN team_members tm ON tm.team_id = w.team_id AND tm.user_id = ?
      WHERE (c.visibility = 'public' OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?))
      ORDER BY w.created_at DESC
      LIMIT 100
    `, user.id, user.id);
    const failedRows = await many(env, `
      SELECT DISTINCT r.workflow_id AS workflowId
      FROM runs r
      JOIN workflows w ON w.id = r.workflow_id
      JOIN channels c ON c.id = w.channel_id
      JOIN team_members tm ON tm.team_id = w.team_id AND tm.user_id = ?
      WHERE r.status_code >= 400 AND r.created_at >= ?
        AND (c.visibility = 'public' OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?))
    `, user.id, d1, user.id);
    const failedIds = new Set(failedRows.map((row) => row.workflowId));
    const failed24h = Number((await one(env, `
      SELECT COUNT(*) AS n
      FROM runs r
      JOIN workflows w ON w.id = r.workflow_id
      JOIN channels c ON c.id = w.channel_id
      JOIN team_members tm ON tm.team_id = w.team_id AND tm.user_id = ?
      WHERE r.status_code >= 400 AND r.created_at >= ?
        AND (c.visibility = 'public' OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?))
    `, user.id, d1, user.id))?.n) || 0;
    workflows = {
      total: workflowRows.length,
      active: workflowRows.filter((row) => Number(row.active) === 1).length,
      off: workflowRows.filter((row) => Number(row.active) !== 1).length,
      failed24h,
      recent: workflowRows.slice(0, 5).map((row) => ({
        id: row.id,
        name: row.name,
        channelId: row.channelId,
        channelName: row.channelName || '',
        active: Number(row.active) === 1,
        failed24h: failedIds.has(row.id),
        status: Number(row.active) !== 1 ? 'off' : (failedIds.has(row.id) ? 'failed' : 'active'),
      })),
      canTest: workflowRows
        .filter((row) => Number(row.active) === 1 && row.teamRole === 'Owner')
        .map((row) => ({ id: row.id, name: row.name, channelId: row.channelId, channelName: row.channelName || '' })),
    };
  } catch {
    workflows = null;
  }

  // --- Channels and teams -------------------------------------------------
  let channelsSummary = null;
  if (channels) {
    try {
      const teamsCount = Number((await one(env, 'SELECT COUNT(*) AS n FROM team_members WHERE user_id = ?', user.id))?.n) || 0;
      let busiest = null;
      if (channelIds.length > 0) {
        const row = await one(env, `
          SELECT a.channel_id AS id, c.name, COUNT(*) AS count
          FROM alerts a JOIN channels c ON c.id = a.channel_id
          WHERE a.channel_id IN (${inClause(channelIds)}) AND a.created_at >= ?
          GROUP BY a.channel_id
          ORDER BY count DESC, c.name ASC
          LIMIT 1
        `, ...channelIds, d7);
        if (row) busiest = { id: row.id, name: row.name, count: Number(row.count) || 0 };
      }
      channelsSummary = {
        teams: teamsCount,
        channels: channels.filter((channel) => !Number(channel.hidden)).length,
        busiest,
      };
    } catch {
      channelsSummary = null;
    }
  }

  // --- Webhook health -----------------------------------------------------
  let webhook = null;
  try {
    const totals = await one(env, `
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN r.status_code >= 200 AND r.status_code < 400 THEN 1 ELSE 0 END), 0) AS ok,
        COALESCE(SUM(CASE WHEN r.status_code >= 400 THEN 1 ELSE 0 END), 0) AS failed
      FROM runs r
      JOIN workflows w ON w.id = r.workflow_id
      JOIN channels c ON c.id = w.channel_id
      JOIN team_members tm ON tm.team_id = w.team_id AND tm.user_id = ?
      WHERE r.created_at >= ?
        AND (c.visibility = 'public' OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?))
    `, user.id, d1, user.id);
    const lastOk = await one(env, `
      SELECT MAX(r.created_at) AS t
      FROM runs r
      JOIN workflows w ON w.id = r.workflow_id
      JOIN channels c ON c.id = w.channel_id
      JOIN team_members tm ON tm.team_id = w.team_id AND tm.user_id = ?
      WHERE r.status_code >= 200 AND r.status_code < 400
        AND (c.visibility = 'public' OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?))
    `, user.id, user.id);
    const total = Number(totals?.total) || 0;
    const ok = Number(totals?.ok) || 0;
    const failed = Number(totals?.failed) || 0;
    webhook = {
      total24h: total,
      ok24h: ok,
      failed24h: failed,
      successRate: total > 0 ? Math.round((ok / total) * 1000) / 10 : null,
      lastSuccessAt: lastOk?.t ? Number(lastOk.t) : null,
    };
  } catch {
    webhook = null;
  }

  // --- Recent activity (no sensitive details) -----------------------------
  const activity = [];
  if (alerts?.latest?.length) {
    for (const alert of alerts.latest.slice(0, 4)) {
      activity.push({
        id: `alert-${alert.id}`,
        type: 'alert',
        text: alert.channelName ? `New alert in #${alert.channelName}` : 'New alert',
        time: alert.createdAt,
        channelId: alert.channelId,
      });
    }
  }
  await safely(async () => {
    const rows = await many(env, `
      SELECT a.action, a.created_at
      FROM audits a
      WHERE a.action IN ('workflow.turned_on', 'workflow.turned_off')
        AND a.team_id IN (SELECT team_id FROM team_members WHERE user_id = ?)
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT 5
    `, user.id);
    for (const row of rows) {
      activity.push({
        id: `audit-${row.created_at}-${row.action}`,
        type: 'workflow',
        text: row.action === 'workflow.turned_on' ? 'Workflow turned on' : 'Workflow turned off',
        time: Number(row.created_at) || 0,
      });
    }
  }, null);
  await safely(async () => {
    const rows = await many(env, "SELECT id, version, published_at FROM releases WHERE status = 'published' AND hidden = 0 AND published_at IS NOT NULL ORDER BY published_at DESC LIMIT 3");
    for (const row of rows) {
      activity.push({
        id: `release-${row.id}`,
        type: 'release',
        text: `Version ${row.version} published`,
        time: Number(row.published_at) || 0,
      });
    }
  }, null);
  activity.sort((a, b) => (b.time || 0) - (a.time || 0));

  // --- What's new ---------------------------------------------------------
  let whatsNew = null;
  await safely(async () => {
    const row = await one(env, "SELECT id, version, title, date, published_at FROM releases WHERE status = 'published' AND hidden = 0 ORDER BY published_at DESC, id DESC LIMIT 1");
    whatsNew = { release: row ? { id: row.id, version: row.version, title: row.title, date: row.date, publishedAt: Number(row.published_at) || null } : null };
  }, null);

  // --- Admin summary (admins only; routes keep their own 403 guard) -------
  let admin = null;
  if (user.role === 'admin') {
    try {
      const count = async (sql, ...params) => {
        try { return Number((await one(env, sql, ...params))?.n) || 0; } catch { return null; }
      };
      let maintenanceOn = null;
      try { maintenanceOn = Boolean((await getMaintenanceState(env, request))?.enabled); } catch { maintenanceOn = null; }
      admin = {
        users: await count('SELECT COUNT(*) AS n FROM users'),
        teams: await count('SELECT COUNT(*) AS n FROM teams'),
        channels: await count('SELECT COUNT(*) AS n FROM channels'),
        workflows: await count('SELECT COUNT(*) AS n FROM workflows'),
        drafts: await count("SELECT COUNT(*) AS n FROM releases WHERE status != 'published'"),
        subscribers: await count("SELECT COUNT(*) AS n FROM subscribers WHERE status = 'confirmed'"),
        maintenanceOn,
      };
    } catch {
      admin = null;
    }
  }

  // --- System status from real health data --------------------------------
  let system = { status: 'ok' };
  try {
    const maintenance = await getMaintenanceState(env, request);
    if (maintenance?.enabled) {
      system = { status: 'maintenance' };
    } else {
      const latestCheck = await one(env, 'SELECT ok FROM health_checks ORDER BY id DESC LIMIT 1');
      if (latestCheck && !Number(latestCheck.ok)) system = { status: 'degraded' };
    }
  } catch {
    system = { status: 'degraded' };
  }

  return {
    generatedAt: now,
    system,
    alerts,
    workflows,
    channels: channelsSummary,
    webhook,
    activity: activity.slice(0, 8),
    whatsNew,
    admin,
  };
}

export async function homeDashboardRoute({ env, request, user }) {
  const data = await getUserDashboard({ env, request, user });
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=30', Vary: 'Cookie' },
  });
}
