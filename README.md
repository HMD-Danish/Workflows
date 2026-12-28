# FlowTeams

![FlowTeams — Free workflow alerts for your team](docs/brand/readme-banner.png)

FlowTeams is a small, real Teams-style workspace for **channels and webhook alert workflows only**. Apps send JSON to a private workflow webhook URL, and each alert appears as a clean post in a channel feed, live.

- **Release:** `v1.4.0` is published and live on 28 December 2026. `v1.5.0` (React Bits UI: redesigned profile card, guided setup, status icons, switches, sign-out animation, code entry) is a draft on preview, waiting for approval.
- **Production URL (Freebuff Sites, current build):** https://workflows.freebuff.site/
- **Preview URL:** https://workflows-sl8yp6-preview.freebuff.site/
- **Current build:** production runs the clean `v1.4.0` build (`assets/index-Dvg_6-TQ.js`, Worker 533.8 kb). Preview runs the `v1.5.0` draft (`assets/index-CE-g0_NP.js`, shared `motion` chunk, lazy `Stepper` and `CodeSlots` chunks), temporary test route removed and ZZ-TEST data deleted.
- **Legacy host (old build only, see Known issue 1):** https://workflow.freebuff.site/

See [Known issues](#known-issues) for the difference between the two live hosts.

## Release v1.5.0 highlights (draft on preview, not yet published)

- **Redesigned profile card:** the bottom-right profile card, Settings > Profile and About me use a frosted SpotlightCard with the avatar, name, email, status line and the same actions (What's new, Give feedback, Connect on LinkedIn, About me, Security, Privacy and data, Sign out).
- **Guided setup:** new accounts get a six-step onboarding (welcome, team, channel, optional webhook workflow with copy and Send test alert, notifications, done). Progress is kept in the browser; completed or skipped setup writes one flag once. Existing accounts and admins do not see it. Settings has "Replay setup guide" which creates nothing.
- **Clearer status icons:** step flows, workflow rows, history, admin checks and Home health lists use StatusMark with text labels.
- **Smoother switches:** every toggle uses an Apple-style SquishSwitch with optimistic updates and rollback.
- **Sign-out animation:** Sign out and other commit buttons use a click-to-confirm fill that can be cancelled with a second click or Escape.
- **New code entry:** all 6-digit codes use CodeSlots with autofocus, paste, success and error states; recovery codes keep a normal input.

## Release v1.4.0 highlights (published 28 December 2026)

- **Emoji reactions on alerts:** every alert post has a React button. It opens a frosted Apple-style emoji picker with a quick row of 8 reactions (👍 ❤️ 😂 😮 😢 🙏 ✅ 👀), then a full picker with 9 categories, search, recently used and skin tones. Click once to react, click your own reaction again to remove it. Counts show as small pills with names on hover. Up to 12 different emoji per alert. Reactions update live for the channel; your own reactions are highlighted. The picker works with arrow keys, Enter and Esc; focus returns to React. Only channel members can react; the backend limits the rate and rejects text that is not an emoji.
- **Alert notification island:** new alerts show in a pill at the top centre of the screen. It starts compact (status dot, workflow, channel and first line) and expands on hover, click or keyboard focus to show the alert text, time, status and severity, with Open, Reply, Mute channel and Dismiss. Reply posts to the alert thread in the app, with Enter to send, Esc to cancel, a sent checkmark and an error state with Retry. Up to 6 safe lines show; links become [link] and text is escaped in notifications. Several alerts group into one pill with a counter you can step through. It auto-dismisses after about 6 seconds unless hovered, focused or while typing. It hides for the channel you are viewing, while a sheet is open, during maintenance, for muted channels, when notifications are off, and groups bursts to at most one new pill per 3 seconds. Optional desktop notifications work when the tab is hidden; permission is asked only after you turn notifications on, with a clear message if blocked. Screen readers get `role="status"` and polite live updates; reduced motion and reduced transparency are respected.
- **Side menu switches:** the side menu shows Home, then your teams and channels (with an Owner badge where you own the team), then pinned at the bottom: the Notifications switch, the Dark mode switch and Settings. The switches are Apple-style 51 x 31 px capsules with a stretching, springing knob, green when on, keyboard operable, `role="switch"`, 44 px touch target and a visible focus ring. Notifications is on by default and saves with one small write when changed; turning it on shows the permission explanation first. Dark mode starts from the system setting, remembers your choice per account, and Settings > Appearance has "Use system setting" to follow the system again. No flash on load. When the sidebar is collapsed the switches become icon buttons with state tooltips, and Settings stays pinned below. The duplicate Settings item in the profile menu is removed.
- **Release notes:** New: Emoji reactions on alerts. New: Alert notifications at the top of the screen with reply. New: Notification and dark mode switches in the side menu.

## Release v1.3.0 highlights (27 December 2026, published)

- **Home dashboard:** after sign-in you land on Home, with a welcome message, time-of-day greeting, date and a system status chip from live health data. Cards show only your own alerts (today, 24 hours, 7 days, sparkline, status counts, latest five), workflows (total, active, turned off, failed in 24 hours, recent runs, Send test alert), channels and teams, webhook health, a recent activity timeline and the latest What's new release. Admins also see a compact summary row linking admin pages.
- **Apple Liquid Glass on Home only:** layered frosted cards with a hairline highlight, pointer-following specular edge, depth shadow over drifting accent blobs, glass icon tiles, Apple system font, large semibold welcome and tabular numbers. Motion is limited to the first Home visit per session and respects reduced motion, reduced transparency and increased contrast. Styles are scoped under `.home-dashboard` / `.home-*`; every other screen keeps the existing app look.
- **Quick actions on Home:** New channel, New workflow, Send test alert and Open latest alert. Home refreshes every 30 seconds only while the tab is visible and shows "Last updated".
- **Back button on every page except Home:** returns to the previous in-app screen or Home after a direct load, never leaves the app. Alt+Left also goes back. Esc closes sheets first; forms with unsaved changes ask "Discard changes?" first.
- **What's new button:** sparkle button in the top bar with a small dot when a release is unseen, plus a What's new card on Home. It opens the published release notes sheet. Drafts and hidden releases are never visible.
- **Release note guard:** Admin > Releases warns when a line mentions admin-only or internal topics and blocks approve/publish until you edit it or tick "This line is user-facing" for that line. The backend enforces the same rule.
- **Release notes (published in What's new):** New: Home dashboard with a welcome message, your alerts, workflows and webhook health at a glance. New: Back button on every page. New: "What's new" button to see the latest updates. Improved: A clearer, glass-style look on the Home screen.
- **Also in this build (internal):** maintenance mode on/off and schedule no longer need an authenticator code (other sensitive actions still do), and transactional email uses Brevo first with Resend fallback (see [docs/MONITORING.md](docs/MONITORING.md)).

## Release v1.2.0 highlights (25 December 2026, published)

- **Maintenance mode:** Admin > System > Maintenance has a master switch with a live preview, title, message, optional estimated end with a friendly countdown, status line, optional schedule and webhook choice. Non-admins get a static, cached glass maintenance page with logo, gentle animation and Subscribe for updates. Admins keep access through `/admin` or an admin session and see a banner with Turn off. Turning it on shows a simple confirmation sheet and turning it off is one click; maintenance mode needs only a signed-in admin session, not an authenticator code. Every change writes an audit entry and posts to system-health. Health checks stay OK; non-admin API calls get 503 JSON. Pause webhooks returns 503 with Retry-After. `MAINTENANCE_KILL_SWITCH=1` keeps maintenance off even if the database is slow.
- **Subscribe for updates:** double opt-in email from the maintenance screen with a confirmation link, one-click unsubscribe page and unsubscribe link in every email. Admin > Subscribers has counts, confirmed vs pending, search, Export CSV, resend confirmations, queued email send and Delete with preview. Per-IP and per-email limits, honeypot, identical responses for known and unknown emails, configurable maximum subscribers, daily email cap (current Resend free limit: 100/day, batches of 10) and unconfirmed addresses deleted after 3 days. Subscriptions are saved when email is not configured or the cap is reached, with a clear explanation.
- **Release notes:** Admin > Releases with Draft, Approved and Published states, grouped New/Improved/Fixed/Security items, live preview, reorder and edit, optional Needs maintenance, Approve and publish with re-authentication and typed version confirmation, corrections for published releases, unpublish, audit entries, optional subscriber email and system-health post. Users get What's new in the profile menu with an unseen dot, a glass sheet with Got it, and a single first-sign-in popup per release. Seen state lives in the browser so no database writes happen on page loads.
- **Process rule:** see [docs/RELEASES.md](docs/RELEASES.md). Every future change starts as a release draft and waits for user approval before publishing, deploying user-visible changes, or changing maintenance mode.

## Release v1.1.0 highlights (25 December 2026)

- **Admin System pages per tab:** Overview, Performance, Database, Storage, Network, Security, Limits and Alerts each have their own URL under `/app/settings/admin/system/<tab>`, their own loading, empty and "Last updated" state, and only their own real measurements. Missing metrics say "Not available on this plan" with the reason. A tab never shows a card that belongs to another tab.
- **Delete Anything (admin only):** every admin list has row checkboxes, "Select all on this page", a bulk Delete bar, a trash icon and the word "Delete". Logs use a period (30/60/90 days) or a custom date range. A mandatory Preview shows exactly how many rows and what will be removed before anything changes. Deletes need the admin password; users, teams, channels and workflows also need the typed name (`DELETE N` for several). Protections: no self-delete, no last-admin delete, no deleting a sole owner of a shared team, audit log never deletable, deleted users' feedback is anonymised, feedback offers "Export first (CSV)". Deletes run in small batches inside the daily write budget and are recorded in the audit log. Deletion is permanent; a soft-delete copy would add writes, so no 7-day undo is offered.
- **Google, GitHub and passkeys:** OAuth authorisation code flow with PKCE, state, nonce, exact redirect URIs and server-side token checks. Unconfigured providers are hidden. OAuth identities link to an existing account only after the provider confirms a verified email and the user confirms their password or active session. OAuth and passkeys never create admins or sign in accounts that use 2FA. Passkeys use WebAuthn ("Sign in with a passkey", "Add a passkey"). Settings > Security > Sign-in methods lists linked methods with Unlink/Remove and refuses to remove the last method. Apple sign-in is skipped because it needs a paid Apple Developer account.
- **Apple-style security:** minimum password length 12 with no composition tricks, breached-password check (Have I Been Pwned k-anonymity), visible strength meter. TOTP 2FA with 10 one-time recovery codes shown once and stored hashed, required for admins. Re-authentication before sensitive actions. Devices and sessions with per-device Sign out and Sign out everywhere; 12-hour idle timeout, 30-day absolute expiry, rotation on privilege change, HttpOnly/Secure/SameSite cookies, CSRF guard, revocation on password change and reset. Per-workflow HMAC-SHA256 signing secret (optional `x-flowteams-signature: sha256=<hex>` header), IP allow-list and one-click rotate; secrets are shown once. Nonced Content-Security-Policy, HSTS with preload, frame-ancestors none, Referrer-Policy no-referrer, Permissions-Policy, COOP, CORP, Trusted Types where supported. New "Privacy and data" page with JSON export and "Delete my account".
- **PC only:** mobile and tablet layouts, mobile tab bars, the mobile Teams and channels sheet, touch-only media queries and mobile breakpoints are removed. Below 1024 px the app shows a full-page glass notice: "FlowTeams is designed for desktop. Please open it on a PC or laptop." Webhooks and the API keep working on any device.
- **Test data:** every test uses `ZZ-TEST` names and deletes what it creates. See [docs/TESTING.md](docs/TESTING.md) for counts and for what could not be tested (live admin flows need a production admin session; Google/GitHub sign-in needs the OAuth apps).

## Screenshots from the live preview (v1.1.0, 1440 px wide)

All screenshots below were captured on 25 December 2026 from `https://workflows-sl8yp6-preview.freebuff.site/` at 1440 px wide with light and dark system themes, using a `ZZ-TEST` demo account, team, channel and workflow. The demo data was deleted after capture. Session cookies, webhook URLs and signing secrets are not shown.

| Sign in, light | Sign in, dark |
| --- | --- |
| ![Sign-in page with passkey button and LoginAd panel, light mode](docs/screenshots/live-login-light.png) | ![Sign-in page with passkey button and LoginAd panel, dark mode](docs/screenshots/live-login-dark.png) |

| Create account with password strength meter | PC-only notice (below 1024 px) |
| --- | --- |
| ![Create account form with the password strength meter](docs/screenshots/live-signup-strength-dark.png) | ![Full-page PC-only notice with the FlowTeams logo](docs/screenshots/live-pc-only-notice.png) |

| Alert feed, light | Alert feed, dark |
| --- | --- |
| ![Channel alert feed with signed ZZ-TEST alerts, light mode](docs/screenshots/live-alert-feed-light.png) | ![Channel alert feed with signed ZZ-TEST alerts, dark mode](docs/screenshots/live-alert-feed-dark.png) |

| Workflows, dark | Channel with alert card, dark |
| --- | --- |
| ![Workflows page, dark mode](docs/screenshots/live-workflows-dark.png) | ![Channel feed with alert cards, dark mode](docs/screenshots/live-channel-dark.png) |

| Security settings, light | Security settings, dark |
| --- | --- |
| ![Settings Security page: safety check, password, 2FA, passkeys, methods and devices, light mode](docs/screenshots/live-security-light.png) | ![Settings Security page: safety check, password, 2FA, passkeys, methods and devices, dark mode](docs/screenshots/live-security-dark.png) |

| Privacy and data |
| --- |
| ![Privacy and data page with stored data list, JSON export and account deletion](docs/screenshots/live-privacy-light.png) |

Not captured: the eight Admin System tabs, Admin Users with Delete, logs delete with period and preview, and the Admin feedback list. Capture needs a signed-in admin account with 2FA, and this workspace had no production admin session. See [docs/TESTING.md](docs/TESTING.md) for how to retake them.

## Features

- **Home dashboard:** per-user landing page with welcome header, system status chip, alert/workflow/channel/webhook/activity cards, admin summary row for admins, quick actions, friendly empty states and "Last updated". Served by read-only `GET /api/home/dashboard` (`private, max-age=30`, `Vary: Cookie`, one browser request per 30 seconds while visible). The scoped Liquid Glass style lives in `src/styles/home.css`.
- **Back and What's new:** global top bar has Back (except Home) with in-app history, unsaved-changes prompt and Alt+Left; a sparkle What's new button with an unseen dot opens published release notes. See [docs/DESIGN.md](docs/DESIGN.md).
- **Accounts:** sign up, sign in, sign out, 30-day sessions, hashed passwords, teams with Owner and Member roles, 7-day invite links.
- **Channels:** public or private. Create, rename, delete, manage members. Channel menu: Workflows, Manage channel, Copy link, Mute, Hide.
- **Workflows:** one template ("Send webhook alerts to a channel"), type-to-search Team and Channel selectors, public webhook URL with a long random signature, turn on/off, edit, delete, regenerate link (Owners only), Run now, run history with payload, rendered card, error and Resubmit.
- **Webhook endpoint:** `POST /api/hooks/:workflowId/:secret`, no login. Accepts Teams Adaptive Card wrappers, MessageCards, `{"text":"..."}` and any other JSON (shown as a fact list). Works with Splunk On-Call payloads, including empty routing keys and unresolved `${{...}}` placeholders. See [docs/WEBHOOKS.md](docs/WEBHOOKS.md).
- **Alert feed:** one alert is one post. Each Adaptive Card post has a small avatar, "<workflow name> via Workflows", friendly local time with full UTC on hover, an optional `New` pill for unseen arrivals, one bordered payload card (light grey in light mode, elevated surface in dark mode, 14 px radius, 16 px padding, up to 640 px wide), then React and Reply. The app adds no fields inside the card and does not drop, merge or reorder payload lines. Plain text, MessageCard and generic JSON fallbacks use the same card container. Opening a channel scrolls to the newest alert; live alerts arrive in real time; a "New alerts" pill appears when scrolled up; older alerts load on scroll.
- **Shared step flow:** every progress panel (Send test alert, Run now, Resubmit, Retry delivery, workflow save, feedback) uses `StepFlowPanel`. It runs real staged backend calls one after another, spins only on the current step, ticks on true success, fills the line as the next step starts, drains the bottom line only during the ~1.2 s final hold, then shrinks and fades toward its trigger. Hover or focus pauses the countdown. Failures stay open with a red step, a short message, a Retry button, grey later steps, and close only by X or Escape. Timers and requests are cleaned up; focus returns to the trigger; results are announced in an `aria-live` region; reduced motion uses a simple fade.
- **Adaptive Cards:** official `adaptivecards` v3 library with faithful payload rendering: TextBlock (size, weight, colour, subtle, wrap, alignment), FactSet, ColumnSet/Column, Container, Image (HTTPS only), Table, inputs, Markdown, and Actions (OpenUrl, ShowCard, ToggleVisibility, Submit). Unknown elements are skipped safely. All text is escaped, links allow only HTTP/HTTPS, and malformed or oversized cards show a safe message instead of crashing.
- **Login page:** soft gradient with drifting colour blobs, frosted Sign in / Create account card, and a self-contained glass 16:9 LoginAd player (scoped styles, container-scaled type, app accent colours, captions, Pause/Play and Replay, autoplay only while visible, pausing when hidden or off-screen, and a still final scene with reduced motion; no external media or requests).
- **Feedback and credits:** credits footer with LinkedIn link and share, an Apple-style feedback sheet (star rating, e-mail, optional comment), public `POST /api/feedback` with validation, honeypot, rate limits, database storage, retry and Adaptive Card delivery to the configured `FEEDBACK_WEBHOOK_URL`.
- **Admin area (admins only):** Settings → Admin for Overview, System write-budget meter, Users, Workflows, Feedback, Releases, Subscribers and Audit log, plus TOTP 2FA. Releases has Draft / Published / Hidden states, safe Markdown live preview, corrections, optional subscriber email and system-health post, re-authentication on publish, and a user-facing-only lint rule that warns on internal terms and requires per-line confirmation or editing. Roles are stored in the database and checked on the server; non-admins get a generic 403. See [docs/ADMIN.md](docs/ADMIN.md), [docs/RELEASES.md](docs/RELEASES.md) and [docs/DB_WRITES.md](docs/DB_WRITES.md).
- **Apple design:** system Apple font everywhere, iOS/macOS colours, glass materials, specular edges that follow the pointer, spring motion, light and dark mode, reduced-motion support, floating glass tab bar on mobile. See [docs/DESIGN.md](docs/DESIGN.md).
- **Security:** hardened webhook endpoint (hashed secrets, constant-time compare, JSON-only with size/depth limits, per-workflow and per-IP rate limits with lockout, optional secret header), sanitised card content with escaped text, only `http`/`https` links and HTTPS-only images (`img-src 'self' https:`), strict CSP and security headers, scrypt/PBKDF2 password hashing with weak-password checks, login/sign-up lockout, session rotation, CSRF guard, back-end authorisation, audit log, daily batched 30-day retention, write budget with low-write and paused modes, `/api/health` read-only health check, indexed schema, pagination and code-split bundles. See [SECURITY.md](SECURITY.md) and [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md).

## Motion

The interface uses the Aurora motion kit, bound to FlowTeams tokens and colours in `src/styles/motion.css` and the reusable primitives in `src/components/ui.jsx` / `src/lib/motion.js`:

- Spring press + ripple on buttons, and a copy-to-check morph for webhook, snippet, payload and invite copies.
- Droplet tab indicators for workflow tabs, Settings team tabs, Admin tabs and the left rail / mobile rail.
- Stretching switches, pointer-following liquid glass tilt on workflow rows, template cards, stats and Settings cards, and bloom menus with arrow-key/Esc keyboard support.
- Bottom sheets with a grab handle on small screens, focus traps and Esc/backdrop close.
- Real-result run steps for Run now, test alerts, workflow setup and run history details.
- Live alerts drop in with a short blur-to-sharp shimmer (old alerts never animate, bursts are capped), and deleted workflow rows melt away.
- Drifting accent-tinted blobs behind the glass on every screen, pausing when the tab is hidden.
- Feedback stars pop in sequence with a glow, errors shake the form, and Send morphs to a checkmark on success.
- Theme follows the system live (Auto, Light or Dark from the device settings); there is no in-app theme switch or saved theme preference.

`prefers-reduced-motion` replaces movement with simple fades and removes tilt, blob drift and shimmer.

## Scope

The left rail has **Home** first, then **Alerts**, **Workflows** and **Settings** pinned at the bottom-left. There is no chat, calendar, calls, file storage, apps, Copilot or AI, and no Microsoft logos. "Microsoft 365" appears only as plain text in the login ad.

## Tech stack

- React 19 + Vite 7, `lucide-react` icons, `adaptivecards` v3 + `markdown-it`
- Two interchangeable back ends with the same API:
  - **Node:** Express 5 + SQLite (`better-sqlite3`, WAL) + `ws` WebSockets. Used for local work and Render.
  - **Cloudflare Worker:** `worker/` with D1 database and Freebuff Sites realtime rooms. Used for the Freebuff Sites deployment.
- One service in both cases: the server or Worker serves both the API and the built React app.

## Quick start

Requirements: Node 20 or newer.

```bash
npm install
npm run build          # build the React app into dist/
npm run build:sites    # also bundle the Cloudflare Worker into worker-dist/worker.js
cp .env.example .env   # optional for local work; defaults work as-is

# Option A: run the production build on one port
npm start              # http://localhost:3000

# Option B: hot-reload development
npm run dev            # API on :3000, Vite on :5173
```

Local data is stored in `./data/flowteams.db` (created automatically). Delete the `data/` folder to start fresh.

## Environment variables

Copy `.env.example` to `.env` and fill in what you need. No secret values are stored in the repository; `.env` is git-ignored.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `PORT` | no | `3000` | Port the Node server listens on. Render sets this automatically. |
| `HOST` | no | `0.0.0.0` | Interface the Node server binds to. |
| `NODE_ENV` | no | development | Set to `production` on a public site. |
| `DATA_DIR` | no | `./data` | Folder for `flowteams.db`. On Render use the persistent disk mount `/var/data`. |
| `PUBLIC_URL` | no | request host or `RENDER_EXTERNAL_URL` | Public base URL used in webhook and invite links, for example `https://flowteams.example.com`. |
| `WEBHOOK_RATE_LIMIT` | no | `120` | Max webhook requests per minute per workflow. Extra requests get HTTP 429. Used by both back ends. |
| `API_RATE_LIMIT` | no | `1500` | Max API requests per 15 minutes per IP (Node server only). |
| `APP_ORIGIN` | no | request origin | Optional fixed origin used when requesting a realtime ticket on Freebuff Sites. |

On Freebuff Sites, D1 (`DB`), static assets (`ASSETS`) and realtime (`REALTIME`) bindings are supplied by the platform, not by environment variables.

All environment variable names used by the app and tests (values are never stored in the repository):

`PORT`, `HOST`, `NODE_ENV`, `DATA_DIR`, `PUBLIC_URL`, `APP_ORIGIN`, `APP_SECRET`, `APP_VERSION`, `TRUST_PROXY`, `WEBHOOK_RATE_LIMIT`, `API_RATE_LIMIT`, `ALERT_RETENTION_DAYS`, `ADMIN_RATE_LIMIT`, `ADMIN_DANGER_RATE_LIMIT`, `BREVO_API_KEY`, `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_DAILY_CAP`, `MAX_SUBSCRIBERS`, `MAINTENANCE_KILL_SWITCH`, `FEEDBACK_WEBHOOK_URL`, `FEEDBACK_RETRY_MS`, `HEALTH_CHECK_URL`, `HEALTH_REPORT_TOKEN`, `ALERT_WEBHOOK_URLS`, `WRITE_DAILY_LIMIT`, `WRITE_BUDGET_FLUSH_MS`, `CLEANUP_WRITE_BUDGET`, `LOG_CLEANUP_WRITE_BUDGET`, `DB_STORAGE_LIMIT_BYTES`, `DEPLOYED_AT`, `RENDER_EXTERNAL_URL`, `ADMIN_PROMOTE_TOKEN`. See `.env.example` for placeholders.

## Project structure

```
server/                 Node back end (Express + SQLite + ws)
  index.js              Routes: auth, teams, channels, workflows, alerts, webhook, static app
  db.js                 SQLite schema, indexes, migrations on startup
  cards.js              Payload format detection, Splunk metadata, card conversion and sanitising
  ingest.js             runWebhook, deliverAlert, test payloads, run records, webhook rate limit
  access.js             Membership and ownership checks, webhook URL builder
  session.js            Session cookie and lookup
  security.js           scrypt password hashing, tokens, timing-safe compare, input cleaning
  realtime.js           WebSocket server and channel/team broadcasts
worker/                 Cloudflare Worker back end (D1 + Freebuff Sites realtime rooms)
  index.js              Fetch handler: API routes, security headers, static assets, SPA fallback
  api.js                Same API and webhook routes as server/index.js, backed by D1
  dashboard.js          Read-only per-user Home dashboard endpoint
  releases.js           Release notes, publish guards and corrections
  db.js                 D1 schema, indexes, query helpers
  cards.js, ingest.js, access.js, session.js, security.js, realtime.js
src/                    React front end
  pages/                LoginPage, JoinPage, Workspace, HomePage, ChannelPage, WorkflowsPage, SettingsPage
  components/           ui, Logo, LoginAd, AlertCard, AdaptiveCardView, StepFlow, WorkflowDialogs, ChannelDialogs, FeedbackSheet, ProfileMenu, AdminReleases, WhatsNew
  styles/               base.css, auth.css, login-ad.css, app.css, cards.css, home.css (scoped Home glass), releases.css
  lib/                  api client, auth context, theme/toast context, event bus, brand geometry, unsaved changes, utilities
freebuff-realtime/      Browser and server helpers for Freebuff Sites realtime rooms
scripts/                generate-brand-assets.mjs (builds the master logo SVGs from src/lib/brand.js)
public/                 logo.svg, logo-mark.svg, logo-mono.svg, favicon.svg, site.webmanifest, og-image.png, apple-touch-icon.png, icons/
shared/                 Code shared by the Node server and the Worker (release policy, email provider)
tests/
  live-test.mjs         API and webhook test suite (Node built-ins only)
  home-dashboard-local.mjs        Local Worker checks for the Home dashboard (36 checks)
  maintenance-releases-local.mjs  Local Worker checks for maintenance and releases (85 checks)
docs/                   Documentation and screenshots (this folder)
site.json               Freebuff Sites site and environment IDs
sites.manifest.json     Freebuff Sites deploy manifest
render.yaml             Render Blueprint (Node alternative)
.env.example            Environment variable placeholders
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Webhooks](docs/WEBHOOKS.md)
- [Splunk On-Call setup](docs/SPLUNK_ONCALL.md)
- [Design system](docs/DESIGN.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Testing](docs/TESTING.md)
- [Audit and completion report](docs/AUDIT.md)
- [Database writes and write budget](docs/DB_WRITES.md)
- [Changelog](docs/CHANGELOG.md)
- [Prompts used to build this project](docs/PROMPTS.md)
- [Decisions](docs/DECISIONS.md)
- [Roadmap](docs/ROADMAP.md)
- [Security policy](SECURITY.md)
- [Security review](docs/SECURITY_REVIEW.md)


## 2026-12-22 update: design, accounts, teams and monitoring

- **Design foundations:** one icon set (Lucide, ISC licence, commercial use allowed) in one shared module; Apple-style semantic colour tokens with separate light and dark palettes; dark mode follows the system live (the in-app Auto/Light/Dark switch is removed); `prefers-contrast: more` and `prefers-reduced-transparency: reduce` are supported.
- **Layout:** the More section (Give feedback, LinkedIn, About me) sits at the bottom of the side menu and mobile drawer; login no longer shows the credits or LinkedIn/feedback buttons; the alert card uses the roomy two-column layout; Send test alert closes about 1.2 s after success, with a shrink animation, and stays open with Retry on failure.
- **Accounts and teams:** Forgot password (`/reset-password`) with 30-minute single-use hashed tokens, rate limits, honeypot, session sign-out and Admin > Users > Create reset link fallback; Teams-style team/channel list, three-step Create team sheet, Create channel sheet with optional webhook workflow, team/channel menus, archived/private channels and backend permission checks. See [docs/MONITORING.md](docs/MONITORING.md) for Resend email setup.
- **Admin > System:** live monitoring dashboard with Overview, Performance, Database, Storage, Network, Security, Limits and Alerts tabs, real DB/hosting values, explicit "Not available on this plan" notes, 30-second refresh only while visible, Pause, health check and JSON export. The Alerts tab edits saved alert rules (threshold, cooldown, severity, on/off) with real evaluation, one grouped incident per breach group posted to `#system-health` plus optional `ALERT_WEBHOOK_URLS` destinations, and a RECOVERY alert when every rule is back within threshold. Persisted hourly summary rows feed 24-hour and 7-day sparklines. The Network tab stores outside-in health check history (admin-run checks and optional external monitor reports via `HEALTH_REPORT_TOKEN`) with real availability for 24 hours and 7 days. The Database tab adds live SQLite PRAGMA values, read-query p50/p95, slow and failed queries from each dashboard load, and a growth projection from stored storage samples. Missing data is shown as not available; values are never invented. See [docs/MONITORING.md](docs/MONITORING.md).
- **Added docs:** [Monitoring](docs/MONITORING.md).

## Hosting and limits

- Production runs on Freebuff Sites (Cloudflare Worker + static assets + D1 + managed realtime rooms). See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for release and rollback steps.
- Free allowance in use at release: 200,000 requests per month and 20,000 per day; 200,000 D1 rows written per month and 20,000 per day; 200 MB D1 storage; 2,000 realtime connections per environment across 32 rooms. The site was active, not paused, and well below these limits at release (about 9.7k monthly requests, 49.6k monthly D1 writes, 3.7 MB storage).
- Webhook bodies are limited to 256 KB and 1,000 JSON nodes; adaptive card display is capped at 512 KB in the browser. Alerts and runs older than `ALERT_RETENTION_DAYS` (default 30) are removed by the daily batched retention job.
- No paid plan, card or hosting upgrade is used.

## Known issues

1. **Two live hosts serve different builds.** `https://workflow.freebuff.site/` still serves an older build without the v1.0.0 payload-only cards, shared step flow, admin changes and current CSP. `https://workflows.freebuff.site/` (the Freebuff Sites production URL in `site.json`) serves the current release `assets/index-NBSeQpes.js` with CSP `img-src 'self' https:` and all features. Use `workflows.freebuff.site` and retire the legacy host (finding F1 in [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md)).
2. **React and Reply are browser-local.** They are stored in `localStorage` per alert (`ft:react:<id>`, `ft:reply:<id>`). They do not sync to the server, other devices or other users.
3. **Alert retention runs on delivery.** Alerts and runs older than `ALERT_RETENTION_DAYS` (default 30) are deleted when a new alert is delivered. Audit rows are kept. On a quiet channel old alerts stay until the next alert arrives.
4. **Back-end feature differences.** The Worker has no general API rate limit (only auth and webhook limits); the Node server has `API_RATE_LIMIT`. The Worker has `GET /api/alerts/:id`, which the Node server does not expose. Admin accounts have TOTP 2FA; e-mail verification and 2FA for non-admin members are not implemented yet.
5. **Optional secret header is API-only.** Owners can enable `X-FlowTeams-Token` with `POST /api/workflows/:id/header`; there is no button in the app yet. Set `APP_SECRET` on the Worker to avoid the database-stored encryption-key fallback.
6. **Realtime limits on Freebuff Sites.** A room holds 32 connections and an environment holds 128 connections across 32 rooms. Messages are at most 16 KiB. Large alerts are sent without their card and the browser fetches the full alert through the API.
7. **Rate-limit check can flake.** The live test that checks the webhook rate limit can fail if a minute boundary falls in the middle of the burst. A rerun passes (see [docs/TESTING.md](docs/TESTING.md)).
8. **No chat, calendar, calls, files or AI.** This is by design; only Alerts, Workflows and Settings exist.

## Credits

UI components adapted from [React Bits](https://github.com/DavidHDev/react-bits) by David Haz (MIT with Commons Clause; see [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md)).

Designed and built by Hakeem Mohammad Danish, Cloud Infrastructure Services, Cognizant. Personal project, not an official Cognizant product. [LinkedIn](https://www.linkedin.com/in/hakeem-mohammad-danish-631188324/)

## License

Private project. All rights reserved.
