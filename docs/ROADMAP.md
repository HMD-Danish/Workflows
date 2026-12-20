# Roadmap

Remaining work and ideas for FlowTeams. Nothing here is committed; listed by priority.

## Near term

1. **Align the two live hosts.** `workflow.freebuff.site` currently serves an older build than `workflows.freebuff.site` (the Freebuff Sites production deployment). Point one host at the current deployment so users always get the compact alert build.
2. **Server-side reactions and replies.** Add a `reactions` and `replies` table (or one `alert_messages` table), API routes, and realtime broadcasts, so React and Reply work for every team member and across devices. Today they are kept in `localStorage` only.
3. **Alert retention and cleanup.** Add a configurable retention policy (for example delete alerts and runs older than N days or keep the newest N per channel), plus a manual "clear channel alerts" Owner action. Today data grows without limit.
4. **Bring back-end parity.** Add a general API rate limit to the Worker (D1-backed or platform limit), and add `GET /api/alerts/:id` to the Node server.

## Quality and tests

5. **Automated browser tests in the repository.** Commit a small Playwright suite for the alert feed (compact layout, live arrival, pill, auto-scroll), login story controls, menus and dialogs, on desktop and mobile.
6. **Stabilise the rate-limit test.** Make the test wait for a fresh minute window before its 145-request burst, or assert on the `X-RateLimit-*` headers instead of relying on wall-clock timing.
7. **Visual check of Acknowledged and Resolved badges.** The badges are verified by DOM counts but not by a recent screenshot review.
8. **Shared server code.** Extract the webhook parsing, sanitising and access rules shared by `server/` and `worker/` into one module to avoid drift.
9. **Automated secret scan in CI.** Run the same history and working-tree scan used before the docs commit on every push.

## Ideas

10. **Incident lifecycle posts.** Group acknowledge and resolve events with the original triggered alert (one thread per incident) instead of separate posts. Keep the full history available.
11. **Alert search and filters.** Filter the channel feed by status, severity, workflow or free text; jump to an incident number.
12. **View Adaptive Card submissions.** `card_submissions` rows are stored but have no screen yet. Add a small Owners-only list or export on the alert.
13. **Export and download.** Copy or download an alert card as JSON, or export a channel's alerts as CSV.
14. **Notification options.** Optional browser notifications or e-mail digests for muted/unmuted channels, with clear user control.
15. **Custom domain and branding.** Add a production custom domain and update `PUBLIC_URL` / `APP_ORIGIN` so webhook and invite links use it.
16. **Accessibility audit.** Full keyboard pass on menus, modal focus trapping, screen-reader labels for new controls, and contrast check on dark mode.
17. **Card and payload size feedback.** Show in the workflow run history when a realtime event was compacted (`cardOmitted`) and the browser fetched the card, to make the 16 KiB platform limit visible.
18. **More payload helpers.** Webhook signature headers (HMAC) for senders that support them, in addition to the unguessable URL.
19. **Localisation.** Translate the interface and the story captions; the layout already uses logical spacing and responsive breakpoints.

## Done (see CHANGELOG.md)

- Accounts, teams, invites, channels with public/private visibility.
- Workflows with webhook URLs, run history, regenerate, run now, resubmit.
- Webhook formats: Adaptive Card, MessageCard, plain text, generic JSON, Splunk On-Call.
- Live updates on Node WebSockets and Freebuff Sites realtime rooms.
- Apple design system, 15-second login story, compact one-post-per-alert feed, auto-scroll fix.
- Freebuff Sites deployment with D1 and realtime; Render Blueprint kept as an option.
- Documentation set in `docs/`.
