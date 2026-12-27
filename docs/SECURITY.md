# FlowTeams security (v1.2.0 release)

See the root [SECURITY.md](../SECURITY.md) for the full security model and reporting contact.

## Controls added in v1.2.0 (release)

- **Maintenance and releases:** admin-only APIs with 2FA, audit entries for every change, and a backend rule that only admins can publish and unpublished/draft releases stay invisible to users. Maintenance mode needs only a signed-in admin session and a confirmation (no password or TOTP code). Release publish, unpublish, delete and subscriber delete keep password plus TOTP re-authentication.
- **Subscribers:** double opt-in, hashed confirm and unsubscribe tokens (raw tokens never stored), one-click unsubscribe, rate limits per IP and email, honeypot, identical responses for known and unknown emails, configurable maximum subscribers, daily send cap and deletion of unconfirmed addresses after 3 days.
- **Maintenance screen:** static cached asset with nonced CSP, no dependence on database content, a fresh single-row state read on each request so changes apply at once, and a database-free kill switch (`MAINTENANCE_KILL_SWITCH=1`).
- **Markdown:** release descriptions are sanitised on save and rendered by an escape-first renderer that only allows `http(s)` links.

## Controls added in v1.1.0

- **Passwords:** minimum 12 characters, no composition rules, common-password list and breached-password check through the Have I Been Pwned k-anonymity range API (only a 5-character SHA-1 prefix leaves the server). Visible strength meter.
- **Two-factor authentication:** TOTP with 10 one-time recovery codes shown once and stored hashed. Required for admins; admins cannot turn it off. OAuth and passkey sign-in are refused for accounts with 2FA.
- **Re-authentication:** password or 2FA/recovery code before deleting data, role changes, email or password changes, adding or removing sign-in methods, regenerating webhook URLs and rotating signing secrets.
- **Devices and sessions:** every signed-in device with browser, OS, approximate city and last active time; Sign out per device and Sign out everywhere. 12-hour idle timeout, 30-day expiry, cookie rotation on privilege change, HttpOnly, Secure, SameSite=Lax, CSRF header check, revocation on password change and reset.
- **Notices:** in-app notice (and email when Resend is configured) for a new device, password change, new passkey and 2FA changes.
- **OAuth and passkeys:** Google and GitHub authorisation code flow with PKCE, state, nonce, exact redirect URIs and server-side token checks. Linking needs a verified provider email plus password or session confirmation. Passkeys use WebAuthn with challenge, origin, RP ID and signature checks.
- **Webhook security:** per-workflow HMAC-SHA256 signing secret with optional `x-flowteams-signature: sha256=<hex>` header, IP allow-list and rotate. Secrets are shown once and stored encrypted.
- **Headers:** nonced Content-Security-Policy, Trusted Types enforcement, HSTS with preload, frame-ancestors none, Referrer-Policy no-referrer, Permissions-Policy, COOP, CORP, nosniff.
- **Privacy:** Privacy and data page, JSON export, Delete my account.

The live retest table is in [SECURITY_REVIEW.md](SECURITY_REVIEW.md).
