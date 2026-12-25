# Prompts

Every build and change prompt used for FlowTeams, in order. Prompts are copied as written by the project owner. No secrets appear in them.

## 1. Build FlowTeams (initial build)

```text
BUILD A NEW APP FROM SCRATCH: "FlowTeams". It is a Teams-style app for CHANNELS and
WORKFLOW WEBHOOK ALERTS only. It must work for real, with a backend, database and
live updates. No mock data, no fake features, no Microsoft logos.

0. HOW TO WORK
- Do all setup, hosting and deployment yourself. Use hosting that stays responsive
  (no sleeping backend, no expiring database) and tell me the cost if any. If you need
  me for a login or approval, ask once with direct links. Never ask for passwords or
  tokens in chat.
- Build in this order: accounts and channels > webhook endpoint and card rendering >
  workflow screens > login page and login ad > polish > tests > deploy > GitHub.

1. ACCOUNTS
- Sign up, sign in, sign out, persistent sessions, hashed passwords. Create a team or
  join by invite link. Roles: Owner, Member. Clear error messages, never raw status
  codes.

2. SCOPE: ONLY THESE FEATURES
- Left rail: Alerts, Workflows, Settings. No Chat, Calendar, Calls, OneDrive, Apps,
  Copilot, AI templates, meetings or summaries.
- Teams and channels (public or private): create, rename, delete, members.
- Channel menu: Workflows, Manage channel, Copy link, Mute, Hide.

3. WORKFLOWS (webhook alerts to a channel)
- Entry from the channel "..." menu > Workflows, and from the Workflows rail item.
- Dialog: search, template carousel with one template "Send webhook alerts to a
  channel", "Your workflows", Workflows Home.
- Setup: required Team and Channel dropdowns with type-to-search, Back, Save disabled
  until both chosen.
- After save: Active status, Turn off, Edit, Delete, "Copy webhook link" with a
  "Copied to clipboard" tooltip, and "How to run this workflow after setup": POST only,
  Adaptive Card or MessageCard, maximum 256 KB.
- Workflows Home: tabs Home and Templates; rows with name, status, last run and a menu:
  Run now, Turn off/on, Details, Edit, Delete. Delete asks for confirmation, and a
  deleted URL stops working.
- Each workflow has a public URL with a long random signature. Owners can regenerate it.
- Run history: time, HTTP code, payload, rendered card, error, Resubmit.

4. WEBHOOK ENDPOINT
- Accept POST JSON from any app without login.
- Formats: Teams-style {"type":"message","attachments":[{"contentType":
  "application/vnd.microsoft.card.adaptive","content":{...}}]}, MessageCard,
  {"text":"..."}, and any other JSON shown as a fact list.
- Return 202 on success, 400, 401, 403 (workflow off), 413 or 429.
- Must work with Splunk On-Call outgoing webhooks, including payloads where some
  fields (such as routing key) are empty, and unresolved ${{...}} placeholders.
- Posts appear as "<workflow name> via Workflows".

5. ALERT FEED
- Full channel width, compact rows: status colour strip, incident number, status badge,
  title, severity, details, time. Collapsed by default, click to expand the full
  Adaptive Card. Hide empty fields, truncate long IDs with tap-to-copy.
- Triggered, acknowledged and resolved are red, amber and green, always with a text
  badge.
- Opening a channel scrolls to the newest alert. New alerts arrive live. If I've
  scrolled up, show a "New alerts" pill instead of jumping. Load older alerts on
  scroll.
- Adaptive Cards: use the official adaptivecards library, with text, images, FactSet,
  columns, containers, tables, inputs, OpenUrl, ShowCard, ToggleVisibility and Submit.
- Send test alert button, plus curl, PowerShell and Python snippets with the real URL.

6. LOGIN PAGE
- Full-screen soft gradient with slowly drifting colour blobs. Centred frosted card:
  logo, "Welcome to FlowTeams", Sign in / Create account toggle that morphs smoothly.
- Beside it (above on mobile) a small glass login ad player that autoplays only while
  visible, built in the app with React, SVG and CSS and no media files. Story: a
  "Microsoft 365" license question, then "Don't worry.", then the FlowTeams logo, then
  "Free.", then the webhook demo and closing logo. Captions always visible. Pause/play
  and Replay buttons, and a still final scene when reduced motion is on. Text only for
  "Microsoft 365", no logos.

7. APPLE LIQUID GLASS UI ("Aurora Frost")
- Palette: white and soft grey (#F5F5F7), graphite text (#1D1D1F), one teal accent
  (#14B8C4) as a subtle gradient on buttons, active states and focus rings. Light and
  dark mode. System font, large type, generous radii, soft shadows.
- Frosted panels with blur and a specular edge light following the pointer.
- Spring animations on everything: buttons squish and ripple, tab and rail indicators
  glide like droplets, dialogs rise from the tapped button, menus bloom, cards lift,
  new alerts drop in with a shimmer, Copy morphs into a checkmark, deleted rows melt
  away. Respect reduced motion. Responsive, with a floating glass tab bar on mobile.

8. SECURITY AND SPEED
- Sanitise card content, allow only http/https links, keep secrets in environment
  variables, show webhook URLs only to owners, rate limit, keep an audit log.
- Add a health check endpoint. Index the database, paginate, split the code, and keep
  pages fast on first load and after idle.

9. TEST ON THE LIVE SITE (not only preview)
- Sign-up, sign-in, refresh on every route, duplicate email, wrong password.
- Create team, channel, workflow; copy the URL; POST from outside with curl: Adaptive
  Card, text, MessageCard, bad JSON, wrong signature, workflow off, oversized payload.
- A Splunk On-Call incident through trigger, acknowledge and resolve.
- Scroll behaviour, the login ad, every menu item, desktop and mobile, light and dark.
- Report each test with expected result, actual result and pass or fail. Do not claim
  a pass without running it.

10. GITHUB
- Add .gitignore and .env.example, push to a PRIVATE repository with a README (setup,
  environment variables, deployment). Never commit secrets.

DONE WHEN: I sign up on the live link, create a channel and workflow, copy the URL,
send a Splunk On-Call alert, and see it appear as a compact alert in the channel, with
all tests passing.
```

## 2. Publish production

```text
Publish the production site for FlowTeams at workflows-sl8yp6.freebuff.site and replace the preview deployment with this chat's version.
```

## 3. Refine FlowTeams (one alert = one post, Apple restyle, login ad)

```text
REFINE FlowTeams. Keep all data, webhook URLs and working features. Change only what
is listed. Everything must work for real.

1. ONE ALERT = ONE POST, FULLY SHOWN
- Remove the collapse/expand behaviour and any "Show card" or "Show more" control.
- Every alert appears as a single full-width post that shows all of its content at
  once: status badge, incident number, title, severity, every field, details,
  buttons and time.
- Keep it compact: tight spacing, two-column fact grid on wide screens, long IDs
  truncated with tap-to-copy. Hide empty fields.
- Keep auto-scroll to the newest alert, live arrival and the "New alerts" pill.

2. APPLE FONT EVERYWHERE
- font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text",
  "Inter", system-ui, sans-serif; monospace: "SF Mono", ui-monospace, Menlo.
- Apple type scale and weights: large titles 34 to 48 semibold with tight tracking,
  body 15 to 17, captions 12 to 13. Use it in dialogs, menus, cards, the login page and
  the login ad. Remove every other font.

3. APPLE THEME FOR EVERY ELEMENT
- Colours: system background #F5F5F7 and white, dark mode #000 and #1C1C1E, label
  #1D1D1F, secondary label #6E6E73, accent system blue #007AFF, red #FF3B30,
  orange #FF9500, green #34C759, with vibrancy and translucent materials.
- Restyle every option, button, toggle, dropdown, tab, menu, dialog, tooltip,
  confirmation, input, badge, tooltip and scrollbar to match iOS and macOS. Pill
  buttons, 12 to 20 px radii, hairline separators, soft layered shadows.
- Status badges: Triggered, Acknowledged, Resolved, always with text and an SF-style
  symbol.

4. APPLE LIQUID GLASS ANIMATIONS (everywhere)
- Spring physics on all motion: buttons scale to 0.96 on press with a soft ripple,
  toggles stretch, tabs and the rail indicator glide like droplets, menus bloom from
  their trigger, dialogs rise as sheets with a blurred backdrop, rows lift on hover,
  new alerts drop in with a glass shimmer, Copy morphs into a checkmark, deleted rows
  melt away, page changes cross-fade with depth.
- Blur and specular edge highlights follow the pointer. Keep 60 fps and respect
  reduced motion.

5. LOGIN AD: APPLE-ADVERT STYLE
- A self-contained login ad built in the app with React, SVG and CSS, with no media files.
  Black or soft white background, minimal, centred kinetic typography in the Apple
  font, slow confident easing and a gentle glow.
- Story with big captions: "Don't have Microsoft 365?" > "Don't worry." > "Meet
  FlowTeams." > an alert card glides from an app through a glowing link into a glass
  channel > "Every alert. One place." > the logo with "Sign in below".
- Captions are always visible. Pause/play and replay controls. A still final scene when
  reduced motion is on. Use only the text "Microsoft 365", no logos.
- The login card, toggle, fields and buttons follow the same Apple styling.

6. TEST ON THE LIVE SITE
- Alerts with many fields, empty fields and long text; scroll behaviour; every menu,
  dialog and button; the login ad; light and dark; desktop and mobile. Report each result
  as pass or fail with evidence.
```

## 4. Resize alert posts (compact and dense)

```text
RESIZE the alert posts in FlowTeams to match the attached screenshot. Keep all content
visible (no collapse or "Show card"), but make each alert small and dense. Change only
the alert size and layout, and keep the Apple fonts, colours and animations.

1. POST LAYOUT
- One post per alert: small round avatar, "<workflow name> via Workflows", time, then
  the card directly below. Reaction button and Reply row underneath, at small size.
- Post padding about 10 to 12 px, 8 px gap between posts, 12 px corner radius, no
  oversized header or empty space.

2. CARD SIZE
- The card width fits its content, with a max-width of about 460 to 520 px, aligned
  left under the sender name. It must not stretch across the channel.
- Plain rows like the screenshot: bold title line first, then one line per field
  ("Label: value") at 13 px with 18 to 20 px line height, no table borders.
- Fields wrap onto the next line only when too long. Long IDs are truncated with
  tap-to-copy. Hide empty fields.
- A thin footer line in small grey text, and a small outlined button for any action
  (OpenUrl) at 28 to 32 px height.
- A tiny status badge (Triggered, Acknowledged, Resolved) beside the title, and a
  2 px coloured edge on the card.
- Target height: about 140 to 180 px for 5 to 6 fields. A typical Splunk On-Call
  alert must be much smaller than half a screen, so many alerts fit at once.

3. KEEP
- Auto-scroll to the newest alert, live arrival and the "New alerts" pill.
- Apple font, Apple colours, light and dark mode, spring animations, glass look.

4. TEST
- Send alerts with 3, 6 and 12 fields, long text, empty fields and a button. Check
  desktop and mobile, light and dark. Report each as pass or fail with a screenshot.
```

## 5. Document the project (this commit)

```text
Document this entire project in the private GitHub repo HMD-Danish/Workflow (main).
Add the docs and push them yourself. Do not change app code in this commit.

Create:
1. README.md: what FlowTeams is, features, screenshots (if you can capture them),
   tech stack, quick start, environment variables, project structure, live URL
   (https://workflow.freebuff.site/), and current known issues.
2. docs/ARCHITECTURE.md: frontend, backend, database schema, API routes, webhook
   flow, live updates, and a diagram (Mermaid).
3. docs/WEBHOOKS.md: how workflows and webhook URLs work, accepted payload formats
   (Adaptive Card, MessageCard, plain text, generic JSON), status codes, limits, and
   curl, PowerShell and Python examples with placeholder URLs.
4. docs/SPLUNK_ONCALL.md: the outgoing webhook setup (Event: Any-Incident, POST,
   application/json) with the exact payload used, and troubleshooting.
5. docs/DESIGN.md: the Apple Liquid Glass design system: fonts, colours, spacing,
   components, animations, the login ad, and the compact alert card spec.
6. docs/DEPLOYMENT.md: how it is hosted, how to redeploy, the hosting decisions and
   their limits, and the cost.
7. docs/TESTING.md: the test checklist and the latest results as pass or fail.
8. docs/CHANGELOG.md: everything built or changed so far, in order: accounts, channels,
   workflows, compact alerts, auto-scroll, login page and video, Apple restyle.
9. docs/PROMPTS.md: every build and change prompt used for this project, in order.
10. docs/DECISIONS.md: major decisions and why (hosting choice, password hashing,
    alert storage and cleanup).
11. docs/ROADMAP.md: remaining work and ideas.
12. .env.example with placeholder values, and a check that .gitignore covers .env,
    local databases and build output.

SECURITY: Never include secrets, tokens, API keys, passwords, real webhook URLs or
signatures, or personal data in any file. Use placeholders such as <WEBHOOK_URL>. Scan
the whole repo and its history for secrets before pushing and tell me if you find any.

Commit with a clear message, push to main, and send me the repository link and a list
of the files you added.
```

## 6. Step-flow auto-close and payload-only Adaptive Card posts (23 December 2026)

```text
TWO CHANGES in FlowTeams, based on the 3 attached screenshots. Keep all other features,
data, security rules and the Apple Liquid Glass theme. Deploy and test on the live site.

1. STEP-BY-STEP PROGRESS FLOW, THEN AUTO-DISAPPEAR (screenshot 1)
Apply this to every place that uses the step panel: Send test alert, Run now, Resubmit,
Retry delivery, and any similar flow (creating a workflow, sending feedback).
- Steps run one after another, driven by the real result of each backend stage (not
  fixed timers). Only the current step shows a spinner. A step ticks only when it truly
  succeeded, the connecting line fills as the next step starts, and later steps stay
  grey until their turn.
- When the last step ticks, hold for about 1.2 seconds, then the whole panel closes by
  itself with a smooth shrink-and-fade toward its button. The thin progress line at the
  bottom drains only during that final hold, so it doesn't sit half-filled (as in the
  screenshot).
- If a step fails or times out, stay open: the failed step turns red with a short message
  and a Retry button, the later steps stay grey, and the panel closes only by X or Esc.
- Hovering or focusing inside pauses the countdown. Pressing the button again restarts
  cleanly and never opens two panels. Clear all timers on close, page change and
  unmount, return focus to the button, announce the result in an aria-live region, and
  respect reduced motion (simple fade).
- Find the cause of any panel that currently stays open after finishing and fix it, so
  every usage behaves the same, using one shared component.

2. ALERT FORMAT: SHOW ONLY WHAT THE PAYLOAD CONTAINS (compare screenshot 2 with 3)
Problem: the app adds its own fields (Source, Incident Number, Message, Sent At, ID chip,
footer, status badge and edge) around the card, and it drops some payload lines. For
Adaptive Card payloads the post must look like screenshot 3: only the sender line, the
card, and reactions.

Layout of one alert post
- Top line (small): "<workflow name> via Workflows", then the time (friendly local
  time, full UTC on hover), and a small "New" pill for unseen alerts. This is the only
  extra the app adds, plus an optional alert title if the payload doesn't have one.
- Below it: one bordered card, light grey in light mode and elevated surface in dark
  mode, rounded 12 to 16 px, with 16 px padding, containing ONLY the Adaptive Card from
  the payload, rendered faithfully and in the same order. Nothing is added inside the
  card: no Source, Incident Number, Message, Sent At, ID chip, copy buttons, footer line
  or status badge.
- Below the card: the reaction button, and the Reply row. Keep auto-scroll, the "New
  alerts" pill, the drop-in and melt animations, and the roomy spacing. Width up to about
  640 px on desktop and full width on mobile.

Faithful rendering
- Use the official adaptivecards renderer (or equivalent) so the card matches the
  payload exactly. For this payload (version 1.0, $schema field ignored and never
  fetched), the card shows these lines, each as its own line, in this order, with the
  weight, size and spacing from the JSON:
    On-Call User: <value>   (Bolder, Large)
    State: <value>          (Bolder, Medium, spacing Small)
    Team Name: <value>      (Bolder, Medium, spacing Small)
    Group ID: <value>       (Bolder, Medium, spacing Small)
    Override User: <value>  (Bolder, Medium, spacing Small)
- Every TextBlock must be shown. Right now the State line is missing in the screenshot;
  find out why (a filter, an empty-value rule or a de-duplication step) and fix it. Do
  not hide a line because its value is empty (show "Override User:" as sent), and do not
  reword, reorder, merge or add fields. The text shown is exactly the text in the
  payload after the sender's placeholders were filled in.
- Support the rest of Adaptive Card the same way, with exact fidelity: TextBlock (size,
  weight, color, isSubtle, wrap, horizontalAlignment), FactSet, ColumnSet and Column,
  Container, Image (https only), Table, Input fields, and Actions (OpenUrl, ShowCard,
  ToggleVisibility, Submit), and Markdown in text. Use the card's own colours for text
  and for Good, Warning and Attention. Unknown elements are skipped without breaking the
  rest of the card.
- Fallbacks (only when there is no Adaptive Card): MessageCard or plain {"text":...}
  show their text in the same card container; any other JSON shows the key and value
  list. These are the only cases where the app generates the layout.
- Keep the payload and the posted card stored unchanged so Run history and Resubmit still
  work. The raw payload is visible only in Run history, not in the channel feed.

Security (unchanged and still required)
- Escape all text, allow only http and https links, block javascript: and data: URLs, no
  remote images except https, and no inline HTML. Handle malformed or oversized cards
  without errors.

DESIGN
- Apple Liquid Glass and Apple font, light and dark mode following the system, 44 px
  touch targets, reduced motion respected. Keep the icon set (checkmark, xmark, ellipsis)
  consistent.

TESTS (live site, desktop and mobile, light and dark)
- Step flow: success closes automatically after about 1.2 seconds in Send test alert,
  Run now, Resubmit and Retry; failure at each step stays open with Retry; hover pause;
  rapid repeated clicks; no leftover timers.
- Alert format: send the exact payload from Splunk On-Call (all five TextBlocks) with
  real values, with some empty values (Override User blank), and with a long value. Check
  that all five lines appear in order, with correct weights, and that no extra fields
  appear. Also test a FactSet and ColumnSet card, a card with an Action, a plain text
  payload, a MessageCard, a malformed card, and an XSS attempt in a text field.
- Compare the result with screenshot 3, report each test as pass or fail with a
  screenshot, remove test data, and push to the private GitHub repo.
```

## 7. Release everything (23 December 2026)

```text
RELEASE EVERYTHING BUILT SO FAR in FlowTeams: commit and push all work to GitHub,
deploy it to production, and update the repo documentation. Do not upgrade any plan,
ask for a card, or try to bypass any hosting limit. Never force push or rewrite
history, and never print secrets in chat.

1. PRE-FLIGHT
- Run git status and git diff --stat. List the branches and uncommitted work. Tell me
  anything unexpected (large files, build output, .env files, local databases) and keep
  it out of the commit. Update .gitignore if needed.
- Scan the working tree and the git history for secrets: tokens, API keys, webhook URLs
  with signatures, passwords, emails, Slack, ntfy or Splunk keys. If anything real was
  ever committed, tell me so I can rotate it, and remove it from the files going forward.
  Leave only placeholders in .env.example.
- Run lint, type check, tests and a production build. Fix failures, or tell me if one was
  already failing.
- Check the hosting allowance first (database rows written, requests, storage). Tell me the
  current state and whether the site is paused. If it is paused or near its limit, do the
  GitHub part now and tell me when deployment can safely happen. Do not retry
  repeatedly.

2. GITHUB
- Commit in logical groups with clear messages, for example: design system and icons;
  alert card and Adaptive Card rendering; progress flow panels; side menu and profile
  menu; admin (users, delete user, system dashboard, logs cleanup); teams and channels
  flows; forgot password; monitoring and notifications; login video and logo; database
  write reduction and cleanup. Stage files by name, not "git add .".
- Push the working branch, then open a pull request into main with a summary and test
  results. If I have asked to push straight to main, do that instead, and tell me which
  you did. Tag the release (for example v1.0.0). Keep the repository private.

3. DEPLOY TO PRODUCTION
- Before deploying, export a backup of production data (users, teams, channels,
  workflows, alerts, feedback) to a private location outside the repo, and confirm the
  database migrations are safe and idempotent. Confirm all secrets exist in production
  (feedback webhook, Slack, Splunk On-Call, ntfy and email keys) without printing them.
- Deploy the tagged commit to https://workflows.freebuff.site/ and apply migrations.
  Existing webhook URLs and data must keep working. If something would break a URL or
  data, stop and ask me.
- Run smoke tests on the live site: sign-up, sign-in, forgot password, create a team and
  channel, create a workflow, copy the webhook URL, send the exact Splunk On-Call
  payload (all five TextBlocks) and confirm every line appears, new-account and feedback
  alerts, Send test alert (steps run in order and the panel auto-closes), admin pages
  (users, delete user, system dashboard, delete logs preview), the profile menu and
  side menu, light and dark, desktop and mobile. Report each as pass or fail with
  evidence.
- If a smoke test fails, roll back to the previous deployment, restore data if needed,
  and tell me what failed. Document the rollback steps.

4. REPOSITORY DOCUMENTATION (no secrets anywhere)
- README.md: what FlowTeams is, features, screenshots, tech stack, quick start,
  environment variables (names only), project structure, live URL, deployment, hosting
  limits, and the credits line "Designed and built by Hakeem Mohammad Danish, Cloud
  Infrastructure Services, Cognizant. Personal project, not an official Cognizant
  product" with the LinkedIn link.
- docs/ARCHITECTURE.md (with a Mermaid diagram), WEBHOOKS.md (accepted payloads, status
  codes, limits, curl, PowerShell and Python examples with placeholder URLs),
  SPLUNK_ONCALL.md (the outgoing webhook setup and the exact payload used),
  MONITORING.md (Slack, ntfy, Splunk On-Call routing, uptime monitor settings),
  DESIGN.md (Apple Liquid Glass tokens, icon map, light and dark colours, motion rules),
  SECURITY.md and docs/SECURITY_REVIEW.md, DB_WRITES.md, CLEANUP.md, DEPLOYMENT.md
  (hosting, release and rollback steps), TESTING.md (latest results), DECISIONS.md,
  ROADMAP.md, PROMPTS.md (every build prompt in order), and CHANGELOG.md listing
  everything built or changed, in order, with the release tag.
- Screenshots: capture fresh ones from the live site in docs/screenshots/ (login page
  with the video, channel alert feed with the Splunk On-Call alert, workflow setup and
  webhook link, admin system dashboard, admin users, security feed, feedback sheet,
  profile menu, light and dark). REDACT everything sensitive before saving: emails,
  names other than mine, IP addresses, webhook URLs and signatures, tokens, incident IDs
  and team IDs. Use demo data created for this purpose, then delete the demo data.
  Reference them in the README with alt text.
- Add a repo description, topics and a social preview image using the FlowTeams logo.

5. FINAL REPORT
- Branch, PR link or merge status, release tag, commit hashes, files changed, check and
  smoke test results (pass or fail), screenshots added, anything left undone, anything I
  must do myself (for example rotate a secret or approve an access), and whether
  production is live and healthy.

UI: keep Apple Liquid Glass and the Apple font, light and dark mode following the
system, and reduced motion respected, in any screens touched while capturing or fixing.
```

## v1.1.0 prompt set

1. "Make every Admin System tab its own page with its own URL, real data, loading and empty states, and Last updated time; show Not available on this plan with the reason instead of inventing numbers."
2. "Add admin Delete Anything with checkboxes, Select all on this page, bulk Delete bar, mandatory Preview, period or custom range for logs, password plus typed name, protections for self, last admin, sole owner and audit log, CSV export first for feedback, small batches in the daily write budget and audit entries."
3. "Add Continue with Google and Continue with GitHub (authorisation code, PKCE, state, nonce, exact redirect URIs, server-side ID token checks, verified-email linking after password or session confirmation, never admin) and WebAuthn passkeys; hide unconfigured providers; list linked methods with Unlink and Remove and never allow removing the last one."
4. "Apply Apple-style security: 12-character minimum with no composition rules, breached-password check, strength meter, TOTP 2FA with 10 one-time recovery codes required for admins, re-auth before sensitive actions, device and session list with sign out everywhere, notices for new device, password, passkey and 2FA, per-workflow signing secret, IP allow-list and rotate, strict nonced CSP, HSTS preload, no-referrer, Permissions-Policy, COOP, CORP, Trusted Types, rate limits and lockouts, encrypted secrets, Privacy and data page with JSON export and Delete my account."
5. "Make the layout PC only: delete mobile and tablet layouts, tab bar, drawers and touch-only CSS; show the glass notice 'FlowTeams is designed for desktop. Please open it on a PC or laptop.' below 1024 px; keep webhooks and API working; update meta tags and docs."
6. "Delete every old screenshot and commit that first. Capture new 1440 px light and dark screenshots from the live site with ZZ-TEST demo data, redact sensitive values, delete the demo data, and update the docs."
7. "Test each new flow on the live preview with ZZ-TEST data, delete everything the tests create, verify counts, and report pass or fail with evidence and what was not tested."

