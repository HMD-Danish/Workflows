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
  workflow screens > login page and video > polish > tests > deploy > GitHub.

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
- Beside it (above on mobile) a small glass video player that autoplays muted and
  loops: about 12 seconds, built in the app with SVG, CSS and canvas. Story: a
  "Microsoft 365" license tag with a question mark, then "No Microsoft 365 license?",
  then "Don't worry — FlowTeams will help you", then an alert card flying through a
  webhook link into a channel. Captions always visible. Replay and pause buttons, a
  still poster when reduced motion is on. Text only for "Microsoft 365", no logos.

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
- Scroll behaviour, the video, every menu item, desktop and mobile, light and dark.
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

## 3. Refine FlowTeams (one alert = one post, Apple restyle, 15-second story)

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
  the video. Remove every other font.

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

5. LOGIN VIDEO: APPLE-ADVERT STYLE
- About 15 seconds, autoplay muted and loop, built in the app with SVG, CSS and canvas.
  Black or soft white background, minimal, centred kinetic typography in the Apple
  font, slow confident easing and a gentle glow.
- Story with big captions: "Don't have Microsoft 365?" > "Don't worry." > "Meet
  FlowTeams." > an alert card glides from an app through a glowing link into a glass
  channel > "Every alert. One place." > the logo with "Sign in below".
- Captions are always visible. Play/pause and replay controls. A still poster when
  reduced motion is on. Use only the text "Microsoft 365", no logos.
- The login card, toggle, fields and buttons follow the same Apple styling.

6. TEST ON THE LIVE SITE
- Alerts with many fields, empty fields and long text; scroll behaviour; every menu,
  dialog and button; the video; light and dark; desktop and mobile. Report each result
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
   components, animations, the login video, and the compact alert card spec.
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
