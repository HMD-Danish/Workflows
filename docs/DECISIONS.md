# Decisions

Major decisions for FlowTeams, what was chosen, and why.

## 1. Hosting: Freebuff Sites (Worker + D1 + realtime rooms) as the primary host

**Decision:** Run production on Freebuff Sites as a Cloudflare Worker with a D1 database and managed realtime rooms. Keep the Node Express + SQLite server as a second, interchangeable back end for local work and for hosts such as Render.

**Why:**

- The build brief asked for hosting that stays responsive, with no sleeping back end and no expiring database.
- Freebuff Sites gives one origin for the static app, the API, webhooks and live updates.
- D1 keeps data separate from the code, so deploys do not reset the database.
- Realtime rooms remove the need to run and monitor a WebSocket server in production.
- Cost is $0 inside the Freebuff Sites quota (200,000 requests/month, 20,000 requests/day, plus D1 and realtime allowances).

**Trade-offs accepted:**

- Platform realtime limits: 16 KiB per message, 32 connections per room, 128 connections per environment, 32 rooms. Large alerts are sent without the card and fetched by the browser.
- Two back ends to keep in sync. The shared contract is the HTTP API; the worker suite and Node suite are the same `tests/live-test.mjs`.
- The Node server has a general API rate limit; the Worker has auth and webhook rate limits only.

**Alternative:** Render Web Service Starter + 1 GB persistent disk at about $7.25/month, always on. Kept as `render.yaml` and documented in [DEPLOYMENT.md](DEPLOYMENT.md).

## 2. Database: SQLite locally and on Render, D1 on Freebuff Sites

**Decision:** Relational schema with foreign keys and indexes, in SQLite (`better-sqlite3`, WAL) on Node and D1 (SQLite-compatible) on the Worker. The Worker creates the schema once per isolate with `CREATE TABLE IF NOT EXISTS`.

**Why:** No external database account or secret is needed, the schema is easy to audit, and the same SQL works on both engines. Team-scoped data and per-user prefs map naturally to tables with cascading deletes.

**Trade-offs:** Alerts, runs and audit rows grow without automatic pruning. The database is not shared between Node and D1, so moving hosts does not move data. A migration step is manual (additive `CREATE TABLE IF NOT EXISTS` statements).

## 3. Alert storage and cleanup

**Decision:** Each accepted webhook stores a row in `alerts` with the raw payload and the sanitised card as JSON text, plus one row in `runs` for every attempt (success or error). Alerts belong to a channel and are deleted with it. When a workflow is deleted, `alerts.workflow_id` is set to `NULL` and the stored `workflow_name` keeps the history readable.

**Why:**

- Storing the payload and the card makes run history complete and lets Resubmit resend the exact original payload.
- The sanitised card is stored, not only raw input, so the feed never needs to trust or reprocess old payloads.
- Snapshotting `workflow_name` keeps old posts stable if the workflow is renamed or deleted.

**Cleanup:** There is **no automatic cleanup or retention limit yet**. This was chosen for simplicity and full history: one alert is a few kilobytes and test volume is small. The known risk is unbounded growth; pruning by age or count is listed in [ROADMAP.md](ROADMAP.md).

**Per-alert status model:** Each event creates a new post. Acknowledge and resolve events appear as their own posts with amber and green badges. They do not edit the original triggered post.

## 4. Password hashing and sessions

**Decision:**

- Node: `scrypt` (`N=32768, r=8, p=1`, 16-byte salt, 128 MB maxmem) stored as `scrypt$32768$8$1$salt$hash`. Hashes made with the old `N=16384` cost still verify.
- Worker: PBKDF2-SHA256 with 100,000 iterations and a 16-byte salt, stored as `pbkdf2$100000$salt$hash`. The Worker runtime has no `scrypt` in WebCrypto.
- Passwords must be 8–200 characters and pass `isWeakPassword` (letters and numbers, not a common password, not repeated or sequential, not containing the e-mail local part or name). E-mails are normalised to lower-case. Duplicate sign-up returns a generic 409 message.
- Sessions: 256-bit random tokens. Only the SHA-256 hash is stored in `sessions.token_hash`. Cookie `ft_session` is `HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS, with a 30-day lifetime and matching `expires_at`.
- Failures return the same message ("Email or password is incorrect.") for unknown e-mails and wrong passwords.
- Successful login rotates in a new session token; sign-out deletes the session row and clears the cookie.

**Why:** Slow salted hashes protect passwords if the database leaks. Hashing session tokens means a database read does not give working sessions. `SameSite=Lax` plus the CSRF header/origin guard blocks cross-site form posts.

**Trade-off:** PBKDF2 is weaker than scrypt against GPU cracking. 100,000 iterations is the WebCrypto limit on Workers. Moving both back ends to a shared KDF is an idea for the future.

## 5. Webhook URL design

**Decision:** One URL per workflow: `/api/hooks/:workflowId/:secret`, where the secret is 36 random bytes (URL-safe base64). No login and no CSRF header. The secret is verified against `workflows.secret_hash` (SHA-256) in constant time; an AES-256-GCM `v1.` copy in `workflows.secret` is kept only so Owners can copy the URL. URL returned only to team Owners. Regenerating replaces the secret, so old URLs fail with 401 immediately. Turning a workflow off returns 403. Owners may enable an optional `X-FlowTeams-Token` secret header via `POST /api/workflows/:id/header`; the token is shown once and stored hashed. Requests must be `Content-Type: application/json` (415 otherwise), at most 256 KB, depth ≤ 20, ≤ 1000 nodes, ≤ 200 keys/array items, read within 10 seconds, and are limited per workflow and per IP (600/min) with an IP lock after 30 failures in 15 minutes. A database key fallback in `app_config` applies when `APP_SECRET` is unset (accepted residual risk, documented in `SECURITY.md`).

**Why:** External tools such as Splunk On-Call cannot sign in. A long unguessable path is simple to paste into any tool. Keeping the URL Owner-only limits who can post into a channel. The secret is separate from the session and can be rotated without recreating the workflow.

**Trade-off:** Anyone with the URL can post until it is regenerated. Rate limiting (120/min per workflow) limits abuse.

## 6. Alert payload handling and card rendering

**Decision:** Detect the format from the body (Adaptive Card wrapper, MessageCard, plain text, generic JSON). Convert MessageCard to Adaptive Card. Render with the official `adaptivecards` library. Sanitise on the server before storage and again in the browser DOM. Allow only `http` and `https` links.

**Why:** Most Teams-style senders already produce Adaptive Cards or MessageCards, and Splunk On-Call sends flat JSON. Accepting plain JSON too means any script can post an alert. Using the official library gives real support for inputs, actions and layouts without rebuilding a card engine. Double sanitising protects against stored active content.

**Details:**

- Splunk On-Call keys (`monitorName`, `monitorID`, `alert_id`, `alert_severity`, `state_message`, `message_type`, ...) are preferred when present.
- Unresolved `${{...}}` placeholders are hidden (whole field) or replaced with `—` (part of a value).
- A MessageCard is converted before storage, so the feed always renders one card format.

## 7. Alert feed behaviour and compact posts

**Decision:** One alert is one full post. Nothing collapses. Every field, details, buttons and time are visible at once, in a compact card that fits its content (max 480 px). React and Reply sit under the card at small size. Live alerts auto-scroll only when the reader is at the bottom; otherwise a "New alerts" pill counts them. Older alerts load in pages of 25 when scrolled to the top.

**Why:** Many alerts must fit on one screen (a Splunk alert must be much smaller than half a screen), while no content is hidden. Auto-scroll must not interrupt reading older alerts. The pill keeps awareness without jumping.

**React and Reply:** Stored in `localStorage` per alert (`ft:react:<id>`, `ft:reply:<id>`). This was done to add the reference-style controls without a new server table or realtime schema. It is browser-local and not shared across users or devices. Server-side reactions and replies are on the roadmap.

**CSS structure:** Compact post styles are in `src/styles/app.css`; compact card rules are at the end of `src/styles/cards.css`. `cards.css` loads after `app.css`, and older fact-grid rules there use `!important`. Placing the compact overrides last in `cards.css` (scoped to `.alert-card`) avoids editing the older grid rules and makes the cascade predictable.

## 8. Live update transport

**Decision:** Use server-to-browser events only. Browsers never publish. On Node, a same-origin WebSocket at `/ws` authenticated by the session cookie. On Freebuff Sites, one private room per user (`user:<id>`) with a single-use ticket from `POST /api/realtime/ticket` that allows no publish and no presence.

**Why:** Users should only receive events for teams and channels they can access. Filtering on the server (channel access or team membership) keeps private channels private. One room per user avoids needing channel-level room authorization and fits the platform room limits. `publish: false` prevents browsers from spoofing events.

**Events:** `alert.created`, `workflow.run`, `workflow.changed`, `channel.changed`, `team.changed`. On reconnect, the client refetches the bootstrap and the newest alerts to fill gaps. Large realtime events lose the card and are flagged with `cardOmitted: true`; the client fetches the full alert.

## 9. Login ad

**Decision:** Build the login ad as a self-contained `LoginAd` React component and scoped CSS file, adapted from the supplied `flowteams-ad.html`, with no media files or external requests.

**Why:** The ad stays inside its 16:9 glass frame, uses FlowTeams theme tokens in light and dark mode, scales type with container query units, and never clashes with app class names because every class and keyframe is prefixed `fta-`. Playback uses one requestAnimationFrame loop that starts after the page is interactive, runs only while visible, pauses when hidden or off-screen, and cleans up on unmount. Reduced motion shows the final scene as a still image with the Replay button.

**Trade-off:** Timing, scenes and captions are defined in `LoginAd.jsx` and `login-ad.css`, so changing the ad means editing those two files.

## 10. Testing approach

**Decision:** One dependency-free live test suite (`tests/live-test.mjs`) that runs against any base URL, plus manual/scripted browser checks with screenshots.

**Why:** The suite tests the real deployed API and webhook exactly as a sender would, needs no test framework or browser install, and works for both back ends. It found real issues (for example, the Splunk lowercase `acknowledge` case) before release.

**Trade-offs:** Browser checks are not yet automated in the repository. The rate-limit test uses a burst of 145 requests and can fail if the minute window rolls over mid-burst; rerun it. The suite creates test accounts and data on the target host.

## 11. Documentation and secrets handling

**Decision:** Use placeholders (`<WEBHOOK_URL>`, `example.com`) in all docs. Never commit `.env`, database files, logs, build output or screenshots with real credentials or personal data. Blur test account e-mail and test fixture values in screenshots.

**Why:** The repository is private, but documentation is often copied or shared. Real webhook URLs grant posting rights, so they must stay out of Git. The secret scan covers both the working tree and full history.

## 12. Payload-faithful Adaptive Cards and payload-only alert posts (v1.0.0)

**Decision:** For Adaptive Card payloads, FlowTeams renders only what the sender sent inside one bordered card and adds nothing but the outer sender line, time, optional `New` pill and React/Reply row. Empty TextBlocks and all lines are preserved; no title dedupe, field hiding, compact overrides or status chrome are applied inside the card. Fallbacks apply only when there is no Adaptive Card.

**Why:** Alert senders design their own cards. Dropping or restyling lines (especially the Splunk On-Call `State` and empty `Override User` lines) loses information and breaks sender intent. A single faithful renderer keeps payloads predictable and testable.

**Trade-off:** Cards can be taller than the old compact layout, and status is no longer injected as a badge for Adaptive Card posts; the payload itself carries state. CSP images were widened to HTTPS so card images work, while scripts stay self-only.

## 13. Shared staged StepFlow with real backend progress (v1.0.0)

**Decision:** Use one `StepFlowPanel` for every multi-step progress flow, driven by real staged API calls (`?stage=`) where order matters, with a ~1.2 s auto-close hold that pauses on pointer movement or focus, drains the progress line only during the hold, and stays open with Retry on failure.

**Why:** Duplicated panels behaved differently, some never closed, and fake timers misrepresented real failures. One shared component gives consistent timing, focus return, reduced-motion behaviour and truthful ticks.

**Trade-off:** Staged requests increase request count slightly (still well within allowance) and need identical stage support in Node and Worker. Hover pause begins on pointer movement so a panel replacing a form under the cursor does not immediately pause and stay open.

## 14. Release backup limitation and additive migrations (v1.0.0)

**Decision:** Proceed with the v1.0.0 deploy despite no direct D1 export being available, because no production data migration was added and the previous deployment remains a rollback point; document the gap and require a dashboard D1 export before the next schema change.

**Why:** All schema setup is idempotent and additive, and existing webhook/data paths were unchanged. Stopping the release without a storage credential would not create a backup; the actionable step is an owner export with Cloudflare/Sites access.

## 15. Maintenance mode needs only an admin session and a confirmation (v1.2.1 draft)

**Decision:** Turning maintenance on or off, saving a maintenance schedule and choosing the webhook mode no longer ask for the admin password or the TOTP code. Turning it on shows a simple confirmation sheet with Cancel and Turn on (plus an extra warning line when Pause webhooks is selected); turning it off is one click. The backend no longer calls `verifyAdminReauth` for maintenance state changes.

**Why:** Maintenance is a time-sensitive switch. The extra password and code step slowed urgent on/off changes, and the admin session plus the existing admin 2FA requirement already limit who can reach the API. Every change stays in the audit log and is posted to system-health, and the schedule and kill switch stay.

**Trade-off:** A stolen admin session can change maintenance mode without a fresh code. This applies only to maintenance mode. All other sensitive actions (data deletion, role changes, password and e-mail changes, sign-in method changes, webhook URL regeneration, release publish/unpublish/delete and subscriber delete) keep password plus TOTP re-authentication.
