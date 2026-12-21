#!/usr/bin/env node
/**
 * Remove disposable test data left by the test suites.
 *
 * Safe by default: prints what would be removed. Add --apply to delete.
 * Targets only RFC-reserved @example.com accounts, teams/channels/workflows
 * they created, test alerts (TEST-* or feedback cards for @example.com),
 * feedback with @example.com, and their audit/session rows.
 *
 * Usage:
 *   node scripts/cleanup-test-data.mjs --db data/flowteams.db
 *   node scripts/cleanup-test-data.mjs --db data/flowteams.db --apply
 *
 * For the paused production D1 database, run the equivalent SQL after the site
 * resumes, or export a backup first. See docs/DB_WRITES.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const dbIndex = args.indexOf('--db');
const dbFile = dbIndex >= 0
  ? args[dbIndex + 1]
  : path.join(process.env.DATA_DIR || path.resolve(process.cwd(), 'data'), 'flowteams.db');

if (!dbFile || !fs.existsSync(dbFile)) {
  console.error(`Database not found: ${dbFile || '(none)'}`);
  console.error('Pass --db <path> or set DATA_DIR.');
  process.exit(1);
}

const db = new Database(dbFile);
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');

const testUsers = db.prepare("SELECT id, email FROM users WHERE lower(email) LIKE '%@example.com'").all();
const testUserIds = testUsers.map((row) => row.id);
const testTeams = testUserIds.length
  ? db.prepare(`SELECT id FROM teams WHERE created_by IN (${testUserIds.map(() => '?').join(',')})`).all(...testUserIds).map((r) => r.id)
  : [];
const testFeedbackAlerts = db.prepare(`
  SELECT id FROM alerts
  WHERE incident_number LIKE 'TEST-%'
     OR lower(title) LIKE '%flood-test%'
     OR payload LIKE '%flood-test%'
     OR (lower(title) LIKE 'new feedback:%' AND (
          payload LIKE '%@example.com%' OR card LIKE '%@example.com%' OR details LIKE '%@example.com%'
        ))
     OR (workflow_id IS NULL AND payload LIKE '%@example.com%')
`).all().map((r) => r.id);

const plan = {
  testUsers: testUsers.length,
  testTeams: testTeams.length,
  testAlerts: testFeedbackAlerts.length,
  testFeedback: db.prepare("SELECT COUNT(*) AS n FROM feedback WHERE lower(email) LIKE '%@example.com'").get().n,
  testAudits: testUserIds.length
    ? db.prepare(`SELECT COUNT(*) AS n FROM audits WHERE actor_user_id IN (${testUserIds.map(() => '?').join(',')})`).get(...testUserIds).n
    : 0,
};

console.log(`Database: ${dbFile}`);
console.log(JSON.stringify(plan, null, 2));
if (!apply) {
  console.log('Dry run. Re-run with --apply to delete these rows.');
  db.close();
  process.exit(0);
}

const remove = db.transaction(() => {
  let deleted = 0;
  if (testFeedbackAlerts.length) {
    const marks = testFeedbackAlerts.map(() => '?').join(',');
    const runRows = db.prepare(`DELETE FROM runs WHERE alert_id IN (${marks})`).run(...testFeedbackAlerts);
    deleted += Number(runRows.changes || 0);
    const alertRows = db.prepare(`DELETE FROM alerts WHERE id IN (${marks})`).run(...testFeedbackAlerts);
    deleted += Number(alertRows.changes || 0);
  }
  if (testTeams.length) {
    const marks = testTeams.map(() => '?').join(',');
    deleted += Number(db.prepare(`DELETE FROM teams WHERE id IN (${marks})`).run(...testTeams).changes || 0);
  }
  if (testUserIds.length) {
    const marks = testUserIds.map(() => '?').join(',');
    deleted += Number(db.prepare(`DELETE FROM audits WHERE actor_user_id IN (${marks})`).run(...testUserIds).changes || 0);
    deleted += Number(db.prepare(`DELETE FROM feedback WHERE lower(email) LIKE '%@example.com'`).run().changes || 0);
    deleted += Number(db.prepare(`DELETE FROM users WHERE id IN (${marks})`).run(...testUserIds).changes || 0);
  }
  return deleted;
});
const deleted = remove();
console.log(`Deleted ${deleted} top-level test rows (cascades remove sessions, memberships, channels, workflows and alerts of test teams).`);
db.close();
