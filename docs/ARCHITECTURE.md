# Architecture

FlowTeams is one web app with two interchangeable back ends that expose the same API:

1. **Node back end** (`server/`): Express 5, SQLite through `better-sqlite3`, and `ws` WebSockets. Used locally and on Render.
2. **Cloudflare Worker back end** (`worker/`): a Worker bundled with esbuild, a D1 database, and Freebuff Sites realtime rooms. Used on Freebuff Sites.

Both back ends serve the built React app and the API from the same origin. The browser never needs a second host.

## System overview

```mermaid
flowchart LR
    subgraph Clients
        B[Browser: React 19 SPA]
        W[Sender: Splunk On-Call or any app]
    end

    subgraph Edge
        H[Freebuff Sites: Worker + Assets]
        N[Node server: Express + static files]
    end

    subgraph Data
        D1[(D1 database)]
        SQL[(SQLite flowteams.db)]
    end

    subgraph Realtime
        R[Freebuff Sites realtime rooms]
        WS[ws WebSocket server /ws]
    end

    B -- "HTTPS API + /api/realtime/ticket" --> H
    B -- "HTTPS API + /ws" --> N
    W -- "POST /api/hooks/:workflowId/:secret" --> H
    W -- "POST /api/hooks/:workflowId/:secret" --> N
    H --> D1
    N --> SQL
    H -- "publish to room user:<id>" --> R
    R -- "WebSocket broadcasts" --> B
    N -- "broadcastChannel / broadcastTeam" --> WS
    WS --> B
```

Only one back end runs per deployment. The diagram shows both options side by side.

## Frontend

- **React 19 + Vite 7**, routing with `react-router-dom` 7.
- **Entry:** `src/main.jsx` → `src/App.jsx`, which loads the bootstrap data and routes:
  - `/login` → `LoginPage`
  - `/join/:token` → `JoinPage` (accept flow)
  - `/app/alerts` → `Workspace` → `AlertsHome` redirects to the last channel or the first visible channel
  - `/app/channels/:channelId` → `Workspace` → `ChannelPage`
  - `/app/workflows` → `Workspace` → `WorkflowsPage`
  - `/app/settings` → `Workspace` → `SettingsPage`
- **Pages:**
  - `LoginPage.jsx`: gradient and drifting blobs, frosted auth card, Sign in / Create account toggle, and `LoginAd`.
  - `JoinPage.jsx`: invite link landing page.
  - `Workspace.jsx`: app shell, left rail (Alerts, Workflows, Settings), team and channel lists, unread badges, mobile sheet, and the live connection.
  - `ChannelPage.jsx`: channel header, alert feed, `AlertRow` posts, older-alert loading, "New alerts" pill, auto-scroll, and dialogs for workflows, channel management and snippets.
  - `WorkflowsPage.jsx`: Workflows Home, templates, workflow detail, run history.
  - `SettingsPage.jsx`: profile, team members, invites, audits, password change.
- **Components:** `Logo.jsx` (`LogoMark` and `Logo`, drawn from the shared geometry in `src/lib/brand.js`; re-exported by `ui.jsx`), `ui.jsx` (Button, IconButton, Avatar, ThemeToggle, Modal, ConfirmDialog, PopMenu, MenuItem, CopyButton, SearchSelect, Segmented, RunSteps), `Icon.jsx` (central Icon component and `ICONS` map; single Lucide size and stroke source), `AlertCard.jsx` (sender line, local time, `New` pill, one bordered payload card), `AdaptiveCardView.jsx` (official Adaptive Cards renderer; preserves TextBlocks, supports HTTPS images and safe actions, forwards OpenUrl/Submit, no title dedupe), `StepFlow.jsx` (shared auto-closing step panel), `FeedbackSheet.jsx`, `ProfileMenu.jsx`, `LoginAd.jsx`, `WorkflowDialogs.jsx`, `ChannelDialogs.jsx`.
- **Libraries:** `src/lib/api.js` (fetch wrapper with `X-Requested-With: FlowTeams`), `auth.jsx` (session and boot context), `context.jsx` (theme and toast), `bus.js` (tiny event bus), `utils.js` (formatting, clipboard, reduced motion).
- **Live updates:** `Workspace.jsx` opens one realtime connection per signed-in user through `freebuff-realtime/browser.js` with room `user:<userId>` and re-emits events on the bus: `alert.created`, `workflow.changed`, `workflow.run`, `channel.changed`, `team.changed`, `ws.open`, `ws.status`. If a live alert arrived without its card (because the event was larger than the realtime message limit), the client fetches `GET /api/alerts/:id` first.
- **Alert post:** `AlertRow` renders the avatar, `AlertCard` (sender line `<workflow name> via Workflows`, friendly local time with full UTC on hover, optional `New` pill, and one bordered `.alert-card` up to 640 px wide), then React and Reply. The payload card contains only `AdaptiveCardView` or a plain/MessageCard/JSON fallback; the app adds no fields, footer, status badge or copy chips inside an Adaptive Card post. `.alert-card` is light grey in light mode, elevated surface in dark mode, 14 px radius and 16 px padding. Full width on mobile.
- **Step flow:** `StepFlowPanel` takes a list of steps with async `run(signal)` functions and per-step timeouts. It runs stages sequentially with an `AbortController`, tracks `wait/run/ok/fail` states, shows Retry on failure, pauses the final ~1.2 s hold on pointer movement or keyboard focus, drains the bottom line only during that hold, shrinks/fades toward the trigger, returns focus and announces results through `aria-live`. It is used by Send test alert, Run now, Resubmit, Retry delivery, workflow save/edit and feedback.
- **Scroll behaviour:** opening a channel scrolls to the newest alert. A live alert scrolls to the bottom only when the reader is already at the bottom. Otherwise the "New alerts" pill counts new posts and scrolls down when tapped. The post-render scroll runs in a `requestAnimationFrame` effect so the target includes the new post height.
- **Bundling:** Vite splits vendor code into `react` and `adaptivecards` chunks (`vite.config.js`). CSS load order is `base.css`, `auth.css`, `login-ad.css`, `app.css`, then `cards.css`; the compact alert card overrides live at the end of `cards.css` so they win over earlier card rules.
- **Themes:** `data-theme="light" | "dark"` on `<html>`, follows `prefers-color-scheme` live. No saved preference; any old `localStorage` key `ft:theme` is removed.

## Back end (Node)

`server/index.js` mounts, in order:

1. Security headers through `helmet` with a strict Content-Security-Policy, `trust proxy` for Render's TLS terminator.
2. Compression and cookie parsing.
3. The raw-body webhook route `POST /api/hooks/:workflowId/:secret` with a 256 KB hard limit.
4. `express.json({ limit: '512kb' })` for the rest of `/api`.
5. CSRF guard on non-GET `/api` requests: requires header `X-Requested-With: FlowTeams` or a same-host `Origin`.
6. Session lookup from the `ft_session` cookie, and `express-rate-limit` (`API_RATE_LIMIT`, default 1500 per 15 minutes per IP).
7. Auth, team, channel, workflow, alert and audit routes.
8. Static hosting of `dist/` with an SPA fallback, and a JSON 404 for unknown API routes.

`server/ingest.js` runs the webhook pipeline and records every attempt in `runs`. `server/realtime.js` attaches a `ws` server on `/ws`, authenticated by the session cookie, with ping/pong heartbeats every 25 seconds. Broadcasts are filtered per user: `broadcastChannel` checks channel access, `broadcastTeam`/`broadcastTeams` check team membership.

## Back end (Cloudflare Worker)

`worker/index.js` handles each fetch:

- `/api` and `/api/*` go to `handleApi` in `worker/api.js` after `ensureSchema(env)` creates the D1 tables once per isolate.
- Security headers (CSP with `img-src 'self'` and `frame-ancestors 'none'`, HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy`, COOP/CORP, `no-referrer`) are applied to API and static responses.
- Static assets come from `env.ASSETS`. Unknown paths with an HTML `Accept` header fall back to `/index.html` for SPA routing. HTML is `no-cache`; `/assets/*` is immutable for one year.
- WebSocket upgrade requests outside the API return 404; live updates use the managed realtime rooms, not a Worker WebSocket.

`server/index.js` and `worker/api.js` both support optional `?stage=request|workflow|check|deliver` query parameters on the test-alert, run-now, resubmit and feedback routes so the UI can show real per-stage progress; without a stage parameter the original full request behavior is unchanged. `checkFeedback` exists in both `server/feedback.js` and `worker/feedback.js` for the validation stage.

`worker/api.js` has the same routes, CSRF guard, session cookie, sanitising and rate limits as the Node server, backed by D1 helpers in `worker/db.js`. Differences:

- Passwords use PBKDF2-SHA256 (100,000 iterations) instead of scrypt (`N=32768` on Node).
- Rate limits are stored in D1 (`webhook_rate`, `auth_rate`) instead of process memory. The Worker has auth and webhook limits but no general API limiter.
- Live updates publish to Freebuff Sites realtime rooms per user (`worker/realtime.js`). Events larger than 15,000 bytes are compacted (card removed, then payload removed) and flagged with `cardOmitted: true` so the browser fetches the full alert.
- `GET /api/alerts/:id` exists on the Worker only.

## Database schema

The Node schema is in `server/db.js` and the D1 schema is in `worker/db.js`. They match, except the Worker adds the `webhook_rate` and `auth_rate` tables.

| Table | Columns | Notes |
| --- | --- | --- |
| `users` | `id` PK, `email` UNIQUE NOCASE, `name`, `password_hash`, `created_at` | E-mail is stored lower-case. |
| `sessions` | `token_hash` PK, `user_id` → `users` CASCADE, `created_at`, `expires_at` | Only the SHA-256 hash of the 256-bit session token is stored. 30-day lifetime. |
| `teams` | `id` PK, `name`, `created_by` → `users` SET NULL, `created_at` | |
| `team_members` | `team_id`, `user_id`, `role` (`Owner` or `Member`), `joined_at` | PK `(team_id, user_id)`. |
| `team_invites` | `id` PK, `team_id` CASCADE, `token` UNIQUE, `created_by`, `created_at`, `expires_at`, `revoked_at` | Invites last 7 days. |
| `channels` | `id` PK, `team_id` CASCADE, `name`, `description`, `visibility` (`public` or `private`), `created_by`, `created_at`, `updated_at` | |
| `channel_members` | `channel_id`, `user_id`, `added_at` | PK `(channel_id, user_id)`. Membership for private channels. |
| `channel_prefs` | `user_id`, `channel_id`, `muted`, `hidden`, `updated_at` | PK `(user_id, channel_id)`. Per-user mute and hide. |
| `workflows` | `id` PK, `team_id` CASCADE, `channel_id` CASCADE, `name`, `secret`, `active`, `created_by`, `created_at`, `updated_at`, `last_run_at` | `secret` is a 36-byte random token used in the webhook URL. |
| `alerts` | `id` INTEGER PK AUTOINCREMENT, `channel_id` CASCADE, `workflow_id` SET NULL, `workflow_name`, `incident_number`, `status` CHECK (`triggered`, `acknowledged`, `resolved`), `title`, `severity`, `details`, `format`, `payload`, `card`, `created_at` | Raw payload and sanitised card are stored as JSON text. |
| `runs` | `id` INTEGER PK AUTOINCREMENT, `workflow_id` CASCADE, `alert_id` SET NULL, `source`, `method`, `status_code`, `payload`, `rendered_card`, `error`, `duration_ms`, `created_at` | One row per webhook attempt, including errors and rate-limited calls. |
| `card_submissions` | `id` INTEGER PK AUTOINCREMENT, `alert_id` CASCADE, `user_id` SET NULL, `action_id`, `data`, `created_at` | Adaptive Card Submit responses. |
| `audits` | `id` INTEGER PK AUTOINCREMENT, `team_id` CASCADE, `actor_user_id` SET NULL, `actor_name`, `action`, `target_type`, `target_id`, `detail`, `ip`, `created_at` | Visible to Owners in Settings. |
| `webhook_rate` (Worker only) | `workflow_id` PK, `window_start`, `count` | Per-minute fixed window per workflow. |
| `auth_rate` (Worker only) | `key` PK, `window_start`, `count` | Per-IP, per-action auth limit. |

Indexes: sessions (`user_id`, `expires_at`), team members (`user_id`, `team_id`), invite token, channels (`team_id, created_at`), channel members (`user_id, channel_id`), channel prefs (`user_id, channel_id`), workflows (`team_id, updated_at` and `channel_id, created_at`), alerts (`channel_id, id DESC` and `workflow_id`), runs (`workflow_id, id DESC` and `alert_id`), card submissions (`alert_id, id DESC`), audits (`team_id, id DESC`).

Node pragmas: `journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`, `synchronous = NORMAL`.

## API routes

All routes except the webhook, health check, signup, login, logout and invite info need the `ft_session` cookie. Mutating routes also need `X-Requested-With: FlowTeams` or a same-host `Origin` header. List responses use `Cache-Control: no-store`.

### Public

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Health check. Returns `{status, db, time, ...}`. No login. |
| `POST` | `/api/hooks/:workflowId/:secret` | Receive an alert. No login and no CSRF header. Other methods return 405. |
| `POST` | `/api/auth/signup` | Create an account and start a session. |
| `POST` | `/api/auth/login` | Start a session. |
| `POST` | `/api/auth/logout` | End the session. Requires a session. |
| `GET` | `/api/invites/:token` | Team name, member count and expiry for an invite. |
| `POST` | `/api/invites/:token/accept` | Join the team (signed-in users). |

### Session, realtime, teams

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/auth/me` | Current user. |
| `GET` | `/api/bootstrap` | All teams, channels, roles and preferences for the app shell. |
| `PATCH` | `/api/me` | Update name. |
| `POST` | `/api/me/password` | Change password. |
| `POST` | `/api/realtime/ticket` | Ticket or socket URL for the live connection. |
| `POST` | `/api/teams` | Create a team. |
| `PATCH` | `/api/teams/:id` | Rename a team. |
| `GET` | `/api/teams/:id/settings` | Members, invite link and team settings (Owner). |
| `POST` | `/api/teams/:id/invites` | Create a 7-day invite link (Owner). |
| `PATCH` | `/api/teams/:id/members/:userId` | Change a role (Owner). |
| `DELETE` | `/api/teams/:id/members/:userId` | Remove a member (Owner). |
| `POST` | `/api/teams/:id/leave` | Leave a team. |
| `GET` | `/api/teams/:id/audits` | Audit log (Owner). |

### Channels and alerts

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/channels` | Create a public or private channel. |
| `PATCH` | `/api/channels/:id` | Rename or change description. |
| `DELETE` | `/api/channels/:id` | Delete a channel (creator or Owner). |
| `POST` | `/api/channels/:id/prefs` | Mute or hide a channel for the current user. |
| `GET` | `/api/channels/:id/members` | Channel members. |
| `POST` | `/api/channels/:id/members` | Add a member to a private channel. |
| `DELETE` | `/api/channels/:id/members/:userId` | Remove a member from a private channel. |
| `GET` | `/api/channels/:id/alerts?limit=25&before=<id>` | Newest page or older page of alerts. `limit` is clamped to 1–50. |
| `POST` | `/api/channels/:id/test-alert` | Send the built-in test alert (Owner). |
| `GET` | `/api/alerts/:id` | Full alert with card (Worker only). |
| `POST` | `/api/alerts/:id/submit` | Store an Adaptive Card Submit action. |

### Workflows

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/workflows?teamId=&channelId=&q=` | List workflows visible to the user. Webhook URL included only for Owners. |
| `GET` | `/api/workflows/setup-options` | Teams and channels for the setup selectors. |
| `POST` | `/api/workflows` | Create a workflow with a random webhook secret (Owner). |
| `GET` | `/api/workflows/:id` | Workflow details, recent runs. |
| `PATCH` | `/api/workflows/:id` | Edit name, team or channel. |
| `DELETE` | `/api/workflows/:id` | Delete the workflow. Its URL stops working. |
| `POST` | `/api/workflows/:id/toggle` | Turn the workflow on or off. |
| `POST` | `/api/workflows/:id/regenerate` | Replace the webhook secret (Owner). |
| `POST` | `/api/workflows/:id/run` | Send a test alert now. |
| `POST` | `/api/workflows/:id/runs/:runId/resubmit` | Send a stored payload again. |

## Webhook flow

```mermaid
sequenceDiagram
    participant S as Sender (Splunk On-Call)
    participant API as Server or Worker
    participant DB as SQLite / D1
    participant RT as WebSocket / realtime room
    participant B as Browser

    S->>API: POST /api/hooks/{workflowId}/{secret}
    API->>DB: Load workflow by id
    API->>API: Constant-time compare of the secret
    alt unknown workflow or bad secret
        API-->>S: 401
    else rate limit hit
        API->>DB: Record run (429)
        API-->>S: 429 + Retry-After
    else allowed
        API->>API: Read body, max 256 KB
        API->>API: Parse JSON, detect format, normalize alert
        API->>API: Sanitise Adaptive Card (http/https only)
        API->>DB: Insert alert + run row
        API->>RT: Broadcast alert.created to channel members
        API-->>S: 202 {ok, alertId, runId, incidentNumber, status, alert}
    end
    RT-->>B: alert.created
    alt event over 15 KB (Worker)
        B->>API: GET /api/alerts/{id}
        API-->>B: Full alert with card
    end
    B->>B: Append post; scroll or show "New alerts" pill
```

1. The workflow row is loaded and the secret is compared in constant time (`safeEqual`).
2. The fixed-window rate limit is checked (default 120 requests per minute per workflow). The response carries `X-RateLimit-Limit` and `X-RateLimit-Remaining`.
3. The raw body is read with a 256 KB limit.
4. `normalizeAlertPayload` in `cards.js` detects the format (Adaptive Card wrapper, MessageCard, plain text, generic JSON), pulls out title, incident number, status, severity and details, follows Splunk On-Call field names and hides unresolved `${{...}}` placeholders.
5. The Adaptive Card is sanitised: text is preserved (only unresolved placeholders and unsafe Markdown links are cleaned), `Image` URLs must be HTTPS, actions/links must be HTTP(S), event-handler keys are stripped, node/depth limits apply, and payload version/`$schema` are preserved without fetching `$schema`.
6. The alert and a run record are inserted. Failures also create a run record with the HTTP status, payload text and error message.
7. `alert.created` (and `workflow.run` when started from the app) is broadcast only to users with access to the channel: public channel members of the team, or members of a private channel.
8. The browser shows the post. Live alerts only auto-scroll when the reader is at the bottom.

## Live updates

### Node server

- WebSocket path: `/ws`. The upgrade request is authenticated by the `ft_session` cookie; unauthenticated upgrades get 401 and are closed.
- Heartbeat: server ping every 25 s; dead sockets are removed.
- Events: `alert.created`, `workflow.run`, `workflow.changed`, `channel.changed`, `team.changed`.
- Delivery is filtered on the server per user: channel access for alert events, team membership for team events.
- On reconnect the browser reloads the newest alerts and the bootstrap data.

### Freebuff Sites (Worker)

- Each user has a private room `user:<userId>`. The browser asks `POST /api/realtime/ticket` for a ticket; the Worker only allows the caller's own room and issues a single-use ticket with `publish: false, presence: false`.
- The Worker publishes events with `publishRealtime` from `freebuff-realtime/server.js` to the rooms of all team members who can see the channel or team.
- Platform limits: 16 KiB per message, 32 connections per room, 128 connections per environment across 32 rooms. Tickets expire in 30 s and sockets reconnect about every 5 minutes, rechecking access through the ticket route.
- Large events are compacted: first `card` is removed and `cardOmitted: true` is added; if still too big, `payload` is removed too. `Workspace.jsx` then fetches `GET /api/alerts/:id` to restore the full card before emitting `alert.created`.
- Events: `alert.created`, `workflow.changed`, `workflow.run`, `channel.changed`, `team.changed`.

## Security architecture

- Session cookie `ft_session`: `HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS, 30-day lifetime. Session tokens are 256-bit random values; the database stores only their SHA-256 hash.
- Passwords: Node `scrypt` (`scrypt$32768$8$1$salt$hash`); Worker PBKDF2-SHA256 with 100,000 iterations. Legacy `scrypt$16384$...` hashes still verify.
- Workflow secrets: `secret_hash` (SHA-256) verifies webhook requests; `secret` holds an AES-256-GCM `v1.` copy for Owner display; `require_header` / `header_secret_hash` hold the optional secret header.
- CSRF: non-GET API calls need `X-Requested-With: FlowTeams` or a same-host `Origin`.
- Webhook URLs: 36-byte random secrets, returned only to team Owners, constant-time comparison, instant invalidation on regenerate or delete.
- Card sanitising happens on the server before storage and again in the browser DOM. Links open with `rel="noopener noreferrer nofollow"`.
- Security headers on both back ends: CSP (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `media-src 'self'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy` blocking camera, microphone and geolocation.
- Rate limits: webhook 120/min/workflow, auth 80/15 min/IP on Node (`auth_rate` 100/15 min/IP/action on the Worker), general API 1500/15 min/IP on Node.
- Audit log: team-level actions write to `audits` with actor, action, target, detail and IP.
