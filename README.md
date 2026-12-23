# FlowTeams

![FlowTeams — Free workflow alerts for your team](docs/brand/readme-banner.png)

FlowTeams is a small, real Teams-style workspace for **channels and webhook alert workflows only**. Apps send JSON to a private workflow webhook URL, and each alert appears as a clean post in a channel feed, live.

- **Release:** `v1.0.0` (23 December 2026)
- **Production URL (Freebuff Sites, current build):** https://workflows.freebuff.site/
- **Preview URL:** https://workflows-sl8yp6-preview.freebuff.site/
- **Current production bundle:** `assets/index-NBSeQpes.js` / `assets/index-D5pgodxU.css`
- **Legacy host (old build only, see Known issue 1):** https://workflow.freebuff.site/

See [Known issues](#known-issues) for the difference between the two live hosts.

## Release v1.0.0 highlights

- **Payload-only alert posts:** an Adaptive Card post shows the sender line, the time, an optional `New` pill, one bordered payload card and the React/Reply row. FlowTeams adds no Source, Incident Number, Message, Sent At, ID chip, footer or status badge inside the card.
- **Faithful Adaptive Cards:** the official `adaptivecards` renderer keeps every TextBlock in payload order, including empty values such as `Override User:`. Weight, size, spacing, FactSet, ColumnSet, Container, Image (HTTPS only), Table, inputs, Markdown and Actions work from the payload. Plain text, MessageCard and generic JSON remain fallbacks.
- **Shared step flow:** Send test alert, Run now, Resubmit, Retry delivery, workflow save and feedback use one shared `StepFlowPanel`. Steps run from real backend stages, tick only on success, drain the bottom line during the final hold, close about 1.2 seconds after success, pause on hover/focus, and stay open with a red failed step and Retry on failure.
- **Release checks:** production API suite 80/80, phase 3/4 suite 27/27, local admin 65/65 and local feedback 23/23. See [docs/TESTING.md](docs/TESTING.md).

## Screenshots from the live site (v1.0.0)

All screenshots below were captured on 23 December 2026 from `https://workflows.freebuff.site/` with demo data. The demo team, channel, workflow and alerts were deleted after capture. E-mails, webhook URLs and signatures are redacted or use placeholders.

| Sign in with LoginAd, light | Sign in with LoginAd, dark |
| --- | --- |
| ![Sign-in page with the FlowTeams logo and LoginAd video player, light mode](docs/screenshots/live-login-video-light.png) | ![Sign-in page with the FlowTeams logo and LoginAd video player, dark mode](docs/screenshots/live-login-video-dark.png) |

| Alert feed with Splunk On-Call payload, light | Alert feed with Splunk On-Call payload, dark |
| --- | --- |
| ![Channel alert feed showing the five-line Splunk On-Call Adaptive Card in light mode](docs/screenshots/live-alert-feed-splunk-light.png) | ![Channel alert feed showing the five-line Splunk On-Call Adaptive Card in dark mode](docs/screenshots/live-alert-feed-splunk-dark.png) |

| Splunk On-Call post, light | Splunk On-Call post, dark |
| --- | --- |
| ![Single Splunk On-Call alert post with sender line, bordered card and reactions, light mode](docs/screenshots/live-splunk-alert-light.png) | ![Single Splunk On-Call alert post with sender line, bordered card and reactions, dark mode](docs/screenshots/live-splunk-alert-dark.png) |

| Mobile alert feed, light | Mobile side menu, light |
| --- | --- |
| ![Mobile channel alert feed with the Splunk On-Call card](docs/screenshots/live-alert-feed-splunk-mobile-light.png) | ![Mobile Teams and channels side sheet](docs/screenshots/live-mobile-side-menu-light.png) |

| Workflow setup | Workflow details with masked webhook URL |
| --- | --- |
| ![Set up workflow dialog with team and channel selected](docs/screenshots/live-workflow-setup-light.png) | ![Workflow details dialog with the webhook URL replaced by a placeholder](docs/screenshots/live-workflow-webhook-light.png) |

| Send test alert complete | Feedback sheet |
| --- | --- |
| ![Send test alert panel with three green steps and the draining bottom line](docs/screenshots/live-send-test-alert-complete.png) | ![Give feedback sheet with rating stars, redacted e-mail and Send button](docs/screenshots/live-feedback-sheet-light.png) |

| Profile menu, light | Profile menu, dark | Mobile profile menu, dark |
| --- | --- | --- |
| ![Profile menu in light mode with redacted demo account](docs/screenshots/live-profile-menu-light.png) | ![Profile menu in dark mode with redacted demo account](docs/screenshots/live-profile-menu-dark.png) | ![Mobile profile menu in dark mode](docs/screenshots/live-mobile-profile-menu-dark.png) |

Earlier admin screenshots from the previous release are kept in `docs/screenshots/phase5/`. Fresh live admin captures were not possible in this release workspace because it has no production admin session; see [docs/TESTING.md](docs/TESTING.md).

## Brand and logo

The FlowTeams logo is the video logo from `LoginAd`: a rounded square (23% radius, Apple-style continuous curve) with the app accent gradient and a white S-shaped flow line (`M18 30h34a14 14 0 0 1 0 28H34a14 14 0 0 0 0 28h48`, stroke 9, round caps and joins). Light mode uses `#007aff → #0071e3`; dark mode uses `#0a84ff → #007aff`. Both stops use the app accent tokens, so the video logo and the app logo are identical.

One source of truth is used everywhere:

- [`src/lib/brand.js`](src/lib/brand.js): path, viewBox, corner radius, stroke widths and gradient stops.
- [`src/components/Logo.jsx`](src/components/Logo.jsx): `LogoMark` (`color`, `mark` and `mono` variants, 9 px stroke, 11 px at 20 px and below, optional draw-on and glow) and `Logo` (mark plus the FlowTeams wordmark, optional `to` home link with hover lift). `ui.jsx` re-exports both.
- Master SVG files generated from the same values by `node scripts/generate-brand-assets.mjs`:
  - [`public/logo.svg`](public/logo.svg) (full colour)
  - [`public/logo-mark.svg`](public/logo-mark.svg) (line only, `currentColor`)
  - [`public/logo-mono.svg`](public/logo-mono.svg) (single-colour square with the line cut out)
  - [`public/favicon.svg`](public/favicon.svg) (stroke 11 for small sizes)
- App icons: [`public/icons/favicon-16x16.png`](public/icons/favicon-16x16.png), [`public/icons/favicon-32x32.png`](public/icons/favicon-32x32.png), [`public/apple-touch-icon.png`](public/apple-touch-icon.png) (180×180, opaque full bleed), [`public/icons/icon-192.png`](public/icons/icon-192.png), [`public/icons/icon-512.png`](public/icons/icon-512.png), and [`public/icons/icon-maskable-512.png`](public/icons/icon-maskable-512.png) (full-bleed background, line scaled to 72% so it stays inside the 40% safe circle). The web app manifest is [`public/site.webmanifest`](public/site.webmanifest) with app theme colours.
- Share images: [`public/og-image.png`](public/og-image.png) (1200×630 Open Graph / Twitter card, also used by the LinkedIn share preview), [`docs/brand/readme-banner.png`](docs/brand/readme-banner.png) (1600×400) and [`docs/brand/github-social-preview.png`](docs/brand/github-social-preview.png) (1280×640).

Logo usage: the 72 px hero mark above the sign-in card draws once with a soft glow (still on reduced motion), the header/rail lockup links to the home screen with a spring lift on hover, and loading, error and empty states use `LogoMark`. Alt text is "FlowTeams logo" where the mark is informative; marks beside a visible name are `aria-hidden`. The GitHub repository social preview image is generated at `docs/brand/github-social-preview.png` and must be uploaded once in the repository settings (Settings → Social preview); git cannot set it.

## Screenshots

| Sign in and LoginAd, light | Create account, light |
| --- | --- |
| ![Sign-in page with the 72 px logo above the card and the same logo in the video player](docs/screenshots/logo-login-light.png) | ![Create account page with the new logo and the LoginAd player](docs/screenshots/logo-signup-light.png) |

| Workspace alerts, light | Workspace alerts, dark |
| --- | --- |
| ![Alert feed with the FlowTeams lockup in the left rail, light mode](docs/screenshots/logo-workspace-alerts-light.png) | ![Alert feed with the FlowTeams lockup in the left rail, dark mode](docs/screenshots/logo-workspace-alerts-dark.png) |

| Sign in, dark | Reduced motion still mark |
| --- | --- |
| ![Sign-in page in dark mode with the app accent gradient logo](docs/screenshots/logo-login-dark.png) | ![Reduced-motion sign-in page with the finished logo and no drawing animation](docs/screenshots/logo-login-reduced.png) |

| Empty state: no teams | Empty state: workflows |
| --- | --- |
| ![Create your first team empty state with the logo mark](docs/screenshots/logo-empty-teams.png) | ![Workflows empty state with the logo mark](docs/screenshots/logo-empty-workflows.png) |

| Loading screen | Boot error page |
| --- | --- |
| ![Loading screen with the drawing FlowTeams logo](docs/screenshots/logo-loading.png) | ![Boot error card with the FlowTeams logo](docs/screenshots/logo-error-boot.png) |

| Mobile workspace header | Empty alert feed |
| --- | --- |
| ![Mobile workspace with the compact logo mark in the header](docs/screenshots/logo-workspace-alerts-mobile.png) | ![Empty channel feed with the logo mark](docs/screenshots/logo-empty-channel.png) |

Screenshots were taken on 21 December 2026 from the new-logo build on the live preview. They show test data only. Earlier compact-alert checks are in [docs/TESTING.md](docs/TESTING.md).

## Features

- **Accounts:** sign up, sign in, sign out, 30-day sessions, hashed passwords, teams with Owner and Member roles, 7-day invite links.
- **Channels:** public or private. Create, rename, delete, manage members. Channel menu: Workflows, Manage channel, Copy link, Mute, Hide.
- **Workflows:** one template ("Send webhook alerts to a channel"), type-to-search Team and Channel selectors, public webhook URL with a long random signature, turn on/off, edit, delete, regenerate link (Owners only), Run now, run history with payload, rendered card, error and Resubmit.
- **Webhook endpoint:** `POST /api/hooks/:workflowId/:secret`, no login. Accepts Teams Adaptive Card wrappers, MessageCards, `{"text":"..."}` and any other JSON (shown as a fact list). Works with Splunk On-Call payloads, including empty routing keys and unresolved `${{...}}` placeholders. See [docs/WEBHOOKS.md](docs/WEBHOOKS.md).
- **Alert feed:** one alert is one post. Each Adaptive Card post has a small avatar, "<workflow name> via Workflows", friendly local time with full UTC on hover, an optional `New` pill for unseen arrivals, one bordered payload card (light grey in light mode, elevated surface in dark mode, 14 px radius, 16 px padding, up to 640 px wide), then React and Reply. The app adds no fields inside the card and does not drop, merge or reorder payload lines. Plain text, MessageCard and generic JSON fallbacks use the same card container. Opening a channel scrolls to the newest alert; live alerts arrive in real time; a "New alerts" pill appears when scrolled up; older alerts load on scroll.
- **Shared step flow:** every progress panel (Send test alert, Run now, Resubmit, Retry delivery, workflow save, feedback) uses `StepFlowPanel`. It runs real staged backend calls one after another, spins only on the current step, ticks on true success, fills the line as the next step starts, drains the bottom line only during the ~1.2 s final hold, then shrinks and fades toward its trigger. Hover or focus pauses the countdown. Failures stay open with a red step, a short message, a Retry button, grey later steps, and close only by X or Escape. Timers and requests are cleaned up; focus returns to the trigger; results are announced in an `aria-live` region; reduced motion uses a simple fade.
- **Adaptive Cards:** official `adaptivecards` v3 library with faithful payload rendering: TextBlock (size, weight, colour, subtle, wrap, alignment), FactSet, ColumnSet/Column, Container, Image (HTTPS only), Table, inputs, Markdown, and Actions (OpenUrl, ShowCard, ToggleVisibility, Submit). Unknown elements are skipped safely. All text is escaped, links allow only HTTP/HTTPS, and malformed or oversized cards show a safe message instead of crashing.
- **Login page:** soft gradient with drifting colour blobs, frosted Sign in / Create account card, and a self-contained glass 16:9 LoginAd player (scoped styles, container-scaled type, app accent colours, captions, Pause/Play and Replay, autoplay only while visible, pausing when hidden or off-screen, and a still final scene with reduced motion; no external media or requests).
- **Feedback and credits:** credits footer with LinkedIn link and share, an Apple-style feedback sheet (star rating, e-mail, optional comment), public `POST /api/feedback` with validation, honeypot, rate limits, database storage, retry and Adaptive Card delivery to the configured `FEEDBACK_WEBHOOK_URL`.
- **Admin area (admins only):** Settings → Admin for Overview, System write-budget meter, Users, Workflows, Feedback and Audit log, plus TOTP 2FA. Roles are stored in the database and checked on the server; non-admins get a generic 403. See [docs/ADMIN.md](docs/ADMIN.md) and [docs/DB_WRITES.md](docs/DB_WRITES.md).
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

The left rail has only **Alerts**, **Workflows** and **Settings**. There is no chat, calendar, calls, file storage, apps, Copilot or AI, and no Microsoft logos. "Microsoft 365" appears only as plain text in the login ad.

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

`PORT`, `HOST`, `NODE_ENV`, `DATA_DIR`, `PUBLIC_URL`, `APP_ORIGIN`, `APP_SECRET`, `APP_VERSION`, `TRUST_PROXY`, `WEBHOOK_RATE_LIMIT`, `API_RATE_LIMIT`, `ALERT_RETENTION_DAYS`, `ADMIN_RATE_LIMIT`, `ADMIN_DANGER_RATE_LIMIT`, `RESEND_API_KEY`, `FEEDBACK_WEBHOOK_URL`, `FEEDBACK_RETRY_MS`, `HEALTH_CHECK_URL`, `HEALTH_REPORT_TOKEN`, `ALERT_WEBHOOK_URLS`, `WRITE_DAILY_LIMIT`, `WRITE_BUDGET_FLUSH_MS`, `CLEANUP_WRITE_BUDGET`, `LOG_CLEANUP_WRITE_BUDGET`, `DB_STORAGE_LIMIT_BYTES`, `DEPLOYED_AT`, `RENDER_EXTERNAL_URL`, `ADMIN_PROMOTE_TOKEN`. See `.env.example` for placeholders.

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
  db.js                 D1 schema, indexes, query helpers
  cards.js, ingest.js, access.js, session.js, security.js, realtime.js
src/                    React front end
  pages/                LoginPage, JoinPage, Workspace, ChannelPage, WorkflowsPage, SettingsPage
  components/           ui, Logo, LoginAd, AlertCard, AdaptiveCardView, StepFlow, WorkflowDialogs, ChannelDialogs, FeedbackSheet, ProfileMenu
  styles/               base.css, auth.css, login-ad.css, app.css, cards.css
  lib/                  api client, auth context, theme/toast context, event bus, brand geometry, utilities
freebuff-realtime/      Browser and server helpers for Freebuff Sites realtime rooms
scripts/                generate-brand-assets.mjs (builds the master logo SVGs from src/lib/brand.js)
public/                 logo.svg, logo-mark.svg, logo-mono.svg, favicon.svg, site.webmanifest, og-image.png, apple-touch-icon.png, icons/
tests/
  live-test.mjs         API and webhook test suite (Node built-ins only)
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

Designed and built by Hakeem Mohammad Danish, Cloud Infrastructure Services, Cognizant. Personal project, not an official Cognizant product. [LinkedIn](https://www.linkedin.com/in/hakeem-mohammad-danish-631188324/)

## License

Private project. All rights reserved.
