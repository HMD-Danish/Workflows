# Monitoring and alerting

Admin > System contains the live monitoring dashboard (admins only; 403 for everyone else). It reads real values from the running app and database. It never invents numbers: any metric the host does not expose is shown as **Not available on this plan** with a short reason.

## Tabs

- **Overview:** status banner (Healthy / Degraded / Down) with reason, process uptime, version, webhook success, active sessions, rows written today against the daily limit, and the last 10 audit incidents.
- **Performance:** webhook delivery p50/p95/p99, 24-hour run count, success rate and failures from the `runs` table. Per-route request timing, CPU/memory and live-connection counts are not exposed on this plan and are labelled as such.
- **Database:** live `SELECT 1` reachability and latency, table row counts, rows written today against the daily limit, and top writing routes/jobs from today's write budget. Historical failed queries and a growth projection are not available on this plan.
- **Storage:** cleanup status, last cleanup run and kill-switch state; database/file storage size is shown only when the runtime reports it, otherwise it is marked unavailable.
- **Network:** webhook endpoint status, failed webhook statuses (401/403/413/429), top requesting IPs over 30 days (shown only here and in security alerts), and unavailable host metrics (TLS expiry, bandwidth, outside-in checks).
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

## Write cost

The dashboard endpoint (`GET /api/admin/dashboard`) is read-only: no database writes on load, refresh, polling or health checks. Auto-refresh runs every 30 seconds only while the browser tab is visible and the admin is on the page; Pause stops it. `GET /api/health` checks database reachability with a read and writes nothing.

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

## Email delivery (password reset)

Password reset uses **Resend** over HTTPS: free tier 3,000 transactional emails per month and 100 per day, up to 3 verified domains, daily reset at 00:00 UTC. FlowTeams needs these secrets/env values:

- `RESEND_API_KEY` — API key from Resend (secret; never commit it).
- `EMAIL_FROM` — verified sender, for example `FlowTeams <no-reply@your-domain>`.
- `APP_ORIGIN` — public HTTPS origin, for example `https://workflows.freebuff.site`, so reset links use your own domain and `Referrer-Policy: no-referrer` applies.

The Resend test sender (`onboarding@resend.dev`) only delivers to the Resend account owner's email. To email real users, verify a sending domain in Resend first. When email is not configured, sign-in and the Admin fallback link still work: Admin > Users > Create reset link requires the admin's password and produces a one-time 30-minute link (audit-logged).

## Not yet implemented in this build

- Time-series sparklines from persisted hourly summary rows.
- A persisted 24-hour/7-day outside-in check history.
- Per-destination historical delivery metrics beyond the last grouped alert result (stored in `app_config`).

The dashboard marks these areas as unavailable/defaults instead of simulating data.
