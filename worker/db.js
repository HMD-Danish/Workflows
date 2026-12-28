import { noteD1Result, noteReadRows } from './budget.js';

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
    totp_enabled INTEGER NOT NULL DEFAULT 0,
    totp_recovery TEXT NOT NULL DEFAULT '[]',
    notifications_enabled INTEGER NOT NULL DEFAULT 1,
    theme_preference TEXT NOT NULL DEFAULT 'system',
    onboarded INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'user',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ip TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT '',
    last_seen_at INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    privacy TEXT NOT NULL DEFAULT 'private',
    avatar_color TEXT NOT NULL DEFAULT '',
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
    post_permission TEXT NOT NULL DEFAULT 'everyone',
    archived INTEGER NOT NULL DEFAULT 0,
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
    notification_level TEXT NOT NULL DEFAULT 'all',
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
    signing_secret TEXT NOT NULL DEFAULT '',
    require_signature INTEGER NOT NULL DEFAULT 0,
    ip_allowlist TEXT NOT NULL DEFAULT '[]',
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
  `CREATE TABLE IF NOT EXISTS alert_reactions (
    alert_id INTEGER NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (alert_id, user_id, emoji)
  )`,
  `CREATE TABLE IF NOT EXISTS alert_replies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_id INTEGER NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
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
  `CREATE TABLE IF NOT EXISTS metric_summaries (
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
  )`,
  `CREATE TABLE IF NOT EXISTS health_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    checked_at INTEGER NOT NULL,
    ok INTEGER NOT NULL DEFAULT 0,
    status_code INTEGER NOT NULL DEFAULT 0,
    latency_ms REAL,
    source TEXT NOT NULL DEFAULT 'admin',
    detail TEXT NOT NULL DEFAULT ''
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
  `CREATE TABLE IF NOT EXISTS write_budget (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    day TEXT NOT NULL,
    rows INTEGER NOT NULL DEFAULT 0,
    writers TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS alert_counters (
    workflow_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    alert_id INTEGER,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (workflow_id, fingerprint, window_start)
  )`,
  `CREATE TABLE IF NOT EXISTS cleanup_runs (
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
  )`,
  `CREATE TABLE IF NOT EXISTS cleanup_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    day TEXT NOT NULL DEFAULT '',
    writes INTEGER NOT NULL DEFAULT 0,
    last_run_at INTEGER,
    last_status TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS cleanup_exports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at INTEGER NOT NULL,
    day TEXT NOT NULL,
    rule TEXT NOT NULL DEFAULT '',
    rows INTEGER NOT NULL DEFAULT 0,
    bytes INTEGER NOT NULL DEFAULT 0,
    format TEXT NOT NULL DEFAULT 'json',
    payload TEXT NOT NULL DEFAULT '[]'
  )`,
  'CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)',
  'CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members(user_id)',
  'CREATE INDEX IF NOT EXISTS idx_team_members_team ON team_members(team_id)',
  'CREATE INDEX IF NOT EXISTS idx_channels_team ON channels(team_id, created_at)',
  'CREATE INDEX IF NOT EXISTS idx_channel_members_user ON channel_members(user_id, channel_id)',
  'CREATE INDEX IF NOT EXISTS idx_workflows_team ON workflows(team_id, updated_at)',
  'CREATE INDEX IF NOT EXISTS idx_workflows_channel ON workflows(channel_id, created_at)',
  'CREATE INDEX IF NOT EXISTS idx_alerts_channel_id ON alerts(channel_id, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_runs_workflow_id ON runs(workflow_id, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_alert_reactions_alert ON alert_reactions(alert_id)',
  'CREATE INDEX IF NOT EXISTS idx_alert_replies_alert ON alert_replies(alert_id, id)',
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
// Stable server material for derived tokens (e.g. unsubscribe links). Read-only unless
// the database has no key yet; a missing key is created once and kept in app_config.
export async function appSecretMaterial(env) {
  if (env.APP_SECRET) return String(env.APP_SECRET);
  const row = await env.DB.prepare('SELECT value FROM app_config WHERE key = ?').bind('secret_key').first();
  if (row?.value) return row.value;
  const material = b64url(crypto.getRandomValues(new Uint8Array(32)));
  try {
    await env.DB.prepare('INSERT INTO app_config (key, value) VALUES (?, ?)').bind('secret_key', material).run();
  } catch { /* another isolate created it */ }
  return material;
}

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

const SCHEMA_VERSION = '2026-12-28-onboarding-flag-v1';
const CORE_TABLES = [
  'users', 'sessions', 'teams', 'team_members', 'team_invites', 'channels', 'channel_members',
  'channel_prefs', 'workflows', 'alerts', 'runs', 'card_submissions', 'audits', 'app_config', 'feedback',
];
const OBSOLETE_INDEXES = [
  'idx_sessions_expires', 'idx_invites_token', 'idx_channel_prefs_user', 'idx_alerts_workflow',
  'idx_runs_alert', 'idx_card_submissions_alert', 'idx_audits_team_id', 'idx_feedback_pending',
];
const EXTRA_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS oauth_states (
    state_hash TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    verifier TEXT NOT NULL DEFAULT '',
    nonce TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT 'login',
    user_id TEXT NOT NULL DEFAULT '',
    next TEXT NOT NULL DEFAULT '/app/alerts',
    payload TEXT NOT NULL DEFAULT '',
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_identities (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    provider_user_id TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    email_verified INTEGER NOT NULL DEFAULT 0,
    access_token TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(provider, provider_user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS passkeys (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    credential_id TEXT NOT NULL UNIQUE,
    public_key TEXT NOT NULL,
    counter INTEGER NOT NULL DEFAULT 0,
    transports TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT 'Passkey',
    backed_up INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS webauthn_challenges (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    challenge TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS known_devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    UNIQUE(user_id, fingerprint)
  )`,
  `CREATE TABLE IF NOT EXISTS notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'security',
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    read_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS auth_rate (
    key TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL,
    requested_ip TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS write_budget (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    day TEXT NOT NULL,
    rows INTEGER NOT NULL DEFAULT 0,
    writers TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS alert_counters (
    workflow_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    alert_id INTEGER,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (workflow_id, fingerprint, window_start)
  )`,
  `CREATE TABLE IF NOT EXISTS cleanup_runs (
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
  )`,
  `CREATE TABLE IF NOT EXISTS cleanup_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    day TEXT NOT NULL DEFAULT '',
    writes INTEGER NOT NULL DEFAULT 0,
    last_run_at INTEGER,
    last_status TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS cleanup_exports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at INTEGER NOT NULL,
    day TEXT NOT NULL,
    rule TEXT NOT NULL DEFAULT '',
    rows INTEGER NOT NULL DEFAULT 0,
    bytes INTEGER NOT NULL DEFAULT 0,
    format TEXT NOT NULL DEFAULT 'json',
    payload TEXT NOT NULL DEFAULT '[]'
  )`,
  `CREATE TABLE IF NOT EXISTS metric_summaries (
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
  )`,
  `CREATE TABLE IF NOT EXISTS health_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    checked_at INTEGER NOT NULL,
    ok INTEGER NOT NULL DEFAULT 0,
    status_code INTEGER NOT NULL DEFAULT 0,
    latency_ms REAL,
    source TEXT NOT NULL DEFAULT 'admin',
    detail TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS maintenance_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL DEFAULT 'FlowTeams is being updated',
    message TEXT NOT NULL DEFAULT '',
    estimated_end INTEGER,
    status_line TEXT NOT NULL DEFAULT '',
    webhook_mode TEXT NOT NULL DEFAULT 'keep',
    schedule_start INTEGER,
    schedule_end INTEGER,
    max_subscribers INTEGER NOT NULL DEFAULT 500,
    updated_at INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS subscribers (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending',
    notify_releases INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    confirmed_at INTEGER,
    confirm_token_hash TEXT NOT NULL DEFAULT '',
    unsubscribe_token_hash TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS releases (
    id TEXT PRIMARY KEY,
    version TEXT NOT NULL,
    title TEXT NOT NULL,
    date TEXT NOT NULL DEFAULT '',
    author_id TEXT,
    author_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft',
    hidden INTEGER NOT NULL DEFAULT 0,
    needs_maintenance INTEGER NOT NULL DEFAULT 0,
    correction_of TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    published_at INTEGER,
    published_by TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS release_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    text TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS subscriber_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subscriber_id TEXT NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    release_id TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS email_sends (
    day TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS alert_reactions (
    alert_id INTEGER NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (alert_id, user_id, emoji)
  )`,
  `CREATE TABLE IF NOT EXISTS alert_replies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_id INTEGER NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_alert_reactions_alert ON alert_reactions(alert_id)',
  'CREATE INDEX IF NOT EXISTS idx_alert_replies_alert ON alert_replies(alert_id, id)',
  'CREATE INDEX IF NOT EXISTS idx_subscribers_status ON subscribers(status, created_at)',
  'CREATE INDEX IF NOT EXISTS idx_subscriber_queue_kind ON subscriber_queue(kind, id)',
  'CREATE INDEX IF NOT EXISTS idx_releases_status ON releases(status, hidden, published_at)',
  'CREATE INDEX IF NOT EXISTS idx_release_items_release ON release_items(release_id, position)',
];

let schemaPromise = null;
let schemaChecked = false;


const SEED_RELEASE_VERSION = '1.2.0';
const SEED_RELEASE_ITEMS = [
  ['new', 'Maintenance mode with a calm glass screen.', 'Admins can show a friendly maintenance page with an optional countdown, a status line and a subscribe form. Admins keep full access and see a banner with a Turn off button.'],
  ['new', 'Subscribe for updates.', 'Visitors can ask for an email when FlowTeams is back and when new releases are published. Every email has a one-click unsubscribe link.'],
  ["new", "A \"What's new\" page in the profile menu.", 'Published release notes appear in a glass sheet, newest first. A small dot marks unseen news and a single popup shows the newest release once.'],
  ['improved', 'New admin pages for maintenance, subscribers and releases.', 'Admins can edit maintenance details, see subscriber counts and search, and write release notes with a live preview.'],
  ['improved', 'Webhook alerts are protected during maintenance.', 'Admins choose to keep receiving alerts or pause webhooks with a Retry-After response so senders retry later.'],
  ['security', 'Sensitive admin changes ask for your password again.', 'Turning maintenance on or off, publishing releases and deleting subscribers are re-authenticated and written to the audit log.'],
];

// First draft for this release. Runs once per database and never overwrites user data.
async function seedReleaseDraft(env) {
  try {
    const done = await env.DB.prepare('SELECT value FROM app_config WHERE key = ?').bind('release_seed_v1_2_0').first();
    if (done?.value) return;
    const existing = await env.DB.prepare('SELECT id FROM releases WHERE version = ?').bind(SEED_RELEASE_VERSION).first();
    if (!existing) {
      const now = Date.now();
      const id = 'rel_seed_v120';
      await env.DB.prepare('INSERT INTO releases (id, version, title, date, author_id, author_name, status, hidden, needs_maintenance, correction_of, created_at, updated_at, published_at, published_by) VALUES (?, ?, ?, ?, NULL, ?, ?, 0, ?, ?, ?, ?, NULL, ?)')
        .bind(id, SEED_RELEASE_VERSION, 'Maintenance mode, Subscribe for updates and Release notes', '2026-12-25', 'Freebuff builder', 'draft', 1, '', now, now, '').run();
      let position = 0;
      for (const [category, text, description] of SEED_RELEASE_ITEMS) {
        await env.DB.prepare('INSERT INTO release_items (release_id, category, text, description, position) VALUES (?, ?, ?, ?, ?)')
          .bind(id, category, text, description, position).run();
        position += 1;
      }
    }
    await env.DB.prepare("INSERT INTO app_config (key, value) VALUES ('release_seed_v1_2_0', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  } catch (error) {
    console.warn('[flowteams] release seed skipped:', error?.message || error);
  }
}

async function migrateFeatureColumns(env) {
  const addCols = async (table, additions) => {
    const info = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
    const cols = new Set((info.results || []).map((c) => c.name));
    for (const [name, ddl] of additions) {
      if (cols.has(name)) continue;
      try { await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`).run(); } catch (error) {
        if (!/duplicate column/i.test(String(error?.message || ''))) throw error;
      }
    }
  };
  await addCols('teams', [['description', "TEXT NOT NULL DEFAULT ''"], ['privacy', "TEXT NOT NULL DEFAULT 'private'"], ['avatar_color', "TEXT NOT NULL DEFAULT ''"]]);
  await addCols('channels', [['post_permission', "TEXT NOT NULL DEFAULT 'everyone'"], ['archived', 'INTEGER NOT NULL DEFAULT 0']]);
  await addCols('channel_prefs', [['notification_level', "TEXT NOT NULL DEFAULT 'all'"]]);
  await addCols('users', [['totp_recovery', "TEXT NOT NULL DEFAULT '[]'"], ['notifications_enabled', 'INTEGER NOT NULL DEFAULT 1'], ['theme_preference', "TEXT NOT NULL DEFAULT 'system'"], ['onboarded', 'INTEGER NOT NULL DEFAULT 1']]);
  await addCols('sessions', [
    ['ip', "TEXT NOT NULL DEFAULT ''"], ['user_agent', "TEXT NOT NULL DEFAULT ''"],
    ['city', "TEXT NOT NULL DEFAULT ''"], ['country', "TEXT NOT NULL DEFAULT ''"], ['last_seen_at', 'INTEGER NOT NULL DEFAULT 0'],
  ]);
  await addCols('workflows', [
    ['signing_secret', "TEXT NOT NULL DEFAULT ''"], ['require_signature', 'INTEGER NOT NULL DEFAULT 0'],
    ['ip_allowlist', "TEXT NOT NULL DEFAULT '[]'"],
  ]);
  // New tables for OAuth, passkeys, devices and notices (also on existing databases).
  for (const statement of EXTRA_SCHEMA) {
    if (!/CREATE TABLE IF NOT EXISTS (oauth_|passkeys|webauthn_challenges|known_devices|notices)/.test(statement)) continue;
    try { await env.DB.prepare(statement).run(); } catch (error) {
      if (!/already exists/i.test(String(error?.message || ''))) throw error;
    }
  }
}

async function coreSchemaReady(env) {
  try {
    const marks = CORE_TABLES.map(() => '?').join(',');
    const tableRow = await env.DB.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN (${marks})`)
      .bind(...CORE_TABLES).first();
    if ((tableRow?.n || 0) < CORE_TABLES.length) return false;
    const cols = async (table) => new Set(((await env.DB.prepare(`PRAGMA table_info(${table})`).all()).results || []).map((c) => c.name));
    const workflowCols = await cols('workflows');
    if (!['secret_hash', 'require_header', 'header_secret_hash', 'signing_secret', 'require_signature', 'ip_allowlist'].every((name) => workflowCols.has(name))) return false;
    const userCols = await cols('users');
    if (!['role', 'disabled', 'totp_secret', 'totp_pending', 'totp_enabled', 'totp_recovery'].every((name) => userCols.has(name))) return false;
    const sessionCols = await cols('sessions');
    if (!['role', 'ip', 'user_agent', 'city', 'country', 'last_seen_at'].every((name) => sessionCols.has(name))) return false;
    return true;
  } catch {
    return false;
  }
}

async function prepareExistingSchema(env) {
  const statements = [
    ...EXTRA_SCHEMA.map((statement) => env.DB.prepare(statement)),
    ...OBSOLETE_INDEXES.map((name) => env.DB.prepare(`DROP INDEX IF EXISTS ${name}`)),
    env.DB.prepare("INSERT INTO app_config (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(SCHEMA_VERSION),
  ];
  await env.DB.batch(statements);
}

export function ensureSchema(env) {
  if (schemaChecked) return Promise.resolve();
  if (!schemaPromise) {
    schemaPromise = (async () => {
      // One cheap read per cold isolate. Existing databases are checked for their
      // columns and marked once instead of replaying the full DDL batch on every start.
      let version = '';
      try {
        const row = await env.DB.prepare('SELECT value FROM app_config WHERE key = ?').bind('schema_version').first();
        version = row?.value || '';
      } catch { /* fresh database */ }
      if (version === SCHEMA_VERSION) {
        schemaChecked = true;
        return;
      }
      if (await coreSchemaReady(env)) {
        await prepareExistingSchema(env);
        await migrateFeatureColumns(env);
        await seedReleaseDraft(env);
        schemaChecked = true;
        return;
      }
      await env.DB.batch(SCHEMA.map((statement) => env.DB.prepare(statement)));
      await env.DB.batch(EXTRA_SCHEMA.map((statement) => env.DB.prepare(statement)));
      await migrateAdmin(env);
      await migrateSecurity(env);
      await migrateFeatureColumns(env);
      await env.DB.batch([
        ...OBSOLETE_INDEXES.map((name) => env.DB.prepare(`DROP INDEX IF EXISTS ${name}`)),
        env.DB.prepare("INSERT INTO app_config (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(SCHEMA_VERSION),
      ]);
      await seedReleaseDraft(env);
      schemaChecked = true;
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}

export async function one(env, sql, ...params) {
  const result = await env.DB.prepare(sql).bind(...params).first();
  if (/^\s*SELECT\b/i.test(sql)) noteReadRows(result ? 1 : 0);
  return result;
}

export async function many(env, sql, ...params) {
  const result = await env.DB.prepare(sql).bind(...params).all();
  if (/^\s*SELECT\b/i.test(sql)) noteReadRows(Number(result?.meta?.rows_read) || (result?.results?.length || 0));
  return result.results || [];
}

export async function run(env, sql, ...params) {
  const result = await env.DB.prepare(sql).bind(...params).run();
  await noteD1Result(env, sql, result);
  return result;
}

export function parseJson(value, fallback = null) {
  if (value == null || value === '') return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}
