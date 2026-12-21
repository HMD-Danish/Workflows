# Admin area

FlowTeams has two workspace-wide roles, stored in `users.role`: **Admin** (`admin`) and **Member** (`user`).
Team roles (Owner and Member) are separate and still apply inside each team.

## Promote an existing account (one-time migration)

The production account `danudanishhmd@gmail.com` (user id `usr_ce387a7e-2bd4-4526-85f6-5ffd610ed2cf`, name "Danish") was promoted from `user` to `admin` on 21 December 2026. Its password, teams, channels, workflows and alerts were not changed. All its old sessions were ended, so the user must sign in again to get an admin session.

The script is [scripts/promote-admin.mjs](../scripts/promote-admin.mjs).

Local / Node (SQLite) database:

```bash
node scripts/promote-admin.mjs --email name@example.com --data-dir ./data
```

- The script opens the database, confirms the account already exists, and never creates one.
- It adds the admin columns if they are missing, sets `role = 'admin'`, ends that user's sessions and writes an `admin.promoted_by_migration` audit row.
- It is idempotent: a second run reports "already admin".
- It prints no password, cookie or webhook URL.

Production D1 (already done once):

```bash
node scripts/promote-admin.mjs --email name@example.com --remote https://workflows.freebuff.site --token-file <token-file>
```

Remote mode called a temporary endpoint guarded by an `ADMIN_PROMOTE_TOKEN` secret. The endpoint was removed after the migration and now returns 404; the secret was rotated again after the 21 December audit and is unused. Only the production account named by the operator was changed. Local SQLite mode remains available for other deployments.

## Role rules

- Sign-up always creates a Member (`role = 'user'`). Extra fields such as `role` or `isAdmin` are ignored. The same e-mail cannot sign up a second time (generic 409).
- `PATCH /api/me` changes the name only. Role and e-mail come from the database.
- A new admin can be granted only by an existing admin, with password re-authentication and an `admin.user.role_changed` audit entry.
- A session stores the role it was created with. If the database role differs, the session is deleted and the user must sign in again. Disabling an account or forcing sign-out also deletes its sessions.
- The frontend never contains the promoted e-mail address and never decides access. Every `/api/admin/*` route checks the session role and the database role on the server.
- Non-admins get `403 {"error":"You do not have permission to do that."}` with no other fields. The Admin entry in Settings is rendered only when `user.role === 'admin'`.

## Admin area in Settings

Settings shows an **Admin** card only to admins. It opens `/app/settings/admin` with these sections:

| Section | What it does |
| --- | --- |
| Overview | Counts only: users, teams, channels, workflows, alerts today (UTC), webhook failures, admins, disabled accounts. No private message or alert content. |
| Users | List and search, change role, disable, enable, force sign-out. Role changes, disabling, enabling and sign-out need the admin password again. |
| Workflows | All workflows with status, team/channel, alert count and only the **last 4 characters** of the webhook URL secret. Turn off/on, regenerate URL (password again). Full URLs, signatures and hashes are never returned. |
| System | Read-only database write budget: rows written today, daily limit, percent used, reset time, mode (normal/warning/low-write/paused) and top writer tables. See [DB_WRITES.md](DB_WRITES.md). |
| Feedback | Feedback list with rating, e-mail, comment, time and delivery state. Filters: rating, search text, from/to date. CSV export uses the same filters (formula-safe cells). Viewing and exporting are logged at most once per admin per hour. |
| Audit log | Sign-ins, role changes, deletes, URL regenerations and admin actions, with category filters and search. |
| Security | Two-factor authentication (TOTP, 30 s, 6 digits, ±1 step drift). |

Privacy: Admins cannot read private message or alert content in the Admin area. The only private content shown is feedback, which is needed for support, and every view/export is recorded (`admin.feedback.viewed`, `admin.feedback.exported`). The UI says that private content access is logged.

Last-admin protection: an admin cannot demote or disable the last remaining enabled admin, cannot change their own admin role and cannot disable their own account.

## Security for admin accounts

- **Password re-authentication** is required for role changes, disable/enable, force sign-out, 2FA setup/disable and URL regeneration. A wrong password returns 403.
- **2FA (TOTP):** admins without 2FA get a strong prompt after sign-in. Setup starts with the password, returns a secret and `otpauth://` URI for an authenticator app, and turns on after a valid 6-digit code. When 2FA is on, admin sign-in needs the code (`401 { error, twoFactorRequired: true }` when missing). Turn-off needs the password and a current code.
- **Rate limits:** `/api/admin/*` is limited per IP to 180 requests per 15 minutes (`ADMIN_RATE_LIMIT` overrides it). Exceeding it returns 429.
- **Audit:** role changes, disables, enables, forced sign-outs, workflow on/off, URL regenerations, feedback views/exports and 2FA changes are audit entries.

## API routes (all admin-only)

```
GET    /api/admin/overview
GET    /api/admin/users?q=&limit=&offset=
PATCH  /api/admin/users/:id            { action: role|disable|enable|signout, role?, password }
GET    /api/admin/workflows?q=&limit=&offset=
POST   /api/admin/workflows/:id/toggle
POST   /api/admin/workflows/:id/regenerate   { password }
GET    /api/admin/feedback?rating=&q=&from=&to=&limit=&offset=
GET    /api/admin/feedback.csv?rating=&q=&from=&to=
GET    /api/admin/audit?category=&q=&limit=&offset=
GET    /api/admin/2fa/status
POST   /api/admin/2fa/setup            { password }
POST   /api/admin/2fa/enable           { code }
POST   /api/admin/2fa/disable          { password, code }
```

## Tests and evidence

`node tests/admin-test.mjs` runs 65 local checks against a temporary Node database: **65/65 passed** on 21 December 2026. It covers promotion script (existing account only, idempotent, no password change, data kept), re-login requirement, sign-up never creating admins, duplicate e-mail sign-up, role injection through `/api/me` and sign-up body, every admin route returning 403 with no detail for a normal user, another user's password/session not authorizing admin changes, wrong re-auth password, self/last-admin protection, disable/enable/force sign-out, workflow privacy (`last 4` only) and URL regeneration, feedback filters and CSV, audit actions and filters, full TOTP 2FA on/off/login flow, and admin route rate limiting (429 on the third request with limit 2).

Browser checks on the preview path (21 December 2026):

- Normal user: no Admin text or card in Settings; `/app/settings/admin` redirects to `/app/settings`; `PATCH /api/admin/users/...` and `GET /api/admin/overview` from the browser return 403 with only the generic error.
- Admin: 2FA prompt appears after sign-in; Settings shows Admin; Overview, System, Users, Workflows, Feedback, Audit log and Security tabs load; role-change sheet rejects a wrong password, accepts the right password and shows the confirmation checkmark; workflow toggle and URL regeneration work; feedback rating filter and CSV download work; audit filter works; 2FA setup/turn-on/turn-off works in the UI; light, dark, mobile (390 px, no horizontal page overflow) and reduced-motion checks pass.

Live deployment checks: preview and production Worker suites passed **78/78** on 21 December 2026. A normal account created on production with `role: "admin"` in the sign-up body still got `role: "user"`, and admin routes returned 403. The production account was promoted once through the one-time migration endpoint (response: `ok: true`, `promoted: true`, `previousRole: "user"`, `role: "admin"`, `sessionsEnded: true`, `passwordChanged: false`, `otherDataChanged: false`); a second call returned `alreadyAdmin: true`. All temporary internal routes now return 404.

Production audit (21 December 2026, see [AUDIT.md](AUDIT.md)): an existing test account was temporarily promoted to admin to open the deployed Admin area on `https://workflows.freebuff.site/` and run **26/26** live admin API checks plus browser checks. All six tabs loaded (Overview, Users, Workflows, Feedback, Audit log, Security); Users showed Danish as Admin; Workflows showed only the last 4 characters; Feedback included the audit test rows; CSV export and filters worked; 2FA setup, enable, login challenge and disable worked on production (then restored to off); wrong-password re-auth returned 403; normal users got generic 403 on all 13 admin routes and no Admin entry/redirect to Settings in the browser. The test account was demoted back to `user`, its sessions were ended (old admin session returned 401), and the final database check showed only `danudanishhmd@gmail.com` as an enabled admin. The production admin screens can be opened by signing in at https://workflows.freebuff.site/ with the existing password, then Settings → Admin.
