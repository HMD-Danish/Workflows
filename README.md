# FlowTeams

FlowTeams is a small, real Teams-style workspace for **channels and webhook alert workflows only**. Apps send JSON to a private workflow webhook URL, and each alert appears as a compact post in a channel feed, live.

- **Production URL (Freebuff Sites, current build):** https://workflows.freebuff.site/
- **Legacy host (old build only, see Known issue 1):** https://workflow.freebuff.site/
- **Preview URL:** https://workflows-sl8yp6-preview.freebuff.site/

See [Known issues](#known-issues) for the difference between the two live hosts.

## Screenshots

| Alert feed, desktop, light | Alert feed, desktop, dark |
| --- | --- |
| ![Alert feed with 3, 6 and 12 field alerts in light mode](docs/screenshots/alert-feed-desktop-light.png) | ![Alert feed with 3, 6 and 12 field alerts in dark mode](docs/screenshots/alert-feed-desktop-dark.png) |

| Empty fields hidden, OpenUrl button, Splunk On-Call alert | Long text wraps, nothing is cut |
| --- | --- |
| ![Compact cards with empty fields hidden, an outlined action button and a Splunk On-Call alert](docs/screenshots/alert-feed-empty-button-splunk.png) | ![A long alert title and long fields wrap fully](docs/screenshots/alert-feed-long-text.png) |

| Login page and LoginAd | Mobile, light | Mobile, long text |
| --- | --- | --- |
| ![Login page with frosted card and LoginAd player](docs/screenshots/login-ad-light.png) | ![Compact alert feed on a 390 px wide screen](docs/screenshots/alert-feed-mobile-light.png) | ![Long alert post on mobile](docs/screenshots/alert-feed-mobile-long.png) |

Screenshots were taken on 20 December 2026 from the compact-alert build. Account e-mail and test values are blurred. They show test data only.

## Features

- **Accounts:** sign up, sign in, sign out, 30-day sessions, hashed passwords, teams with Owner and Member roles, 7-day invite links.
- **Channels:** public or private. Create, rename, delete, manage members. Channel menu: Workflows, Manage channel, Copy link, Mute, Hide.
- **Workflows:** one template ("Send webhook alerts to a channel"), type-to-search Team and Channel selectors, public webhook URL with a long random signature, turn on/off, edit, delete, regenerate link (Owners only), Run now, run history with payload, rendered card, error and Resubmit.
- **Webhook endpoint:** `POST /api/hooks/:workflowId/:secret`, no login. Accepts Teams Adaptive Card wrappers, MessageCards, `{"text":"..."}` and any other JSON (shown as a fact list). Works with Splunk On-Call payloads, including empty routing keys and unresolved `${{...}}` placeholders. See [docs/WEBHOOKS.md](docs/WEBHOOKS.md).
- **Alert feed:** one alert is one post. All content is visible at once, with no collapse or "Show card" control. Each post has a small avatar, "<workflow name> via Workflows", time, a dense card, and a React and Reply row. Triggered is red, Acknowledged is amber, Resolved is green. Opening a channel scrolls to the newest alert. New alerts arrive live. If you scroll up, a "New alerts" pill appears. Older alerts load on scroll.
- **Adaptive Cards:** official `adaptivecards` v3 library, with text, images, FactSet, columns, containers, tables, inputs, OpenUrl, ShowCard, ToggleVisibility and Submit.
- **Login page:** soft gradient with drifting colour blobs, frosted Sign in / Create account card, and a self-contained glass 16:9 LoginAd player (scoped styles, container-scaled type, app accent colours, captions, Pause/Play and Replay, autoplay only while visible, pausing when hidden or off-screen, and a still final scene with reduced motion; no external media or requests).
- **Feedback and credits:** credits footer with LinkedIn link and share, an Apple-style feedback sheet (star rating, e-mail, optional comment), public `POST /api/feedback` with validation, honeypot, rate limits, database storage, retry and Adaptive Card delivery to the configured `FEEDBACK_WEBHOOK_URL`.
- **Admin area (admins only):** Settings → Admin for Overview, Users, Workflows, Feedback and Audit log, plus TOTP 2FA. Roles are stored in the database and checked on the server; non-admins get a generic 403. See [docs/ADMIN.md](docs/ADMIN.md).
- **Apple design:** system Apple font everywhere, iOS/macOS colours, glass materials, specular edges that follow the pointer, spring motion, light and dark mode, reduced-motion support, floating glass tab bar on mobile. See [docs/DESIGN.md](docs/DESIGN.md).
- **Security:** hardened webhook endpoint (hashed secrets, constant-time compare, JSON-only with size/depth limits, per-workflow and per-IP rate limits with lockout, optional secret header), sanitised card content with only `http`/`https` links and no remote images, strict CSP and security headers, scrypt/PBKDF2 password hashing with weak-password checks, login/sign-up lockout, session rotation, CSRF guard, back-end authorisation, audit log, 30-day alert retention, `/api/health` health check, indexed schema, pagination and code-split bundles. See [SECURITY.md](SECURITY.md) and [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md).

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
- Theme Auto / Light / Dark in Settings, remembered in `localStorage` under `ft:theme`.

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

On Freebuff Sites, D1 (`DB`) and realtime (`REALTIME`) bindings are supplied by the platform, not by environment variables.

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
  components/           ui, LoginAd, AdaptiveCardView, WorkflowDialogs, ChannelDialogs
  styles/               base.css, auth.css, login-ad.css, app.css, cards.css
  lib/                  api client, auth context, theme/toast context, event bus, utilities
freebuff-realtime/      Browser and server helpers for Freebuff Sites realtime rooms
public/                 favicon.svg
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
- [Changelog](docs/CHANGELOG.md)
- [Prompts used to build this project](docs/PROMPTS.md)
- [Decisions](docs/DECISIONS.md)
- [Roadmap](docs/ROADMAP.md)
- [Security policy](SECURITY.md)
- [Security review](docs/SECURITY_REVIEW.md)

## Known issues

1. **Two live hosts serve different builds.** On 21 December 2026, `https://workflow.freebuff.site/` returned HTTP 200 with the older bundle (`assets/index-BiifC7sL.js`), no credits/feedback/admin code and no CSP/HSTS; its `POST /api/feedback` returns 401. `https://workflows.freebuff.site/` (the Freebuff Sites production URL in `site.json`) serves the current hardened build (`assets/index-BqtkU-Rg.js`) with all credits, feedback and admin features and security headers. Use `workflows.freebuff.site` and redirect or retire the legacy host (finding F1 in [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md); audit details in [docs/AUDIT.md](docs/AUDIT.md)).
2. **React and Reply are browser-local.** They are stored in `localStorage` per alert (`ft:react:<id>`, `ft:reply:<id>`). They do not sync to the server, other devices or other users.
3. **Alert retention runs on delivery.** Alerts and runs older than `ALERT_RETENTION_DAYS` (default 30) are deleted when a new alert is delivered. Audit rows are kept. On a quiet channel old alerts stay until the next alert arrives.
4. **Back-end feature differences.** The Worker has no general API rate limit (only auth and webhook limits); the Node server has `API_RATE_LIMIT`. The Worker has `GET /api/alerts/:id`, which the Node server does not expose. Admin accounts have TOTP 2FA; e-mail verification and 2FA for non-admin members are not implemented yet.
5. **Optional secret header is API-only.** Owners can enable `X-FlowTeams-Token` with `POST /api/workflows/:id/header`; there is no button in the app yet. Set `APP_SECRET` on the Worker to avoid the database-stored encryption-key fallback.
6. **Realtime limits on Freebuff Sites.** A room holds 32 connections and an environment holds 128 connections across 32 rooms. Messages are at most 16 KiB. Large alerts are sent without their card and the browser fetches the full alert through the API.
7. **Rate-limit check can flake.** The live test that checks the webhook rate limit can fail if a minute boundary falls in the middle of the burst. A rerun passes (see [docs/TESTING.md](docs/TESTING.md)).
8. **No chat, calendar, calls, files or AI.** This is by design; only Alerts, Workflows and Settings exist.

## License

Private project. All rights reserved.
