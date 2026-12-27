# Monitoring and alerting

Admin > System contains the live monitoring dashboard (admins only; 403 for everyone else). It reads real values from the running app and database. It never invents numbers: any metric the host does not expose is shown as **Not available on this plan** with a short reason.

## Tabs

- **Overview:** status banner (Healthy / Degraded / Down) with reason, process uptime, outside-in availability (24 h and 7 days), hourly summary sparklines (24-hour and 7-day) for alerts, webhook runs, webhook error rate and rows written, version, webhook success, active sessions, rows written today against the daily limit, and the last 10 audit incidents.
- **Performance:** webhook delivery p50/p95/p99, 24-hour run count, success rate and failures from the `runs` table, plus 24-hour and 7-day sparklines for webhook p95, error rate and run count. Per-route request timing, CPU/memory and live-connection counts are not exposed on this plan and are labelled as such.
- **Database:** live `SELECT 1` reachability and latency, read-query p50 and p95 measured from this dashboard load, slow queries on this load (10 ms or more), failed queries counted during this load, SQLite engine values from live PRAGMAs (connection type, SQLite version, journal mode, page size, page count, free pages, index count), growth projection from hourly storage samples, table row counts, rows written today against the daily limit, top writing routes/jobs and sparklines for rows written, max DB latency and database size. Historical query timings and historical failed-query counts are not kept.
- **Storage:** cleanup status, last cleanup run and kill-switch state; database/file storage size is shown only when the runtime reports it, otherwise it is marked unavailable.
- **Network:** webhook endpoint status, failed webhook statuses (401/403/413/429), outside-in health check history with availability for 24 hours and 7 days, checks-per-hour and request sparklines, top requesting IPs over 30 days (shown only here and in security alerts), and unavailable host metrics (TLS expiry, bandwidth).
- **Security:** new accounts, sign-ins, password resets, active sessions, failed webhook attempts, feedback count and average rating, and alerts per channel in the last 24 hours.
- **Limits:** every hosting allowance meter from `shared/freebuff-limits.js` with reset notes. Warning at 70%; low-usage mode at 90%.
- **Alerts:** saved alert rules with editable threshold, cooldown (5 to 1440 minutes), severity (Info, Warning, High, Critical) and an on/off switch for each rule; the current open grouped incident and the last RECOVERY; incident delivery results; Run health check now (GET `/api/health`, writes nothing); Evaluate now; and Export report (JSON, no secrets). Clear test data and cleanup dry run remain in the Retention and cleanup panel below.

## Alert rules and grouped incidents

Admins can edit five rules in Admin > System > Alerts. The rules are saved in `app_config` (key `alert_rules`). Unknown keys are ignored and out-of-range values are clamped: threshold inside each rule's min/max, cooldown 5 to 1440 minutes, severity one of the four listed values.

| Rule | Default threshold | Direction | Default severity |
| --- | --- | --- | --- |
| Webhook error rate (24 h) | 5% | At or above | Warning |
| Webhook delivery p95 (24 h) | 2000 ms | At or above | Warning |
| Daily database writes | 80% | At or above | High |
| Database storage | 80% | At or above | High |
| TLS certificate expiry | 14 days | At or below | Warning |

Evaluation uses real measurements only: the `runs` table for error rate and p95, today's write budget for database writes, and live storage pages for storage. TLS certificate expiry is not exposed by the host, so that rule shows **Not available on this plan** and never breaches.

- **Grouped incident:** when one or more enabled rules breach, the app opens one incident (`SYS-INCIDENT-…`) and posts one grouped alert with every newly breached rule. A rule that is already in the open incident does not post again. A new rule that starts breaching posts one update (`…-UPD-…`) only after its cooldown has passed.
- **RECOVERY:** when no enabled rule is breached and an incident is open, the app posts one RECOVERY alert (`…-RECOVERY`, status Resolved, severity Info) with the recovered rules and the incident duration, then closes the incident.
- **Destinations:** every grouped alert and RECOVERY posts to the active `#system-health` workflow (when present) and to each HTTPS URL in the `ALERT_WEBHOOK_URLS` environment value (comma-separated, maximum 5). URLs are secrets: never commit them, and the dashboard shows only the count and delivery totals, never the URLs.
- **When it runs:** on demand with **Evaluate now** (audit-logged), and at most once every 5 minutes after a non-GET API request. GET requests, page loads, health checks and dashboard refreshes never write. Evaluation writes `app_config` state only when an incident opens, updates or recovers.
- **Audit:** rule edits log `admin.alert_rules.updated`; manual evaluations log `admin.alert_rules.evaluated`. The alert payload contains rule names, values, thresholds and severities only, never secrets or user data.

## Hourly summaries and sparklines

`metric_summaries` holds one row per UTC hour. Each row stores: request count, 4xx/5xx count, webhook run count and failures, highest hourly webhook p95, alerts created, daily cumulative rows written, max DB latency seen on dashboard loads, health checks total/ok, and the database storage size at flush time.

The server counts requests, runs, alerts and health checks in memory. It flushes one upsert at most once every 5 minutes, when the hour changes, and on shutdown. The Worker flushes in the same batched way after API responses. A row is never written by `GET /api/admin/dashboard` or `GET /api/health`. Hourly rows are kept 30 days; the dashboard builds aligned 24-hour and 7-day series from them. Missing hours show **No data** and stay null; they are never shown as zero. The 7-day view sums counts per UTC day and uses the last daily total for rows written and storage size.

Growth projection compares the first and last storage sample in the 7-day window. If there are fewer than two samples, or storage is not growing, the card explains why instead of showing a number.

## Outside-in health check history

`health_checks` stores HTTP checks of the public `/api/health` URL and keeps them for 7 days:

- **Run outside-in check now** (Admin > System > Network, or the admin endpoint `POST /api/admin/health-checks/run`) makes one real GET request to `/api/health` from the app, measures status and latency, and stores the result with source `outside-in`. The base URL comes from `HEALTH_CHECK_URL`, then `PUBLIC_URL`/`APP_ORIGIN`, then the request origin.
- **External monitor report** (`POST /api/health/report`): an uptime monitor can push its own result with header `x-health-token` matching the `HEALTH_REPORT_TOKEN` environment variable and a JSON body such as `{"ok":true,"status":200,"latencyMs":42}`. Source is `external`. When the variable is not set, or the token is wrong, the route returns 404. At most one reported check is recorded every 5 minutes per process.
- The dashboard shows availability for 24 hours and 7 days from stored rows only. Before any check exists it shows **No checks yet**; it never shows 100%.
- `GET /api/health` itself still writes nothing and stays safe to ping. `HEALTH_REPORT_TOKEN` is a secret: never commit it.

## Write cost

The dashboard endpoint (`GET /api/admin/dashboard`) is read-only: no database writes on load, refresh, polling or health checks. Auto-refresh runs every 30 seconds only while the browser tab is visible and the admin is on the page; Pause stops it. `GET /api/health` checks database reachability with a read and writes nothing. The only writes from monitoring are the batched hourly summary row (at most one per 5 minutes per process, plus one per hour change, plus once on shutdown), the explicit outside-in check result, and an external monitor report (throttled to one per 5 minutes). Old summary rows (30 days) and health checks (7 days) are pruned during those flushes.

## External uptime monitor settings

Use a free external monitor (for example UptimeRobot, Better Stack or Healthchecks.io) so you get a phone alert when the whole app is down:

1. **Monitor type:** HTTP(s).
2. **URL:** `https://workflows.freebuff.site/api/health`
3. **Method:** GET.
4. **Interval:** 5 minutes (free-plan friendly).
5. **Expected status:** 200. The endpoint returns JSON `{"status":"ok","db":"ok",...}`; a database failure returns a non-200 error.
6. **Timeout:** 20 seconds.
7. **Alert contacts:** your email and phone/push notification.
8. **Alert when:** down for 2 consecutive checks; recovery notification on.
9. **Optional history push:** if the monitor can send a webhook on each check, have it call `POST https://workflows.freebuff.site/api/health/report` with header `x-health-token` (set `HEALTH_REPORT_TOKEN` on the host first) and JSON `{"ok":true,"status":200,"latencyMs":123}`. Results then appear in Admin > System > Network as source `external` (at most one row every 5 minutes).

## Email delivery (password reset)

FlowTeams sends transactional email through **Brevo first** and uses **Resend only as a fallback** when the Brevo send fails. FlowTeams needs these secrets/env values:

- `BREVO_API_KEY` — API key from Brevo (secret; never commit it).
- `RESEND_API_KEY` — optional fallback API key from Resend (secret; never commit it).
- `EMAIL_FROM` — verified sender, for example `FlowTeams <no-reply@your-domain>`. When it is empty, Brevo uses the Brevo account e-mail and Resend uses `FlowTeams <onboarding@resend.dev>`.
- `APP_ORIGIN` — public HTTPS origin, for example `https://workflows.freebuff.site`, so reset links use your own domain and `Referrer-Policy: no-referrer` applies.

In Brevo, the sender address must be verified (or its domain authenticated). The Brevo API response is logged as `email provider brevo failed with HTTP <status>`, with e-mail addresses and URLs removed. If Brevo fails, FlowTeams tries Resend once and logs `email provider resend failed with HTTP <status>` when that also fails. The Resend test sender (`onboarding@resend.dev`) only delivers to the Resend account owner's email. When neither key is set, no email is attempted: the log shows `password reset skipped: no email provider key is set`, and no reset token is created or replaced. When email is not configured, sign-in and the Admin fallback link still work: Admin > Users > Create reset link requires the admin's password and produces a one-time 30-minute link (audit-logged).

## Not yet implemented in this build

- Per-destination historical delivery metrics beyond the last grouped alert result (stored in `app_config`).
- Per-route request timing and live-connection history (the host does not expose them).
- A Worker-side `setInterval` flush; the Worker flushes its in-memory summary counters after API responses, so counters from a very short isolate that serves only GET requests can be lost when the isolate ends.

The dashboard marks these areas as unavailable/defaults instead of simulating data.

## Maintenance mode, subscribers and releases (v1.2.0 release)

- **Health checks:** `GET /api/health` still returns 200 `{"status":"ok","db":"ok"}` during maintenance. Health checks never write to the database.
- **Non-admin API:** returns HTTP 503 with JSON `{error, maintenance:true, title, message, estimatedEnd, statusLine}` and `Cache-Control: no-store`. Admin sessions keep full API access.
- **Public status:** `GET /api/maintenance/status` is read-only and sends `Cache-Control: no-store`. The maintenance state is read fresh from one small database row on each request, so on/off and webhook pause changes apply at once in every Worker isolate. One `Request` reuses one read. If the database read fails, the last known row is used; with no known row, maintenance stays off.
- **Webhooks:** with "Keep receiving" (default) alerts are stored as normal and users see them after maintenance. With "Pause webhooks" every webhook returns HTTP 503 with `Retry-After: 300` and a JSON message; Splunk On-Call retries later. The admin UI shows a warning about missed alerts next to the pause option.
- **System-health posts:** turning maintenance on or off and publishing a release (when "also post to system-health" is checked) send one payload to the active workflow on the `system-health` channel. Incident numbers: `MAINT-ON-<ms>`, `MAINT-OFF-<ms>`, `RELEASE-<version>-<ms>`.
- **Audit entries:** `admin.maintenance.enabled`, `admin.maintenance.disabled`, `admin.maintenance.updated`, `admin.maintenance.schedule_updated`, `admin.release.created`, `admin.release.edited`, `admin.release.approved`, `admin.release.published`, `admin.release.unpublished`, `admin.release.deleted`, `admin.subscribers.deleted`.
- **Maintenance screen:** static `maintenance.html` asset served with `Cache-Control: public, max-age=15, stale-while-revalidate=60`. Page URLs that show the maintenance screen (for example `/` or `/app/alerts`) send `Cache-Control: no-store`, so users get the app at once when maintenance turns off. The screen fetches `/api/maintenance/status` for live content and polls every 15 seconds. It does not need the database to render.
- **Email sender:** production `EMAIL_FROM` is not set, so mail uses the default `FlowTeams <onboarding@resend.dev>`. Resend accepts this sender only for the Resend account owner address; other recipients need a verified domain at resend.com/domains and an `EMAIL_FROM` on that domain.
- **Email limits:** Resend free plan is 100 emails per day and 3,000 per month. The app enforces `EMAIL_DAILY_CAP` (default 100) counted in `email_sends`, sends in batches of 10, and at most 20 per admin queue run. Queued emails that hit the cap stay in `subscriber_queue` and can be sent from Admin > Subscribers with "Send queued emails".
- **Kill switch:** set `MAINTENANCE_KILL_SWITCH=1` to force maintenance off without reading the database.
- **New tables:** `maintenance_settings`, `subscribers`, `subscriber_queue`, `releases`, `release_items`, `email_sends`. All are created with idempotent `CREATE TABLE IF NOT EXISTS`.

## Production configuration at v1.0.0 (23 December 2026)

Verified by variable names only (values never read into logs or docs):

- **Set in production:** `FEEDBACK_WEBHOOK_URL` (feedback Adaptive Card delivery) and `ADMIN_PROMOTE_TOKEN` (admin bootstrap token); bindings `DB` and `REALTIME`.
- **Not set in production:** `RESEND_API_KEY`, `EMAIL_FROM`, `APP_ORIGIN`, `ALERT_WEBHOOK_URLS`, `HEALTH_REPORT_TOKEN`, `HEALTH_CHECK_URL`, and any Slack/Splunk On-Call/ntfy-specific variables. The app does not use Slack, Splunk or ntfy API keys directly: alerts arrive through a FlowTeams workflow webhook URL, and optional grouped monitoring alerts can be forwarded to comma-separated HTTPS URLs in `ALERT_WEBHOOK_URLS`.
- **Effect:** forgot-password e-mail delivery and external multi-destination forwarding are inactive until those optional variables are set; the in-app admin reset link and all in-app alert channels work without them. Splunk On-Call and Slack/ntfy webhooks are configured by creating a workflow and pasting its FlowTeams URL into the destination service (see [SPLUNK_ONCALL.md](SPLUNK_ONCALL.md)).
- **Uptime monitor settings:** point an external HTTPS monitor at `GET /api/health`, expecting HTTP 200 and `{"status":"ok","db":"ok"}`. To feed outside-in history into Admin → System → Network, have the monitor POST its result to `/api/health/report` with the `HEALTH_REPORT_TOKEN` header. Check interval 60–300 s, timeout 10 s, alert after 2–3 failures.

## Per-tab System pages (v1.1.0)

- /app/settings/admin/system/overview shows the status banner, process uptime, outside-in availability, version and deploy time, and last incidents.
- performance shows webhook delivery p50/p95/p99 and success rate, request/error/live-connection cards that say "Not available on this plan" with the reason when the host does not report them, and hourly/daily trend sparklines from summary rows.
- database shows reachability, query latency (SELECT 1 plus p50/p95 of timed reads), slow queries on this load, failed queries, rows written today against the limit, growth projection, rows per table, top writing routes and SQLite engine values.
- storage shows database size against its limit, asset storage availability, cleanup kill switch, last cleanup, retention and write budget, largest tables by rows, and size-per-table availability.
- network shows webhook endpoint availability, outside-in check history with a run button, status codes per route in 24 h, TLS expiry, rate-limit and bandwidth availability, blocked and top IPs.
- security shows sign-in successes and failures, lockouts, resets, passkey and OAuth sign-ins, blocked-request availability, admin actions, active sessions, failed webhook attempts and alerts per channel.
- limits lists every hosting allowance with usage, limit, percentage bar and reset time. alerts edits rules, evaluates now, and lists fired and recovered incidents plus tools.
- Each tab loads the read-only cached dashboard payload, refreshes every 30 s while visible, has its own "Last updated" time and writes nothing.

