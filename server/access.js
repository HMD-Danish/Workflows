import { db, decryptSecret } from './db.js';
import { isLowWrite } from './budget.js';

let lowWriteAuditCounter = 0;
const CRITICAL_AUDIT = /^(security\.|admin\.|auth\.(signin|signup|signout))/;

export function teamMembership(teamId, userId) {
  return db.prepare('SELECT * FROM team_members WHERE team_id = ? AND user_id = ?').get(teamId, userId) || null;
}

export function isTeamOwner(teamId, userId) {
  const member = teamMembership(teamId, userId);
  return member?.role === 'Owner';
}

/**
 * Returns channel + role information when the user may see the channel. Returns null otherwise.
 */
export function channelAccess(userId, channelId) {
  const channel = db.prepare(`
    SELECT c.*, tm.role AS team_role, t.name AS team_name
    FROM channels c
    JOIN team_members tm ON tm.team_id = c.team_id AND tm.user_id = ?
    JOIN teams t ON t.id = c.team_id
    WHERE c.id = ?
  `).get(userId, channelId);
  if (!channel) return null;
  const channelMember = !!db.prepare('SELECT 1 FROM channel_members WHERE channel_id = ? AND user_id = ?').get(channelId, userId);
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

export function workflowAccess(userId, workflowId) {
  const workflow = db.prepare('SELECT * FROM workflows WHERE id = ?').get(workflowId);
  if (!workflow) return null;
  const access = channelAccess(userId, workflow.channel_id);
  if (!access || access.channel.team_id !== workflow.team_id) return null;
  return { workflow, ...access };
}

export function alertAccess(userId, alertId) {
  const alert = db.prepare('SELECT * FROM alerts WHERE id = ?').get(alertId);
  if (!alert) return null;
  const access = channelAccess(userId, alert.channel_id);
  if (!access) return null;
  return { alert, ...access };
}

export function visibleChannelsForUser(userId) {
  return db.prepare(`
    SELECT c.*, t.name AS team_name, tm.role AS team_role,
      COALESCE(cp.muted, 0) AS muted, COALESCE(cp.hidden, 0) AS hidden, COALESCE(cp.notification_level, 'all') AS notification_level
    FROM channels c
    JOIN team_members tm ON tm.team_id = c.team_id AND tm.user_id = ?
    JOIN teams t ON t.id = c.team_id
    LEFT JOIN channel_prefs cp ON cp.channel_id = c.id AND cp.user_id = ?
    WHERE c.visibility = 'public'
       OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?)
    ORDER BY c.created_at ASC
  `).all(userId, userId, userId);
}

export function workflowUrl(req, workflow) {
  const configured = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL;
  const base = (configured || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  return `${base}/api/hooks/${workflow.id}/${encodeURIComponent(decryptSecret(workflow.secret))}`;
}

export function audit(teamId, actor, action, targetType, targetId, detail = '', ip = '') {
  if (isLowWrite() && !CRITICAL_AUDIT.test(action)) {
    lowWriteAuditCounter += 1;
    if (lowWriteAuditCounter % 10 !== 0) return;
  }
  db.prepare(`
    INSERT INTO audits (team_id, actor_user_id, actor_name, action, target_type, target_id, detail, ip, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(teamId, actor?.id || null, actor?.name || 'System', action, targetType, String(targetId || ''), String(detail || '').slice(0, 500), String(ip || '').slice(0, 80), Date.now());
}
