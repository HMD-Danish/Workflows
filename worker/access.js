import { decryptSecret, many, one, run } from './db.js';
import { isLowWrite } from './budget.js';

let lowWriteAuditCounter = 0;
const CRITICAL_AUDIT = /^(security\.|admin\.|auth\.(signin|signup|signout))/;

export async function teamMembership(env, teamId, userId) {
  return (await one(env, 'SELECT * FROM team_members WHERE team_id = ? AND user_id = ?', teamId, userId)) || null;
}

export async function isTeamOwner(env, teamId, userId) {
  const member = await teamMembership(env, teamId, userId);
  return member?.role === 'Owner';
}

/**
 * Returns channel + role information when the user may see the channel. Returns null otherwise.
 */
export async function channelAccess(env, userId, channelId) {
  const channel = await one(env, `
    SELECT c.*, tm.role AS team_role, t.name AS team_name
    FROM channels c
    JOIN team_members tm ON tm.team_id = c.team_id AND tm.user_id = ?
    JOIN teams t ON t.id = c.team_id
    WHERE c.id = ?
  `, userId, channelId);
  if (!channel) return null;
  const channelMember = !!(await one(env, 'SELECT 1 AS ok FROM channel_members WHERE channel_id = ? AND user_id = ?', channelId, userId));
  if (channel.visibility === 'private' && !channelMember) return null;
  const isOwner = channel.team_role === 'Owner';
  return {
    channel,
    teamRole: channel.team_role,
    isOwner,
    isChannelMember: channelMember,
    isManager: isOwner || channel.created_by === userId,
  };
}

export async function workflowAccess(env, userId, workflowId) {
  const workflow = await one(env, 'SELECT * FROM workflows WHERE id = ?', workflowId);
  if (!workflow) return null;
  const access = await channelAccess(env, userId, workflow.channel_id);
  if (!access || access.channel.team_id !== workflow.team_id) return null;
  return { workflow, ...access };
}

export async function alertAccess(env, userId, alertId) {
  const alert = await one(env, 'SELECT * FROM alerts WHERE id = ?', alertId);
  if (!alert) return null;
  const access = await channelAccess(env, userId, alert.channel_id);
  if (!access) return null;
  return { alert, ...access };
}

export async function visibleChannelsForUser(env, userId) {
  return many(env, `
    SELECT c.*, t.name AS team_name, tm.role AS team_role,
      COALESCE(cp.muted, 0) AS muted, COALESCE(cp.hidden, 0) AS hidden, COALESCE(cp.notification_level, 'all') AS notification_level
    FROM channels c
    JOIN team_members tm ON tm.team_id = c.team_id AND tm.user_id = ?
    JOIN teams t ON t.id = c.team_id
    LEFT JOIN channel_prefs cp ON cp.channel_id = c.id AND cp.user_id = ?
    WHERE c.visibility = 'public'
       OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?)
    ORDER BY c.created_at ASC
  `, userId, userId, userId);
}

export function publicBase(env, request) {
  const configured = env.PUBLIC_URL;
  return (configured || new URL(request.url).origin).replace(/\/+$/, '');
}

export async function workflowUrl(env, request, workflow) {
  const secret = await decryptSecret(env, workflow.secret);
  return `${publicBase(env, request)}/api/hooks/${workflow.id}/${encodeURIComponent(secret)}`;
}

export async function audit(env, teamId, actor, action, targetType, targetId, detail = '', ip = '') {
  if (await isLowWrite(env) && !CRITICAL_AUDIT.test(action)) {
    lowWriteAuditCounter += 1;
    if (lowWriteAuditCounter % 10 !== 0) return;
  }
  await run(env, `
    INSERT INTO audits (team_id, actor_user_id, actor_name, action, target_type, target_id, detail, ip, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, teamId, actor?.id || null, actor?.name || 'System', action, targetType, String(targetId || ''), String(detail || '').slice(0, 500), String(ip || '').slice(0, 80), Date.now());
}
