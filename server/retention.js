import { db } from './db.js';

// One daily retention pass: deletes in small batches so it cannot itself blow the limit.
const BATCH_SIZE = 100;
const MAX_BATCHES_PER_RUN = 5;
const retentionState = { day: '', ranAt: 0 };

function dayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

export function retentionDays() {
  const configured = Number(process.env.ALERT_RETENTION_DAYS);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 30;
}

export function runDailyRetention(now = Date.now(), { force = false } = {}) {
  const today = dayKey(now);
  if (!force && retentionState.day === today) return { ran: false, deleted: 0 };
  retentionState.day = today;
  retentionState.ranAt = now;
  const cutoff = now - retentionDays() * 86400000;
  let deleted = 0;
  try {
    const batch = db.transaction(() => {
      const statements = [
        ['DELETE FROM alerts WHERE id IN (SELECT id FROM alerts WHERE created_at < ? ORDER BY id LIMIT ?)', cutoff, BATCH_SIZE],
        ['DELETE FROM runs WHERE id IN (SELECT id FROM runs WHERE created_at < ? ORDER BY id LIMIT ?)', cutoff, BATCH_SIZE],
        ['DELETE FROM audits WHERE id IN (SELECT id FROM audits WHERE created_at < ? ORDER BY id LIMIT ?)', cutoff, BATCH_SIZE],
        ['DELETE FROM card_submissions WHERE id IN (SELECT id FROM card_submissions WHERE created_at < ? ORDER BY id LIMIT ?)', cutoff, BATCH_SIZE],
        ['DELETE FROM feedback_rate WHERE window_start < ? AND key IN (SELECT key FROM feedback_rate WHERE window_start < ? LIMIT ?)', cutoff, cutoff, BATCH_SIZE],
      ];
      let total = 0;
      for (let round = 0; round < MAX_BATCHES_PER_RUN; round += 1) {
        let changed = 0;
        for (const [sql, ...params] of statements) {
          changed += Number(db.prepare(sql).run(...params).changes || 0);
        }
        total += changed;
        if (changed < BATCH_SIZE) break;
      }
      // Cap run history per workflow at the newest 200 rows, 100 deletes per pass.
      const workflows = db.prepare('SELECT id FROM workflows LIMIT 100').all();
      for (const row of workflows) {
        total += Number(db.prepare('DELETE FROM runs WHERE id IN (SELECT id FROM runs WHERE workflow_id = ? ORDER BY id DESC LIMIT 100 OFFSET 200)').run(row.id).changes || 0);
      }
      return total;
    });
    deleted = batch();
  } catch (error) {
    console.warn('[flowteams] retention skipped:', error?.message || error);
  }
  return { ran: true, deleted };
}

export function resetRetentionState() {
  retentionState.day = '';
  retentionState.ranAt = 0;
}
