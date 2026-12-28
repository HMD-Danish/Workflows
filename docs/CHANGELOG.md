# Changelog

All changes to FlowTeams, in order. Dates are 19 December 2026 – 28 December 2026.

## v1.5.0 — release (28 December 2026)

Status: **published** on 28 December 2026 and deployed to production and preview as a clean build (temporary test route removed, ZZ-TEST data deleted). Production smoke checks passed 17/20; the 3 marked failures were wrong expected status codes in the test script (team/channel/workflow creation returned 201 and test-alert stages 202/200/202, all succeeded). The approved release note has the three user-facing lines below.

### User-facing release notes (published in What's new)

#### New

- A redesigned profile card
- A guided setup when you create an account

#### Improved

- Clearer status icons, smoother switches, a new sign-out animation, and a new code entry for two-factor sign-in

### Internal changes (not shown in user-facing release notes)

- Added React Bits components as local files in `src/components/ui/` (SpotlightCard, Stepper, StatusMark, SquishSwitch, HoldButton, CodeSlots) with the `motion` dependency; HugeIcons were not added and arrows/ticks use the app's Icon set. Notice added in `docs/THIRD_PARTY.md`.
- Added `useThemeTokens()` adapter; colours come from theme tokens and follow live theme changes.
- Profile card rebuilt with SpotlightCard for the profile menu, Settings > Profile and About me.
- Onboarding Stepper for new accounts: team, channel, optional webhook workflow with test alert, notifications and done; progress in `localStorage`, one `onboarded` flag write on completion or skip; Replay setup guide in Settings creates nothing. Worker adds `users.onboarded` (fresh default 0, existing accounts default 1) and exposes `preferences.onboarded`; `PATCH /api/me/preferences { onboarded: true }` is one-way. Schema version `2026-12-28-onboarding-flag-v1`.
- StatusMark used for step flows, workflow rows, run history, admin status checks and Home health lists.
- Every toggle replaced with SquishSwitch via one `Switch` wrapper; optimistic updates with rollback and error message.
- HoldButton adapted to click-to-confirm with second-click/Escape cancel; used for Sign out, destructive confirmations, Regenerate URL, Remove passkey, Unlink, maintenance, publish/unpublish and Send feedback. Existing safeguards still run first.
- CodeSlots used for all 6-digit code entry (sign-in 2FA, 2FA setup, re-authentication, 2FA off, code regeneration); recovery codes keep a normal input with a toggle link.
- Removed old toggles, old step icons and old OTP inputs and their dead CSS; new shared styles in `src/styles/ui.css`.
- CSP and Trusted Types unchanged; data-URL SVGs replaced by local files in `public/`.
- Production release: temporary guarded helper promoted a ZZ-TEST admin, created draft v1.5.0, approved and published it with password + authenticator re-authentication and typed version (no subscriber email, no system-health post); earlier releases 1.4.0, 1.3.0 and 1.2.0 stayed published. Smoke tests verified new accounts start with `onboarded:false`, onboarding team/channel/workflow and test-alert API calls, and the single `onboarded:true` write. ZZ-TEST cleanup: before 2 users, 1 team, 1 channel, 1 workflow, 1 alert, 2 sessions; after all 0. Helper removed, clean build deployed to production (`v150-clean-prod-20261228-a1`), helper route returns 404, health OK, maintenance off.

## v1.4.0 — release (28 December 2026)

Status: **published** on 28 December 2026 and deployed to production and preview as a clean build (temporary test route removed). Production live checks passed 22/22 (see [TESTING.md](TESTING.md#v140-release-results-28-december-2026)). The approved release note has the three user-facing lines below.

### User-facing release notes (published in What's new)

#### New

- Emoji reactions on alerts
- Alert notifications at the top of the screen with reply
- Notification and dark mode switches in the side menu

### Internal changes (not shown in user-facing release notes)

- **Database:** added `alert_reactions` (primary key alert, user, emoji) and `alert_replies`, plus per-user columns `notifications_enabled` (default 1) and `theme_preference` (default `system`). Schema version `2026-12-27-social-preferences-v1`; both tables and columns are also added for existing preview databases. Admin data cleanup deletes reactions and replies before alerts.
- **Backend:** `worker/social.js` adds `POST /api/alerts/:id/reactions` (idempotent add/remove, emoji validation with `Intl.Segmenter`, channel-member only, max 12 different emoji per alert, in-memory per-user rate limit of 60 per minute), `POST /api/alerts/:id/replies` (plain text, 280-character limit, sanitised on output, 20 per minute) and `PATCH /api/me/preferences` (writes only on change, one small write). Reactions and replies are attached to alert lists and single alerts, and live events `alert.reactions` and `alert.reply` are broadcast to the channel. Page loads write nothing and add no audit rows.
- **Frontend:** `shared/emoji-data.js` (bundled local dataset, 9 categories, search, recents, skin tones), `src/components/EmojiPicker.jsx`, `src/components/AlertIsland.jsx`, `src/styles/social.css`, sidebar switches in `src/pages/Workspace.jsx`, server replies in `src/pages/ChannelPage.jsx`, theme provider with local mirror and pre-paint script in `index.html`, `ThemeUserSync` in `src/App.jsx`, and Settings > Appearance "Use system setting". Removed the duplicate Settings entry from `ProfileMenu`.
- **Docs:** README, DESIGN.md, CHANGELOG.md and TESTING.md updated.

## v1.3.0 — release (27 December 2026)

Status: **published** on 27 December 2026 and deployed to production and preview as a clean build (temporary test route removed). Local checks: dashboard 36/36, maintenance/releases 85/85; browser and API checks on preview and production passed (see [TESTING.md](TESTING.md#v130-release-results-27-december-2026)).

### User-facing release notes (published in What's new)

#### New

- Home dashboard with a welcome message, your alerts, workflows and webhook health at a glance.
- Back button on every page.
- "What's new" button to see the latest updates.

#### Improved

- A clearer, glass-style look on the Home screen.

### Internal and platform-only changes (not shown in user-facing release notes)

- Added read-only `GET /api/home/dashboard`, scoped to the signed-in user, with `Cache-Control: private, max-age=30`, `Vary: Cookie` and a per-user cache key in the browser. It never writes to the database and never updates session activity.
- Added `shared/release-policy.js` and a server-side publish guard (`confirmUserFacing`) plus editor warnings and per-line confirmation for internal terms. Admin > Releases now uses Draft / Published / Hidden wording and shows a live preview; drafts and hidden releases stay invisible to users.
- Added the Home landing page and route (`/app/home`), in-app Back history with Alt+Left and an unsaved-changes prompt, and the top-bar What's new button with the unseen dot. The Home glass styles are scoped to `.home-dashboard` / `.home-*` only.
- Includes the maintenance-mode one-click change previously drafted as v1.2.1 (no authenticator code for maintenance on/off and schedule; other sensitive actions keep re-authentication).
- Includes the Brevo-first transactional email provider with Resend fallback (documented in [MONITORING.md](MONITORING.md)).
- The temporary ZZ-TEST helper route used to promote and delete test accounts was removed before the final production deploy. Preview and production test data were deleted; see TESTING.md for counts.

## v1.2.1 — internal changes shipped with v1.3.0 (not a separate release)

Status: **not published as a separate release**. These changes were included in the v1.3.0 production build on 27 December 2026.

### Improved

- **Maintenance mode switches with one click.** Turning maintenance on or off no longer asks for an authenticator code. Admin > System > Maintenance shows a simple confirmation sheet when you turn it on (with an extra warning line when Pause webhooks is selected). Turning it off takes one click. Saving a schedule and choosing the webhook option also need no code. Only a signed-in admin can change maintenance mode, and every change is still written to the audit log and posted to system-health.

### Security

- **Other sensitive actions keep their code check.** Publishing or deleting releases, deleting subscribers, role changes, password and e-mail changes, sign-in method changes and webhook URL regeneration still need your password and authenticator code.

## v1.2.0 — release (25 December 2026)

Status: **published** on 25 December 2026 and deployed to production and preview. Preview checks passed 69/69; production checks passed after the Resend sender finding (see [TESTING.md](TESTING.md#v120-release-results-25-december-2026)).

Email note: production uses the default Resend sender (`onboarding@resend.dev`) because `EMAIL_FROM` is not set. Resend accepts that sender only for the Resend account owner address; to email other recipients, verify a domain and set `EMAIL_FROM`.

### New

- **Maintenance mode.** Admin > System > Maintenance has one master switch, screen content, a live preview, optional schedule, webhook choice and a maximum subscriber field. Non-admins see a static, cached glass maintenance page with logo, message, countdown and subscribe form. Admins use `/admin` or keep their session and see a banner with a Turn off button.
- **Subscribe for updates.** Double opt-in email subscription from the maintenance screen. Every email has a one-click unsubscribe link. Admin > Subscribers shows counts, search, Export CSV and Delete with preview.
- **What's new release notes.** Admin > Releases writes notes grouped as New, Improved, Fixed and Security with a live preview. Users see published notes in a glass sheet from the profile menu, a small dot when news is unseen, and a single popup on the first sign-in after a release.

### Improved

- Turning maintenance on or off, saving a schedule, publishing and deleting ask for the admin password and authenticator code again. Every change is recorded in the audit log.
- Webhooks can keep receiving alerts during maintenance or pause with HTTP 503 and Retry-After so Splunk On-Call retries. Health checks keep returning OK.
- The maintenance screen is a static asset served with a short cache and works while the database is slow or during a deploy. `MAINTENANCE_KILL_SWITCH=1` turns maintenance off without reading the database.
- Turning maintenance on or off and changing the webhook mode apply at once for every user in every Worker isolate. The state is read fresh from one small database row, shared once per request. Page responses that show the maintenance screen and the public status are not cached, so users get the app back as soon as maintenance turns off. App assets and `/maintenance.html` stay cached.

### Fixed

- Release descriptions use safe Markdown only: raw HTML is escaped and non-http(s) links never become links.
- Subscribers who are not confirmed are deleted after 3 days, and unconfirmed addresses cannot receive update emails.

### Security

- Subscriber emails are stored with hashed confirmation and unsubscribe tokens. Per-IP and per-email rate limits, a honeypot, identical responses for known and unknown emails, a configurable maximum subscriber count and a daily email cap protect the form.
- Only an admin can publish a release. Draft and approved releases never appear to users. Published releases can only change through a new correction draft or be hidden by unpublishing.

## v1.0.0 — release (23 December 2026)

Release commit `2aaa2c6` plus documentation commit; tag `v1.0.0`. Production bundle `assets/index-NBSeQpes.js` / `assets/index-D5pgodxU.css`; Worker `worker-dist/worker.js` 326.9 kb. Deployed to https://workflows.freebuff.site/ after preview verification.

### Alert format and Adaptive Card fidelity

- Rewrote `AlertCard` to show only the sender line (`<workflow name> via Workflows`), friendly local time with full UTC on hover, optional `New` pill for unseen arrivals, one bordered `.alert-card` (light grey light mode, elevated dark surface, 14 px radius, 16 px padding, max 640 px), then React and Reply. Removed app-added Source, Incident Number, Message, Sent At, ID/copy chips, footer, status badge and coloured edge from Adaptive Card posts.
- Fixed the dropped `State` line and all other dropped/reordered TextBlocks: no title dedupe, no empty-value hiding, no text merging. The Splunk On-Call payload version 1.0 keeps all five TextBlocks in order, including empty `Override User:`.
- Kept the official `adaptivecards` renderer; registered Table; removed old compact `!important` rules from `cards.css` and `app.css` that forced 13 px text and hid fact values. Splunk payload now renders 20 px / 700 for Large and 16 px / 700 for Medium, with 3 px Small spacing from the payload.
- Added faithful FactSet, ColumnSet, Container, Image (HTTPS only), Table, inputs, Markdown and Actions. Fixed `Action.OpenUrl` handling through `onExecuteAction`; ShowCard, ToggleVisibility and Submit verified. HTTPS images are allowed by CSP `img-src 'self' https:` in Node and Worker; non-HTTPS images and unsafe links are removed. All text is escaped, raw HTML is not injected, and malformed/oversized cards show a safe fallback.
- Plain `{"text":...}`, MessageCard and generic JSON remain fallbacks in the same card container. Payload/card storage is unchanged for Run history and Resubmit; raw payload is shown only in Run history.
- Updated `server/cards.js` and `worker/cards.js` identically: text preservation, placeholder cleanup, safe Markdown links, HTTPS image checks, node/depth limits and empty fact values.

### Shared step-by-step flow

- Added `src/components/StepFlow.jsx`: one shared `StepFlowPanel` that runs backend stages sequentially with per-stage timeouts and AbortController cleanup. Only the current step spins; ticks happen only on true success; connecting lines fill as the next step starts; later steps stay grey; after the last tick the panel holds about 1.2 s (pauses on pointer movement or keyboard focus inside), drains the bottom line only during the hold, then shrinks/fades toward its trigger. Failure stays open with a red step, short message and Retry, and closes only by X or Esc. Returns focus, uses `aria-live`, and reduces to a simple fade under reduced motion. Timers and requests are cleaned on close, page change and unmount.
- Applied to Send test alert, Run now, Resubmit, Retry delivery, creating/editing a workflow and sending feedback. Added staged backend support (`?stage=request|workflow|check|deliver`) to existing Node and Worker routes without changing default behavior; feedback uses `POST /api/feedback?stage=check` for validation before the full POST. Added `checkFeedback` in Node and Worker.
- Added a `Retry delivery` button for failed runs in run history alongside `Resubmit`; both use the shared resubmit flow.
- Fixed panels that stayed open after finishing: stage handling now follows real API results, workflow creation/feedback panels no longer start paused just because the pointer rests where the form was (hover pause starts on pointer movement), and failed workflow/feedback panels return focus to Save/Send after closing. Added `workflowName` to the Run now panel title.

### Earlier work included in this release

- Admin: user deletion with password re-authentication, last-admin/sole-owner protections and audit rows; log cleanup preview, kill switch, retention settings and cleanup export; admin users, audit log, security feed and system dashboard screenshots from the previous phase.
- Profile menu and side menu: mobile drawer, Give feedback, Connect on LinkedIn, About me, Sign out; focus return; mobile and dark screenshots.
- Accounts and teams: forgot password, reset tokens, teams/channels flows, archive/hide/mute, invites, private channels, role checks.
- Monitoring: live system dashboard, alert rules, grouped incidents, recovery alerts, outside-in health checks, hourly summaries, sparklines and database metrics.
- Design system: Lucide-only icon map, Apple semantic tokens, system light/dark, reduced motion, glass motion and SQLite/D1 write-budget reductions.

### Release verification and cleanup

- `npm run build:sites` passed (client `index-NBSeQpes.js`, Worker 326.9 kb). Local tests: `live-test.mjs` 80/80, `admin-test.mjs` 65/65, `feedback-test.mjs` 23/23. Production tests: `live-test.mjs` 80/80, `phase34-live.mjs` 27/27.
- Live browser smoke tests on production: sign-in, Splunk On-Call five-line card (20 px/700 and 16 px/700, empty Override User, no app fields), long value, FactSet, ColumnSet, Action card, plain text, MessageCard, malformed card, XSS escaping, HTTPS image, desktop/mobile light/dark, workflow setup/details with masked URL, Send test alert auto-close (steps ~8.6 s real API time, panel closed ~1.5 s after complete), Run now, profile menu, side menu, feedback sheet. Demo team/channel/workflow/alerts deleted through the API (404 confirmed).
- Production data backup: direct D1 export was not possible in this workspace because no Cloudflare/D1 API credentials or production admin session exist. Schema changes in this release are additive (`CREATE TABLE IF NOT EXISTS` / guarded `ALTER TABLE`); no destructive migration was added. Previous production deployment remains available for rollback (see [DEPLOYMENT.md](DEPLOYMENT.md)).
- Fresh live screenshots added under `docs/screenshots/live-*.png`; demo e-mails, webhook URLs and signatures redacted. Production admin pages and new-account alerts were not re-tested live because no production admin credentials are available.

## Phase 5 — admin user deletion, log cleanup and profile menu (23 December 2026, commit `1663ef1`)

- Added admin user deletion with password re-authentication, self-delete block, last-admin and sole-owner safeguards, cascading cleanup and audit entries.
- Added admin log cleanup preview (30/60/90 days), kill switch, retention settings, cleanup export and audit log; admin users and system dashboard screens updated.
- Added profile menu with Give feedback, Connect on LinkedIn, About me and Sign out; added mobile side menu screenshots and light/dark coverage.
- Previous bundle before v1.0.0: `assets/index-Dw3lzcTf.js` / `assets/index-Bf2w-vMF.css`.

## Database write budget and quota fixes (21 December 2026)

- **Cause and fixes:** audited both `server/*` and `worker/*` write paths; moved rate limits, IP counters, login-failure counters and feedback limits to memory with one security event per threshold; made session checks read-only and expired-session cleanup max every 15 minutes; cached schema readiness with a version marker instead of replaying DDL per cold isolate; removed the second alert incident-number update; limited workflow `last_run_at` updates to once per minute; added a batched repeat counter; sampled failed runs; paused run history and sampled audits in low-write mode; capped runs at 200 per workflow; replaced inline retention with one daily batched job; removed eight unnecessary indexes while keeping webhook ID, email and channel feed lookups; bounded feedback retries to 3 with exponential backoff. See [docs/DB_WRITES.md](DB_WRITES.md).
- **Write budget and UI:** added `server/budget.js` and `worker/budget.js` (in-memory daily count flushed to one row every 5 minutes, 70% warning with optional `#system-health` post, 90% low-write mode, 100% paused webhook 503 + `Retry-After`), `GET /api/admin/system`, and a Liquid Glass Admin → System meter with spring ring, warning glow, light/dark and reduced-motion support.
- **Tests and cleanup:** added `tests/db-writes-test.mjs` (6/6), `tests/measure-writes.mjs` before/after harness and `scripts/cleanup-test-data.mjs`; existing suites pass 65/65 admin, 23/23 feedback, 12/12 new-account and 78/78 local API/webhook checks. Measured reductions: 50 alerts 500→204 est. D1 rows, 150 rapid failures 90→3, feedback 10→2, new account 22→15.

## FlowTeams logo (21 December 2026)

- **One logo everywhere:** the rounded-square video logo is now the FlowTeams app logo. `src/lib/brand.js` holds the geometry and app-accent stops; `src/components/Logo.jsx` exports `LogoMark` (`color`, `mark`, `mono`; stroke 9, stroke 11 at 20 px and below; optional draw and glow) and `Logo`. `ui.jsx` re-exports both. The LoginAd player uses the same `LogoMark`, so the video and app logos match in light and dark mode.
- **Screens:** 72 px hero mark above the sign-in card draws once with a soft glow and stays still under reduced motion; header and left rail lockups link home with a spring lift and hide the mark from screen readers beside the visible name. Sign-up, join/loading, splash, boot error and empty states use the shared mark.
- **Assets:** generated `public/logo.svg`, `logo-mark.svg`, `logo-mono.svg`, `favicon.svg`, transparent 16/32 favicon PNGs, opaque 180 apple-touch icon, 192/512 Android icons, full-bleed 512 maskable icon (line inside the 40% safe circle), `site.webmanifest`, 1200×630 `og-image.png`, README banner and GitHub social preview image. `index.html` uses `?v=2` cache-busting links and updated OG/Twitter text.
- **Cleanup and checks:** old wave logo, old favicon and stale logo screenshots removed; README and design docs updated. Build passed; preview tested for login, sign-up, dark/light, reduced motion, hover/click, loading, error, empty and channel states with no page errors; production bundle `assets/index-6BfvBrGP.js` contains the new path and no old path. GitHub social preview upload and LinkedIn re-scrape remain manual owner actions; no email, Slack or ntfy templates exist in the app.

## Audit and completion (21 December 2026)

- **Feedback delivery fix:** the Worker now delivers a feedback Adaptive Card to a FlowTeams webhook on its own host in-process instead of a same-host `fetch` that failed with HTTP 522. Live `POST /api/feedback` returns `forwarded: true`, cards arrive in the feedback channel, and older failed rows are retried and delivered.
- **Audit report:** added [docs/AUDIT.md](AUDIT.md) with a done/missing table for credits/feedback and admin tasks, evidence from code, database and live tests, and remaining owner action for the legacy host `workflow.freebuff.site` (old bundle `index-BiifC7sL.js`, finding F1).
- **Verification and cleanup:** final build deployed to preview and production; `tests/admin-test.mjs` 65/65, local feedback 23/23, live feedback 13/13 (1 skipped), live API 78/78 on preview and production, live admin API 26/26 plus browser checks as admin and normal user. Temporary audit endpoints removed (all 404); `ADMIN_PROMOTE_TOKEN` rotated and unused.

## Admin area, 2FA, feedback and credits (20–21 December 2026)

- **Admin role:** `users.role` (`admin` / `user`), `users.disabled`, TOTP fields and a role snapshot on sessions. Sign-up always creates a Member; role changes end the user's sessions so the next sign-in carries the new role; disabling or forced sign-out ends sessions at once. Sign-up and `PATCH /api/me` ignore role fields. `scripts/promote-admin.mjs` promotes an existing account after confirming it exists, is idempotent and does not touch the password or other data.
- **Promotion:** production account `danudanishhmd@gmail.com` promoted once from `user` to `admin` (password and data unchanged, sessions ended, `admin.promoted_by_migration` audit row).
- **Admin API and UI:** `/api/admin/*` for Overview, Users, Workflows, Feedback, Audit log and 2FA. Server-side role check on every route, generic 403 for non-admins, per-IP rate limit (429). Workflows show only the last 4 characters of the webhook URL secret; full URLs and signatures are never returned. Password re-authentication for role changes, disable/enable, sign-out, URL regeneration and 2FA changes. Last enabled admin cannot be demoted or disabled. Feedback views and exports are logged; CSV export is formula-safe.
- **2FA:** TOTP (HMAC-SHA1, 30 s, 6 digits, ±1 step) in Node and Worker; admin login asks for a code when enabled; admins without 2FA get a strong prompt after sign-in; setup/enable/disable in Settings → Admin → Security.
- **Feedback and credits:** credits on login footer, Settings → About and app footer, with LinkedIn link and share; feedback sheet with star rating, e-mail, optional comment, honeypot and time-to-submit check; `POST /api/feedback` validates, rate-limits, stores, forwards an Adaptive Card to `FEEDBACK_WEBHOOK_URL` and retries failed forwards. `tests/feedback-test.mjs` covers local forwarding and retries.
- **Tests:** `tests/admin-test.mjs` (65 checks) and `tests/feedback-test.mjs` (23 local checks). Live API suite passes 78/78 on local Node, preview Worker and production Worker.

## Security hardening and review (20 December 2026)

## Security hardening and review (20 December 2026)

- **Webhooks:** 36-byte secrets stored as SHA-256 hash plus an AES-256-GCM encrypted copy; constant-time verification with one generic 401 for unknown workflow and wrong signature; optional `X-FlowTeams-Token` secret header (`POST /api/workflows/:id/header`, token shown once); strict `application/json` (415 otherwise); depth ≤ 20, ≤ 1000 nodes, ≤ 200 keys/array items; 10 s body read timeout (408); per-IP limit (600/min) and abuse lockout (30 failures → 15 min); optional header disabled/enabled by Owners; secrets migrated on startup.
- **XSS/content:** markdown links restricted to `http`/`https`; sanitised card DOM removes scripts, frames, forms, images/media, `srcset`, `ping`, event handlers and `url()` styles; server drops `Image`, `backgroundImage`, `iconurl`; links get `noopener noreferrer nofollow`; CSP `img-src 'self'`; strict CSP with no inline script on Node and Worker.
- **Accounts/sessions:** Node scrypt `N=32768`; weak/common password check on sign-up and password change; generic duplicate sign-up message; failed sign-in lockout with backoff (5 failures); session rotation at sign-in; `auth.signup`/`auth.signin`/`auth.signout` audit rows; Node `req.ip` with configurable `TRUST_PROXY` (removes `X-Forwarded-For` spoofing); Worker auth and webhook limits stored in D1.
- **Headers:** CSP, HSTS, COOP/CORP same-origin, Referrer-Policy `no-referrer`, Permissions-Policy, `X-Frame-Options: DENY`, `nosniff` on both backends; Node WebSocket `/ws` checks Origin host.
- **Data/ops:** alerts and runs older than `ALERT_RETENTION_DAYS` (default 30) deleted on delivery; exact dependency versions pinned; `.github/dependabot.yml` added; `SECURITY.md`, `docs/SECURITY_REVIEW.md` (findings, retests, threat model) added.
- **Tests:** `tests/live-test.mjs` extended from 70 to 78 checks; 78/78 pass on local Node, preview and production Freebuff Sites; `npm audit` reports 0 vulnerabilities.
- **Open items:** legacy host `workflow.freebuff.site` still serves the old build (F1); GitHub secret scanning/Dependabot alerts/branch protection need repository-admin action (F22); webhook replay accepted (F14); `APP_SECRET` recommended (F15).

## Initial repository setup

- Created the private GitHub repository `HMD-Danish/Workflow` with `.gitignore`, `.env.example`, Vite + React scaffold and the first README (commit `de9770c`, `ef56d11`).

## Accounts and channels (build round, commit `64d63ea`)

- **Accounts:** sign up, sign in, sign out, 30-day sessions with `HttpOnly`, `SameSite=Lax`, `Secure` cookie, scrypt password hashing, friendly error messages.
- **Teams and invites:** create a team (Owner role), 7-day invite links, join by link, Owner and Member roles, member management.
- **Channels:** public and private channels, create, rename, delete, manage private-channel members, mute and hide per user, channel menu (Workflows, Manage channel, Copy link, Mute, Hide).
- **Left rail:** only Alerts, Workflows and Settings. No chat, calendar, calls, files, apps or AI. No Microsoft logos.

## Workflows and webhook endpoint (build round, commit `64d63ea`)

- **Workflows:** one template ("Send webhook alerts to a channel"), type-to-search Team and Channel selectors, public webhook URL with a 36-byte random secret, turn on/off, edit, delete, regenerate link (Owners), Run now, run history with payload, rendered card, error and Resubmit.
- **Webhook endpoint:** `POST /api/hooks/:workflowId/:secret`, no login, 256 KB limit. Accepts Adaptive Card wrappers, MessageCards, plain text and generic JSON fact lists. Returns 202, 400, 401, 403, 405, 413 and 429.
- **Splunk On-Call:** trigger, acknowledge and resolve payloads with empty routing keys and `${{...}}` placeholders; placeholders hidden or replaced with an em dash.
- **Alert feed:** all fields visible, statuses Triggered (red), Acknowledged (amber) and Resolved (green), hidden empty fields, truncated incident numbers with tap-to-copy, Send test alert, curl/PowerShell/Python snippets.
- **Adaptive Cards:** official `adaptivecards` library with text, images, FactSet, columns, containers, tables, inputs, OpenUrl, ShowCard, ToggleVisibility and Submit; sanitised links.
- **Security:** CSRF guard, security headers, CSRF-safe API writes, Owners-only webhook URLs, rate limits, audit log, `/api/health`.
- **Login page:** soft gradient, drifting blobs, frosted card, Sign in / Create account toggle, and the self-contained LoginAd player.
- **UI:** "Aurora Frost" glass design, light and dark mode, spring motion, reduced-motion support, responsive layout with a floating mobile tab bar.
- **Tests and deploy files:** `tests/live-test.mjs` live API suite, Render Blueprint (`render.yaml`), README and environment variable documentation.

## Render Blueprint and test portability (commit `c7d84b2`)

- Simplified the Render Blueprint and made the live test suite host-agnostic for invite links.

## Freebuff Sites deployment (commit `dc52436`)

- Added a second back end in `worker/` with the same API: Cloudflare Worker, D1 database and Freebuff Sites realtime rooms.
- Added `freebuff-realtime/` browser and server helpers, `sites.manifest.json` (`spa: true`, `realtime: true`) and `site.json`.
- Added Worker PBKDF2-SHA256 password hashing (100,000 iterations), D1 rate-limit tables, per-user realtime rooms, and large-event compaction with card refetch.
- Deployed preview and production environments on Freebuff Sites; D1 schema is created on the first request.
- Fixed Splunk acknowledge status handling (lower-case `acknowledge`) in both `worker/cards.js` and `server/cards.js`.

## Apple restyle and one-alert-one-post (working tree, after `dc52436`)

- Removed collapse/expand and every "Show card" / "Show more" control. One alert is now one post that shows all content at once.
- Restyled the whole app with the Apple design language:
  - Apple system font stack everywhere; Apple type scale and weights.
  - iOS/macOS colours (`#F5F5F7`, `#FFFFFF`, `#1D1D1F`, `#6E6E73`, `#007AFF`, `#FF3B30`, `#FF9500`, `#34C759`, dark `#000000` and `#1C1C1E`) with translucent materials and hairline separators.
  - Pill buttons, 12–20 px radii, soft layered shadows; restyled buttons, toggles, tabs, menus, dialogs, tooltips, inputs, badges and scrollbars.
  - Status badges with SF-style SVG symbols: warning triangle, half-filled clock, filled check circle.
  - Spring motion everywhere: press squish and ripple, gliding nav indicator, menu bloom, sheet-style dialog rise, pointer-following specular edges, alert drop and shimmer, copy-to-check morph, row melt, page cross-fade. Reduced motion respected.
- Replaced the login player with a self-contained `LoginAd` glass 16:9 frame adapted from the supplied FlowTeams ad: container-scaled kinetic type, word reveal, drawing logo, webhook demo, progress bar inside the frame, captions, Pause/Play and Replay, autoplay only while visible, pause when hidden or off-screen, and a still final scene with reduced motion. Text "Microsoft 365" only; no logos.
- Fixed card rendering inside posts: fact rows inline and compact; hide the duplicate title inside the card (`dedupeTitle`).

## Compact alert posts (working tree, after `dc52436`)

- Resized alert posts to be small and dense:
  - Post: 28 px round avatar, "<workflow name> via Workflows" line, time, severity, padding `10px 12px 7px`, 8 px gap, 12 px radius.
  - Card: `fit-content` width with `max-width: min(480px, 100%)`, left aligned under the sender.
  - Plain `Label : value` rows at 13 px / 19 px line height, no table borders, wrapping only when needed, empty fields hidden.
  - 2 px coloured left edge; tiny status badge beside the bold title (14 px); thin footer with truncate-and-copy incident chip and "Alerts via Workflows".
  - Action buttons (OpenUrl) at 30 px high, outlined.
  - Compact React and Reply row: 24 px high, reaction chip "👍 1", inline reply form and saved reply line.
- Added scoped compact card overrides at the end of `src/styles/cards.css` to beat earlier `!important` grid rules.
- Fixed auto-scroll: after a live alert is committed, scroll to the bottom in a `requestAnimationFrame` effect so the new post height is included. This keeps the newest post fully visible when the reader is at the bottom, and keeps the "New alerts" pill when the reader is scrolled up.
- Deployed to preview and production as bundle `assets/index-CCfRqvMr.js`.
- Verified on the live site with 3, 6 and 12 fields, long text, empty fields, an OpenUrl button, Splunk On-Call alert, React/Reply persistence, live arrival, pill behavior and auto-scroll; reran the live API suite: 70/70 passed.

## Documentation (this commit)

- Added `docs/ARCHITECTURE.md`, `docs/WEBHOOKS.md`, `docs/SPLUNK_ONCALL.md`, `docs/DESIGN.md`, `docs/DEPLOYMENT.md`, `docs/TESTING.md`, `docs/CHANGELOG.md`, `docs/PROMPTS.md`, `docs/DECISIONS.md`, `docs/ROADMAP.md`.
- Rewrote `README.md` with features, screenshots, tech stack, quick start, environment variables, project structure, live URL and known issues.
- Updated `.env.example` with placeholder values, including `HOST` and `APP_ORIGIN`.
- Added redacted screenshots in `docs/screenshots/` (7 PNG files).
- No app code changed in this commit. The Apple restyle and compact alert changes remain uncommitted in the working tree.

## v1.1.0 — 25 December 2026

- Admin System is now eight real pages with URLs (/app/settings/admin/system/overview|performance|database|storage|network|security|limits|alerts), each with only its own real metrics, own loading and empty states, and its own "Last updated" time. Unavailable metrics say "Not available on this plan" with the reason.
- Admin Delete Anything: checkboxes, "Select all on this page", bulk Delete bar, mandatory Preview, password plus typed name or phrase confirmation, small batches inside the daily write budget, audit entries, protections (self, last admin, sole owner of a shared team, audit log), feedback "Export first (CSV)" and anonymisation of deleted users. The Data tab covers alerts, channels, teams, reset links, sessions and ZZ-TEST test data; logs take 30/60/90 days or a custom range.
- Google and GitHub OAuth (PKCE, state, nonce, exact redirect URIs, server-side token checks, verified-email linking after password or session confirmation, never admin) and passkeys (WebAuthn). Settings > Security > Sign-in methods can unlink or remove methods, but never the last one. Apple sign-in is skipped (paid developer account).
- Passwords: minimum 12, no composition rules, Have I Been Pwned k-anonymity check, strength meter. TOTP 2FA with 10 one-time recovery codes, required for admins. Re-authentication before sensitive actions.
- Devices and sessions: device list, Sign out and Sign out everywhere, idle timeout, 12 h and 30 d limits, rotation on privilege change, revocation on password change or reset. Notices for new device, password, passkey and 2FA changes.
- Webhooks: per-workflow HMAC-SHA256 signing secret (shown once), optional x-flowteams-signature header, IP allow-list and rotate.
- Browser protections: nonced CSP, Trusted Types, HSTS preload, frame-ancestors none, no-referrer, Permissions-Policy, COOP, CORP. New Privacy and data page with JSON export and self-service account deletion.
- PC only: mobile layouts, tab bar and channel sheet removed; full-page notice below 1024 px; meta tags updated.
- Tests: new tests/security-live.mjs (34/34 on preview) with ZZ-TEST data and cleanup; password expectations in tests/live-test.mjs updated. Node server parity for the new endpoints is not done; the Worker is the live backend.

