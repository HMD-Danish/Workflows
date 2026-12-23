# Safe automatic cleanup

Last updated: 21 December 2026. This document describes the data-retention job in **Admin > System > Data retention** and its implementation in `shared/cleanup-policy.js`, `server/cleanup.js` and `worker/cleanup.js`. It contains no secrets.

## What cleanup may and may not delete

The allow-list is hardcoded in `shared/cleanup-policy.js`. Settings in the browser can change retention periods, the 24-hour alert exception and the kill switch, but cannot change the lists, set a period to zero or add a protected table.

**Cleanable tables and rules**

| Rule | Table(s) | Default retention | Notes |
| --- | --- | --- | --- |
| `old_alerts` | `alerts` | 30 days | Keeps the newest 200 alerts per channel and every new-account alert. Alerts newer than 24 hours stay unless an admin turns on the recent-alert option. |
| `old_runs` | `runs` | 30 days | Keeps runs attached to kept alerts and run history for the newest alerts. |
| `failed_webhook_attempts` | `runs` | 14 days | Runs with a 4xx/5xx status or an error. |
| `old_card_submissions` | `card_submissions` | 30 days | Adaptive Card form submissions. |
| `security_events` | `audits` | 30 days | Only `security.*` events. Admin, role, sign-in, team, channel, workflow and invite audits stay. |
| `ip_counters` | `auth_rate`, `webhook_rate` | 30 days | Expired rate-limit counter rows. |
| `rate_limit_rows` | `feedback_rate` | 1 day | Stale feedback rate-limit rows. |
| `alert_counters` | `alert_counters` | 1 day | Old grouping counter rows. |
| `notification_delivery_logs` | `notification_log` | 7 days | Skipped when the optional table does not exist. |
| `expired_password_reset_tokens` | `password_reset_tokens` | expired immediately | Optional table; skipped when absent. |
| `expired_sessions` | `sessions` | expired immediately | Active sessions are never deleted. |
| `test_data` | `alerts`, `runs` | 7 days | TEST-/flood-test markers only, still respecting the newest 200 alerts and protected records. |
| `orphan_rows` | `alerts`, `runs`, `card_submissions`, `alert_counters`, `webhook_rate` | 7 days | Rows whose parent channel, workflow or alert no longer exists. |
| `old_cleanup_exports` | `cleanup_exports` | 7 days | Old compact export payloads. |

**Never deleted**

`users`, `teams`, `team_members`, `team_invites`, `channels`, `channel_members`, `channel_prefs`, `workflows`, `feedback`, `app_config`, `write_budget`, `cleanup_runs`, `cleanup_state`, webhook secrets/signatures, admin/role/sign-in audits and new-account records (alerts in `#new-accounts` or from a workflow named `new-account`). Any new table is protected by default because cleanup only touches tables in `CLEANABLE_TABLE_RULES`.

## Settings

Retention periods are edited in **Admin > System > Data retention**. Every period has a minimum of at least 1 day (alerts allow 0.25 day) and a maximum. Zero and negative values are rejected or clamped. Saving settings, changing the kill switch and manual runs are written to the admin audit log (`admin.cleanup.settings_updated`, `admin.cleanup.kill_switch`, `admin.cleanup.run`).

- **Kill switch** (`enabled=false`): stops automatic and manual cleanup immediately.
- **Allow deleting alerts newer than 24 hours** (`allowRecentAlerts=false` by default): off keeps alerts from the last 24 hours even when older than the alert period.
- Storage and cleanup write budget are read-only indicators.

## Write budget, batches and pressure mode

- Cleanup may use at most **5% of the daily write limit** (`CLEANUP_WRITE_BUDGET` overrides). On the default 20,000-row allowance this is 1,000 write units per day; a table write also counts its indexed columns.
- It deletes oldest cleanable rows in **200-row batches**, re-reading rows right before deleting and deleting by primary key in a transaction.
- **Pressure mode** starts at **80% database storage** and deletes oldest cleanable rows until storage is below **70%**.
- It stops at the cleanup write budget, records `behind`/cannot-keep-up state, posts a system-health warning, and continues on the next UTC day.
- One daily job runs; it is skipped when the main daily write budget is paused.
- Every rule run is logged in `cleanup_runs` with time, rule, rows, reason and writes used.

## Deleted-alert exports

Before a bulk alert delete, a compact JSON export of deleted alert summaries (`title`, incident, status, severity, channel, workflow, timestamps; no full payload/card) is stored in `cleanup_exports` (7-day default retention) when storage allows. If storage cannot hold it, the preview shows a permanent-deletion warning and the run proceeds without an export. Exports are downloaded from `GET /api/admin/cleanup/export`.

## Tests

`node tests/cleanup-test.mjs` covers every cleanable and protected table, dry run, real run, newest-200 alerts per channel, 24-hour exception, export, logs, system-health summary, kill switch, settings validation, write budget stop, next-day continuation, and concurrent webhooks plus cleanup. `node tests/db-writes-test.mjs` covers the write budget, 70/90% modes and webhook `503 + Retry-After`.

Limitations: cleanup runs against local SQLite in tests; the Worker/D1 engine mirrors it and is bundled with `npm run build:sites`, but live D1 execution is blocked while the Freebuff hosting allowance is paused.


## Reset tokens and retention (22 December 2026)

- `password_reset_tokens` rows are single-use and expire after 30 minutes; requesting a new link invalidates older tokens for the same user.
- `auth_rate` rows track per-IP and per-email forgot-password limits (5 per hour). They contain no passwords or token values.
- Cleanup settings and the kill switch are unchanged; use Admin > System > Retention and cleanup for dry run and manual run. The new monitoring dashboard reads cleanup status but does not change it.
- **v1.0.0 (23 December 2026):** no cleanup-policy code changed. Demo team/channel/workflow/alerts from the release smoke test were deleted through the production API. Leftover demo and test-suite accounts remain on production because the API has no account self-delete and no production admin credentials are available; remove them with Admin → Users → Delete user or with `scripts/cleanup-test-data.mjs` against an authorised database export. Local `/tmp` capture data and the local Node test databases are not committed.
