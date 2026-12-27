# Releases and the builder-agent rule

## Standing rule for every future change

This rule applies to every change or new feature the builder agent makes after v1.2.0.

1. **Draft before deploy.** Before deploying a user-visible change, create a **DRAFT** release entry in Admin > Releases with:
   - the next version number,
   - a short title,
   - plain-language lines grouped as **New**, **Improved**, **Fixed** and **Security**.
   Also add the same entry to [CHANGELOG.md](CHANGELOG.md). Never put secrets, internal details or security weaknesses in release notes.
2. **Ask the user.** In the chat, show the draft, say whether the change needs maintenance mode, and ask: **"Do you approve publishing this release?"**
3. **Wait.** Do not publish the release, deploy user-visible changes, or turn maintenance mode on or off until the user answers yes. If the user says no or asks for edits, update the draft and ask again.
4. **After approval:**
   1. Ask the user first if maintenance mode is needed, then turn it on.
   2. Deploy.
   3. Run the smoke tests.
   4. Publish the approved release (with re-authentication).
   5. Turn maintenance mode off.
   6. Report what was published and how many subscribers were emailed.
   If a deploy fails, roll back and leave the release as a draft.

## Admin > Releases

- A list shows every release with version, title, date, author and status: Draft, Published, or Hidden. An approved release is still a draft until it is published.
- **New release** opens a sheet with the suggested next version, title, date, items grouped as New, Improved, Fixed and Security, an optional longer Markdown-safe description, reorder buttons and an optional "Needs maintenance" toggle.
- Each release has a **live preview** of what users see, **Save as draft**, **Approve** and **Approve and publish**.
- Publishing needs the admin's password and authenticator code again, plus typing the release version to confirm. Optional checkboxes: also email subscribers, also post to system-health.
- **User-facing notes only:** the editor warns when a line mentions admin-only or internal topics (for example admin, audit, secret, token, database, server, hosting, limit, role, permission, vulnerability) and blocks approve/publish until you edit the line or tick "This line is user-facing" for that line. The backend enforces the same rule with `confirmUserFacing`. Admin and platform-only changes go in [CHANGELOG.md](CHANGELOG.md), not in What's new.
- The backend enforces that only an admin can publish. Draft and approved items never appear to users.
- A published release cannot be edited. Use **Create correction** to add a new draft linked to the published release, then publish that.
- **Unpublish** hides a release from users. It can be published again with re-authentication.
- Every create, edit, approve, publish, unpublish and delete is written to the audit log.

## What users see

- **What's new** in the top bar (sparkles button) and the Home card open a glass sheet with published releases, newest first, version, date and grouped items, and a **Got it** button.
- A small blue dot marks unseen news and pulses once.
- After a new release is published, one dismissible popup shows on the first sign-in. It never shows twice for the same release, never during maintenance and never over a form in progress.
- "Seen" is stored in the browser (localStorage key `ft:seenReleases:<userId>`), so opening FlowTeams writes nothing to the database. The release list is cached for 30 seconds and paginated.

## Subscribe for updates

- The maintenance screen has an email field and a **Notify me** button with a privacy note. Optional checkbox: also tell me about new releases.
- Double opt-in: the address is **pending** until the confirmation link is opened. Every email has a one-click unsubscribe link and a `List-Unsubscribe` header.
- Stored fields: email, status, created time, confirmed time, release opt-in flag, and SHA-256 hashes of the confirm and unsubscribe tokens. Unconfirmed addresses are deleted after 3 days.
- Abuse protection: per-IP and per-email rate limits, a honeypot field, identical responses for known and unknown emails, a configurable maximum number of subscribers, and email validation.
- If email is not configured or the daily cap is reached, the button explains this and the subscription is saved as pending, not lost.
- Admin > Subscribers shows counts, search, Export CSV, resend confirmations, send queued emails, and Delete (single or bulk, with a preview, password, authenticator code and typed DELETE).

## Email limits

- Provider: Resend (`RESEND_API_KEY`), sender `EMAIL_FROM` or the existing default sender.
- Current free-plan limit: **100 emails per day**, 3,000 per month. The app enforces a daily cap of **100** (`EMAIL_DAILY_CAP` can lower it) and sends in small batches of **10** (`EMAIL_BATCH_SIZE`), with at most 20 per run from the admin queue button.
- Default maximum subscribers: **500**, configurable in Admin > System > Maintenance (`max_subscribers`).

## Maintenance mode

- Admin > System > Maintenance has one master switch, screen content fields, a live preview, optional schedule, webhook mode, and a maximum subscriber field.
- When ON, signed-out and normal users get a static, cached glass maintenance page (`/maintenance.html`) with logo, message, countdown, gentle animation and the subscribe form. Admins use `/admin` or keep their admin session and see a banner "Maintenance mode is ON, users see the maintenance page" with a Turn off button.
- Maintenance mode needs only a signed-in admin session and a confirmation. Turning it on shows a simple confirmation sheet (with an extra warning line when Pause webhooks is selected); turning it off is one click. Saving a schedule and choosing the webhook mode need no code. Each change is written to the audit log and posted to the system-health workflow when present. Release publish, unpublish, delete and subscriber delete still need the admin password plus the authenticator code.
- Webhook mode: **Keep receiving** (default) stores alerts for users to see after maintenance; **Pause webhooks** returns 503 with `Retry-After: 300` so Splunk On-Call retries. The pause option shows a warning about missed alerts.
- Health checks keep returning OK. The API returns 503 with a JSON maintenance message to non-admin sessions.
- Kill switch: set `MAINTENANCE_KILL_SWITCH=1` in the Worker settings. Maintenance stays off even if the database is slow or down.
- Instant changes: the maintenance state is read fresh from one small database row on each request that needs it (one read per request, shared by the guard and the handler). On/off and webhook pause changes apply at once in every Worker isolate. If the database is slow or down, the last known row is used.
- Caching: the `/maintenance.html` asset and the app assets stay cached. Page responses that show the maintenance screen and `GET /api/maintenance/status` send `Cache-Control: no-store`, so a browser never shows a stale maintenance screen after maintenance turns off.
- When maintenance turns off, confirmed subscribers are queued for a "FlowTeams is back" email.

## Tests

- `node tests/maintenance-releases-local.mjs` runs the real Worker fetch handler with a local SQLite D1 adapter and a captured Resend endpoint. It covers maintenance on/off without a code or password, the admin-only and 2FA gates, schedule start and end, kill switch, admin bypass, non-admin 503, webhook keep/pause, subscribe double opt-in, unsubscribe, duplicates, invalid emails, rate limits, honeypot, identical responses, caps, confirmation email, maintenance-end email, release draft/preview/publish with re-auth, hidden drafts, non-admin 403, Markdown XSS, and audit entries.
- `tests/maintenance-releases-live.mjs` runs read-only public checks against a live URL, and full admin checks when `ZZ_TEST_PROMOTE_TOKEN` is set. Do not keep a promotion helper route in the code: promote the ZZ-TEST account with a temporary preview-only route, run the checks, delete the route, rebuild and redeploy clean, then confirm `POST /api/_zz-test/helper` returns 404. Results are in [docs/TESTING.md](TESTING.md).
- Maintenance state is read fresh on every request, so toggles and webhook-mode changes take effect at once. Live tests check the new state straight after each change without a wait.
- Preview has no `RESEND_API_KEY`; real Resend delivery is verified locally and on production with the Resend account owner address. Production has no `EMAIL_FROM`, so the default sender `onboarding@resend.dev` only reaches the Resend account owner; verify a domain at resend.com/domains and set `EMAIL_FROM` to email other addresses.
