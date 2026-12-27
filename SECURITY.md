# Security Policy

FlowTeams is a private project. This file explains how to report a vulnerability, what is in scope, and which protections are in place.

## Reporting a vulnerability

- Do not open a public issue for a security problem.
- Send a private report to the repository owner (GitHub private vulnerability reporting on `HMD-Danish/Workflow`, or a direct message to the maintainer).
- Include: affected URL or route, steps to reproduce, impact, and any proof-of-concept you can share safely.
- Never include real webhook URLs, session cookies, passwords or other live secrets in a report, issue, commit or chat. Use redacted placeholders such as `<WEBHOOK_URL>`.
- Please test only against your own account and data on `https://workflows.freebuff.site/` or the preview host. Do not run denial-of-service floods, spam, or tests against any other system.
- Target response: acknowledgement within 3 working days. Fixes are prioritised by severity (Critical, High, Medium, Low).

## Scope

In scope:

- The Cloudflare Worker API and static app at `https://workflows.freebuff.site/` and the preview host `https://workflows-sl8yp6-preview.freebuff.site/`.
- The Node + Express server in `server/` and the SPA in `src/` (source in this repository).

Out of scope:

- The legacy deployment at `https://workflow.freebuff.site/`. It is a separate, older deployment outside the current Freebuff Sites project. See the known issue in [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md).
- Any system you do not own or have permission to test.
- Reports from automated scanners without a working proof of concept.

## Security measures (summary)

| Area | Measure |
| --- | --- |
| Passwords | Node: scrypt (`N=32768, r=8, p=1`, 16-byte salt). Worker: PBKDF2-SHA256 (100,000 iterations, 16-byte salt). Minimum 8 characters, letters and numbers, weak and common passwords rejected, no e-mail or name inside the password. |
| Sessions | 256-bit random tokens, SHA-256 hash stored server-side, `HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS, 30-day expiry, token rotated at sign-in, sign-out deletes the row. |
| CSRF | Non-GET `/api` requests need `X-Requested-With: FlowTeams` or a same-host `Origin`. Webhook URLs bypass this by design. |
| Login and sign-up | Per-IP auth rate limit, generic errors, duplicate sign-up returns a generic 409, failed sign-in lockout with backoff (5 failures per IP + e-mail hash). |
| Webhooks | 36-byte URL secret stored as SHA-256 hash, constant-time compare, same 401 for wrong workflow ID and wrong signature, optional `X-FlowTeams-Token` secret header, 256 KB limit, JSON only (`Content-Type: application/json`, 415 otherwise), depth / node / field-count limits, 10 s body read timeout, per-workflow and per-IP rate limits with abuse lockout, unknown fields stripped, images dropped, no eval. |
| XSS | React escapes all text; Adaptive Cards and Markdown are sanitised (HTML off, only `http`/`https` links, images and media removed, event handlers and `url()` styles stripped). Strict CSP without inline script. |
| Access control | Every route requires a session (except health, sign-in, sign-up and webhooks), object-level checks on teams, channels, workflows, alerts, runs and audits; roles checked on the back end. |
| Headers | CSP (`default-src 'self'`, `frame-ancestors 'none'`, `img-src 'self'`), HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`; no CORS wildcard. |
| WebSocket | Node `/ws` checks Origin host and requires a session cookie; broadcasts check channel/team access. Worker live updates use single-use Freebuff Sites realtime tickets tied to the user's own room. |
| Secrets | No secrets in code, bundle or git history. Webhook secrets hashed for login and encrypted at rest (AES-256-GCM) for display to Owners. |
| Admin area | `users.role` stored in the database and checked on every `/api/admin/*` route; session carries the role it was created with (role change requires sign-in again); sign-up and `/api/me` ignore role fields; password re-authentication for role changes, disable/enable, sign-out, URL regeneration and 2FA changes; last enabled admin cannot be demoted or disabled; admin routes rate limited (429); non-admins get a generic 403 with no detail; workflow list exposes only the last 4 characters of the URL secret; admin feedback views/exports are logged. Optional TOTP 2FA for admins (HMAC-SHA1, 30 s, 6 digits, ±1 step). |
| Audit and retention | Audit rows for sign-in, sign-up, sign-out, URL changes, workflow/channel/team changes and deletes. Alerts and runs older than `ALERT_RETENTION_DAYS` (default 30) are deleted when a new alert is delivered. |
| Dependencies | Exact versions in `package.json`, lockfile committed, `npm audit` clean, Dependabot config in `.github/dependabot.yml`. |

## Known limitations and accepted risks

- **Optional secret header has no UI.** Owners can call `POST /api/workflows/:id/header` (token shown once); there is no button in the app yet.
- **Encryption key fallback.** If `APP_SECRET` is not set, the Web Crypto key for encrypting stored webhook secrets is generated per install and stored in the `app_config` table, so it sits beside the ciphertext. Set `APP_SECRET` in the Worker environment for stronger at-rest protection. The login secret is always stored only as a SHA-256 hash.
- **Webhook replay.** A captured webhook request can be replayed while the URL is valid. There is no timestamp or nonce check. Rate limits, the optional secret header and instant URL regeneration reduce the window. Do not log webhook URLs.
- **No two-factor authentication or e-mail verification** in this version.
- **Worker password KDF.** PBKDF2-SHA256 is capped at 100,000 iterations by WebCrypto on Workers. The Node server uses scrypt with `N=32768`.
- **No general API rate limit on the Worker** (auth and webhook limits only). The Node server has `API_RATE_LIMIT`.
- **CSP `style-src 'unsafe-inline'`** is required by Adaptive Cards and inline React styles. Inline scripts are not allowed.
- **GitHub repository settings** (secret scanning, push protection, Dependabot alerts, branch protection) must be enabled by a repository administrator in GitHub settings. They cannot be set from this repository.
- **Backups.** D1 backups are not exposed by the hosting tool. Use the D1 export/backup features of the Cloudflare dashboard if needed.
- **Legacy host.** `https://workflow.freebuff.site/` is an older, separate deployment and does not have the current hardening. Use `https://workflows.freebuff.site/` and retire or repoint the legacy host.

## v1.0.0 release security addendum (23 December 2026)

- CSP image policy changed from `img-src 'self'` to `img-src 'self' https:` so HTTPS-only remote images in Adaptive Cards can load. HTTP, `data:` and `javascript:` image URLs are removed from cards. This widens the image source surface to third-party HTTPS hosts; no script source was widened (`script-src 'self'` remains).
- Adaptive Card rendering preserves payload text and empty values but escapes all text, never injects raw HTML, strips event-handler keys, allows only HTTP(S) links via `Action.OpenUrl`, and caps card size in the browser with a safe fallback for malformed cards.
- Staged (`?stage=`) webhook/test/run/feedback endpoints use the same session, CSRF and authorisation checks as the full routes; the feedback check stage is validation-only and writes nothing.
- No new secrets or tokens were added. Production has `FEEDBACK_WEBHOOK_URL` and `ADMIN_PROMOTE_TOKEN`; optional monitoring/email/Slack/ntfy variables are documented by name only in `.env.example`.
- No production D1 backup was possible in this release workspace (no Cloudflare/D1 credentials or admin session). Take a Cloudflare D1 export before the next schema change. Existing webhook URLs and stored data remain valid.
- Fresh live screenshots use demo data; e-mails, webhook URLs and signatures are redacted. The demo team was deleted.

See [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md) for the full review, findings table, retest results and threat model.

## v1.2.0 security controls (release)

- **Re-authentication:** publishing, unpublishing and deleting releases, and deleting subscribers require the admin password plus the current TOTP code. Maintenance mode (on, off, schedule and webhook mode) needs only a signed-in admin session and a confirmation: turning it on shows a simple confirmation sheet and turning it off is one click. Admin routes still require an admin session and 2FA.
- **Publishing rule:** only an admin can publish. Draft and approved releases never appear in the public list. Published releases cannot be edited, only corrected through a new draft or hidden with unpublish. Every create, edit, approve, publish, unpublish and delete is written to the audit log.
- **Subscriber data:** the database stores only the email, status, created time, confirmed time, release opt-in flag, and SHA-256 hashes of the confirm and unsubscribe tokens. Unsubscribe tokens are derived from the subscriber id and the server key; the raw token is never stored. Unconfirmed addresses are deleted after 3 days.
- **Subscribe abuse protection:** per-IP (10/hour) and per-email (3/hour) rate limits, a honeypot field, identical responses for known and unknown emails, email validation, a configurable maximum subscriber count and a daily email cap. Unsubscribe links are one-click and included in every email with `List-Unsubscribe` and `List-Unsubscribe-Post` headers.
- **Maintenance screen:** a static cached asset, not built from database content. The state is read fresh from one small database row on each request, so a change applies at once in every Worker isolate; `MAINTENANCE_KILL_SWITCH=1` turns maintenance off without a database read. Admin bypass is the `/admin` path or an admin session.
- **Release content:** descriptions accept safe Markdown only. Raw angle brackets are removed on save and the renderer escapes all text, allows only `http(s)` links and never executes HTML or script.
- **CSRF:** the one-click unsubscribe endpoint is exempt from the `X-Requested-With` header check because it is a tokenised email link; subscribe uses the same-origin/header guard.

## v1.1.0 security controls

- Passwords: minimum 12 characters, no composition rules, common-password list and Have I Been Pwned k-anonymity breach check. Strength meter in the UI.
- Two-factor authentication: TOTP with 10 one-time recovery codes (shown once, stored as SHA-256 hashes). Required for admin accounts.
- Re-authentication (password or 2FA/recovery code) before deleting data, changing roles, email or password, adding or removing sign-in methods, regenerating webhook URLs and rotating signing secrets.
- Sessions: 12-hour idle timeout, 30-day absolute expiry, rotation on privilege change, HttpOnly/Secure/SameSite=Lax cookies, CSRF header guard, revocation on password change/reset, device list with Sign out and Sign out everywhere.
- OAuth: authorisation code flow with PKCE, state and nonce, exact redirect URIs, server-side ID token or verified-email checks, encrypted tokens, no admin creation. Passkeys: WebAuthn with origin, RP ID, challenge and signature-counter checks. Removing the last sign-in method is refused.
- Webhooks: optional per-workflow HMAC-SHA256 signature header (x-flowteams-signature: sha256=<hex>) and IP allow-list. Signing secrets are shown once and stored encrypted.
- Headers: nonced Content-Security-Policy, require-trusted-types-for script, HSTS with preload, frame-ancestors none, Referrer-Policy no-referrer, Permissions-Policy, COOP, CORP, nosniff.
- Account enumeration: sign-in and sign-up return the same messages for unknown accounts. Lockout after 5 failed attempts per IP and email (429).
- Privacy: Privacy and data page, JSON export, self-service account deletion with password confirmation. Deleted users feedback is anonymised.
