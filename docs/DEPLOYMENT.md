# Deployment

FlowTeams runs as a single service: one Cloudflare Worker serves the API and the built React app from the same origin. The current live host is **Freebuff Sites**. A Node + Render option is kept in the repository for portability.

## Current hosting on Freebuff Sites

| Item | Value |
| --- | --- |
| Host | Freebuff Sites (Cloudflare Worker + static assets + D1 + managed realtime rooms) |
| Site name | `workflows` |
| Site ID | `e94c2868-0cd6-46cd-911d-cf49c42b9683` (in `site.json`) |
| Production environment ID | `2bf176b3-81c5-4fe5-8034-db3659a75c89` |
| Preview environment ID | `0141c6ed-ce1e-4cf7-950e-c51bf189cfd7` |
| Deploy manifest | `sites.manifest.json` |
| Live URL (current release) | https://workflows.freebuff.site/ |
| Legacy host (older build, see Known issue) | https://workflow.freebuff.site/ |
| Preview URL | https://workflows-sl8yp6-preview.freebuff.site/ |
| Worker entry | `worker-dist/worker.js` (bundled from `worker/index.js`) |
| Static files | `dist/` (Vite build) |
| Database | D1 binding `DB`, schema created on the first API request |
| Live updates | Freebuff Sites realtime rooms, binding `REALTIME`, enabled by `"realtime": true` in the manifest |
| Last production deployment | `2026-12-23T20:46:14Z` — release `v1.0.0`, commit `2aaa2c6`, bundle `assets/index-NBSeQpes.js` / `assets/index-D5pgodxU.css`, Worker `worker-dist/worker.js` (326.9 kb), `/api/health` `{"status":"ok","db":"ok"}` |

The manifest (`sites.manifest.json`) sets `"spa": true`, `"realtime": true`, `assetsDirectory: "dist"` and one ES module `worker.js` pointing to `worker-dist/worker.js`.

### Hosting decisions and their limits

FlowTeams was moved to Freebuff Sites because it gives all of these at the same time:

- No sleeping back end. Requests are served by the Worker at any time.
- No expiring database. Data lives in D1, separate from the running code.
- Live updates without running a WebSocket server. Freebuff Sites provides managed realtime rooms.
- One origin for app, API and webhooks, so webhook URLs and cookies work without extra CORS setup.
- Low cost at this scale (see [Cost](#cost)).

Limits to know:

| Area | Limit or behaviour |
| --- | --- |
| Requests | Freebuff Sites quota: 200,000 requests per month and 20,000 requests per day (plus D1 and realtime allowances). |
| D1 storage | Included in the platform allowance. When an alert is delivered, alerts and runs older than `ALERT_RETENTION_DAYS` (default 30) are deleted automatically. |
| Realtime rooms | 32 connections per room, 128 connections per environment across 32 rooms. Rooms and limits are shared across all users. |
| Realtime messages | At most 16 KiB per message. FlowTeams compacts larger alert events by removing the card (and then the payload) and sets `cardOmitted: true`; the browser fetches the full alert through `GET /api/alerts/:id`. |
| Realtime tickets | Single-use tickets that expire in 30 seconds. Sockets reconnect about every 5 minutes and recheck access. |
| Realtime publish rights | Tickets are issued with `publish: false, presence: false`; only the Worker publishes events. |
| Static cache | `/assets/*` is cached as immutable for one year; logo, icons, manifest and OG image are cached for one week with stale-while-revalidate; HTML is `no-cache`. |
| Node-only options | `API_RATE_LIMIT` (general API limit) and `TRUST_PROXY` are not applied on the Worker. `WEBHOOK_RATE_LIMIT`, `ALERT_RETENTION_DAYS`, `APP_SECRET` and `APP_ORIGIN` are read from the Worker environment. |
| Preview isolation | Preview and production deployments are isolated. Data posted to preview is not in production. |

### Environment and bindings on Freebuff Sites

Bindings come from the platform and the manifest:

- `DB`: D1 database
- `REALTIME`: Freebuff Sites realtime helper
- `ASSETS`: static assets from `dist/`

The Worker counts each workflow's webhook rate in the D1 table `webhook_rate` (one upsert per valid webhook request) and failed sign-ins in the D1 table `auth_rate` (one upsert per failed sign-in, cleared on a successful sign-in) so both limits are shared across isolates; the Node server keeps the same counters in memory.

Optional Worker environment variables: `WEBHOOK_RATE_LIMIT` (default 120), `ALERT_RETENTION_DAYS` (default 30), `APP_SECRET` (keys AES-256-GCM encryption of stored webhook secrets; recommended), `APP_ORIGIN` (fixed origin for realtime tickets), `APP_VERSION` (shown in `/api/health`). No secret keys are stored in the repository or in the manifest. Deploy credentials are held outside the repository (project secrets in the hosting tool).

Node server variables: `APP_SECRET`, `ALERT_RETENTION_DAYS`, `WEBHOOK_RATE_LIMIT`, `API_RATE_LIMIT` and `TRUST_PROXY`. `TRUST_PROXY` is the number of trusted reverse-proxy hops (default `1`); set `TRUST_PROXY=0` when the Node server is exposed directly to clients so nobody can spoof `X-Forwarded-For` for rate limits or lockouts. See `.env.example`.

### Two live hosts

On 20 December 2026:

- `https://workflow.freebuff.site/` returned HTTP 200 and served FlowTeams with bundle `assets/index-BiifC7sL.js` and the health body `{"status":"ok","database":"ok","time":"..."}`.
- `https://workflows.freebuff.site/` returned HTTP 200 and served the current compact-alert build `assets/index-CCfRqvMr.js` with health `{"status":"ok","db":"ok","time":"...","uptime":...,"version":"1.0.0","realtime":"freebuff-sites"}`.
- `https://workflows-sl8yp6.freebuff.site/` redirected to `https://workflows.freebuff.site/`.

Both hosts answer, but they are separate deployments on different builds. Until they are aligned, redeploying the Freebuff Sites production environment updates `workflows.freebuff.site`, not `workflow.freebuff.site`.

**Security note (20 December 2026):** after the hardening deploy, `workflows.freebuff.site` sends CSP (`img-src 'self'`, `frame-ancestors 'none'`, no inline script), HSTS, CORP/COOP, Referrer-Policy, Permissions-Policy and `X-Frame-Options: DENY`, and runs the hardened API. The legacy `workflow.freebuff.site` still serves an older bundle without those headers. Redirect or retire that host; see finding F1 in [docs/SECURITY_REVIEW.md](SECURITY_REVIEW.md).

## Release v1.0.0 (23 December 2026)

- **Git:** working branch `freebuff/fa7aa35e94c45384fd3f277c`, PR #2 into `main`, annotated tag `v1.0.0` on release commit `2aaa2c6` (documentation commit follows on the branch).
- **Build:** `npm run build:sites` → `dist/assets/index-NBSeQpes.js`, `dist/assets/index-D5pgodxU.css`, `worker-dist/worker.js` 326.9 kb.
- **Preview deploy:** succeeded `2026-12-23T20:45:45Z` (`release-v100-preview-20261223-a1`); health ok, bundle confirmed, CSP `img-src 'self' https:`.
- **Production deploy:** succeeded `2026-12-23T20:46:14Z` (`release-v100-prod-20261223-a1`); health ok, bundle confirmed, CSP `img-src 'self' https:`.
- **Migrations:** no new destructive or table-rewriting migrations in this release. Both Node and Worker schemas use idempotent `CREATE TABLE IF NOT EXISTS` and guarded additive column checks; existing webhook IDs/secrets and data remain valid. Verify with `PRAGMA table_info` on Node or schema marker on Worker.
- **Secrets in production (names only, verified through Sites inspect):** `FEEDBACK_WEBHOOK_URL` and `ADMIN_PROMOTE_TOKEN`; bindings `DB` and `REALTIME`; `ADMIN_PROMOTE_TOKEN` is an admin bootstrap token. No Slack, Splunk On-Call, ntfy, `RESEND_API_KEY`, `HEALTH_REPORT_TOKEN`, `ALERT_WEBHOOK_URLS` or `APP_SECRET` variables are set in production at this release. Splunk On-Call and Slack/ntfy-style destinations work through FlowTeams webhook URLs created in the app; monitoring destinations are optional env variables documented in [MONITORING.md](MONITORING.md).
- **Backup before deploy:** a direct production D1 export (users, teams, channels, workflows, alerts, feedback) could **not** be completed in this workspace because there is no Cloudflare/D1 API token, Wrangler login or production admin session. The previous deployment (`assets/index-Dw3lzcTf.js`, deployed `2026-12-23T19:38:46Z`) is retained by the platform for code rollback. For a data backup, use the Sites/Cloudflare D1 dashboard export or an admin session export before the next schema change.

### Rollback for v1.0.0

1. In the Sites panel, republish the previous successful production deployment from `2026-12-23T19:38:46Z` (bundle `index-Dw3lzcTf.js`) or revert commit `2aaa2c6` and any docs commit, rebuild with `npm run build:sites`, and deploy again to production.
2. No data restore is normally needed: this release only adds staged query handling, `checkFeedback`, CSP `img-src https:`, and frontend rendering changes; stored alert payloads/cards and webhook secrets are unchanged. Existing alert rows created by the new card format remain valid fallbacks if the old UI is restored.
3. If a D1 data issue is found, restore from the platform's D1 backup/export taken before any manual data change. Re-run `GET /api/health`, the production `tests/live-test.mjs` suite, and the Splunk card check after rollback.

## How to redeploy

Redeploying the current host (Freebuff Sites):

```bash
npm ci
npm run build:sites
```

`build:sites` does two things:

1. `vite build` builds the React app into `dist/` (with `react` and `adaptivecards` vendor chunks).
2. `esbuild worker/index.js --bundle --format=esm --platform=neutral --target=es2022 --outfile=worker-dist/worker.js` bundles the Worker.

Then publish with the Freebuff Sites deploy tool (or your hosting panel) using `sites.manifest.json` in the repository root. Publish to the preview environment first when you want to check a change, then publish to production. The platform injects the `DB`, `REALTIME` and `ASSETS` bindings and keeps D1 data between deploys.

After a deploy, check:

1. `GET https://<host>/api/health` returns `200` with `"status":"ok"` and `"db":"ok"`.
2. The served HTML references the new bundle file name in `dist/index.html`.
3. Run the live API suite: `node tests/live-test.mjs https://<host>` (80 checks) and `node tests/phase34-live.mjs https://<host>` (27 checks).
4. Open the channel feed and send a webhook alert. Confirm it appears without a reload.

Never deploy by uploading `.env`, `data/`, `*.db`, logs or `node_modules/`. The deploy manifest lists only `worker-dist/worker.js` and `dist/`.

### Rollback

The platform keeps earlier deployments of the environment. Republish the previous successful deployment, or revert the code change, rebuild with `npm run build:sites` and publish again. Database schema changes are additive (`CREATE TABLE IF NOT EXISTS`) and guarded, so an older Worker can run against the same D1 database unless data shape changed. Before any future destructive migration, export D1/users/teams/channels/workflows/alerts/feedback to a private location outside the repository.

### Node server (local and Render)

```bash
npm ci
npm run build
npm start        # serves dist/ and the API on PORT (default 3000)
```

The Node server uses SQLite at `DATA_DIR/flowteams.db` (default `./data`). It creates the schema on startup.

Render option, from `render.yaml`:

- Web Service `flowteams`, Node runtime, **Starter** plan (always on, no sleep)
- Build command: `npm ci && npm run build`
- Start command: `npm start`
- Health check: `/api/health`
- Persistent disk `flowteams-data`, 1 GB, mounted at `/var/data`
- Variables: `NODE_VERSION=22`, `NODE_ENV=production`, `DATA_DIR=/var/data`, `WEBHOOK_RATE_LIMIT=120`, `API_RATE_LIMIT=1500`
- Optional: `PUBLIC_URL` for a custom domain; otherwise `RENDER_EXTERNAL_URL` or the request host is used

Deploy with Render Blueprint (connect the private GitHub repository and apply `render.yaml`), or create the web service manually with the same values.

## Cost

| Host | Monthly cost | Notes |
| --- | --- | --- |
| Freebuff Sites (current) | **$0** inside the Freebuff Sites quota | 200,000 requests/month, 20,000 requests/day, D1 and realtime allowances included. No sleep. |
| Render Starter + disk (alternative) | about **$7.25/month** plus tax | $7/month web service + $0.25/month for a 1 GB persistent disk. Always on. |

No paid add-ons, domains or third-party services are used by the current deployment.

## Secrets in deployment

- Keep deploy keys and any API tokens in the hosting tool's secret settings, never in the repository, the manifest or chat.
- Webhook URLs are generated at runtime and stored only in the database. This documentation uses `<WEBHOOK_URL>`.
- `.gitignore` excludes `.env`, `.env.*` (except `.env.example`), `data/`, `*.db*`, `.tmp/`, `dist/`, `worker-dist/`, logs and test output. Run `git status` before a commit to confirm.

## v1.1.0 deployment notes

- Worker-only features: the new admin delete, OAuth, passkey, 2FA, sessions, privacy, export and self-delete endpoints are in worker/ (the live Cloudflare Worker). The Node/Express server in server/ does not yet implement them.
- OAuth secrets, set only in Sites > Secrets (never in code or git): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET. Redirect URIs: https://workflows.freebuff.site/api/auth/oauth/google/callback, https://workflows.freebuff.site/api/auth/oauth/github/callback, and the preview equivalents on https://workflows-sl8yp6-preview.freebuff.site. Google: APIs and Services > Credentials > Create OAuth client ID > Web application (https://console.cloud.google.com/apis/credentials). GitHub: Settings > Developer settings > OAuth Apps > New OAuth App (https://github.com/settings/developers). A provider without both values is hidden on the sign-in page. Google also needs `GOOGLE_OAUTH_ENABLED=true` (set it only when the Google client ID and secret are real and the redirect URI is saved). Apple sign-in is skipped (paid Apple Developer account).
- Passkeys use WebAuthn with the RP ID from the request host; no extra secret is needed. HTTPS is required (preview and production are HTTPS).
- APP_SECRET encrypts OAuth tokens, TOTP secrets and webhook signing secrets. Set it in Sites > Secrets if it is not already present.
- CSP keeps require-trusted-types-for 'script' with trusted-types 'allow-duplicates' * because the bundled AdaptiveCards library creates named policies. Scripts are nonced per HTML response.
- Existing databases migrate automatically (schema version 2026-12-24-security-v3): new columns on users, sessions and workflows, and new tables for OAuth states and identities, passkeys, WebAuthn challenges, known devices and notices.
- Admin accounts must set up TOTP before any /api/admin/* call (except /api/admin/2fa/*) works.

