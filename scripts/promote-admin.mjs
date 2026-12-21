#!/usr/bin/env node
/**
 * One-time migration: promote an existing FlowTeams account to admin.
 *
 * Usage (Node/SQLite database):
 *   node scripts/promote-admin.mjs --email name@example.com [--data-dir ./data] [--db ./data/flowteams.db]
 *
 * What it does:
 *   1. Opens the SQLite database and confirms the account already exists (it never creates one).
 *   2. Adds the admin columns if the server has not migrated them yet.
 *   3. Sets users.role = 'admin' and ends that user's sessions, so they must sign in again
 *      and the new session carries the admin role.
 *   4. Writes an audit row (admin.promoted_by_migration).
 *   5. Does not change the password, teams, channels, workflows, alerts or any other data.
 *   6. Is idempotent: an existing admin reports "already admin".
 *
 * Remote mode (used once for the production D1 database):
 *   node scripts/promote-admin.mjs --email name@example.com --remote https://workflows.freebuff.site --token-file .tmp/promote-token.txt
 * That mode called a temporary endpoint guarded by an ADMIN_PROMOTE_TOKEN secret. The endpoint
 * was removed after the one-time migration. See docs/ADMIN.md. No password, webhook URL or
 * secret is printed by this script.
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

function arg(name, fallback = '') {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

const email = String(arg('email') || '').trim().toLowerCase();
if (!email) {
  console.error('Missing --email. Usage: node scripts/promote-admin.mjs --email user@example.com [--db path] [--data-dir dir]');
  process.exit(2);
}

// Remote mode (one-time production D1 migration through the short-lived, token-guarded endpoint).
const remote = arg('remote', '');
if (remote) {
  const tokenFile = arg('token-file', '');
  if (!tokenFile || !fs.existsSync(tokenFile)) {
    console.error('Remote mode needs --token-file pointing to the one-time migration token file.');
    process.exit(2);
  }
  const token = fs.readFileSync(tokenFile, 'utf8').trim();
  if (!token) {
    console.error('The token file is empty.');
    process.exit(2);
  }
  const response = await fetch(`${remote.replace(/\/+$/, '')}/api/internal/promote-admin`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'FlowTeams',
      'X-Admin-Promote-Token': token,
    },
    body: JSON.stringify({ email }),
  });
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  console.log(JSON.stringify(data || { ok: false, error: `Unexpected response ${response.status}` }, null, 2));
  process.exit(response.ok && data?.ok ? 0 : 1);
}

const dataDir = arg('data-dir', process.env.DATA_DIR || path.resolve(process.cwd(), 'data'));
const dbPath = arg('db', path.join(dataDir, 'flowteams.db'));
if (!fs.existsSync(dbPath)) {
  console.error(`Database not found: ${dbPath}`);
  process.exit(1);
}

const db = new Database(dbPath);
db.pragma('busy_timeout = 5000');
try {
  const userCols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!userCols.has('email')) {
    console.error('The users table is missing. This is not a FlowTeams database.');
    process.exit(1);
  }
  // Confirm the existing account first.
  const target = db.prepare('SELECT id, email, name, role, disabled, created_at FROM users WHERE lower(email) = ?').get(email);
  if (!target) {
    console.error(`Account not found for ${email}. No account was created and nothing was changed.`);
    process.exit(1);
  }

  const additions = [
    ['role', "TEXT NOT NULL DEFAULT 'user'"],
    ['disabled', 'INTEGER NOT NULL DEFAULT 0'],
    ['totp_secret', "TEXT NOT NULL DEFAULT ''"],
    ['totp_pending', "TEXT NOT NULL DEFAULT ''"],
    ['totp_enabled', 'INTEGER NOT NULL DEFAULT 0'],
  ];
  for (const [name, ddl] of additions) {
    if (!userCols.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${ddl}`);
  }
  const sessionCols = new Set(db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name));
  if (!sessionCols.has('role')) db.exec("ALTER TABLE sessions ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");

  if (target.disabled) {
    console.error(`Account ${email} is disabled. Enable it before promoting. Nothing was changed.`);
    process.exit(1);
  }
  if (target.role === 'admin') {
    console.log(`Account ${email} (${target.id}) is already admin. No change made.`);
    process.exit(0);
  }

  const now = Date.now();
  const promote = db.transaction(() => {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(target.id);
    // End existing sessions: the user must sign in again so the session carries the admin role.
    const sessionsRemoved = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id).changes;
    db.prepare(`
      INSERT INTO audits (team_id, actor_user_id, actor_name, action, target_type, target_id, detail, ip, created_at)
      VALUES (NULL, NULL, 'Migration', 'admin.promoted_by_migration', 'user', ?, ?, '', ?)
    `).run(target.id, `Promoted ${target.email} from user to admin (password, teams and data unchanged)`, now);
    return { sessionsRemoved };
  });
  const result = promote();
  console.log(JSON.stringify({
    ok: true,
    account: { id: target.id, email: target.email, name: target.name },
    previousRole: target.role || 'user',
    role: 'admin',
    sessionsEnded: result.sessionsRemoved,
    passwordChanged: false,
    otherDataChanged: false,
    note: 'The user must sign in again to receive an admin session.',
  }, null, 2));
} finally {
  db.close();
}
