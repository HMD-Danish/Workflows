import { publishRealtime } from '../freebuff-realtime/server.js';
import { many } from './db.js';

export const roomForUser = (userId) => `user:${userId}`;

export async function publishToUsers(env, userIds, event, data) {
  const unique = [...new Set(userIds.filter(Boolean))];
  await Promise.all(unique.map(async (userId) => {
    try {
      await publishRealtime(env, { room: roomForUser(userId), event, data });
    } catch (error) {
      console.warn('[flowteams] realtime publish failed', event, error?.message || error);
    }
  }));
}

export async function teamUserIds(env, teamId) {
  const rows = await many(env, 'SELECT user_id FROM team_members WHERE team_id = ?', teamId);
  return rows.map((row) => row.user_id);
}

export async function channelUserIds(env, channelId) {
  const rows = await many(env, `
    SELECT DISTINCT tm.user_id
    FROM team_members tm
    JOIN channels c ON c.id = ? AND c.team_id = tm.team_id
    WHERE c.visibility = 'public'
       OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = tm.user_id)
  `, channelId);
  return rows.map((row) => row.user_id);
}

export async function broadcastTeam(env, teamId, event) {
  if (!teamId) return;
  const ids = await teamUserIds(env, teamId);
  await publishToUsers(env, ids, event.type, event);
}

export async function broadcastTeams(env, teamIds, event) {
  const unique = [...new Set(teamIds.filter(Boolean))];
  const ids = [];
  for (const teamId of unique) ids.push(...await teamUserIds(env, teamId));
  await publishToUsers(env, ids, event.type, event);
}

const MAX_EVENT_BYTES = 15000;

export async function broadcastChannel(env, channelId, event) {
  const ids = await channelUserIds(env, channelId);
  if (ids.length === 0) return;
  let data = event;
  if (JSON.stringify(data).length > MAX_EVENT_BYTES && event.alert) {
    // Realtime messages are limited to 16 KiB. Send compact metadata and let
    // clients fetch the full card through the authenticated API.
    data = { ...event, alert: { ...event.alert, card: null, cardOmitted: true } };
    if (JSON.stringify(data).length > MAX_EVENT_BYTES) {
      data = { type: event.type, teamId: event.teamId, channelId: event.channelId, alert: { ...event.alert, card: null, payload: undefined, cardOmitted: true } };
    }
  }
  await publishToUsers(env, ids, event.type, data);
}
