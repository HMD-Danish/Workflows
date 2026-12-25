# Security Review — FlowTeams

Date: 20 December 2026
Scope: FlowTeams sources in this repository (Node + Express server, Cloudflare Worker, React SPA) and the Freebuff Sites deployments `https://workflows.freebuff.site/` (production) and `https://workflows-sl8yp6-preview.freebuff.site/` (preview). Reference frameworks: OWASP Top 10 (2021) and OWASP ASVS Level 2. Legacy host `https://workflow.freebuff.site/` was observed but not modified.

No secrets are listed in this document. Webhook URLs, cookies and keys are shown as placeholders.

## 1. Review setup and independence

- **Phase 1 (builder):** hardening changes were made in the Node server, the Worker, the SPA, the tests and dependencies. Details are in section 3.
- **Phase 2 (reviewer):** an independent reviewer agent was asked to review source, configuration and the live site with fresh context. That agent had only public web-page retrieval and could not read the repository or send crafted HTTP requests. It returned only informational "could not verify" items from the public landing pages. Its limits are recorded in section 6.
- **Source-level fresh-eyes pass:** because the reviewer agent could not reach the source, the builder then ran a second, adversarial source pass (routes, authz, session, CSRF, IP handling, lockout, sanitizers, CSRF/Origin, headers, secrets, deps) plus live probes against production and preview with the 78-check suite. This pass is **not fully independent** — a source-level review by a person or agent with repository access is still recommended.

## 2. Findings table

Severity: Critical / High / Medium / Low / Info. Status: Fixed + retested / Fixed (code, no dynamic test) / Open (accepted, documented) / Open (manual action outside repo).

| ID | Severity | Finding | Evidence | Impact | Fix | Status |
| --- | --- | --- | --- | --- | --- | --- |
| F1 | **High** | Legacy host `https://workflow.freebuff.site/` still serves a pre-hardening build (`assets/index-BiifC7sL.js`) with no CSP/HSTS and none of the credits/feedback/admin features. | 21 December 2026: `curl -sI` shows HTTP 200, no CSP/HSTS; HTML references `index-BiifC7sL.js`; `POST /api/feedback` returns 401. Current build on `workflows.freebuff.site` is `index-BqtkU-Rg.js`. | Users on the old host get the old bundle, old headers, old API behavior and missing features. | Repoint/redirect `workflow.freebuff.site` to `https://workflows.freebuff.site/` at the DNS/hosting provider, or unpublish the old deployment; then re-check headers, bundle and `/api/feedback`. | **Open — needs owner action** (host is outside the Freebuff Sites project `e94c2868-0cd6-46cd-911d-cf49c42b9683`; see [AUDIT.md](AUDIT.md)) |
| F2 | **High** | Node lockout and per-IP limits read the left-most `X-Forwarded-For` value, which a client can set. | `server/security.js` `requestIp` used `x-forwarded-for` first entry while `app.set('trust proxy', 1)`. | Spoofed header bypasses login lockout, auth rate limit, webhook per-IP limit and abuse lock, and pollutes audit IPs. | `requestIp` now uses Express `req.ip`; `app.set('trust proxy', TRUST_PROXY)` with `TRUST_PROXY` env (default 1 proxy hop, `0` for direct exposure). | **Fixed + retested** (local suite 78/78 including lockout 429; spoofed-header request still counted under socket IP) |
| F3 | Medium | Webhook secret stored in plaintext and compared from plaintext column. | `workflows.secret` stored the URL token; verification used `safeEqual` on that column. | A database read or backup leak gives working webhook URLs. | Add `workflows.secret_hash` (SHA-256), verify by hash in constant time; keep an AES-256-GCM encrypted copy (`v1.` prefix) only for Owner display; key from `APP_SECRET` else per-install key in `app_config`; migrate old rows on startup. | **Fixed + retested** (DB check: `v1.` prefix and 64-hex hash; old DB migrates and starts; webhook tests pass on Node, preview and production) |
| F4 | Medium | Sign-up duplicate e-mail gave a distinct "already exists" error. | 409 message differed from other failures. | Account enumeration. | Generic 409: "We could not create an account with those details. Try signing in instead." | **Fixed + retested** (suite asserts generic text, not "already exists") |
| F5 | Medium | Weak/common passwords accepted (only length ≥ 8 checked). | `password123` was accepted before. | Credential stuffing / guessing. | `isWeakPassword` (letters + numbers, common word list, repeats/sequences, e-mail local part and name) on sign-up and password change. | **Fixed + retested** (`password123` → 400; suite) |
| F6 | Medium | Remote and `data:` images rendered in Adaptive Cards and CSP allowed `img-src https: http: data:`. | Old card renderer kept `Image` nodes; CSP on live site had `img-src 'self' data: https: http:`. | Tracking pixels, IP leakage, data: image abuse. | Server drops `Image`, `backgroundImage`, `iconurl`; client removes `img/picture/source/video/audio/link`, `srcset`, `ping`, `url()` styles; CSP `img-src 'self'`. | **Fixed + retested** (card tests pass; live CSP shows `img-src 'self'`) |
| F7 | Medium | Webhook accepted any content type (parsed body as JSON regardless). | Handler read body before checking header. | Bypassed proxy/body assumptions; unexpected parsers. | Require `Content-Type: application/json` (parameters allowed), else 415. | **Fixed + retested** (`text/plain` → 415 on Node, preview, production) |
| F8 | Medium | No JSON depth / field-count limits on webhook payloads. | Deeply nested or very wide JSON was passed to the card normaliser. | CPU/memory abuse. | Iterative validator: depth ≤ 20, nodes ≤ 1000, keys/array items ≤ 200, key length limits; 400 on violation. | **Fixed + retested** (depth 25 → 400; 220 fields → 400) |
| F9 | Medium | No per-IP webhook rate limit or abuse lockout. | Only per-workflow limit existed. | One IP could hammer many workflows and guess secrets. | 600 requests/min per IP plus 30 auth/oversize/parse failures per 15 min → 15 min IP lock (429). | **Fixed (code + suite); not stress-tested live** to avoid locking the test IP |
| F10 | Medium | No login lockout/backoff; only a coarse auth rate limit. | `authLimiter` 80/15 min per IP. | Password guessing from rotating IPs or slow attempts. | 5 failures per IP + e-mail hash → 60 s backoff, doubling to 15 min, fixed window resets after 15 min; Worker stores counts in `auth_rate`. | **Fixed + retested** (6th attempt → 429 on Node, preview, production) |
| F11 | Medium | Session token not rotated at sign-in when a cookie already exists. | `createSession` only inserted a new row. | Session fixation. | Delete the prior cookie's session row before inserting the new one (Node + Worker). | **Fixed (code); not covered by an automated fixation test** |
| F12 | Medium | Node WebSocket `/ws` did not check `Origin`. | Upgrade accepted any origin with a valid cookie. | Cross-site WebSocket hijacking for live events. | Origin host must equal Host; otherwise 403. | **Fixed (code); not browser-tested against Node server** |
| F13 | Medium | No audit events for sign-in/sign-up/sign-out. | Audit table only had resource actions. | Harder to trace account access. | Added `auth.signup`, `auth.signin`, `auth.signout` (team-less rows) with IP. | **Fixed + retested** (rows observed in local DB; audit suite passes) |
| F14 | Medium | Webhook replay possible: a captured request can be sent again while the URL is valid. | No timestamp/nonce in URL-only webhook scheme. | Duplicate alerts, repeated side effects. | Accepted for now (no feature/API change). Mitigated by rate limits, optional `X-FlowTeams-Token`, instant regeneration, optional URL omission from logs. Suggested future fix: HMAC signature with timestamp + replay cache. | **Open — accepted, documented** |
| F15 | Low | Encryption key falls back to `app_config` in the same database when `APP_SECRET` is unset. | `server/db.js`, `worker/db.js` key lookup order. | A database leak alone could decrypt stored webhook secrets. | Set `APP_SECRET` in the Worker environment; hash column still protects verification. | **Open — accepted, documented** (mitigation: set `APP_SECRET`) |
| F16 | Low | Missing/weak headers: no HSTS, CORP/COOP on Worker; no Permissions-Policy or HSTS on Node; CSP broad. | Live headers before hardening; helmet defaults. | Clickjacking/transport downgrade/mixed-content exposure. | Worker and Node send CSP, HSTS (1 year, includeSubDomains), CORP/COOP same-origin, Referrer-Policy no-referrer, Permissions-Policy, X-Frame-Options DENY, nosniff; no CORS headers. | **Fixed + retested** (live header checks on preview and production; suite) |
| F17 | Low | Old alerts/runs kept forever. | No pruning in delivery path. | Data growth and stale sensitive payloads. | On alert delivery, delete alerts and runs older than `ALERT_RETENTION_DAYS` (default 30) in both backends. | **Fixed (code); not time-travel tested** |
| F18 | Low | Password change accepted weak passwords. | Only length checked. | Users could weaken accounts. | Same `isWeakPassword` rule on password change. | **Fixed + retested** (suite covers weak signup; change uses same helper) |
| F19 | Low | CSP allows `style-src 'unsafe-inline'`. | Needed by Adaptive Cards and React inline styles. | Style injection is possible in theory; script execution is not, and no `dangerouslySetInnerHTML` exists in `src/`. | Accepted; keep inline scripts blocked. | **Open — accepted** |
| F20 | Low | No 2FA or e-mail verification. | Originally neither was implemented. | Account takeover harder to prevent after password leak. | Admin TOTP 2FA added 21 December 2026 (setup, enable, login challenge, disable; verified on production). E-mail verification and 2FA for non-admin members remain future work. | **Partly fixed** — admin TOTP 2FA implemented and tested; e-mail verification open |
| F21 | Low | Worker password hashing is PBKDF2-SHA256 100,000 iterations (WebCrypto cap) vs 600k+ target. | `worker/security.js`; Node uses scrypt `N=32768`. | Faster offline cracking if D1 hashes leak. | Limit of the Workers runtime; consider Argon2id in WASM or Node backend for logins. | **Open — accepted** |
| F22 | Low | GitHub secret scanning, push protection, Dependabot alerts and branch protection not enabled (no repo-admin access from here). | GitHub settings not changed. | Leaked secrets/vuln alerts may go unnoticed; force-push risk. | Added `.github/dependabot.yml`. Owner steps: GitHub → Settings → Code security: enable secret scanning + push protection, Dependabot alerts/security updates; Branches: protect `main` (require PR/review, block force pushes). | **Open — manual action** |
| F23 | Low | Worker has no general API rate limiter (auth and webhook limits only). | `worker/api.js`; Node has `API_RATE_LIMIT` 1500/15 min. | Authenticated abuse of non-auth routes is only bounded by D1/platform quotas. | Accepted; add D1 limiter if abuse appears. | **Open — accepted** |
| F24 | Info | Webhook URL secret travels in the path. | `/api/hooks/:id/:secret`. | URLs can appear in proxy logs or history. | Optional `X-FlowTeams-Token` header (API `POST /api/workflows/:id/header`), instant regenerate, do not log URLs. | **Mitigated / partially accepted** |
| F25 | Info | Dependency risk. | `package.json` had caret ranges; `npm audit` was clean. | Drift or vulnerable updates. | Versions pinned exactly; lockfile refreshed; `npm audit` reports 0 vulnerabilities; Dependabot config added. | **Fixed + verified** (`npm audit`: 0 vulnerabilities) |
| F26 | Info | No backup control exposed by the hosting tool. | Freebuff Sites/D1 bindings. | Data loss on operator error. | Use Cloudflare D1 export/backup or manual export if needed. | **Open — accepted** |

### Highest-severity findings remaining

- No open Critical findings.
- One open High: **F1**, the legacy host `workflow.freebuff.site` (outside the current deployment project). It needs a DNS/hosting action and cannot be fixed in this repository.
- No other High findings. All Medium findings in the current deployments are fixed except the accepted webhook replay risk (F14), which has no Critical/High rating.

## 3. Phase 1 hardening — what changed

| Requirement | Implementation |
| --- | --- |
| Webhook signature | 36 random bytes (URL-safe base64), SHA-256 hash in `workflows.secret_hash`, AES-256-GCM encrypted copy in `workflows.secret` (`v1.` prefix), constant-time hash compare; wrong ID and wrong signature share one 401 message. |
| Optional secret header | `POST /api/workflows/:id/header` (Owner) enables/disables `X-FlowTeams-Token`; 32-byte token shown once, stored as hash; both URL and header checked when enabled. |
| Payload limits | 256 KB, JSON object only, `Content-Type: application/json` required (415), depth 20, 1000 nodes, 200 keys/array items, 10 s read timeout (408). |
| Rate limits and lockout | Per-workflow limit (default 120/min, D1/memory), per-IP 600/min, IP lock after 30 bad/oversize/parse webhook attempts in 15 min, login lock after 5 failures with 60 s→15 min backoff. |
| Strip dangerous fields | Existing sanitiser extended to drop `Image`, `backgroundImage`, `iconurl`; no eval/exec; card payloads treated as data only. |
| Delivery log | Run history stores payload/status/error without storing the secret; request URLs are not logged. |
| Regenerate/revoke | Regenerate replaces hash + encrypted copy instantly; delete workflow removes access immediately. |
| XSS/content | markdown-it `html: false`, `validateLink` http/https only; DOM sanitiser removes scripts, frames, forms, media/images, `srcset`, `ping`, event handlers, `url()` styles; links forced `noopener noreferrer nofollow`; React escapes all other text; no `dangerouslySetInnerHTML`. |
| CSP and headers | Worker and Node as in F16; `script-src 'self'` with no `unsafe-inline` or `unsafe-eval`. |
| Password hashing and policy | Node scrypt `N=32768, r=8, p=1`; Worker PBKDF2-SHA256 100k; unique salts; min 8 chars; weak/common check; generic duplicate sign-up and login errors. |
| Sessions and CSRF | As in F10/F11 and table in [SECURITY.md](../SECURITY.md); session cookie flags verified by suite; CSRF header/Origin guard on both backends. |
| Access control | Server-side checks reviewed for teams, members, invites, channels, members, alerts, submits, workflows, runs, resubmits, audits; roles enforced by `isOwner`/`teamRole` checks; IDOR checks run with two test users in the suite. |
| WebSocket | Node `/ws`: Origin host check + cookie auth + per-channel/team filter on broadcast. Worker: single-use realtime tickets scoped to the user's own room (`roomForUser`), `publish:false`. |
| Data and secrets | Parameterised queries only; no secrets in tracked files or history; webhook secrets hashed/encrypted; retention job; audit log for auth, URL changes, workflow/team/channel changes and deletes; no stack traces in API errors. |
| SSRF | No outbound HTTP requests are made by workflow actions; nothing to block. Revisit if outbound actions are added (block loopback/private/link-local/metadata, re-check redirects, http/https only). |
| Supply chain | Exact versions, lockfile, `npm audit` 0, Dependabot config, `SECURITY.md`. |

## 4. Retest results

| Target | Command | Result |
| --- | --- | --- |
| Local Node server (fresh DB) | `node tests/live-test.mjs http://127.0.0.1:3100` | **78/78 passed, 0 failed** |
| Local Node server (existing DB migration) | start with old `DATA_DIR`, `GET /api/health` | `status: ok, db: ok`; legacy rows migrated (encrypted + hash) |
| Preview Worker | `node tests/live-test.mjs https://workflows-sl8yp6-preview.freebuff.site` | **78/78 passed, 0 failed**; headers: CSP `img-src 'self'`, HSTS, COOP/CORP, Permissions-Policy, Referrer-Policy, X-Frame-Options DENY |
| Production Worker | `node tests/live-test.mjs https://workflows.freebuff.site` | **78/78 passed, 0 failed**; current bundle `assets/index-BiNhx8vN.js` |
| Node source checks | `node --check` on all changed files, `npm run build`, `npm run build:sites` | passed |
| Dependencies | `npm audit` | `found 0 vulnerabilities` |
| Secret scan | tracked files + full git history | no real secrets; only throwaway test passwords in `tests/live-test.mjs` |

Suite checks now include: generic duplicate sign-up error, weak password rejection, login lockout 429, security headers on the app shell, same generic webhook error for wrong ID and wrong signature, non-JSON content type 415, deep JSON 400, wide JSON 400, optional header 401/202/202, plus the existing IDOR, CSRF, session, webhook, XSS-link, audit and pagination checks.

## 5. Threat model (short)

**Assets**

- User accounts, password hashes, sessions and audit history.
- Team, channel, workflow, alert and run data, including alert payloads (which can contain sensitive operational details).
- Webhook URLs/secrets (posting rights into a channel).
- Database contents and application secrets.

**Attackers**

- Unauthenticated internet users probing the app and webhook endpoint.
- A malicious or compromised webhook sender guessing URLs, replaying requests, sending oversized/deep/wide JSON, XSS or image-tracking payloads.
- An authenticated member of another team (or same team, lower role) trying IDOR, role escalation, or to read webhook URLs.
- A cross-site attacker using the victim's browser (CSRF, CSWSH, framed clickjacking, CORS probing).
- Someone with read access to the repository, logs, client bundle or a leaked database.
- A supply-chain attacker via a compromised dependency.

**Mitigations (mapped)**

- Random 36-byte webhook secret, hashed storage, constant-time compare, generic errors, per-workflow and per-IP limits, abuse lockout, 256 KB/JSON/depth/field limits, timeout, optional header secret, instant regeneration; rate limits and lockouts keyed on the real client IP (`cf-connecting-ip` on Workers, `req.ip` with `trust proxy` on Node).
- Adaptive Cards sanitised on server and client, Markdown links restricted to http/https, images/media removed, strict CSP with `img-src 'self'` and no inline script, React escaping, focus on no `dangerouslySetInnerHTML`.
- scrypt/PBKDF2 with unique salts, weak password rejection, generic sign-up/login errors, lockout with backoff, session rotation, hashed session tokens, `HttpOnly`/`SameSite=Lax`/`Secure` cookies, server-side sign-out, CSRF header/Origin guard, WebSocket Origin/auth checks.
- Object-level authorisation on every API route, back-end role checks, IDOR tests with two accounts.
- Hashed and encrypted webhook secrets, `APP_SECRET` support, no secrets in repo/history/bundle/logs, parameterised SQL, audit log, retention cleanup, safe 5xx errors.
- Exact dependency versions, lockfile, audit, Dependabot, `SECURITY.md`.

**Residual risks**

- Legacy host still on old build (F1, manual fix).
- Webhook replay (F14).
- Key fallback in DB if `APP_SECRET` is not set (F15).
- No 2FA/e-mail verification (F20), Worker PBKDF2 cap (F21), Worker lacks general API limit (F23).
- CSP `style-src 'unsafe-inline'` (F19).
- GitHub repository settings need manual enablement (F22).

## 6. What was not tested, and limits

- **No fully independent source-level reviewer.** The external reviewer agent could only read the public pages; it saw no headers or source. The source-level pass was done by the builder and is not a substitute for an independent human/agent review with repository access.
- **Live testing was black-box and non-destructive.** Only safe requests to our own preview/production hosts and local test server were run. No denial-of-service floods, no brute-force beyond the small lockout test, no automated scanner reports, no third-party systems.
- **Session fixation and WS origin checks** are verified by code inspection only, not by an automated browser test.
- **Retention job** is verified by code inspection, not by waiting 30 days or fabricating old rows on live data.
- **Legacy host `workflow.freebuff.site`** was only checked with `curl` (GET/HEAD); its deployment source and API were not touched.
- **Webhook secret guessing at scale / per-IP lockout at scale** was not exercised live because it would lock the testing IP; the small lockout path (login) was tested.
- **Email verification, 2FA, backups, GitHub admin settings, and Cloudflare dashboard-level controls** were not configured or tested.
- **Native mobile/desktop clients** are not part of the project.

## 7. Reviewer checklist (for the next independent pass)

1. Run `node tests/live-test.mjs https://workflows-sl8yp6-preview.freebuff.site` against preview (it creates test data).
2. Verify response headers on `/` and `/api/health` on both Freebuff Sites hosts.
3. Inspect `server/security.js`, `server/session.js`, `worker/security.js`, `worker/session.js`, `server/ingest.js`, `worker/ingest.js`, `server/index.js`, `worker/api.js` for authz on every route.
4. Check `workflows.secret` starts with `v1.` and `secret_hash` is 64 hex chars after creating a workflow; set `APP_SECRET` on the Worker and redeploy.
5. Review CSP (`script-src 'self'`, `img-src 'self'`), card sanitiser in `src/components/AdaptiveCardView.jsx`, and server/client card filters.
6. Confirm the legacy host has been redirected or removed (F1).
7. Enable GitHub secret scanning, push protection, Dependabot alerts and branch protection (F22).

## 8. v1.0.0 release addendum (23 December 2026)

**Scope:** release commit `2aaa2c6`, deployed to production `workflows.freebuff.site` as `assets/index-NBSeQpes.js` / Worker 326.9 kb.

**Retested and passed:** production headers show CSP `img-src 'self' https:` with `script-src 'self'` unchanged; production API 80/80 and phase 3/4 27/27; browser checks confirmed HTML in TextBlock is escaped (`window.__xss` undefined), `javascript:` and `data:` links/images are removed, only HTTPS images load, malformed cards fail safely, and staged routes keep auth/CSRF.

**Open items:**

- **Production backup:** no direct D1 export was possible in the release workspace. Take one via Cloudflare D1 dashboard before the next schema change; this release's migrations are additive only.
- **Fresh admin verification:** admin pages and new-account/feedback alert arrival were not re-tested live because no production admin session is available. Local admin 65/65 and feedback 23/23 passed; production admin routes returned expected 401/403 without a session.
- **Legacy host:** `workflow.freebuff.site` still serves an old build without the current CSP/card fixes. Retire or redirect it.
- **Repository settings:** description, topics and social preview image were not set from this workspace (no GitHub settings API/token). Set them manually; the social preview asset is `docs/brand/github-social-preview.png`.
- **Test data:** a demo account and test-suite accounts remain on production because the API has no account self-delete and no admin credentials are available. Delete them from Admin → Users. The demo team and its data were deleted (404 confirmed).

## Round 2 — OWASP Top 10 and ASVS L2 (live preview, 25 December 2026)

Scope: the preview Worker at https://workflows-sl8yp6-preview.freebuff.site. Evidence comes from tests/security-live.mjs, header checks and browser console checks.

| ID | Severity | Finding | Evidence | Fix | Retest |
| --- | --- | --- | --- | --- | --- |
| R1 | High | The request body was not passed to account, OAuth and passkey handlers (empty body), so 2FA, passkey add and self-delete failed. | Preview: 2FA setup 500 or 403, self-delete 400. | Added a withBody wrapper and JSON fallback in the API dispatcher. | Fixed and retested: 2FA setup/enable, passkey options and delete 200; suite 34/34. |
| R2 | Medium | The Trusted Types policy list broke AdaptiveCards, which creates named policies, and the app did not mount. | Browser console: creating a TrustedTypePolicy was blocked. | CSP allows named policies (trusted-types 'allow-duplicates' *) while keeping require-trusted-types-for 'script'. | Fixed and retested: login renders at 1440 px. |
| R3 | Low | Self-service delete left rows in oauth_identities, passkeys, notices and known_devices. | Code review of deleteOwnAccount. | Added those deletes to the account-deletion batch. | Fixed in code; not retested on live. |
| R4 | Info | The session cookie is a bearer token, so XSS would matter. | Cookie flags HttpOnly, Secure and SameSite=Lax verified. | Nonced CSP, no unsafe-inline scripts, Trusted Types, React escaping. | Headers and cookie flags verified. |
| R5 | Info | Cloudflare injects an analytics beacon script that the CSP blocks. | Browser network log shows the blocked beacon. | Accepted; no app feature depends on it. | Not applicable. |

Checked and passed on the live preview: password policy and breached check, no composition rules, account-enumeration-safe sign-in, lockout (429), CSRF header requirement, security headers and nonce, HMAC signature accept and reject, IP allow-list, password re-auth for URL regenerate and signing-secret rotate, 2FA flow with TOTP and one-time recovery codes, session list, sign-out everywhere, data export without secrets, deletion with password, self-delete.

Not tested here: live Google/GitHub OAuth (apps not configured yet), a real passkey ceremony (no authenticator in the browser runner; server options verified), admin 2FA gate and admin delete flows on the live site (no admin session), email sending via Resend (no RESEND_API_KEY), TLS expiry and bandwidth metrics (not exposed by the host), and Node/Express server parity for the new endpoints.

