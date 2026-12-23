import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
fs.mkdirSync(dataDir, { recursive: true });

export const dbPath = path.join(dataDir, 'flowteams.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.pragma('synchronous = NORMAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  disabled INTEGER NOT NULL DEFAULT 0,
  totp_secret TEXT NOT NULL DEFAULT '',
  totp_pending TEXT NOT NULL DEFAULT '',
  totp_enabled INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'user',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS team_members (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('Owner', 'Member')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, user_id)
);

CREATE TABLE IF NOT EXISTS team_invites (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS channel_members (
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (channel_id, user_id)
);

CREATE TABLE IF NOT EXISTS channel_prefs (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  muted INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, channel_id)
);

CREATE TABLE IF NOT EXISTS workflows (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  secret TEXT NOT NULL,
  secret_hash TEXT NOT NULL DEFAULT '',
  require_header INTEGER NOT NULL DEFAULT 0,
  header_secret_hash TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_run_at INTEGER
);

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL,
  workflow_name TEXT NOT NULL,
  incident_number TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('triggered', 'acknowledged', 'resolved')),
  title TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL,
  payload TEXT NOT NULL,
  card TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  alert_id INTEGER REFERENCES alerts(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'webhook',
  method TEXT NOT NULL DEFAULT 'POST',
  status_code INTEGER NOT NULL,
  payload TEXT NOT NULL DEFAULT '',
  rendered_card TEXT,
  error TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS card_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alert_id INTEGER NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action_id TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS metric_summaries (
  hour_key TEXT PRIMARY KEY,
  updated_at INTEGER NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  webhook_runs INTEGER NOT NULL DEFAULT 0,
  webhook_failed INTEGER NOT NULL DEFAULT 0,
  webhook_p95_ms INTEGER,
  alerts INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER,
  db_latency_ms REAL,
  checks_total INTEGER NOT NULL DEFAULT 0,
  checks_ok INTEGER NOT NULL DEFAULT 0,
  storage_bytes INTEGER
);

CREATE TABLE IF NOT EXISTS health_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  checked_at INTEGER NOT NULL,
  ok INTEGER NOT NULL DEFAULT 0,
  status_code INTEGER NOT NULL DEFAULT 0,
  latency_ms REAL,
  source TEXT NOT NULL DEFAULT 'admin',
  detail TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS auth_rate (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  requested_ip TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  email TEXT NOT NULL,
  comment TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  delivered_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS feedback_rate (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS write_budget (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  day TEXT NOT NULL,
  rows INTEGER NOT NULL DEFAULT 0,
  writers TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_counters (
  workflow_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  alert_id INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (workflow_id, fingerprint, window_start)
);

-- Cleanup bookkeeping and compact exports. Protected from cleanup by default;
-- only old cleanup_exports rows are on the cleanable allow-list.
CREATE TABLE IF NOT EXISTS cleanup_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ran_at INTEGER NOT NULL,
  day TEXT NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'daily',
  mode TEXT NOT NULL DEFAULT 'daily',
  rule TEXT NOT NULL,
  table_name TEXT NOT NULL DEFAULT '',
  rows_deleted INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  dry_run INTEGER NOT NULL DEFAULT 0,
  writes_used INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok'
);

CREATE TABLE IF NOT EXISTS cleanup_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  day TEXT NOT NULL DEFAULT '',
  writes INTEGER NOT NULL DEFAULT 0,
  last_run_at INTEGER,
  last_status TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cleanup_exports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  day TEXT NOT NULL,
  rule TEXT NOT NULL DEFAULT '',
  rows INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  format TEXT NOT NULL DEFAULT 'json',
  payload TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members(user_id);
CREATE INDEX IF NOT EXISTS idx_team_members_team ON team_members(team_id);
CREATE INDEX IF NOT EXISTS idx_channels_team ON channels(team_id, created_at);
CREATE INDEX IF NOT EXISTS idx_channel_members_user ON channel_members(user_id, channel_id);
CREATE INDEX IF NOT EXISTS idx_workflows_team ON workflows(team_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_workflows_channel ON workflows(channel_id, created_at);
CREATE INDEX IF NOT EXISTS idx_alerts_channel_id ON alerts(channel_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_runs_workflow_id ON runs(workflow_id, id DESC);

-- Obsolete indexes from earlier versions. Each index adds a row write on insert/update.
DROP INDEX IF EXISTS idx_sessions_expires;
DROP INDEX IF EXISTS idx_invites_token;
DROP INDEX IF EXISTS idx_channel_prefs_user;
DROP INDEX IF EXISTS idx_alerts_workflow;
DROP INDEX IF EXISTS idx_runs_alert;
DROP INDEX IF EXISTS idx_card_submissions_alert;
DROP INDEX IF EXISTS idx_audits_team_id;
DROP INDEX IF EXISTS idx_feedback_pending;
`);

function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}
ensureColumn('workflows', 'secret_hash', "TEXT NOT NULL DEFAULT ''");
ensureColumn('workflows', 'require_header', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('workflows', 'header_secret_hash', "TEXT NOT NULL DEFAULT ''");
// Admin role, account status and TOTP fields. Existing users start as 'user'.
ensureColumn('users', 'role', "TEXT NOT NULL DEFAULT 'user'");
ensureColumn('users', 'disabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'totp_secret', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'totp_pending', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('sessions', 'role', "TEXT NOT NULL DEFAULT 'user'");
ensureColumn('teams', 'description', "TEXT NOT NULL DEFAULT ''");
ensureColumn('teams', 'privacy', "TEXT NOT NULL DEFAULT 'private'");
ensureColumn('teams', 'avatar_color', "TEXT NOT NULL DEFAULT ''");
ensureColumn('channels', 'post_permission', "TEXT NOT NULL DEFAULT 'everyone'");
ensureColumn('channels', 'archived', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('channel_prefs', 'notification_level', "TEXT NOT NULL DEFAULT 'all'");

function getOrCreateConfig(key, makeValue) {
  const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(key);
  if (row?.value) return row.value;
  const value = makeValue();
  try {
    db.prepare('INSERT INTO app_config (key, value) VALUES (?, ?)').run(key, value);
  } catch { /* another process created it */ }
  return db.prepare('SELECT value FROM app_config WHERE key = ?').get(key)?.value || value;
}

let cachedEncryptionKey = null;
function secretEncryptionKey() {
  if (!cachedEncryptionKey) {
    // APP_SECRET is preferred. Without it, a random per-install key is stored in the database.
    const material = process.env.APP_SECRET || getOrCreateConfig('secret_key', () => crypto.randomBytes(32).toString('hex'));
    cachedEncryptionKey = crypto.createHash('sha256').update(String(material)).digest();
  }
  return cachedEncryptionKey;
}

// Webhook secrets are stored as an AES-256-GCM ciphertext for Owner display, and as a
// SHA-256 hash (secret_hash) for constant-time verification.
export function encryptSecret(plain) {
  const value = String(plain ?? '');
  if (!value || value.startsWith('v1.')) return value;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secretEncryptionKey(), iv);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${body.toString('base64url')}`;
}

export function decryptSecret(stored) {
  const value = String(stored ?? '');
  if (!value.startsWith('v1.')) return value;
  try {
    const [, iv, tag, body] = value.split('.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', secretEncryptionKey(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function hashSecret(value) {
  return crypto.createHash('sha256').update(String(value ?? '')).digest('hex');
}

(function migrateWebhookSecrets() {
  const rows = db.prepare('SELECT id, secret, secret_hash FROM workflows').all();
  for (const row of rows) {
    if (!row.secret) continue;
    if (!row.secret.startsWith('v1.')) {
      db.prepare('UPDATE workflows SET secret = ?, secret_hash = ? WHERE id = ?').run(
        encryptSecret(row.secret), hashSecret(row.secret), row.id,
      );
    } else if (!row.secret_hash) {
      const plain = decryptSecret(row.secret);
      if (plain) db.prepare('UPDATE workflows SET secret_hash = ? WHERE id = ?').run(hashSecret(plain), row.id);
    }
  }
})();

export function parseJson(value, fallback = null) {
  if (value == null || value === '') return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function transaction(fn) {
  return db.transaction(fn)();
}
