# Database writes, limits and the write budget

Last updated: 21 December 2026. This document records why Freebuff Sites paused the app for **“free daily database rows written limit reached”**, what changed, the measured before/after row counts, and what to do if usage ever outgrows the free allowance. It contains no secrets.

> **Current status (22 December 2026):** the write fixes and monitoring build are deployed to production (`https://workflows.freebuff.site`, bundle `assets/index-RPeE0FQz.js`, deployed `2026-12-22T20:01:41Z`) and `/api/health` is `ok`. Local `tests/measure-writes.mjs` rechecked read-only page loads: 25 authenticated `GET /api/bootstrap` calls and 60 `GET /api/health` calls wrote **0 data rows / 0 estimated D1 rows**. The Worker now keeps the per-workflow webhook rate counter in D1 (`webhook_rate`, one upsert per valid webhook request, about one extra row write per webhook alert) and failed sign-in counters in D1 (`auth_rate`, one upsert per failed sign-in, deleted on a successful sign-in), so both limits hold across Worker isolates. The Sites quota snapshot seen on 22 December was cached at `19:32:40Z` (`dailyD1Writes` 120 / 20,000, `d1Writes` 49,178 / 200,000), so writes made after that time could not be read from the panel during this test round.

## 1. Cause first

### How Freebuff counts rows written and when it resets

Freebuff Sites runs the app on Cloudflare D1. Its site quota is the D1 quota for the owner account (shared by all of that owner's sites and environments).

- **Freebuff docs** (`https://docs.freebuff.page/limits-and-invocations`): **10,000 rows written per day** and **100,000 per month**, daily reset at **00:00 UTC**. The docs point to Cloudflare's D1 definitions.
- **Live account allowance** checked through Sites inspect for both preview and production on 21 December 2026: `dailyD1Writes` limit **20,000**, used **20,041** (exhausted), `monthlyD1Writes` limit **200,000**, used **49,058**; `dailyRequests` 3,601 / 20,000. Reset: `2026-12-22T00:00:00Z`. The app therefore defaults its budget meter to **20,000** and accepts `WRITE_DAILY_LIMIT` to match the plan page if it shows 10,000.
- **Cloudflare D1 billing definitions** (`https://developers.cloudflare.com/d1/platform/pricing/`, verified 21 December 2026):
  - **Rows written** counts every `INSERT`, `UPDATE` and `DELETE` row. An insert of 10 rows counts as 10.
  - **Indexes count too:** writing a column covered by an index writes one row to the table and one to each affected index. A column update that touches two indexes costs up to 3 rows written. Deleting also removes index entries.
  - **Row size and column count do not matter:** a 1 KB row and a 100 KB row each count as one row. That is why moving detail into JSON columns does not reduce the row count, but avoiding extra rows and extra indexes does.
  - **DDL** (`CREATE`, `ALTER`, `DROP`, index creation) may count as a mix of rows read and rows written.
  - **Batches** still count every row in every statement.
  - **Daily reset is 00:00 UTC** (monthly resets on the subscription renewal date).
  - D1 exposes the exact per-query count in `meta.rows_written`; the Worker budget uses that value when present.

### Production last-day data we could and could not read

The site was already suspended when this task started, so its D1 database could not be queried and the repo has no Wrangler/D1 credentials or query logs. Freebuff inspect exposes only account totals (above), not rows per table or per route. **The ranked tables below are therefore reconstructed from the full code audit and from an instrumented local run of the same workloads**, with conservative D1-style index accounting (every index on the changed table is counted). They are not a claim of exact production per-table counts.

### Ranked write paths (before the fix)

Measured with `tests/measure-writes.mjs` on the unmodified code: SQLite triggers counted every data row changed, then each row was multiplied by `1 + indexes on that table` to estimate D1 rows written. The table ranks the code paths that wrote in the benchmark workloads.

| Rank | Code path / route | Tables touched | Data rows | Est. D1 rows | Why it was high |
| --- | --- | --- | ---: | ---: | --- |
| 1 | Webhook alert delivery and run history (`POST /api/hooks/...`, test alert, Run now, Resubmit) | `alerts`, `runs`, `workflows` | 101 | 599 | Every accepted alert wrote an alert row, a run row and a workflow `last_run_at` update; alerts with no incident number did a second `UPDATE`; retention `DELETE`s ran on every alert; indexes added writes to each insert/update. |
| 2 | Failed, rejected and rate-limited webhook requests (`POST /api/hooks/...`) | `runs` | 30 + 50 | 243 | `recordRun()` inserted a run row for every 4xx/429 failure. A burst of 150 bad requests created 30 failure rows (the remaining 120 hit the IP lockout and still returned 429); flood tests left many more. |
| 3 | Schema bootstrap on Worker cold starts (`ensureSchema` in `worker/db.js`) | DDL / `workflows` | — | — | Every cold isolate replayed the full 31-statement DDL batch plus admin/security migrations. DDL may count as rows written. Exact count is not exposed by Freebuff inspect; fixed after caching a schema marker. |
| 4 | Sign-in / sign-up / session lookup (`POST /api/auth/login`, `/signup`, any authenticated GET) | `sessions`, `audits` | 11 + lookups | 60+ | Each sign-in inserted a session and an audit row; every sign-in also deleted expired sessions; invalid session lookups deleted the session row; Worker auth counters were database rows. |
| 5 | Rate-limit and failed-login counters (Worker `auth_rate`, `webhook_rate`, `feedback_rate`) | rate tables | per request | per request | Before the Worker used `INSERT ... ON CONFLICT DO UPDATE` + `SELECT` for webhook IP, workflow rate, auth rate and feedback rate on every request. This is the classic one-row-per-request pattern. |
| 6 | Feedback flow and retries (`POST /api/feedback`, retry timer) | `feedback_rate`, `feedback` | 2–4 per submit/attempt | 6–10+ | Two feedback-rate upserts per submission, feedback insert plus `attempts` update, and failed forwards retried up to 8 times while updating `attempts` on every try. |
| 7 | New-account flow (`POST /api/auth/signup` → `new-account` workflow) | `users`, `sessions`, `audits`, `alerts`, `runs`, `workflows` | 7 | 22 | Same alert/run/workflow cost as a webhook alert, plus user, session and audit rows; the alert also did an incident-number update. |
| 8 | Leftover test data | all tables | persisted | persisted | Live/admin/feedback/flood suites created `@example.com` accounts, teams, channels, workflows, alerts, runs and feedback; retention ran inline on delivery and could not remove rows that were still recent. |

**Per-table baseline across the measured workloads (before):**

| Table | Rows changed | Est. D1 rows |
| --- | ---: | ---: |
| `runs` | 81 | 243 |
| `workflows` | 51 | 204 |
| `alerts` | 52 | 156 |
| `sessions` | 11 | 44 |
| `audits` | 12 | 22 |
| `feedback` | 2 | 6 |
| `feedback_rate` | 2 | 4 |
| `users` | 1 | 3 |

Checks requested in the brief:

- **Retry loops / runaway jobs:** no background cron in Node besides the feedback retry timer; it retried failed rows every 60 s and opportunistically on every submit, up to 8 attempts. The Worker only retried on requests. No alert→notification→alert loop existed, but the new system-health notice is explicitly deduplicated per day.
- **Health check / uptime monitor:** `/api/health` was already a read-only `SELECT 1`; 60 pings in one simulated hour wrote **0 rows** before and after. The Worker schema bootstrap was the cold-start fixed cost, now a single marker read.
- **Page loads / polling / live updates:** local page loads (25 `/api/bootstrap` calls) wrote 0 rows. Invalid session lookups and disabled/role-mismatched sessions did write a `DELETE` on GET before the fix.
- **Session updates:** there was no `last_seen` column or per-request update; the waste was expired-session deletes on every login and session deletes during read-only session checks. Role changes still require a fresh sign-in.
- **Audit and security events:** sign-in/sign-up audits were meaningful; rate-limit counters and admin feedback reads were extra writes. Webhook/lockout thresholds were only in memory on Node, while the Worker wrote a rate row per request.
- **Run history / alert grouping:** every failure was stored, there was no cap per workflow and duplicates had no counter. Alerts already used one row each, with card/payload stored as JSON text columns in that row.
- **Test data:** `@example.com` accounts and their alerts/runs remained in the database. See the cleanup section.

## 2. What changed to cut writes

All changes are mirrored in `server/*` (Node + SQLite) and `worker/*` (Sites Worker + D1).

### Rate limits and security events

- Node and Worker now keep **webhook IP limits, workflow limits, auth limits, login-failure lockouts and feedback limits in memory** with short expiry windows. No database row per request.
- A security audit event is written **only when a threshold is crossed**, once per incident/window: `security.login_locked`, `security.webhook_locked`, `security.webhook_rate_limited`, `security.webhook_ip_rate_limited`, `security.auth_rate_limited`.
- `auth_rate`, `webhook_rate` and `feedback_rate` tables remain for compatibility but are no longer written on the hot path.

### Sessions

- Session lookup is **read-only**: expired, disabled and role-mismatched sessions are rejected without deleting the row.
- Expired-session cleanup runs at most every **15 minutes** on sign-in (not on GET).
- Session rotation deletes the previous token only at sign-in; sign-out deletes its token. No `last_seen` write is made per request.

### GET, health and uptime

- `/api/health` remains a read-only `SELECT 1`; 60 pings wrote 0 rows.
- Schema bootstrap now checks `app_config.schema_version` once per cold isolate. Existing databases are checked for their core columns once, get only the new tables/obsolete-index drops and one version marker, then skip DDL on later isolates.
- Normal page loads, bootstrap, workflow/alert lists, polling and realtime tickets make no writes.
- Exception kept for security: Admin Feedback **view/export** is an explicit admin action and is logged at most once per admin per hour (the admin suite checks that both actions appear). Page loads and polling never write.

### Alerts, grouping and workflow updates

- One alert is still **one row**, with the sanitised card and raw payload stored in JSON text columns on that row. No extra row per detail field.
- Incident numbers are generated **before** the insert, removing the second `UPDATE alerts` on alerts without an incident number.
- Workflow `last_run_at` is updated at most **once per minute** using a conditional `UPDATE ... WHERE last_run_at IS NULL OR last_run_at <= ?`.
- Repeat counter `alert_counters`: repeated fingerprints (same workflow, incident, title, severity, status) are counted in memory. A counter row is written at most **once per minute per group**, and stale groups flush together in one SQLite transaction / one D1 batch. Unique alerts do not write counter rows. Counters for an unfinished minute are dropped on isolate restart, which is acceptable for a grouping counter.
- Retention no longer runs inline on every alert.

### Run history, audits and notifications

- **Failures are sampled:** `recordRun()` writes at most one row per workflow + status + error per minute. Successful alert runs are still recorded in normal mode (resubmit still works). This is why 150 rapid failing requests went from 30 run rows to 1, plus one security event.
- **Cap per workflow:** daily retention removes runs beyond the newest **200 per workflow** (100 deletes per pass).
- **Low-write mode (≥90%)** pauses run-history inserts entirely and drops most routine audits (keeps `security.*`, `admin.*` and `auth.signin/signup/signout`, samples the rest 1 in 10). Alert inserts, webhook handling and sign-in continue.
- **Retries:** feedback forwarding is limited to **3 attempts** with exponential backoff (60 s, 120 s, 240 s) tracked in memory; each attempt updates the same feedback row, never inserts new rows. The opportunistic retry on a new submission is still bounded by the 3-attempt cap so the existing retry test passes.
- **Feedback without a configured target** stores one row and skips the pointless failure `UPDATE`.
- `notifySystemHealth()` posts at most one `SYSTEM-WRITES-<UTC day>` alert per day to an optional active workflow targeting a channel named `system-health`, and checks for an existing alert first. System-health alerts never trigger another notification, so loops cannot form.

### Unchanged updates skipped and batching

- Channel preferences, profile name and workflow edits compare first and skip the write if nothing changed.
- Alert insertion + run + workflow update run in one SQLite transaction; the Worker issues the small set of sequential D1 statements (D1 batch is used for grouped counters). Row counts, not round trips, determine the quota.

### Index cleanup

Removed because they added a write on every insert/update and were not needed for hot lookups:

`idx_sessions_expires`, `idx_invites_token` (UNIQUE on `token` already protects the lookup), `idx_channel_prefs_user` (covered by its composite primary key), `idx_alerts_workflow`, `idx_runs_alert`, `idx_card_submissions_alert`, `idx_audits_team_id`, `idx_feedback_pending`.

Kept:

- Primary keys and `UNIQUE` constraints, including webhook workflow IDs (`workflows.id`) and user email (`users.email` UNIQUE).
- `idx_sessions_user` (sign-out / admin session removal).
- Team/channel membership lookups (`idx_team_members_*`, `idx_channels_team`, `idx_channel_members_user`, `idx_workflows_team`, `idx_workflows_channel`).
- **Channel feed and workflow run lookups:** `idx_alerts_channel_id`, `idx_runs_workflow_id`.
- The Worker ensures obsolete indexes are dropped once during the version migration (`OBSOLETE_INDEXES`).

### Retention and cleanup

- `server/retention.js` and `worker/retention.js`: one guarded daily pass (in-memory day marker), deletes in batches of 100 with at most 5 batches per table per day, 30-day default via `ALERT_RETENTION_DAYS`:
  - old `alerts`, `runs`, `audits`, `card_submissions`, stale `feedback_rate`;
  - runs beyond the newest 200 per workflow (100 at a time);
  - one D1 batch per round so the cleanup cannot itself exhaust the budget.
- `scripts/cleanup-test-data.mjs` removes test data from a SQLite database (dry-run by default, `--apply` to delete):
  - `@example.com` accounts and the teams they created (cascades their channels, workflows, alerts, runs and audits);
  - test alerts (`TEST-%`, `flood-test`, feedback cards for `@example.com`);
  - test feedback and audits performed by test users.
  - Production D1 was suspended and has no accessible credentials here, so the production test rows could not be deleted during this task. After the site resumes, back up/export first and run the same predicates through the D1 dashboard or Wrangler:

```sql
-- Dry-run counts first. Back up/export before deleting anything.
SELECT COUNT(*) FROM users WHERE lower(email) LIKE '%@example.com';
SELECT COUNT(*) FROM feedback WHERE lower(email) LIKE '%@example.com';
SELECT COUNT(*) FROM alerts WHERE incident_number LIKE 'TEST-%'
   OR lower(title) LIKE 'new feedback:%' AND (payload LIKE '%@example.com%' OR card LIKE '%@example.com%' OR details LIKE '%@example.com%');
-- Then, inside a transaction:
DELETE FROM runs WHERE alert_id IN (
  SELECT id FROM alerts WHERE incident_number LIKE 'TEST-%' OR lower(title) LIKE 'new feedback:%'
  AND (payload LIKE '%@example.com%' OR card LIKE '%@example.com%' OR details LIKE '%@example.com%')
);
DELETE FROM alerts WHERE incident_number LIKE 'TEST-%' OR lower(title) LIKE 'new feedback:%'
  AND (payload LIKE '%@example.com%' OR card LIKE '%@example.com%' OR details LIKE '%@example.com%');
DELETE FROM teams WHERE created_by IN (SELECT id FROM users WHERE lower(email) LIKE '%@example.com');
DELETE FROM audits WHERE actor_user_id IN (SELECT id FROM users WHERE lower(email) LIKE '%@example.com');
DELETE FROM feedback WHERE lower(email) LIKE '%@example.com';
DELETE FROM users WHERE lower(email) LIKE '%@example.com';
DELETE FROM sessions WHERE expires_at < (unixepoch('now') * 1000);
```

## 3. Protecting the limit

### Write budget (`server/budget.js`, `worker/budget.js`)

- Every write through the database helpers is counted. Node estimates rows + affected indexes; the Worker uses D1 `meta.rows_written` when present and falls back to the same estimate.
- The total for the UTC day is kept **in memory** and flushed to **one small row** in `write_budget` (`id = 1`, day, rows, writers JSON, updated_at) **at most once every 5 minutes** (`WRITE_BUDGET_FLUSH_MS` override for tests). The flush row itself is counted (about 288 rows/day). A cold isolate reads that row once and then syncs at most every 5 minutes.
- Admin **System** tab (`GET /api/admin/system`, read-only) shows rows written today, the limit, percent used, reset time, mode and **top writers** (tables ranked by counted rows).
- **70% (`warning`):** amber warning in Admin → System; `notifySystemHealth()` posts once that day to `#system-health` if that workflow exists.
- **90% (`low`):** low-write mode. Run history is paused, routine audit writes are sampled/dropped; **sign-in, alert inserts and webhooks keep working**.
- **100% (`paused`):** webhook returns **HTTP 503** with a clear JSON error and **`Retry-After`** in seconds until the next 00:00 UTC reset, so the sender retries instead of believing the alert was stored. A quota-style database error during delivery also maps to the same 503. Sign-in remains available. This is deliberate, not silent alert loss.
- Threshold notices are drained after the API response in Node and before returning in the Worker; notice posts cannot recurse because the notice is consumed once and the system alert includes a per-day incident number check.

### Admin UI

`Admin → System` uses the Apple Liquid Glass style: frosted glass card over the aurora background, Apple system font, SVG ring with `stroke-dashoffset` filling with a spring cubic-bezier, soft amber warning glow, top-writer bars, light and dark mode. Under `prefers-reduced-motion: reduce` the ring transition is removed and the warning animation is `none`.

Screenshots (taken from the local build on 21 December 2026 with sample data at 220/300 = 73.3%):

| Light | Dark | Mobile dark |
| --- | --- | --- |
| ![Admin System meter, light](screenshots/admin-system-light.png) | ![Admin System meter, dark](screenshots/admin-system-dark.png) | ![Admin System meter, mobile dark](screenshots/admin-system-mobile-dark.png) |

## 4. Before/after measurements

Run with a fresh local server and triggers on every application table. “Data rows” is exact SQLite row changes; “Est. D1 rows” conservatively counts every index on the changed table (matching D1's rule that indexed-column writes add index rows). The short benchmark does not include the 5-minute budget counter flush (about 288 rows/day) or the one-time schema marker row; production Worker budget uses D1's real `meta.rows_written`.

| Workload | Before data rows | Before est. D1 rows | After data rows | After est. D1 rows | Reduction (est. D1) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 50 alerts | 150 | 500 | 101 | 204 | −59% |
| 10 sign-ins | 20 | 60 | 20 | 40 | −33% |
| 150 rapid requests from one IP (invalid webhook JSON) | 30 | 90 | 2 | 3 | −97% |
| 1 hour idle + uptime monitor (60 health checks) | 0 | 0 | 0 | 0 | unchanged (read-only) |
| Feedback flow (one valid submission) | 4 | 10 | 1 | 2 | −80% |
| New-account flow (one sign-up with alert) | 7 | 22 | 6 | 15 | −32% |
| 25 page loads (`/api/bootstrap`) | 0 | 0 | 0 | 0 | unchanged (read-only) |

What changed inside each workload:

- **50 alerts:** 50 alerts + 50 runs + 50 workflow updates → 50 alerts + 50 runs + **1** workflow update; alert rows no longer need an incident update when supplied; indexes reduced. Longer bursts save more because `last_run_at` updates at most once per minute.
- **10 sign-ins:** still 10 sessions + 10 audits, but fewer index writes and no expired-session delete per login.
- **150 rapid requests:** 30 failed webhook rows → 1 sampled failure run + 1 `security.webhook_locked` audit event. (First 120 requests passed the per-minute workflow rate check; the first 30 bad bodies locked the IP for the remaining 120.)
- **Feedback:** 2 rate-limit upserts removed; the `attempts` update is skipped when no target is configured.
- **New account:** user + session + audit + one alert + one run + one workflow update, instead of two alert row changes.

### Functional and security checks run

- `node tests/admin-test.mjs` → **65/65 passed**
- `node tests/feedback-test.mjs` → **23/23 passed** (including webhook-down retry, rapid per-email limit and delivered card)
- `node tests/new-account-test.mjs` → **12/12 passed**
- `node tests/live-test.mjs http://127.0.0.1:3099` → **78/78 passed** (webhook, alerts, run history/resubmit, hosts, security)
- `node tests/db-writes-test.mjs` → **6/6 passed** (admin meter, 70% system-health post, low-write alert delivery with paused runs, 503 + Retry-After at 100% while sign-in works, one security event per login-lockout incident)
- `npm run build:sites` → client build + Worker bundle succeeded.
- `tests/measure-writes.mjs` reproduces the before/after table; `.tmp/writes-before.json` and `.tmp/writes-after.json` were the raw local outputs (not committed).
- The Worker bundle built successfully, but the deployed Worker/D1 path could not be exercised live while the Sites host was suspended; both Node and Worker code paths mirror the same logic and the Worker budget consumes D1's real `meta.rows_written`.

## 5. Does it fit, and what if it does not?

### Estimates after the fix

Assumptions: accepted alert ≈ 4.1 D1 rows in normal mode (alert 2 + run 2; workflow update 4 once per minute amortized), ≈ 2.0 rows in low-write mode (run history paused); sign-in ≈ 4 rows; feedback ≈ 8 rows including forwarding; new account ≈ 15 rows; budget counter + retention ≈ 350 rows/day.

| Scenario | Accepted alerts | Sign-ins | Feedback | New accounts | Estimated rows/day | Share of 20,000 live limit | Share of 10,000 docs limit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Normal day | 200 | 50 | 20 | 10 | ≈ 1,700 | ≈ 8.5% | ≈ 17% |
| Busy day / moderate peak | 2,000 | 500 | 100 | 50 | ≈ 12,300 | ≈ 62% | ≈ 123% (low-write at 90%, pause at 100%) |
| Incident burst: 150 alerts/min for 30 min | 4,500 | 100 | 10 | 1 | ≈ 20,500 normal; low-write halves run writes after 90% | reaches pause near the end; webhook returns 503 + Retry-After | paused earlier |

Conclusion: at the live **20,000**-row allowance the app fits normal and busy days comfortably, and an extreme 30-minute burst degrades safely (low-write first, then explicit 503). If Freebuff enforces the docs' **10,000** figure, normal use still fits, but a 2,000-alert day reaches low-write/paused mode; use `WRITE_DAILY_LIMIT=10000` in that case so the meter and thresholds match. Sustained alert floods above roughly 4,000–5,000 alerts/day on the 20k plan need a larger database.

### Cheapest free alternative (not applied, no money spent)

Verified on 21 December 2026 at `https://developers.cloudflare.com/d1/platform/pricing/`:

- **Cloudflare Workers Free + your own D1 database:** **100,000 rows written/day**, **5 million rows read/day**, **5 GB storage**, up to **10 databases**, no egress charges, daily usage resets at **00:00 UTC**. This is the cheapest verified free option and needs no paid plan or card for these limits. Workers Free request limits also apply (100,000 requests/day).
- Other free databases were not selected because they either require a card, have smaller write allowances, or add a second vendor/auth path for a SQLite-style workload.

This task did **not** upgrade anything, ask for a card, move data or start a paid resource. The current database is untouched. Before any move: export a full backup (use Freebuff's export/self-host flow or an authenticated Worker export endpoint; D1's internal `_cf_KV` binding is not readable), verify row counts (users, teams, channels, workflows, alerts, runs, feedback, audits), restore into the new D1 database, update the Worker binding, and run `tests/live-test.mjs` plus `tests/feedback-test.mjs --live` and `tests/new-account-test.mjs --live` against a preview first. The schema and migrations are already D1-compatible (`worker/db.js`), so the move is primarily a data export/import and binding change.

## Operational notes

- Environment variables used by these changes: `WRITE_DAILY_LIMIT` (default 20,000), `WRITE_BUDGET_FLUSH_MS` (default 300,000), `ALERT_RETENTION_DAYS` (default 30), `WEBHOOK_RATE_LIMIT`, `API_RATE_LIMIT`, `ADMIN_RATE_LIMIT` (existing limits). No secrets are required.
- Rate-limit counters are per Node process or per Worker isolate. That matches Cloudflare Workers' distributed model and is intentional: losing a counter briefly costs at most a few requests, not database rows.
- `write_budget` is a single row (`id = 1`), overwritten daily; it is excluded from its own writer ranking to avoid recursive accounting.
- If the write counter shows `topWriters` dominated by `alerts`/`runs`, that is real alert traffic; if it shows `sessions` or `audits` unexpectedly high, investigate repeated sign-ins or an attacker crossing the lockout threshold (each incident logs one security event).


## Hosting allowance follow-up (21 December 2026)

The site briefly returned `This site has reached its hosting allowance.` after the write-budget pause. The signed-in Freebuff dashboard/request logs are not available inside this workspace, so the exact new allowance measurement could not be read directly. Last known account measurement: `dailyD1Writes` 20,041 / 20,000 and `dailyRequests` 3,601 / 20,000, with daily reset at **00:00 UTC on 22 December 2026**.

Changes made without upgrading or bypassing limits:

- Static cache: hashed `/assets/*` stay immutable for one year; logo, icons, manifest and OG image use a one-week public cache with stale-while-revalidate; HTML stays `no-cache`.
- Live connection: one realtime socket per tab; reconnect backoff now starts at 1s, doubles and caps at **5 minutes** with jitter. Ticket renewal is still one reconnect shortly before ticket expiry; no polling timer was added.
- Health check: `/api/health` remains a read-only `SELECT 1`; its response is cacheable for 10s to reduce repeated uptime-monitor requests.
- Usage meter: Admin > System shows Freebuff daily and monthly allowances (invocations, rows written, estimated compute time, estimated row reads, database storage and unused S3 operations), with warning at **70%** and low-usage mode at **90%**. Daily write budget exhaustion still returns webhook `503` with `Retry-After`; alerts and sign-in keep working.
- Cleanup: safe automatic cleanup is enabled with dry-run preview, kill switch, 5% write budget, 200-row batches, compact deleted-alert exports and audit/run logs. See `docs/CLEANUP.md`.

Live tests, production cleanup of test rows and before/after usage measurements remain blocked until the site serves requests again and the dashboard is reachable.


## Monitoring and reset additions (22 December 2026)

- The Admin > System monitoring endpoint and dashboard refresh make **no database writes**. `GET /api/health` writes nothing.
- Password reset writes only on meaningful events: one rate row/token row when a reset is requested, deletion of older tokens, one token consumption update on reset, audit rows for requested/completed/admin-link, and security-alert delivery when a workflow is active. Tokens are stored as SHA-256 hashes only.
- Team/channel changes write only when the user saves: team create with members, team patch, channel create/patch/archive/delete, and channel notification preference updates.
- The monitoring dashboard is read-only and is not cached in the database.
- Alert rules are saved once when an admin saves them (`app_config` key `alert_rules`, one row) plus one audit row. Evaluation writes only on a state change: one `app_config` row when an incident opens, gains a rule after cooldown, or recovers, plus the grouped alert and run rows when `#system-health` is active. Automatic evaluation runs at most once every 5 minutes after a non-GET API request; GET requests, page loads and health checks never write.
- Hourly monitoring summaries (`metric_summaries`) are counted in memory and upserted as one row: at most once every 5 minutes, once when the UTC hour changes, and once on server shutdown. `GET /api/admin/dashboard` and `GET /api/health` never trigger this flush. Hourly rows older than 30 days are pruned during a flush (at most once per day).
- Outside-in health checks (`health_checks`) write one row only when an admin clicks **Run outside-in check now** (`POST /api/admin/health-checks/run`) or when a configured external monitor reports to `POST /api/health/report` (one row per 5 minutes at most). Rows older than 7 days are pruned on insert. The public `GET /api/health` endpoint still writes nothing.

## v1.0.0 release (23 December 2026)

- Staged progress calls (`?stage=request|workflow|check|deliver`) do not add database writes: each stage performs only its existing slice of work. The feedback `check` stage is read/validation only and writes nothing; the final delivery POST still writes once as before.
- Adaptive Card rendering is client-side; preserving payload text and empty fields adds no server writes. CSP `img-src 'self' https:` and the card sanitiser do not touch storage.
- Send test alert, Run now, Resubmit and Retry delivery use the existing alert/run write paths; Retry delivery creates one new alert/run pair, like Resubmit.
- No schema migration adds tables, columns or backfills in this release. Production quota at deploy: about 9,660 monthly requests (232 daily), 49,590 monthly D1 writes (191 daily), 3.7 MB storage; host active, not paused.
- Cleanup of leftover production test/demo accounts was not run because no admin credentials or D1 API token exist in the release workspace. Use Admin → Users or `scripts/cleanup-test-data.mjs` with access; see [TESTING.md](TESTING.md).
