// One daily retention pass for the Sites Worker. Deletes in small batches so it
// cannot itself exhaust the daily row-write budget.
const BATCH_SIZE = 100;
const MAX_BATCHES_PER_RUN = 5;
let retentionDay = '';

function dayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

export function retentionDays(env) {
  const configured = Number(env?.ALERT_RETENTION_DAYS);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 30;
}

export async function runDailyRetention(env, now = Date.now(), { force = false } = {}) {
  const today = dayKey(now);
  if (!force && retentionDay === today) return { ran: false, deleted: 0 };
  retentionDay = today;
  const cutoff = now - retentionDays(env) * 86400000;
  let deleted = 0;
  try {
    for (let round = 0; round < MAX_BATCHES_PER_RUN; round += 1) {
      const statements = [
        env.DB.prepare('DELETE FROM alerts WHERE id IN (SELECT id FROM alerts WHERE created_at < ? ORDER BY id LIMIT ?)').bind(cutoff, BATCH_SIZE),
        env.DB.prepare('DELETE FROM runs WHERE id IN (SELECT id FROM runs WHERE created_at < ? ORDER BY id LIMIT ?)').bind(cutoff, BATCH_SIZE),
        env.DB.prepare('DELETE FROM audits WHERE id IN (SELECT id FROM audits WHERE created_at < ? ORDER BY id LIMIT ?)').bind(cutoff, BATCH_SIZE),
        env.DB.prepare('DELETE FROM card_submissions WHERE id IN (SELECT id FROM card_submissions WHERE created_at < ? ORDER BY id LIMIT ?)').bind(cutoff, BATCH_SIZE),
        env.DB.prepare('DELETE FROM feedback_rate WHERE window_start < ? AND key IN (SELECT key FROM feedback_rate WHERE window_start < ? LIMIT ?)').bind(cutoff, cutoff, BATCH_SIZE),
      ];
      const results = await env.DB.batch(statements);
      let changed = 0;
      for (const result of results || []) changed += Number(result?.meta?.changes || 0);
      deleted += changed;
      if (changed < BATCH_SIZE) break;
    }
    // Cap run history per workflow at the newest 200 rows, 100 deletes per pass.
    const workflows = await env.DB.prepare('SELECT id FROM workflows LIMIT 100').all();
    for (const row of workflows.results || []) {
      const result = await env.DB.prepare('DELETE FROM runs WHERE id IN (SELECT id FROM runs WHERE workflow_id = ? ORDER BY id DESC LIMIT 100 OFFSET 200)').bind(row.id).run();
      deleted += Number(result?.meta?.changes || 0);
    }
  } catch (error) {
    console.warn('[flowteams] retention skipped:', error?.message || error);
  }
  return { ran: true, deleted };
}
