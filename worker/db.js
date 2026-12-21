const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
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
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'user',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS team_members (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('Owner', 'Member')),
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (team_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS team_invites (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS channel_members (
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (channel_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS channel_prefs (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    muted INTEGER NOT NULL DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, channel_id)
  )`,
  `CREATE TABLE IF NOT EXISTS workflows (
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
  )`,
  `CREATE TABLE IF NOT EXISTS alerts (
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
  )`,
  `CREATE TABLE IF NOT EXISTS runs (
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
  )`,
  `CREATE TABLE IF NOT EXISTS card_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_id INTEGER NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    action_id TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS audits (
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
  )`,
  `CREATE TABLE IF NOT EXISTS webhook_rate (
    workflow_id TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS auth_rate (
    key TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS app_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    email TEXT NOT NULL,
    comment TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    delivered_at INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS feedback_rate (
    key TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)',
  'CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)',
  'CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members(user_id)',
  'CREATE INDEX IF NOT EXISTS idx_team_members_team ON team_members(team_id)',
  'CREATE INDEX IF NOT EXISTS idx_invites_token ON team_invites(token)',
  'CREATE INDEX IF NOT EXISTS idx_channels_team ON channels(team_id, created_at)',
  'CREATE INDEX IF NOT EXISTS idx_channel_members_user ON channel_members(user_id, channel_id)',
  'CREATE INDEX IF NOT EXISTS idx_channel_prefs_user ON channel_prefs(user_id, channel_id)',
  'CREATE INDEX IF NOT EXISTS idx_workflows_team ON workflows(team_id, updated_at)',
  'CREATE INDEX IF NOT EXISTS idx_workflows_channel ON workflows(channel_id, created_at)',
  'CREATE INDEX IF NOT EXISTS idx_alerts_channel_id ON alerts(channel_id, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_alerts_workflow ON alerts(workflow_id)',
  'CREATE INDEX IF NOT EXISTS idx_runs_workflow_id ON runs(workflow_id, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_runs_alert ON runs(alert_id)',
  'CREATE INDEX IF NOT EXISTS idx_card_submissions_alert ON card_submissions(alert_id, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_audits_team_id ON audits(team_id, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_feedback_pending ON feedback(delivered_at, created_at)',
];

const enc = new TextEncoder();

function b64url(bytes) {
  let binary = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(value) {
  const padded = String(value).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (String(value).length % 4)) % 4);
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

export async function hashSecret(value) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(value ?? '')));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function secretKey(env) {
  let material = env.APP_SECRET;
  if (!material) {
    const row = await env.DB.prepare('SELECT value FROM app_config WHERE key = ?').bind('secret_key').first();
    if (row?.value) {
      material = row.value;
    } else {
      material = b64url(crypto.getRandomValues(new Uint8Array(32)));
      try {
        await env.DB.prepare('INSERT INTO app_config (key, value) VALUES (?, ?)').bind('secret_key', material).run();
      } catch { /* another isolate created it */ }
    }
  }
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(material)));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// Webhook secrets are stored as an AES-256-GCM ciphertext for Owner display, and as a
// SHA-256 hash (secret_hash) for constant-time verification.
export async function encryptSecret(env, plain) {
  const value = String(plain ?? '');
  if (!value || value.startsWith('v1.')) return value;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await secretKey(env), enc.encode(value));
  return `v1.${b64url(iv)}.${b64url(body)}`;
}

export async function decryptSecret(env, stored) {
  const value = String(stored ?? '');
  if (!value.startsWith('v1.')) return value;
  try {
    const [, iv, body] = value.split('.');
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(iv) }, await secretKey(env), fromB64url(body));
    return new TextDecoder().decode(plain);
  } catch {
    return '';
  }
}

async function migrateSecurity(env) {
  try {
    const info = await env.DB.prepare('PRAGMA table_info(workflows)').all();
    const cols = new Set((info.results || []).map((c) => c.name));
    const additions = [
      ['secret_hash', "TEXT NOT NULL DEFAULT ''"],
      ['require_header', 'INTEGER NOT NULL DEFAULT 0'],
      ['header_secret_hash', "TEXT NOT NULL DEFAULT ''"],
    ];
    for (const [name, ddl] of additions) {
      if (cols.has(name)) continue;
      try {
        await env.DB.prepare(`ALTER TABLE workflows ADD COLUMN ${name} ${ddl}`).run();
      } catch (error) {
        if (!/duplicate column/i.test(String(error?.message || ''))) throw error;
      }
    }
    const rows = await env.DB.prepare('SELECT id, secret, secret_hash FROM workflows').all();
    for (const row of rows.results || []) {
      if (!row.secret) continue;
      if (!row.secret.startsWith('v1.')) {
        const hash = row.secret_hash || await hashSecret(row.secret);
        const stored = await encryptSecret(env, row.secret);
        await env.DB.prepare('UPDATE workflows SET secret = ?, secret_hash = ? WHERE id = ?').bind(stored, hash, row.id).run();
      } else if (!row.secret_hash) {
        const plain = await decryptSecret(env, row.secret);
        if (plain) await env.DB.prepare('UPDATE workflows SET secret_hash = ? WHERE id = ?').bind(await hashSecret(plain), row.id).run();
      }
    }
  } catch (error) {
    console.warn('[flowteams] security migration skipped:', error?.message || error);
  }
}

// Admin role, account status and TOTP fields on existing databases. This runs in its own
// function so an unrelated workflow-secret migration can never skip these columns.
async function migrateAdmin(env) {
  const tableColumns = async (table) => {
    const result = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
    return new Set((result.results || []).map((c) => c.name));
  };
  const userCols = await tableColumns('users');
  const userAdditions = [
    ['role', "TEXT NOT NULL DEFAULT 'user'"],
    ['disabled', 'INTEGER NOT NULL DEFAULT 0'],
    ['totp_secret', "TEXT NOT NULL DEFAULT ''"],
    ['totp_pending', "TEXT NOT NULL DEFAULT ''"],
    ['totp_enabled', 'INTEGER NOT NULL DEFAULT 0'],
  ];
  for (const [name, ddl] of userAdditions) {
    if (userCols.has(name)) continue;
    try {
      await env.DB.prepare(`ALTER TABLE users ADD COLUMN ${name} ${ddl}`).run();
    } catch (error) {
      if (!/duplicate column/i.test(String(error?.message || ''))) throw error;
    }
  }
  const sessionCols = await tableColumns('sessions');
  if (!sessionCols.has('role')) {
    try {
      await env.DB.prepare("ALTER TABLE sessions ADD COLUMN role TEXT NOT NULL DEFAULT 'user'").run();
    } catch (error) {
      if (!/duplicate column/i.test(String(error?.message || ''))) throw error;
    }
  }
}

let schemaPromise = null;

export function ensureSchema(env) {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await env.DB.batch(SCHEMA.map((statement) => env.DB.prepare(statement)));
      await migrateAdmin(env);
      await migrateSecurity(env);
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}

export async function one(env, sql, ...params) {
  return env.DB.prepare(sql).bind(...params).first();
}

export async function many(env, sql, ...params) {
  const result = await env.DB.prepare(sql).bind(...params).all();
  return result.results || [];
}

export async function run(env, sql, ...params) {
  return env.DB.prepare(sql).bind(...params).run();
}

export function parseJson(value, fallback = null) {
  if (value == null || value === '') return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}
