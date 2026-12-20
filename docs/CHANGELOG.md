# Changelog

All changes to FlowTeams, in order. Dates are 19–20 December 2026.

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
- **Login page:** soft gradient, drifting blobs, frosted card, Sign in / Create account toggle, 12-second canvas story player.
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
- Replaced the login story with a 15-second Apple-advert-style canvas film: black or soft white stage, kinetic type, alert card flying through a glowing webhook link into a glass channel, "Every alert. One place." and "Sign in below". Captions always visible, Play/Pause and Replay, still poster with reduced motion. Text "Microsoft 365" only; no logos.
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
