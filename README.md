# FlowTeams

FlowTeams is a small Teams-style workspace for **channels and webhook workflow alerts only**. It has real accounts, teams, public and private channels, per-workflow webhook URLs, an adaptive alert feed with live updates, run history and an audit log.

No mock data: everything is stored in a SQLite database on the server and pushed to open browsers over WebSocket.

## Features

- **Accounts**: sign up, sign in, sign out, 30-day sessions, hashed passwords (scrypt on Node, PBKDF2 on Cloudflare Workers), teams with Owner and Member roles, 7-day invite links.
- **Channels**: public or private, create, rename, delete, manage members. Channel menu: Workflows, Manage channel, Copy link, Mute, Hide.
- **Workflows**: one template (“Send webhook alerts to a channel”), type-to-search Team and Channel selectors, public webhook URL with a long random signature, turn on/off, edit, delete, regenerate link (Owners only), Run now, run history with payload, rendered card, error and Resubmit.
- **Webhook endpoint**: `POST /api/hooks/:workflowId/:secret`, no login. Accepts Teams Adaptive Card wrappers, MessageCards, `{"text":"..."}` and any other JSON (shown as a fact list). Works with Splunk On-Call payloads, including empty routing keys and unresolved `${{...}}` placeholders. Returns 202, 400, 401, 403, 413, 429 or 405.
- **Alert feed**: compact rows with status strip, incident number, status badge, title, severity, details and time. Triggered = red, Acknowledged = amber, Resolved = green. Expand a row to see the full Adaptive Card rendered with the official [`adaptivecards`](https://www.npmjs.com/package/adaptivecards) library. Live updates, “New alerts” pill when scrolled up, older alerts loaded on scroll.
- **Login page**: soft gradient with drifting blobs, frosted Sign in / Create account card, and a 12-second canvas story player (muted, looping, captions always visible, Replay and Pause, still poster with reduced motion).
- **UI**: “Aurora Frost” glass design in light and dark mode, spring motion, pointer-following specular edges, reduced-motion support, responsive layout with a floating glass tab bar on mobile.
- **Security**: sanitised card content, only `http`/`https` links, webhook URLs visible only to team Owners, rate limits, audit log, Helmet headers, `/api/health` health check, indexed SQLite schema, pagination and code-split bundles.

## Scope

The left rail has only **Alerts**, **Workflows** and **Settings**. There is no chat, calendar, calls, file storage, apps, Copilot or AI, and no Microsoft logos. “Microsoft 365” appears only as text in the login story.

## Tech stack

- React 19 + Vite 7, `lucide-react` icons, `adaptivecards` v3 + `markdown-it`
- Two interchangeable back ends with the same API:
  - **Node**: Express 5 + SQLite (`better-sqlite3`, WAL) + `ws` WebSockets. Used for local work and Render.
  - **Cloudflare Worker**: `worker/` (D1 database, Freebuff Sites realtime rooms). Used for the Freebuff Sites deployment.
- One service in both cases: the server or Worker serves both the API and the built React app

## Run locally

```bash
npm install
npm run build          # build the React app into dist/
npm run build:sites    # also bundle the Cloudflare Worker (worker-dist/worker.js)
cp .env.example .env   # optional for local work; defaults work as-is

# Option A: run the production build on one port
npm start              # http://localhost:3000

# Option B: hot-reload development
npm run dev            # API on :3000, Vite on :5173
```

Local data is stored in `./data/flowteams.db` (created automatically). Delete the `data/` folder to start fresh.

## Environment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `PORT` | no | `3000` | Port the server listens on. Render sets this automatically. |
| `HOST` | no | `0.0.0.0` | Interface the server binds to. |
| `NODE_ENV` | no | development | Set to `production` on a public site. |
| `DATA_DIR` | no | `./data` | Folder for `flowteams.db`. On Render use the persistent disk mount `/var/data`. |
| `PUBLIC_URL` | no | request host or `RENDER_EXTERNAL_URL` | Public base URL used in webhook and invite links, for example `https://flowteams.example.com`. |
| `WEBHOOK_RATE_LIMIT` | no | `120` | Max webhook requests per minute per workflow. Extra requests get HTTP 429. |
| `API_RATE_LIMIT` | no | `1500` | Max API requests per 15 minutes per IP. |
| `APP_ORIGIN` | no | request origin | Optional fixed origin used when requesting a realtime ticket on Freebuff Sites. |

No secret values are stored in the repository; `.env` is git-ignored and `.env.example` lists the variables.

## Webhook formats

Send a `POST` with `Content-Type: application/json` to the workflow URL. The body limit is **256 KB**.

1. **Adaptive Card** (Teams wrapper):

```json
{
  "type": "message",
  "attachments": [{
    "contentType": "application/vnd.microsoft.card.adaptive",
    "content": {
      "type": "AdaptiveCard",
      "version": "1.5",
      "body": [{ "type": "TextBlock", "text": "Database replication lag", "weight": "Bolder", "size": "Large" }]
    }
  }]
}
```

2. **MessageCard** (`"@type": "MessageCard"`, optional `sections`, `facts`, `potentialAction` of type `OpenUri`). It is converted to an Adaptive Card before storage.
3. **Plain text**: `{"text": "Disk usage above 90% on web-01"}`.
4. **Any other JSON object or array**: shown as a fact list, flattened into keys and values.

Status detection looks at fields such as `incident_status`, `alert_status`, `message_type`, `monitorStatus` and text. `Triggered`, `Acknowledged` and `Resolved` are mapped to the red, amber and green feed states.

### Splunk On-Call

Use the workflow webhook URL as an outgoing webhook in Splunk On-Call. Payloads with `message_type` `trigger`, `acknowledge` or `resolve`, `monitorName`, `monitorID`, `incident_status`, `alert_severity` and empty `routing_key` fields are supported. Unresolved placeholders such as `${{ALERT_VALUE}}` or `${{INCIDENT_ID}}` are replaced with an em dash (or dropped when the whole field is a placeholder), so they never appear raw in the feed.

### Responses

| Status | Meaning |
| --- | --- |
| `202` | Alert stored and broadcast |
| `400` | Empty body, invalid JSON, or body could not be turned into an alert |
| `401` | Unknown workflow or wrong signature |
| `403` | Workflow is turned off |
| `405` | Method other than POST |
| `413` | Payload larger than 256 KB |
| `429` | Webhook rate limit exceeded (`Retry-After` header set) |

The webhook never needs a FlowTeams login or the app's `X-Requested-With` header.

### API requests from scripts

All other `/api` write requests require either the browser's `X-Requested-With: FlowTeams` header or a same-origin `Origin` header, plus the `ft_session` cookie for signed-in routes. The test suite sends the header automatically.

## Security notes

- Passwords are hashed with Node's `scrypt` (`scrypt$16384$8$1$salt$hash`) on the Node server, or PBKDF2-SHA256 (100,000 iterations) in the Worker because Workers has no `scrypt`. Session tokens are random 256-bit values stored only as SHA-256 hashes.
- The session cookie `ft_session` is `HttpOnly`, `SameSite=Lax`, and `Secure` on HTTPS.
- Webhook URLs include a 36-byte random secret and are returned only to team Owners. Regenerating the link invalidates the old one immediately.
- Adaptive Card JSON is sanitised before storage: `javascript:` and other non-HTTP(S) URLs are removed from text, images and actions; rendered DOM is sanitised again in the browser; all links open with `rel="noopener noreferrer nofollow"`.
- Helmet sets a strict Content-Security-Policy; `trust proxy` is enabled for Render's TLS terminator.
- Every team action writes to the audit log (visible to Owners in Settings).
- Rate limits: 80 auth requests / 15 min / IP, API rate limit above, and webhook limit above.

## Tests

`tests/live-test.mjs` runs against any base URL using only Node built-ins (Node 20+):

```bash
node tests/live-test.mjs http://localhost:3000
# or the live site
node tests/live-test.mjs https://your-service.onrender.com
# or
npm run test:live -- https://your-service.onrender.com
```

It prints expected result, actual result and PASS/FAIL for each check and exits with code 1 if any check fails. It covers:

- health endpoint
- sign up, duplicate email, short password, wrong password, sign in, session cookie flags, persistent session, guest 401, CSRF header guard, sign out and sign back in
- team creation, public/private channel creation and rename, invite link, member sign-up and join, role checks
- workflow create/edit/list, member cannot see URL, Owner regenerate, turn off/on, delete, deleted URL stops working
- webhook: Adaptive Card wrapper, unsafe link sanitising, `{"text":...}`, MessageCard, generic JSON facts, Splunk On-Call trigger/acknowledge/resolve with empty routing key and placeholders, invalid JSON, empty body, wrong signature, unknown workflow, oversized payload, rate limit 429
- alerts pagination, status coverage, test alert, run history, Resubmit, Adaptive Card Submit responses
- audit log, refresh on every SPA route, unknown API 404

## Deploy on Freebuff Sites (current live host)

The deployed site runs on Freebuff Sites with D1 storage and managed realtime rooms. Cost: **$0** within the Freebuff Sites quota (200,000 requests/month, 20,000 requests/day, D1 and realtime allowances). No server sleeps and data stays in D1.

- Preview URL: `https://workflows-sl8yp6-preview.freebuff.site`
- Production URL (after publishing): `https://workflows-sl8yp6.freebuff.site`
- Site ID and manifest: `site.json`, `sites.manifest.json`

Build and deploy:

```bash
npm ci
npm run build:sites        # vite build + esbuild bundle of worker/index.js into worker-dist/worker.js
```

Then deploy the manifest with the Sites tools in Freebuff (`sites` action `deploy`, `manifestPath: sites.manifest.json`). The manifest sets `realtime: true`; the Worker uses the `DB` (D1) and `REALTIME` bindings and creates the schema on the first request. `PUBLIC_URL` is optional there because the request origin is used.

The Node server (`server/`) is unchanged and still passes the same test suite; it is the option to use on a host such as Render.

## Deploy on Render (always on, persistent disk)

FlowTeams is designed for a Render **Web Service** on the **Starter** plan with a persistent disk. Free instances spin down after inactivity and are not suitable.

### Cost

- Render Starter web service: **$7/month** (always on, no sleep)
- Persistent disk (1 GB): **$0.25/month**
- Total: about **$7.25/month** (plus tax where applicable)

### Option A: Blueprint

1. Push this repository to a **private** GitHub repository.
2. In Render: **New → Blueprint**, connect the repository, and apply `render.yaml` from the repo root.
3. Render creates the `flowteams` service with:
   - build command `npm ci && npm run build`
   - start command `npm start`
   - health check `/api/health`
   - persistent disk `flowteams-data` mounted at `/var/data`
   - `DATA_DIR=/var/data`, `NODE_ENV=production`, `NODE_VERSION=22`
4. After the first deploy, open `https://<service-name>.onrender.com`.

### Option B: Manual web service

1. Create a new Web Service from the private repository.
2. Runtime: Node. Region: your choice. Plan: Starter.
3. Build command: `npm ci && npm run build`
4. Start command: `npm start`
5. Health check path: `/api/health`
6. Add a disk: name `flowteams-data`, mount path `/var/data`, size 1 GB.
7. Environment variables:
   - `NODE_VERSION=22`
   - `NODE_ENV=production`
   - `DATA_DIR=/var/data`
   - optional `PUBLIC_URL=https://<your-domain>` (otherwise Render's `RENDER_EXTERNAL_URL` is used)
   - optional `WEBHOOK_RATE_LIMIT`, `API_RATE_LIMIT`
8. Deploy.

### Notes

- WebSockets work on Render web services without extra configuration; the app uses same-origin `/ws`.
- SQLite data lives on the mounted disk at `/var/data/flowteams.db`. Redeploys keep the disk; deleting the service deletes the data.
- The health endpoint `GET /api/health` returns `{"status":"ok","db":"ok",...}` and does not require login.
- After deploying, run `node tests/live-test.mjs https://<service-name>.onrender.com` to verify the live site.

## Project layout

```
server/
  index.js       Express routes: auth, teams, channels, workflows, alerts, webhook, static app
  db.js          SQLite schema, indexes, migrations on startup
  cards.js       Webhook format detection, Splunk metadata, card conversion and sanitising
  ingest.js      runWebhook, deliverAlert, test payloads, run records, webhook rate limit
  access.js      Membership and ownership checks, webhook URL builder
  session.js     Session cookie and lookup
  security.js    Password hashing, tokens, input cleaning
  realtime.js    WebSocket server and channel/team broadcasts
src/
  pages/         LoginPage, JoinPage, Workspace, ChannelPage, WorkflowsPage, SettingsPage
  components/    ui, StoryPlayer, AdaptiveCardView, WorkflowDialogs, ChannelDialogs
  styles/        base.css, auth.css, app.css, cards.css
  lib/           api client, auth context, theme/toast context, event bus, utilities
worker/
  index.js       Worker fetch handler: API routes, security headers, static assets
  api.js         Same API and webhook routes as server/index.js, backed by D1
  db.js          D1 schema, indexes, query helpers
  cards.js       Webhook format detection, Splunk metadata, card conversion and sanitising
  ingest.js      runWebhook, deliverAlert, test payloads, run records, webhook and auth rate limits
  access.js      Membership and ownership checks, webhook URL builder, audit log
  session.js     Session cookie and lookup
  security.js    PBKDF2 password hashing, tokens, timing-safe compare, input cleaning
  realtime.js    Realtime room broadcasts per user and channel
freebuff-realtime/
  browser.js     Browser client for Sites realtime rooms (tickets, reconnect)
  server.js      Server helpers: create ticket, publish to a room
  worker.js      Local test helper Worker (not deployed as the site Worker)
  wrangler.jsonc Local test config
  README.md      Platform notes for realtime rooms
worker-dist/     Bundled Worker output (git-ignored)
site.json        Freebuff Sites site and environment IDs
sites.manifest.json  Deploy manifest for Freebuff Sites
tests/
  live-test.mjs  API and webhook test suite
public/          favicon.svg
render.yaml      Render Blueprint
```

## License

Private project. All rights reserved.
