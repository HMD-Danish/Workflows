# Testing

FlowTeams has these test layers:

1. **Live API suite:** `tests/live-test.mjs`, 80 checks, Node built-ins only (Node 20+). It creates real users, teams, channels, workflows and alerts on the target site and deletes its test team at the end. `tests/phase34-live.mjs` adds 27 checks for password reset, team/channel permissions and admin access.
2. **Admin suite:** `node tests/admin-test.mjs`, 65 local checks, starts a temporary Node server and database. Covers the promotion script, role checks, every admin route, password re-authentication, last-admin protection, 2FA (TOTP), workflow URL privacy, feedback/CSV/audit and admin rate limiting. See [ADMIN.md](ADMIN.md).
3. **Feedback suite:** `node tests/feedback-test.mjs` (23 local checks with a temporary receiver server) or `node tests/feedback-test.mjs <host> --live` (13 live checks: validation, honeypot, too-fast, sanitising, forwarding, per-e-mail rate limit; the optional channel spot-check is skipped unless `.tmp/feedback-account.json` exists). Live forwarding needs `FEEDBACK_WEBHOOK_URL` on the target.
4. **Browser checks:** manual and scripted checks in a real browser on the live site (desktop and mobile, light and dark), with screenshots.

## v1.0.0 release results (23 December 2026)

Deployed commit: `2aaa2c6` (tag `v1.0.0`); production bundle `assets/index-NBSeQpes.js`, CSS `assets/index-D5pgodxU.css`, Worker `worker-dist/worker.js` 326.9 kb. Live URL: https://workflows.freebuff.site/.

### Build and automated checks

| Check | Result | Evidence |
| --- | --- | --- |
| Lint | **Not configured** | `package.json` has no lint script or linter dependency. |
| Type check | **Not configured** | Project is JavaScript/JSX; no `tsc` or typecheck script. |
| Production build `npm run build:sites` | **PASS** | Vite client build and esbuild Worker bundle exited 0. |
| `node tests/live-test.mjs http://127.0.0.1:3020` (local Node, fresh DB) | **PASS 80/80** | Includes cleanup check. |
| `node tests/admin-test.mjs` | **PASS 65/65** | Local temporary Node server. |
| `node tests/feedback-test.mjs` | **PASS 23/23** | Local receiver server. |
| `node tests/live-test.mjs https://workflows.freebuff.site` | **PASS 80/80** | Production Worker after deploy; team deleted. |
| `node tests/phase34-live.mjs https://workflows.freebuff.site` | **PASS 27/27** | Forgot password, teams/channels and admin 401/403 checks. |
| Health and headers after deploy | **PASS** | `/api/health` `{"status":"ok","db":"ok"}`; CSP includes `img-src 'self' https:`; served bundle `index-NBSeQpes.js`. |

### Live desktop and mobile browser checks

| Test | Result | Evidence / note |
| --- | --- | --- |
| Sign in with LoginAd, desktop light and dark | **PASS** | [light](screenshots/live-login-light.png), [dark](screenshots/live-login-dark.png); video player present with Pause/Replay controls. |
| Sign-up, sign-in and forgot password | **PASS (API)** | Covered by `live-test.mjs` and `phase34-live.mjs` on production; demo sign-in also used in browser smoke tests. |
| Create team, channel and workflow; copy webhook URL | **PASS** | Demo team/channel/workflow created through production API and viewed in browser; workflow URL masked in screenshot: [workflow details](screenshots/live-workflows-dark.png), [setup dialog](screenshots/live-workflows-dark.png). |
| Exact Splunk On-Call Adaptive Card (5 TextBlocks) | **PASS** | Production DOM: `On-Call User: Demo On-Call` (20 px / 700), `State: Triggered`, `Team Name: Demo Ops Team`, `Group ID: team-demo-0001`, `Override User:` (all 16 px / 700), in order; empty value kept; no app-added Source/Incident/Message/Sent At/footer/badge inside card. [light](screenshots/live-alert-feed-light.png), [dark](screenshots/live-alert-feed-dark.png), [feed light](screenshots/live-alert-feed-light.png), [feed dark](screenshots/live-alert-feed-dark.png). |
| Long value wraps and stays visible | **PASS** | Second Splunk-form card with repeated long Override User value in [feed light](screenshots/live-alert-feed-light.png); card height grows, no clipping. |
| FactSet card | **PASS** | `Microsoft 365 service health` demo card rendered two-column facts with empty/titled rows in feed. |
| ColumnSet card | **PASS** | `Column layout` demo card rendered both columns side by side (verified on production DOM/screenshot feed). |
| Action card (OpenUrl, Submit) | **PASS** | Production demo card rendered `Open runbook` and `Acknowledge`; local browser test verified safe `OpenUrl` opens only HTTPS and `Action.Submit` posts a response (toast shown). |
| Plain text payload | **PASS** | `Plain text alert from the payload.` rendered in same bordered card container on production. |
| MessageCard payload | **PASS** | `MessageCard title` and body text rendered in same card container on production. |
| Malformed Adaptive Card | **PASS** | Production returned 202 and rendered safe fallback without page error. |
| XSS attempt in TextBlock and unsafe links | **PASS** | Production DOM shows escaped literal `<img ...><script>...`; `window.__xss` undefined; only `Safe link` action remained at production 202; local DOM check confirmed no script/img injection and `javascript:`/`data:` links removed. |
| HTTPS image only | **PASS (local browser)** | Local HTTPS image rendered (`naturalWidth 150`); HTTP and `javascript:` images removed. Live external image fetch was not used for screenshots. |
| Send test alert step flow | **PASS** | Production click ran three real stages in order, all ticks, drain visible, auto-closed 1.53 s after complete, alert count 9 → 10; [complete panel](screenshots/live-alert-feed-light.png). |
| Run now step flow | **PASS** | Production `Run now` reached complete with three ticks and carried `Run now · Splunk On-Call Demo` title (local tests also covered failure at step 2, Retry, rapid clicks and focus return). |
| Resubmit and Retry delivery | **PASS (local browser)** | Local preview: failure at step 2 and step 3 stayed open with red detail and Retry; Retry/Resubmit success auto-closed; Escape closed failed panel and returned focus to Resubmit; Retry delivery created a new alert. |
| Failure at each step and Retry | **PASS (local browser)** | Send test alert failures at request/workflow/deliver; Run now stage-2 failure; Resubmit stage-3 failure; workflow save stage-1 failure; feedback stage-1 failure. Failed step red, later steps grey, no drain, Retry worked, X/Escape closed and focus returned. |
| Hover/focus pause | **PASS (local browser)** | Pointer over panel during final hold kept it open >1.7 s with `is-paused`; countdown resumed after pointer left and closed about 0.98 s later. |
| Rapid repeated clicks | **PASS (local browser)** | Three rapid clicks produced one panel; final run closed cleanly and left no timers/panels. |
| Workflow creation flow | **PASS (local browser)** | Failure at check stage stayed open with Retry; X/Escape returned to form with focus on Save; Retry success completed and auto-closed into workflow details. |
| Feedback flow | **PASS (local browser)** | Failure at check stage showed Retry; X returned focus to Send; successful Send auto-closed the sheet and showed thank-you toast. |
| Profile menu, mobile side menu, feedback sheet | **PASS** | [profile light](screenshots/live-security-light.png), [profile dark](screenshots/live-security-dark.png), [mobile profile](screenshots/live-security-dark.png), [mobile side menu](screenshots/live-security-light.png), [feedback sheet](screenshots/live-privacy-light.png). Demo e-mail masked in screenshots. |
| Light/dark and mobile layout | **PASS** | Dark feed used `rgb(28, 28, 30)` card on dark surface with light text; mobile 390 px had no horizontal overflow (`scrollWidth = innerWidth`). |
| Fresh admin pages (system dashboard, users, security feed) | **NOT TESTED LIVE** | No production admin session or admin password is available in the workspace. Admin routes were covered by `admin-test.mjs` locally and admin 401/403 checks on production; prior admin screenshots remain in `docs/screenshots/phase5/`. |
| New-account and feedback alerts live | **NOT TESTED END-TO-END LIVE** | No production admin/feedback channel account is available to inspect arrivals. `FEEDBACK_WEBHOOK_URL` is present in production, local feedback suite passed 23/23, and feedback sheet UI opened on production. |
| Production D1 backup before deploy | **NOT DONE** | No Cloudflare/D1 API token or production admin session exists in the workspace. Migrations in this release are additive and idempotent; the previous deployment remains the rollback point. |

### Test data cleanup

- Demo team, channel, workflow and all demo alerts/runs were deleted through the production API (`DELETE /api/teams/...` → 200, team settings and workflow → 404).
- Demo account `demo-release-*@example.com` remains because the API has no account self-delete route; an admin can delete it in Admin → Users. Live test suites also create owner/member accounts that remain for the same reason; their teams were deleted.
- Local test data and screenshot capture data live only under `/tmp`; no local database is committed.

## Admin and feedback results (21 December 2026)

| Run | Result | Notes |
| --- | --- | --- |
| `tests/admin-test.mjs` (local Node) | **65/65 PASS, 0 FAIL** | Promotion, re-login, 403 for non-admins on all 13 admin routes, sign-up/role injection, password re-auth, last-admin, disable/enable/sign-out, workflow privacy and regeneration, feedback filters/CSV, audit, full 2FA flow, rate limit 429. |
| `tests/feedback-test.mjs` (local Node) | **23/23 PASS, 0 FAIL** | Card delivered to FlowTeams receiver channel, validation, rate limits, honeypot, retry path. |
| `tests/feedback-test.mjs https://workflows.freebuff.site --live` | **13/13 PASS, 0 FAIL, 1 SKIPPED** | Invalid ratings/e-mail/comment/extra field/too-fast → 400; honeypot → 400; valid feedback → 201 `forwarded:true`; per-e-mail rate limit `201,201,201,429`. Skipped: channel spot-check (no account file); channel arrival verified separately via feedback channel alerts 1009/1012 and Admin → Feedback. |
| `tests/live-test.mjs` preview Worker (21 Dec) | **78/78 PASS, 0 FAIL** | `https://workflows-sl8yp6-preview.freebuff.site` |
| `tests/live-test.mjs` production Worker (21 Dec) | **78/78 PASS, 0 FAIL** | `https://workflows.freebuff.site` |
| `tests/live-test.mjs` production Worker (22 Dec, final build) | **80/80 PASS, 0 FAIL** | `https://workflows.freebuff.site`; includes cleanup check |
| Live admin API + browser checks (production) | **26/26 API PASS; browser PASS** | Temporarily promoted existing test account. Admin: Overview, Users, Workflows, Feedback + filter + CSV, Audit + filters, 2FA setup/enable/login/disable, wrong-password re-auth 403, self-protection. Normal user: 13 admin routes 403 generic, no Admin entry, admin route redirects to Settings. Account demoted back to user; DB check: only Danish is admin. |
| Admin UI browser checks (preview path) | **PASS** | Normal user: no Admin card, route redirects, browser PATCH/GET admin routes 403. Admin: 2FA prompt, all six tabs, role sheet (wrong/right password + checkmark), workflow toggle/regenerate, feedback filter + CSV download, audit filter, 2FA on/off in UI, light/dark, 390 px mobile, reduced motion. |

Same-host forwarding fix (21 December 2026): the Worker previously returned `forwarded: false` with `last_error` = HTTP 522 because `FEEDBACK_WEBHOOK_URL` is a FlowTeams hook on the same host. The Worker now delivers same-host FlowTeams cards in-process through the webhook handler. After the fix, live production returns `201 {"ok":true,"stored":true,"forwarded":true}`, rows get `delivered_at`, and cards arrive in the `feedbacks` channel (alerts 1009 and 1012). Older failed rows were retried and delivered the same way. See [AUDIT.md](AUDIT.md).

## Phase 3/4 live results (22 December 2026)

Final build deployed to production at `2026-12-22T20:01:41Z`: bundle `assets/index-RPeE0FQz.js`, Worker `worker-dist/worker.js` 302.3 kb. Preview environment was deployed with the same build.

| Run | Result | Notes |
| --- | --- | --- |
| `tests/phase34-live.mjs` local Node | **27/27 PASS, 0 FAIL** | Forgot generic/unknown/honeypot parity, invalid/empty reset token generic 400, forgot rate limit 429 + Retry-After, team create/rename/delete permissions, private channel visibility, channel prefs, archive/unarchive, admin routes 401/403 with no admin data. |
| `tests/phase34-live.mjs` production Worker | **27/27 PASS, 0 FAIL** | `https://workflows.freebuff.site`, final build (rerun after the lockout fix); test team deleted at the end. |
| `tests/live-test.mjs` production Worker | **80/80 PASS, 0 FAIL** | Final build `index-RPeE0FQz.js`; includes the new cleanup check (delete team 200, settings then 404). Runs on 22 December exposed real Worker-only failures that local Node did not: the per-workflow webhook rate limit and the failed sign-in lockout were kept only in isolate memory. Both counters now live in D1 (`webhook_rate` and `auth_rate`), and the final rerun passed 80/80. The cleanup call also lacked `confirmName` (fixed in the test). |
| Browser checks, production | **PASS** | Desktop 1440 × 900 light + dark and mobile 390 × 844 light + dark: `/`, `/login`, `/app/alerts`, `/app/workflows`, `/app/settings`, `/app/channels/:id`, `/reset-password`; no horizontal overflow, no page errors. Theme toggle Light/Dark/Auto, persistence and system-follow verified; forgot-password modal and reset page verified. Four browser failures were found and fixed before the final deploy: missing `teamMenuAnchor` state (blank app), missing `Check` icon import in the forgot-password success view (blank page), hard-coded theme provider setters, and the Worker webhook rate limit. Browser checks were run before the final lockout-only Worker deploy; that deploy changed no frontend files (`index-RPeE0FQz.js` is the same bundle). |
| Phase 4 write count, local `tests/measure-writes.mjs` | **0 writes** | 25 authenticated `GET /api/bootstrap` page loads: `dataRows=0`, `estD1=0`; 60 `GET /api/health` checks: `dataRows=0`, `estD1=0`. |
| Phase 4 live read-only probe, production | **HTTP 200/401 as expected; quota delta not readable** | GET `/`, `/assets/index-RPeE0FQz.js`, `/api/health` → 200; anonymous `/api/admin/dashboard` and `/api/bootstrap` → 401. The Sites quota snapshot stayed cached at `checkedAt 19:32:40Z` (`dailyD1Writes` 120/20000) before and after the probe, so a live write delta could not be measured from the hosting panel. |

Test accounts created by the live suites remain on production because the API intentionally has no account-delete endpoint; all test teams (and their channels, workflows, alerts, runs and audits) were deleted through the API and verified gone (`/api/bootstrap` teams `[]` for each test owner). Local test data was removed with `scripts/cleanup-test-data.mjs --apply` (0 rows left).

Admin dashboard 200-path browser checks and admin reset-link creation were not run live because no production admin credentials are available in this workspace; the admin API 401/403 checks and the earlier local admin suite cover those routes.

## Run the live API suite

```bash
node tests/live-test.mjs https://your-host.example
# or
npm run test:live -- https://your-host.example
```

The suite prints expected result, actual result and PASS or FAIL for each check. It exits with code 1 if any check fails. Use a test host or accept that it creates test accounts and teams on the target site.

It covers:

- health endpoint
- security headers on the app shell (CSP with `frame-ancestors 'none'` and `img-src 'self'`, HSTS, `X-Frame-Options: DENY`, nosniff, Referrer-Policy, Permissions-Policy, no CORS wildcard)
- sign up, generic duplicate email error, short password, common password rejected, wrong password, login lockout 429, sign in, session cookie flags, persistent session, guest 401, CSRF header guard, sign out and sign back in
- team creation, public and private channels, rename, invite link, member sign-up and join, role checks
- workflow create, edit, list, member cannot see the URL, Owner regenerate, turn off/on, delete, deleted URL stops working
- webhook: Adaptive Card wrapper, unsafe link sanitising, `{"text":...}`, MessageCard, generic JSON facts, Splunk On-Call trigger/acknowledge/resolve with empty routing key and placeholders, invalid JSON, empty body, wrong signature, unknown workflow, same generic error for wrong ID and wrong signature, non-JSON content type (415), deeply nested JSON (400), payload with too many fields (400), optional secret header (enable → token, no header 401, with header 202, disable → 202), oversized payload (413), rate limit (429)
- alerts pagination, status coverage, test alert, run history, Resubmit, Adaptive Card Submit responses
- audit log, refresh on every SPA route, unknown API 404

## Latest API results

Target: local Node server, preview Worker and production Worker (Freebuff Sites), 20 December 2026. On 21 December 2026 the final build (`index-BqtkU-Rg.js`) passed **78/78** again on preview and production, plus the live admin/browser/feedback checks above.

| Run | Result | Notes |
| --- | --- | --- |
| Before hardening (production, 70 checks) | **70/70 PASS** | Earlier compact-alert round. |
| Local Node server after hardening | **78/78 PASS, 0 FAIL** | Fresh database; also checked start against an existing database for the secret migration. |
| Preview Worker after hardening | **78/78 PASS, 0 FAIL** | `https://workflows-sl8yp6-preview.freebuff.site`; hardened headers confirmed. |
| Production Worker after hardening | **78/78 PASS, 0 FAIL** | `https://workflows.freebuff.site`; hardened headers confirmed. |

## Browser test checklist and latest results

The compact-alert round (20 December 2026) tested the live site at 1440 × 900 and 390 × 844, light and dark. Screenshots are in [docs/screenshots](screenshots/).

| # | Check | Expected | Result | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Post layout | Small round avatar, sender line, time, card, small React/Reply row | **PASS** | Avatar 28 px round; padding `10px 12px 7px`; radius 12 px; 8 px gap between posts |
| 2 | Card width | Fits content, max about 460–520 px, left aligned | **PASS** | Observed widths 220–480 px; CSS `max-width: min(480px, 100%)` |
| 3 | Field rows | Bold title first; one `Label : value` row per field at 13 px / 18–20 px; no table borders | **PASS** | All fact rows measured 19 px high, 13 px font |
| 4 | 3-field alert | Compact, all fields visible | **PASS** | Card height 124 px — [desktop light](screenshots/live-alert-feed-light.png) |
| 5 | 6-field alert | Target about 140–180 px | **PASS** | Card height 181 px (1 px over the target) — [desktop light](screenshots/live-alert-feed-light.png) |
| 6 | 12-field alert | All fields visible, compact | **PASS** | Card height 295 px — [desktop dark](screenshots/live-alert-feed-dark.png) |
| 7 | Long title and long text | Everything wraps and stays visible, no "Show more" | **PASS** | Card height 431 px; no truncation — [long text](screenshots/live-alert-feed-light.png) |
| 8 | Empty fields | Empty fields hidden | **PASS** | Only Incident Number, Title and Zone shown; card height 124 px — [empty fields](screenshots/live-alert-feed-light.png) |
| 9 | OpenUrl button | Small outlined button, 28–32 px high | **PASS** | Button 30 px high, outlined — [empty fields / button / Splunk](screenshots/live-alert-feed-light.png) |
| 10 | Splunk On-Call alert | Much smaller than half a screen | **PASS** | Card height 223 px — [Splunk alert](screenshots/live-alert-feed-light.png) |
| 11 | Status badges | Triggered / Acknowledged / Resolved shown with text and symbol | **PASS (partly verified)** | Triggered badge with SVG symbol seen in screenshots; Acknowledged (1) and Resolved (1) badges verified by DOM counts only and not inspected visually |
| 12 | Coloured edge | 2 px status edge on the card | **PASS** | 2 px left edge red for Triggered; amber and green rules present in CSS |
| 13 | Footer | Thin grey line with truncated incident chip and "Alerts via Workflows" | **PASS** | Chip shows `INC-2026-000…H-99999`; tap copies the full `INC-2026-0000000000-ABCDEFGH-99999` |
| 14 | Dark mode | Apple dark colours, card background `rgba(28,28,30,0.92)` | **PASS** | [desktop dark](screenshots/live-alert-feed-dark.png) |
| 15 | Mobile 390 px | No horizontal overflow; card fits the screen | **PASS** | [mobile light](screenshots/live-security-light.png), [mobile long text](screenshots/live-security-light.png) |
| 16 | React and Reply | Toggle shows "👍 1"; Reply saves an inline reply; both survive reload | **PASS (browser-local)** | `ft:react:424` and `ft:reply:424` persisted after reload; saved in `localStorage` only |
| 17 | Live arrival | New webhook alerts arrive without reload | **PASS** | LIVE-5001 to LIVE-5006 returned 202 and arrived over WebSocket in 84–435 ms |
| 18 | "New alerts" pill | Shown when scrolled up; tap scrolls to the newest alert | **PASS** | Pill showed "New alerts 1"; tap moved the feed to the newest post |
| 19 | Auto-scroll to newest | Opening a channel scrolls to the newest; a live alert while at the bottom lands fully visible | **PASS** | After the live alert the feed was at `fromBottom=0` and the newest post was fully visible |
| 20 | No "Show card" / collapse | All content shown at once | **PASS** | No collapse control in the DOM; every alert shows its full card |

### Earlier rounds (reported at the time)

| Round | Result | Notes |
| --- | --- | --- |
| Build round: accounts, channels, workflows, webhook formats, Splunk lifecycle, menus, login page, desktop/mobile, light/dark | **PASS** | Tested on the live site and reported with pass/fail per check |
| Apple restyle round: Apple fonts, colours, status symbols, spring motion, menus and dialogs | **PASS** | Desktop and mobile light/dark screenshots; later login ad round verified reduced-motion still and controls |

### Known test limitations

- Acknowledged and Resolved badges were counted in the DOM, not inspected in a screenshot.
- The webhook rate limit now uses a shared D1 counter per workflow, so the limit holds across Worker isolates; a burst that crosses a fixed minute boundary can still reset, in which case rerun the check.
- Live test accounts cannot be deleted through the API (no account-delete endpoint); admins must remove them from the database. Live test teams, channels, workflows and alerts are deleted by the suites.
- The live hosting quota snapshot can be stale, so read-only write counts are measured with `tests/measure-writes.mjs` locally rather than from the panel.
- The browser checks were run manually or with ad-hoc Playwright sessions; they are not committed as an automated browser suite.
- The live feedback channel spot-check is skipped when no owner account file is present; card arrival must then be confirmed through Admin → Feedback, the channel alert list, or a DB probe (as done in the 21 December audit).
- Screenshots in this documentation are from the compact build on the test channel, with the account e-mail and test on-call value blurred.

## Checks run for this documentation commit

| Check | Result |
| --- | --- |
| App code untouched in the docs commit | **PASS** — only `README.md`, `.env.example` and `docs/**` are staged |
| `.gitignore` covers `.env`, local databases and build output | **PASS** — verified with `git check-ignore` for `.env`, `data/flowteams.db`, `*.db`, `dist/` and `worker-dist/` |
| Secret scan of the working tree and full git history | **PASS** — no real webhook URLs, passwords, tokens, API keys or private keys found; only placeholders and public site URLs |
| Docs contain no real webhook URLs, tokens, passwords or personal data | **PASS** — placeholders only; screenshots redacted |
| Screenshots present and readable | **PASS** — 7 PNG files in `docs/screenshots/` |

## Checks run for the security round (20 December 2026)

| Check | Result |
| --- | --- |
| `node --check` on all changed server/worker files | **PASS** |
| `npm run build` and `npm run build:sites` | **PASS** |
| Local Node suite (fresh DB) | **78/78 PASS** |
| Local Node start against existing DB (secret migration) | **PASS** — `/api/health` ok, legacy rows migrated |
| Preview Worker suite (after deploy) | **78/78 PASS** |
| Production Worker suite (after deploy) | **78/78 PASS** |
| Live headers on preview and production | **PASS** — CSP `img-src 'self'`, `frame-ancestors 'none'`, HSTS, COOP/CORP, Permissions-Policy, Referrer-Policy, X-Frame-Options DENY |
| `npm audit` (prod and full) | **PASS** — 0 vulnerabilities |
| Dependency versions pinned exactly | **PASS** — `package.json` uses exact versions; lockfile refreshed |
| Secret at rest check (local DB) | **PASS** — workflow secret starts with `v1.`, `secret_hash` is 64 hex chars |
| Auth audit rows | **PASS** — `auth.signup`, `auth.signin`, `auth.signout` present |
| Independent reviewer agent | **Limited** — no source or HTTP test access; see [docs/SECURITY_REVIEW.md](SECURITY_REVIEW.md) sections 1 and 6 |

## Sending test alerts safely

- Use the workflow **Run now** or **Send test alert** buttons, or post to a test workflow with a placeholder URL in scripts.
- Never paste a real webhook URL into documentation, issues or commits.
- The live test suite creates its own workflow and URL at run time; it does not store a fixed webhook URL in the repository.

## v1.1.0 test run (25 December 2026, preview Worker)

- node tests/security-live.mjs https://workflows-sl8yp6-preview.freebuff.site: 34/34 passed. Coverage: security headers and nonced CSP, hidden unconfigured providers, password length, common password and no-composition rules, session cookie flags, CSRF refusal, enumeration-safe sign-in, team/channel/workflow creation, one-time signing secret, HMAC accept and reject, IP allow-list block, validation and clear, password re-auth for URL regenerate, signing-secret rotate, 2FA setup, enable, status and TOTP sign-in, single use recovery code (10 to 9), session list, notices, JSON export without secrets, passkey options (enumeration-safe, re-auth required, WebAuthn options returned), delete my account, lockout 429.
- Browser checks at 1440 px: sign-in page renders in light and dark (console clean after the Trusted Types fix); passkey button shown, Google and GitHub hidden; create-account mode and strength meter render; below 1024 px only the PC-only notice is shown with the exact text; signed-in alert feed, workflows page, channel, Security settings and Privacy and data render.
- Test data: every automated run used ZZ-TEST names. The final passing run deleted its workflow, channel, team and account (relogin 401 after self-delete). Two early runs left zz-test-owner-* accounts (and one zz-test-nocomp-* account) because self-delete was broken before the body fix; those were signed in and deleted afterwards (relogin 401). The demo account, team, channel, workflow and two signed alerts used for screenshots were deleted (workflow 200, team 200, account 200, relogin 401). A final count check on the preview database was not possible from this workspace because it has no admin login; see the report for the exact limitation.
- Not tested on the live site: admin System tabs, admin delete flows, admin 2FA gate, live Google/GitHub OAuth, a real passkey ceremony, Resend email, and Node server parity. Preview and production are separate databases; production was updated with the same build.

## v1.2.0 draft test run (25 December 2026, local Worker harness and preview Worker)

Build: `npm run build:sites` passed; Worker bundle 505.2 kb (clean build without the temporary preview test helper).

### Local Worker harness (real fetch handler + SQLite D1 adapter + captured Resend endpoint)

- `node tests/maintenance-releases-local.mjs`: **83/83 passed**.
- Coverage: maintenance defaults, preview state, toggle on/off with password + TOTP re-auth, wrong password 403, admin bypass on `/admin` and admin session, non-admin API 503 JSON, health 200, static `/maintenance.html` cached and database-independent, maintenance screen for a page URL not cached (`no-store`), public status not cached (`no-store`), kill switch `MAINTENANCE_KILL_SWITCH=1`, schedule start and end, webhook "keep receiving" and "pause" (503 + Retry-After 300), direct database writes that stand in for another Worker isolate applying at once for maintenance on, maintenance off, webhook pause and webhook keep, system-health posts for on/off and schedule updates, audit entries; subscribe validation, honeypot, identical responses for known and unknown emails, per-IP and per-email rate limits, maximum subscriber cap, daily email cap, confirmation email with link, confirm, duplicate, unsubscribe link and one-click page, unconfirmed cleanup after 3 days, maintenance-end "FlowTeams is back" email, admin subscriber counts/search/CSV/preview delete; release draft creation, version suggestion, XSS strip, drafts invisible to users, approve, publish with re-auth and typed version, email subscribers queue, system-health post, correction draft, published edit blocked, unpublish hides, delete, non-admin 403, audit entries for create/edit/approve/publish/unpublish/delete, public list cache and pagination.

### Live preview Worker (`https://workflows-sl8yp6-preview.freebuff.site`)

- `node tests/maintenance-releases-live.mjs <preview>` with the temporary preview-only admin helper: **66/66 passed**.
- Coverage: health OK, static maintenance screen cached (`public, max-age=15, stale-while-revalidate=60`), `/admin` bypass, signed-out admin API 401, public status off, admin signup + 2FA, non-admin 403 on admin maintenance and release APIs, wrong-password toggle 403, maintenance ON with re-auth, public status ON, non-admin API 503 JSON, health OK during maintenance, document request shows the maintenance screen, `/admin` and admin session bypass, banner state, webhook keep (202) and pause (503 + Retry-After 300), schedule save with re-auth, schedule ON in window and OFF after window, subscribe invalid 400, honeypot generic, provider-not-configured notice with identical known/unknown responses, per-IP 429, per-email 429, admin counts/limits, maximum subscriber 409, CSV export, delete preview, maintenance OFF with re-auth, maintenance audit entries, system-health post on the `system-health` workflow, release list with v1.2.0 draft, draft create, Markdown HTML stripped, draft invisible, non-admin publish 403, unapproved publish blocked 400, approve, typed version required 400, publish with re-auth, published visible, cached list, published edit blocked 409, correction draft, unpublish with re-auth, unpublished invisible, release audit entries, cleanup of all test subscribers, releases, team/workflow, normal user and admin account, maintenance OFF at the end.
- The 8-second in-memory state cache was removed. Maintenance state is read fresh from one small database row on each request (one read per request), so on/off and webhook pause changes apply at once in every Worker isolate. The live test no longer waits after toggles or webhook-mode changes, and it checks `no-store` on the public status and on the maintenance screen for a page URL.
- After the run the temporary helper route was removed from the source, the clean build was deployed to preview, `POST /api/_zz-test/helper` returned **404**, and the public checks passed **5/5** with no `ZZ_TEST_PROMOTE_TOKEN` set.
- After the state-cache fix, the clean build was deployed to preview (request `v120-instant-state-20261225-a1`) and the read-only public checks passed **7/7**: health OK, `/maintenance.html` still cached, `/admin` bypass, signed-out admin API 401, public status off, public status `no-store`, home page serves the app when maintenance is off. The full admin live flow was not run again because the temporary promote helper is removed; the local harness covers on/off and webhook changes, including direct database writes that stand in for another Worker isolate.

### Browser check (preview, 1440 x 900, light and dark)

- `/maintenance.html` with a mocked ON status shows logo, title, default message, status line, "Back in about 25 minutes", Subscribe for updates, email field, Notify me, release opt-in checkbox, privacy note, admin sign-in link and four drifting blobs in light and dark.
- Fixed the dark-mode logo contrast by giving the logo tile a white background.

### Test data and limits

- All run data used `ZZ-TEST` names. The passing live run deleted 3 test subscribers, all test releases (the seeded v1.2.0 draft stayed), the ZZ-TEST team/workflow, the normal test user and the test admin (helper verified 0 ZZ-TEST subscribers and 0 ZZ-TEST releases before account deletion). Maintenance was OFF at the end.
- Rate-limit counters (`auth_rate` subscribe keys) were cleared by the temporary helper before it was removed.
- Immutable audit rows from the test run remain in the preview audit log: the audit log has no delete path by design (this includes `auth.signin` and `admin.*` test entries).
- The preview-only secret `ZZ_TEST_PROMOTE_TOKEN` was replaced with a new random value (the Sites tool has no delete-secret action). It is unused because its route is gone: `POST /api/_zz-test/helper` and `GET /api/_zz-test/helper` both return **404** with `{"error":"This API route does not exist."}`. Preview has no `RESEND_API_KEY`, so live confirmation, unsubscribe-email and maintenance-end emails could not be delivered on preview. Those flows passed locally against the captured Resend endpoint. Production was not deployed at that time; live results are in the v1.2.0 release section below.
- Not verified live on preview: admin screens in the browser, the What's new popup and unseen dot in the browser, real TOTP sign-in through the UI, Google/GitHub OAuth, passkeys, Node server parity.

## v1.2.0 release results (25 December 2026)

Release commit on branch `freebuff/fa7aa35e94c45384fd3f277c` (PR #4, not merged). Clean Worker bundle `worker-dist/worker.js` 505.2 kb (no test helper). v1.2.0 is published in the production database and the clean build runs on preview and production.

### Preview verification

- `ZZ_TEST_PROMOTE_TOKEN` was rotated, a temporary guarded helper route was deployed to preview only for the checks, and the clean build was redeployed afterwards.
- `node tests/maintenance-releases-live.mjs https://workflows-sl8yp6-preview.freebuff.site` with the temporary helper: **69/69 passed** (full admin flow on the live preview Worker, no waits after maintenance toggles or webhook changes).
- Browser checks at 1440 x 1000, light and dark, with temporary ZZ-TEST accounts (deleted afterwards):
  - Admin > System > Maintenance: title, Maintenance OFF pill, master switch, Turn on maintenance button with re-auth note, live preview card and Screen content fields.
  - Admin > Releases: v1.2.0 row with title, date, author, Needs maintenance pill, Published status, Unpublish and Create correction actions, New release button.
  - Admin > Subscribers: counts (1 total, 1 pending), daily email limit line, search, Export CSV, Resend confirmation, Send queued emails, Delete selected, and the pending test subscriber row.
  - What's new: the first-sign-in popup "FlowTeams v1.2.0 is here." showed the v1.2.0 notes; the profile menu item opened the sheet with v1.2.0, New / Improved / Security groups, all six items and Got it.
- Before the browser run, v1.2.0 was approved and published on preview (no email, no system-health post) so What's new had real notes.

### Production release

- Clean v1.2.0 code was deployed to production with a temporary guarded helper (same code plus helper). `ADMIN_PROMOTE_TOKEN` was rotated for the work and rotated again after the clean deploy.
- Temporary accounts created through the helper (no sign-up alerts in real channels): one admin with 2FA on and one normal user; both deleted afterwards.
- Maintenance was turned ON with password + TOTP. Public status showed ON at once (`no-store`) and `/` served the maintenance screen (`no-store`). v1.2.0 was approved and published with password + TOTP and typed `1.2.0` (also email subscribers and post to system-health). Maintenance was turned OFF again; public status showed OFF and the home page served the app at once.
- Production API checks: first release run **22/28**; 5 failures were the Resend sender rejection below and 1 was a check order mistake (release visibility checked while maintenance was still ON). After switching the test recipient to the Resend account owner address, the email run passed **9/9**. Audit entries: `admin.maintenance.enabled`, `admin.maintenance.disabled`, `admin.release.approved`, `admin.release.published`. Published v1.2.0 was visible to a signed-in user with 6 items, and the production What's new popup showed v1.2.0 in the browser.

### Real Resend emails

- Production has `RESEND_API_KEY` and no `EMAIL_FROM`, so mail uses the default sender `FlowTeams <onboarding@resend.dev>`.
- Resend accepts `onboarding@resend.dev` only for the Resend account owner address (`mohammaddanishdanu@gmail.com`). Sending to `danudanishhmd@gmail.com` returned HTTP 403 `validation_error` ("You can only send testing emails to your own email address ..."). To email other addresses, verify a domain at resend.com/domains and set `EMAIL_FROM` to an address on that domain.
- Real sends to the Resend account owner address through Resend: **3** - subscribe confirmation, v1.2.0 release email, and "FlowTeams is back" maintenance-ended email. Resend accepted each one (`email_sends` went 0 -> 1 -> 2 -> 3; queue empty). Inbox arrival was not checked from this workspace; the account owner can confirm the three messages.
- The subscriber row and the two failed queue entries for `danudanishhmd@gmail.com` were deleted after the finding. Test assistance: the helper marked the owner subscriber confirmed instead of opening the inbox link, and queued one release email; the email content and delivery came from the normal production code.

### Cleanup and final state

- Test data removed: test subscribers (0 remain), ZZ-TEST users (admin and normal, 0 remain), temporary queue rows. Maintenance OFF.
- Helper route removed from source; clean Worker rebuilt (505.2 kb, no `_zz-test` string) and deployed to production and preview. `POST /api/_zz-test/helper` returns 404 on both. `ADMIN_PROMOTE_TOKEN` (production) and `ZZ_TEST_PROMOTE_TOKEN` (preview) were each replaced with a new random value and are unused.
- Final read-only checks: production `/api/health` 200, `/` serves the app 200, `/api/maintenance/status` 200 `no-store` with `enabled:false`, `/maintenance.html` cached 200, signed-out `/api/admin/releases` and `/api/releases` 401; preview read-only suite **7/7 passed**.
- Not verified: inbox arrival of the three Resend emails; email delivery to addresses other than the Resend account owner; Danish's own admin login (no production credentials were used or changed). `/api/health` still reports `"version":"1.0.0"` because `APP_VERSION` is not set in production; the release record and notes are v1.2.0.

## v1.2.1 draft — Maintenance mode needs no code (26–27 December 2026)

Status: **draft**. Preview only. **Production was not deployed** (awaiting approval).

### What changed

- `worker/maintenance.js`: removed `verifyAdminReauth` from maintenance state changes. The endpoint no longer reads `password` or `totp`.
- `src/components/AdminMaintenance.jsx`: the re-authentication dialog is replaced by a simple glass confirmation sheet for Turning on and for saving the schedule. Turning off is one click. The screen text no longer mentions a password or authenticator code.
- `src/pages/Workspace.jsx`: the banner Turn off button calls the endpoint directly with one click and no dialog.
- Other sensitive actions keep `verifyAdminReauth` (release publish/unpublish/delete, subscriber delete, role changes, e-mail/password changes, sign-in methods, webhook URL regeneration, account deletion). The admin route still requires an admin session and admin 2FA, keeps CSRF protection and rate limits.

### Local Worker harness

- `node tests/maintenance-releases-local.mjs`: **85/85 passed**.
- New checks: signed-out toggle refused (401), non-admin toggle 403, admin without 2FA still blocked by the existing admin 2FA rule (`two_factor_setup_required`), 2FA admin toggles ON and OFF with no password or code, schedule saves with no code, release publish without password/code 403, subscriber delete without password/code 403, webhook pause/keep saves with no code. Schedule window, kill switch, audit entries and system-health posts still pass.

### Live preview Worker (`https://workflows-sl8yp6-preview.freebuff.site`)

- `node tests/maintenance-releases-live.mjs <preview>` with the temporary preview-only admin helper: **67/68 passed**. The one failure was `admin release list includes the v1.2.0 draft`: v1.2.0 was already published on preview in the earlier release task, so no draft exists there. It is not related to this change.
- Passing maintenance checks include: signed-out admin API 401, non-admin 403, maintenance ON with no code or password, public status ON at once, schedule saved with no code and schedule ON/OFF by clock, webhook keep/pause, maintenance OFF with no code or password, audit entries (`enabled`, `disabled`, `schedule_updated`, `updated`) and system-health posts, release publish/unpublish still with re-authentication.
- Extra live API checks with temporary preview accounts (**21/21 passed**): admin without 2FA gets 403 `two_factor_setup_required` (existing admin 2FA rule), normal user toggle 403, signed-out toggle 401 (existing response), CSRF guard 403 without same-origin header, 2FA admin ON/OFF with no code, webhook pause/keep with no code, release publish without password/code 403, subscriber delete without password/code 403, system-health posts.
- Read-only public checks after the clean preview deploy: **7/7 passed**. Helper route removed: `GET` and `POST /api/_zz-test/helper` return **404**. `ZZ_TEST_PROMOTE_TOKEN` was rotated to a new random unused value.

### Browser check (preview, 1440 x 1000, light and dark)

- Admin > System > Maintenance shows the new text (no password/authenticator wording), the toggle, Turn on maintenance and the admin note.
- Pause webhooks: saved with no code prompt (inline warning shown). Turn on opens the glass sheet over the blurred page: title "Turn on maintenance mode?", subtitle "Users will see the maintenance page.", the pause warning line, Cancel and Turn on. No input fields in the sheet. Screenshot: `.tmp/maint-sheet-pause-light.png`.
- Dark mode sheet: same sheet, no pause warning with Keep receiving. Screenshot: `.tmp/maint-sheet-dark.png`.
- Turn on: ON pill, toggle, Turn off maintenance, banner with Turn off (soft spring). Screenshot: `.tmp/maint-on-banner-light.png`.
- Banner Turn off: one click, no dialog; maintenance turned off. Admin page Turn off maintenance: one click, no dialog; maintenance turned off.
- Schedule: "Save maintenance schedule?" sheet with no input fields; saving and clearing the schedule worked with no code. Screenshot: `.tmp/maint-schedule-light.png`.
- Reduced-motion CSS and Apple system font were not changed; the existing veil/spring/ripple styles apply to the new sheet (it uses the shared glass Modal and Button).

### Cleanup and final state

- Test data deleted: 3 ZZ-TEST users (2FA admin, no-2FA admin, normal user), the ZZ-TEST team/channel/workflow and its alerts, the test release, test sessions, tokens and audits for those users. `users-before` 3 -> all removed (`remaining: 0` each). Maintenance is OFF. Audit rows from the temporary helper promotion and maintenance toggles were deleted with the helper delete.
- Helper route removed, clean build deployed to preview (`maint-clean-preview-20261226-a2`), preview token rotated. Production build and data were not changed by this task.

## v1.3.0 release results (27 December 2026)

Status: **published and live**. Clean build deployed to preview and production; temporary test helper removed.

### Local checks

| Check | Result | Evidence |
| --- | --- | --- |
| `node tests/home-dashboard-local.mjs` | **PASS 36/36** | Per-user isolation, real counts, cache headers, no session write, admin summary only for admins, 403 on admin routes for normal users, health/maintenance chip, test-alert own-workflow rule, release lint terms and clean v1.3.0 lines, draft hidden, flagged publish 400 then confirmed 200, audit entries. |
| `node tests/maintenance-releases-local.mjs` | **PASS 85/85** | Maintenance and releases checks after the changes. |
| `npm run build:sites` | **PASS** | Client and Worker bundle built; clean Worker has no `_zz-test` route; final public bundle `assets/index-Cgk6QczO.js`. |

### Preview checks (1440 x 1000, light and dark, temporary ZZ-TEST data only)

- Sign-in landing: normal user lands on `/app/home` (also empty, member, second-user and admin accounts). Welcome name and date are correct; admin sees the admin summary row, normal users do not; member gets 403 from `/api/admin/overview` and redirect from `/app/settings/admin` to `/app/settings`.
- Real data and isolation: owner counts matched live data (4 alerts, 3 workflows with 2 active / 1 off / 1 failed in 24 h, 3 channels, 1 team, busiest `alerts-main`, webhook rate 80%, 5 latest alerts only from own team). Second user saw only their own 1 alert/workflow and no owner content. Empty account saw friendly empty states and "Not available" for webhook metrics. After fixing a browser-cache leak found during this test, switching second -> empty showed a clean empty Home with no second-user data.
- Home API: `GET /api/home/dashboard` status 200, `Cache-Control: private, max-age=30`, `Vary: Cookie`, per-user query key; no polling while hidden (code path checks visibility); read-only.
- Quick actions: New workflow opened the setup sheet (also via `/app/workflows?new=1`); Esc closed it; Back returned Home. New channel opened the create-channel sheet; Esc closed it. Send test alert sent an alert (dashboard 24 h count 4 -> 5 via no-store check). Open latest alert opened the channel; Back returned Home.
- Back button present on every non-Home screen visited: Settings, Privacy and data (direct load), Security (direct load), Workflows, channel, Admin Overview, Users, Releases (also direct load), System > Maintenance. Each returned to Home after a direct load or to the previous screen; Alt+Left also returned Home; Home hides Back. Settings with an edited field prompted "Discard changes?"; Keep editing stayed, Discard changes returned Home. Esc closed sheets before navigating.
- Reduced motion (`prefers-reduced-motion: reduce`): card animation none, sparkline animation none, status dot animation none, blob animation none, transform none; metrics showed final values.
- What's new: v1.3.0 popup showed exactly the 4 required lines with the unseen dot; Got it cleared the dot. Top-bar button and Home "See all" opened the sheet with v1.3.0 and v1.2.0. Draft 9.9.9 never appeared in popup, sheet or API. After v1.3.0 publish, Home What's new card showed Version 1.3.0 and the sheet had all 4 exact lines.
- Release lint UI: editing draft 9.9.9 showed the warning for "admins"; clicking Approve and publish was blocked with "Line 1 mentions "admins" ... tick "This line is user-facing" before publishing." Ticking the per-line confirmation let the publish dialog open. Backend returned 400 for flagged publish without `confirmUserFacing` and 200 with confirmation.
- Screenshots inspected: Home owner light and dark, Home empty light, Admin Home light, What's new sheet v1.3.0, Settings light/dark, channel light/dark, Admin Overview light/dark, Admin Releases light, release editor lint warning. After screenshots of Settings, channel and Admin show the existing app look with only the new top-bar Back and What's new buttons. Limitation: the "before" captures collected earlier were covered by the v1.2 What's new popup and are not usable as a clean before/after pixel diff; no clean pixel diff was produced.
- Bug fixed during preview testing: the browser cache could serve the previous account's dashboard to a second account on the same browser. Fixed with `Vary: Cookie` plus a per-user query key; retested second -> empty cleanly.

### Production checks (https://workflows.freebuff.site)

- Temporary helper build used only to promote one ZZ-TEST admin named "Freebuff builder" and publish v1.3.0 with the exact 4 lines (no subscriber email, no system-health post). Release listed as published, visible, 4 items; normal user session saw v1.3.0 and v1.2.0, all 4 lines exact, Home dashboard 200 and `/api/admin/overview` 403.
- Browser smoke on production (normal ZZ-TEST user): sign-in landed Home, welcome name correct, 6 cards, no admin row, friendly empty states, "Not available" webhook metric, "All systems working", Back hidden on Home. What's new popup showed v1.3.0 exact lines with unseen dot; Got it cleared the dot. What's new sheet via top-bar button showed all 4 lines; Esc closed it. Back on Settings (direct load) returned Home. Dashboard headers: `private, max-age=30`, `Vary: Cookie`.
- Production cleanup: `/api/admin/data/test-data` before showed 3 Users and 0 Teams/Workflows/Alerts; wipe removed the two non-admin test users (the endpoint returned 500 from the cleanup audit step, so the remaining admin was removed with the temporary helper); helper delete returned `remaining: 0` for every test account and both deleted test logins returned 401. Preview cleanup similarly left 0 ZZ-TEST users/teams/workflows/alerts and removed the draft 9.9.9 and preview v1.3.0 test releases.
- Final clean production deploy (`v130-clean-prod-20261227-a1`, helper route absent): `/api/health` 200, `/` 200, `/login` 200, `GET` and `POST /api/_zz-test/helper` 404, `/api/home/dashboard` and `/api/releases` without a session 401; clean preview `GET`/`POST` helper also 404 after preview token rotation.
- Note: authenticated production smoke ran on the helper build before cleanup; the final clean production build differs only by the removed helper route and was verified with the signed-out checks above (an account cannot be left behind on production to re-test signed-in after helper removal).

## v1.4.0 results (27 December 2026 preview draft; published 28 December 2026)

Status: **published and live**. Preview checks ran on the clean build `v140-preview-20261227-a4-clean` with ZZ-TEST data only. After approval, `v1.4.0` was published on production and the clean build was deployed to production on 28 December 2026; see the production section below.

### Local checks

| Check | Result | Evidence |
| --- | --- | --- |
| `node tests/social-island-local.mjs` | **PASS 30/30** | Reaction add/remove and idempotent double-click, max 12 different emoji, invalid emoji rejected, non-member 404, anon 401, replies plain text and XSS escaped, 280 limit, rate limit, preferences persist per user, no audit rows, page loads write nothing, cleanup zero rows. |
| `node tests/home-dashboard-local.mjs` | **PASS 36/36** | Existing Home dashboard checks. |
| `node tests/maintenance-releases-local.mjs` | **PASS 85/85** | Existing maintenance and release checks. |
| `npm run build:sites` | **PASS** | Client and Worker bundle built; clean Worker has 0 `_zz-test` occurrences. |

### Preview browser checks (1440 x 900, light and dark, ZZ-TEST data)

- Emoji picker and reactions: React opens the quick row of 8; More opens the full picker with 9 categories, search, recents and 6 skin tones; search "rocket" finds 🚀; keyboard arrows, Enter and Esc work and focus returns to React. Add, remove and double-click do not double-count; own reaction is highlighted; count pill tooltip lists names only. Live two-account test: owner reaction appears on the member page live and member reaction/reply appears on the owner page live. Backend it-was-not-me tests: invalid emoji, non-member and anonymous are rejected (local suite). Screenshots: `.tmp/v140-emoji-quick-light.png`, `.tmp/v140-emoji-full-light.png`, `.tmp/v140-reaction-added-light.png`, `.tmp/v140-live-member-reaction-light.png`, `.tmp/v140-live-owner-light.png`.
- Island: a single alert shows compact then expands on click with Open / Reply / Mute channel / Dismiss, status/severity and safe lines (URL shown as `[link]`); script text is escaped (`window.__xss=0`). Reply fails with an error and Retry, then Retry sends and the island auto-dismisses; reply appears in the channel feed escaped. A burst of 10 groups into one pill with "1 of 10" and working previous/next stepping; Open goes to `/app/channels/<id>?alert=<id>`, highlights the row and clears the island. Auto-dismiss after about 6 seconds; hover pauses it. Mute channel mutes the channel, hides the island and suppresses later alerts from it. Hidden for the channel being viewed and for the notification toggle off. Desktop notification while the tab is hidden (with a stubbed Notification API): title and first lines only, URL replaced with `[link]`, no script or webhook URL, click opens the alert. Denied permission shows a clear message and no system notification. Screenshots: `.tmp/v140-island-compact-light.png`, `.tmp/v140-island-expanded-light.png`, `.tmp/v140-island-reply-error-light.png`, `.tmp/v140-island-burst-light.png`, `.tmp/v140-island-burst-expanded-light.png`, `.tmp/v140-notification-permission-modal-light.png`, `.tmp/v140-notification-denied-light.png`.
- Side menu: order is Home, team (Owner badge), channels, Notifications, Dark mode, Settings pinned. Collapsed rail shows icon switches with 44 x 44 px targets and state tooltips; Settings stays pinned. Dark mode toggles immediately, saves per account, survives reload with the theme set before first paint via the inline script (no flash). Settings > Appearance shows "Use system setting" and returns to the system choice (button disabled while following the system). Screenshots: `.tmp/v140-home-dark.png`, `.tmp/v140-settings-dark.png`, `.tmp/v140-settings-dark-collapsed.png`, `.tmp/v140-settings-system-light.png`.
- Layout comparison: Settings, channel and Admin screens keep their earlier layout and structure; the only differences are the intended new side-menu switches / Owner badge and the Appearance card in Settings, plus the Admin release draft row. Screenshots: `.tmp/v140-settings-light.png` vs `.tmp/after-settings-light.png`, `.tmp/v140-channel-light.png` vs `.tmp/after-channel-light.png`, `.tmp/v140-admin-releases-light.png` / `.tmp/v140-admin-releases-dark.png` vs `.tmp/after-admin-light.png`.
- Release draft: v1.4.0 draft created in preview Admin > Releases with the three required user-facing lines; it is not visible to normal users and was not published. Screenshot: `.tmp/v140-admin-releases-light.png`.

### Cleanup and final counts (preview)

- Before cleanup: ZZ-TEST users 4, teams 1, channels 3, workflows 3, alerts 23, reactions 2, replies 2, releases (v1.4.0 draft) 1.
- After cleanup: users 0, teams 0, channels 0, workflows 0, alerts 0, reactions 0, replies 0, releases 0.
- Temporary helper removed from the code, clean build deployed to preview, helper endpoint checked absent. Production was not deployed and v1.4.0 was not published at that time.

## v1.4.0 release results (28 December 2026)

Status: **published and live**. Release note published in What's new with exactly the three approved lines: New: Emoji reactions on alerts; New: Alert notifications at the top of the screen with reply; New: Notification and dark mode switches in the side menu. Maintenance mode was not used (the schema changes are additive and the release needs no maintenance). No subscriber email and no system-health post were sent (both optional and not selected).

### Production release and smoke checks

- Temporary guarded helper build deployed to production (`v140-helper-prod-20261228-a1`), used only to promote one temporary ZZ-TEST admin (author name "Freebuff builder") and remove ZZ-TEST data afterwards.
- Production live checks: **22/22 passed**. Health OK; production serves bundle `assets/index-Dvg_6-TQ.js`; helper guard works; temporary admin signup, promote and 2FA; smoke team, channel, workflow and webhook alert delivered (202); 👍 reaction added, double-click idempotent (count 1), second member count 2, invalid emoji 400, non-member 404; reply saved and attached to the alert; notification and theme preferences saved and reset; v1.4.0 draft created, hidden from users (users saw 1.3.0, 1.2.0), approved, published with password + authenticator code + typed version; published v1.4.0 visible to users with exactly the three approved lines; earlier releases 1.3.0 and 1.2.0 still published.
- Cleanup: before counts ZZ-TEST users 4, teams 1, channels 1, workflows 1, alerts 1, reactions 2, replies 1, feedback 0, releases 0. After cleanup: users 0, teams 0, channels 0, workflows 0, alerts 0, reactions 0, replies 0, feedback 0, releases 0. The published v1.4.0 release stays; audit rows from the release actions stay in the audit log by design.
- Helper removed from source, clean build rebuilt (Worker `worker-dist/worker.js` 533.8 kb, 0 `_zz-test` occurrences in Worker and `dist/`) and deployed to production (`v140-clean-prod-20261228-a1`, `2026-12-28T01:05:50Z`). Final read-only checks on production: `/api/health` 200 OK, `/` serves the app 200 with `assets/index-Dvg_6-TQ.js`, `POST` and `GET /api/_zz-test/helper` 404, `/api/maintenance/status` `enabled:false`, signed-out `/api/admin/releases` 401, signed-out `/api/releases` 401, `/maintenance.html` 200. `ZZ_TEST_PROMOTE_TOKEN` was rotated to a new unused random value after the clean deploy.
- Not checked on production: a signed-in browser session after helper removal (no test account left on production); desktop notification and picker UI were verified on preview and with local tests. The final clean production build differs from the smoke-tested helper build only by the removed helper route.
