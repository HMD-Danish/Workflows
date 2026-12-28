# Design system: Apple Liquid Glass ("Aurora Frost")

FlowTeams uses an Apple-style design system. The look is calm, light, translucent and precise, with iOS and macOS colours, an Apple system font stack, spring motion and compact alert cards. All tokens live in `src/styles/base.css`; the login page styles are in `src/styles/auth.css`; `LoginAd` styles are in `src/styles/login-ad.css`; layout and the alert feed are in `src/styles/app.css`; Adaptive Card overrides are in `src/styles/cards.css`.

## Fonts

```css
--font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", system-ui, sans-serif;
--font-mono: "SF Mono", ui-monospace, Menlo, monospace;
```

- No other fonts are loaded or used. There are no web font requests.
- Body text: 15–17 px (base body is 16 px, line-height 1.47, letter-spacing -0.006em).
- Large titles: 34–48 px, semibold, tight tracking.
- Captions and metadata: 12–13 px.
- Compact alert text: 13 px with 18–20 px line height.
- Tabular numbers are used for counters and times where needed.
- The login ad uses the same Apple font stack and scales its type with container query units inside its 16:9 frame.

## Colours

CSS custom properties switch on `[data-theme="dark"]` on `<html>`.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--bg` | `#f5f5f7` | `#000000` | Page background |
| `--surface` | `#ffffff` | `#1c1c1e` | Cards, dialogs |
| `--text` | `#1d1d1f` | `#f5f5f7` | Primary label |
| `--text-2` | `#6e6e73` | `#98989d` | Secondary label |
| `--text-3` | `#86868b` | `#8e8e93` | Tertiary label, timestamps |
| `--teal` (accent) | `#007aff` | `#0a84ff` | System blue: focus rings, active states, primary buttons |
| `--teal-strong` | `#0071e3` | `#007aff` | Button gradient end |
| `--red` | `#ff3b30` | `#ff453a` | Triggered |
| `--amber` | `#ff9500` | `#ff9f0a` | Acknowledged |
| `--green` | `#34c759` | `#30d158` | Resolved |
| `--glass` | `rgba(255,255,255,0.68)` | `rgba(28,28,30,0.68)` | Frosted panels |
| `--glass-strong` | `rgba(255,255,255,0.86)` | `rgba(28,28,30,0.86)` | Stronger frosted panels |
| `--glass-inset` | `rgba(118,118,128,0.08)` | `rgba(120,120,128,0.2)` | Inputs and pressed controls |
| `--stroke` | `rgba(255,255,255,0.85)` | `rgba(255,255,255,0.14)` | Glass border |
| `--stroke-2` | `rgba(60,60,67,0.12)` | `rgba(255,255,255,0.1)` | Hairline separators and outlines |

Status colours always pair a tinted background (`--red-bg`, `--amber-bg`, `--green-bg`) and a readable text tone (`--red-text`, `--amber-text`, `--green-text`) with a text label and a symbol.

Shadows: layered and soft (`--shadow-sm`, `--shadow`, `--shadow-lift`); lift on hover. The alert card in dark mode uses `rgba(28, 28, 30, 0.92)`.

## Glass material and specular edge

```css
.glass {
  background: var(--glass);
  backdrop-filter: blur(26px) saturate(165%);
  border: 1px solid var(--stroke);
  box-shadow: var(--shadow-sm), inset 0 1px 0 rgba(255, 255, 255, 0.42);
}
```

- `.glass::before` paints a 1.5 px inner border with a radial highlight at `--mx` / `--my`. JavaScript updates these custom properties on pointer move. On hover the edge shines (white in light mode, soft cyan in dark mode).
- Menus, dialogs, toasts, tooltips, the rail, channel header, alert posts, the login card and the login ad frame use the same glass language.
- Dialogs rise from the tapped control with `--rise-x` / `--rise-y` offsets.
- Pointer-triggered ripple spans are added by `Button` on press.

## Spacing and shape

- Corner radii: 12–20 px for panels, cards and inputs; 999 px for pills, badges and avatars.
- Compact alert post: 10 px 12 px 7 px padding, 8 px gap between posts, 12 px radius; on mobile (≤ 640 px) 9 px 10 px 6 px.
- Alert card: 7 px 10 px 6 px 12 px padding, 10 px radius.
- Dialogs and cards use generous padding with hairline separators instead of heavy borders.
- The layout is responsive. On small screens the left rail becomes a floating glass tab bar with three items: Alerts, Workflows, Settings. The Teams and channels sheet opens from the top bar.

## Motion

All motion uses Apple-style springs and easing curves:

```css
--spring: cubic-bezier(0.34, 1.56, 0.64, 1);
--spring-soft: cubic-bezier(0.32, 1.24, 0.4, 1);
--ease-out: cubic-bezier(0.22, 1, 0.36, 1);
```

| Element | Behaviour | Keyframes / technique |
| --- | --- | --- |
| Buttons | Squish to 0.96 on press with a soft expanding ripple | `ripple` animation, spring transforms |
| Toggles and segmented controls | Thumb stretches and slides like a droplet | Spring transition on the thumb |
| Rail and tab indicators | A gliding indicator follows the active item | Measured with `ResizeObserver`, animated with spring easing |
| Menus | Bloom from the trigger point | `menu-bloom` |
| Dialogs | Rise from the tapped button as sheets over a blurred backdrop | `dialog-rise` |
| Tooltips and toasts | Soft pop and drop | `tooltip-pop`, `toast-in` |
| Cards and rows | Lift on hover | Transform and shadow transitions |
| New alerts | Drop in with a glass shimmer | `alert-drop`, `alert-shimmer` |
| "New alerts" pill | Drops in | `pill-drop` |
| Copy button | Morphs into a check mark | Icon and colour transition |
| Deleted rows | Melt away | `row-melt` |
| Page changes | Cross-fade with depth | `route-depth`, `sheet-up` |
| Skeleton loaders | Shimmer sweep | `skeleton-sweep` |
| Login background | Four blurred colour blobs drift slowly | `blob-drift`, 24–34 s loops |

Reduced motion: `prefers-reduced-motion: reduce` makes animations and transitions almost instant, disables ripple spans and blob drift, and turns the login ad into its final scene as a still image with the Replay button. Scroll behaviour becomes `auto`.

## Login page and LoginAd

The login page (`src/pages/LoginPage.jsx`) has:

- A full-screen soft gradient with four blurred drifting blobs (teal, violet, peach, blue).
- A clickable FlowTeams header lockup with a gentle spring lift on hover, and a 72 px logo mark above the card that draws its line once on load with a soft glow (finished still mark under reduced motion).
- A frosted glass card with the eyebrow "Channels + workflow alerts", the title **"Welcome to FlowTeams"** as the page `h1`, a Sign in / Create account segmented toggle with a sliding thumb, and a form that morphs smoothly when the mode changes.
- A self-contained `LoginAd` frame beside the card on desktop and above it on mobile.

The logo is never redrawn by hand. `src/lib/brand.js` holds the geometry (100×100 viewBox, `M18 30h34a14 14 0 0 1 0 28H34a14 14 0 0 0 0 28h48`, radius 23, stroke 9 or 11 at small sizes) and accent stops. `src/components/Logo.jsx` exports `LogoMark` (`color`, `mark`, `mono`) and `Logo`. The master files `public/logo.svg`, `logo-mark.svg`, `logo-mono.svg` and `favicon.svg` come from `scripts/generate-brand-assets.mjs`. The login ad uses the same `LogoMark` component, so its gradient follows the live `--teal → --teal-strong` tokens in both themes.

`LoginAd` (`src/components/LoginAd.jsx`, styles in `src/styles/login-ad.css`) is a scoped, container-query player with no media files and no external requests. Every class, keyframe and custom property is prefixed `fta-`.

- Frame: glass 16:9 player with rounded corners, a hairline border and soft shadow. All type scales with container query units (`cqw`), not the viewport.
- Scenes keep the original ad timing and dark / light / gray alternation, tinted with FlowTeams accent tokens: "Don't have a Microsoft 365 license for workflows?" (with emphasis on Microsoft 365 and license), "Don't worry.", logo and "FlowTeams", "Free." with "Workflow alerts, right inside FlowTeams.", "Just add a webhook." with the POST /webhook to Deploy finished demo, and the closing logo with "FlowTeams." and "Free workflow alerts for your team."
- Motion: word-by-word reveal, logo path drawing itself, demo flow, progress bar inside the frame, and a Replay button. A small Pause/Play control is keyboard reachable.
- Playback: starts after the page is interactive and only while visible; pauses when the tab is hidden or the frame is off-screen; uses one requestAnimationFrame loop with full cleanup on unmount.
- Accessibility: the frame is a `role="region"` with an `aria-label` summary, the ad's headings are non-heading text, visible captions show the active scene's words, and the login form keeps the only `h1`. Only the plain text "Microsoft 365" is used; there are no Microsoft logos or endorsement marks.
- Reduced motion: shows the final scene as a still image with the Replay button and skips all animations.

## Alert post and Adaptive Card specification (v1.0.0)

One alert is one post. Nothing is collapsed. These values come from `src/styles/app.css`, `src/styles/alert-card.css` and `src/styles/cards.css`.

### Post

| Part | Spec |
| --- | --- |
| Container | full width, flex row, 8 px gap, padding `10px 12px 7px` (`9px 10px 6px` at ≤ 640 px), radius 12 px |
| Avatar | 28 px round avatar with workflow initials, top aligned |
| Sender line | **workflow name** in 600 weight + "via Workflows" in tertiary colour, 12.5 px / 18 px line |
| Time | 11.5 px, 18 px line, friendly local time; full UTC date/time in the hover tooltip |
| New pill | small accent pill shown only for alerts that arrived live and have not been seen |
| Card | starts under the sender line, left aligned, one bordered card per alert |
| Actions row | React and Reply, 24 px high, 12 px text, pill hover background, scale 0.96 on press |
| Reaction | "React" becomes active and shows a "👍 1" chip (`reaction-chip`, 22 px high) |
| Reply | opens a 28 px pill input with a small Send button; saved reply shows as "**You** <text>" |

### Payload card

| Part | Spec |
| --- | --- |
| Width | `width: fit-content; max-width: min(640px, 100%); min-width: min(220px, 100%)` (mobile: full available width, no overflow) |
| Background | light: `rgb(245, 245, 247)` (`--fill-2` / Apple system grey 6); dark: `rgb(28, 28, 30)` (`--surface` dark); 1 px hairline border, 14 px radius, 16 px padding |
| Content | **only the payload**: `AdaptiveCardView` for Adaptive Cards, or the text/key-value fallback. No app-added Source, Incident Number, Message, Sent At, ID/copy chip, footer, footer divider, status badge, coloured edge or duplicate-title suppression inside the card |
| Adaptive Card text | rendered by the official `adaptivecards` library from the payload: TextBlock size, weight, colour, subtle, wrap, alignment and spacing; empty TextBlocks stay visible; all lines stay in payload order |
| Splunk On-Call example | five TextBlocks: `On-Call User` 20 px / 700 (Large); `State`, `Team Name`, `Group ID`, `Override User` 16 px / 700 (Medium) with 3 px Small spacing; empty `Override User:` still shown |
| Facts | FactSet two-column label/value grid, values wrap, empty values preserved; no grid lines |
| Actions and inputs | outlined pill buttons for OpenUrl (safe HTTP/HTTPS), ShowCard, ToggleVisibility and Submit; inputs and labels render in place |
| Long text | wraps onto the next line only when too long; nothing is cut with ellipsis or hidden |
| Mobile | 390 px wide: no horizontal overflow; the card fills the post width |

The old compact card overrides in `cards.css` (forced 13 px text, hidden fact values, footer, coloured edge and max-width 480 px) were removed in v1.0.0. Use the live `live-*.png` screenshots in `docs/screenshots/` for the current appearance.

### Shared step flow (`StepFlowPanel`)

- One panel for every progress flow: Send test alert, Run now, Resubmit, Retry delivery, workflow save/edit and feedback.
- Steps run in order from real staged responses. Only the current step spins; a tick appears only on true success; a connecting line fills as the next step starts; later steps are grey.
- After the last tick the panel holds about 1.2 s, fills a drain line along the bottom, then shrinks and fades toward its trigger. Hover or keyboard focus inside pauses the hold; countdown resumes when the pointer leaves or focus moves out.
- Failure stays open: failed step red, short detail message, Retry button; later steps stay grey. X or Escape closes a failed panel; focus returns to the trigger; results are announced in `aria-live`.
- Reduced motion: no shrink/drain animation; the panel fades only and keeps the same hold, pause and failure rules.

## Accessibility

- Status is shown with a text label and a symbol, not colour alone.
- Focus rings use a 2 px system-blue outline with offset.
- All icon-only buttons have both `aria-label` and a `title` tooltip.
- Destructive actions show the word **Delete** (Delete team, Delete channel, Delete workflow, Delete member).
- Menus and dialogs close on Escape and on backdrop click; focus is moved to errors and inputs where useful.
- `aria-pressed` marks active React buttons; `aria-expanded` marks open Reply buttons; the "New alerts" pill is a normal button.
- Reduced motion is respected everywhere.


## Apple HIG foundations and layout update (22 December 2026)

- **Icon set:** Lucide (`lucide-react`), ISC licence, free for commercial use. Lucide is chosen because it is a single consistent 24 px grid outline family with configurable stroke, it maps cleanly to the Apple symbol names used for actions, and it is already bundled. All icons go through the central `src/components/Icon.jsx` component and its `ICONS` map; other files do not import Lucide directly. Sizes are 16, 20 and 24 px (`sm`, `md`, `lg`) with one stroke value (1.75).
- **Colour tokens:** `src/styles/base.css` is the only stylesheet token file; `src/lib/brand.js` holds the fixed logo gradient stops for asset generation. Raw colour values live only in those files. Base tokens define light and dark semantic colours (`--bg`, `--surface`, `--text`, `--text-2`, `--text-3`, `--glass`, `--stroke-2`, accent and status colours) plus fixed palette, swatch and decorative tokens used by the other stylesheets and components. Component code reads tokens at runtime where raw values are required (Adaptive Cards, avatar swatches, theme-color meta).
- **System dark mode:** `ThemeProvider` listens to `prefers-color-scheme` live. There is no saved theme preference and `ThemeToggle` renders nothing. The `meta[name=theme-color]` value follows the active mode.
- **Accessibility:** `prefers-contrast: more` strengthens text, borders and status colours for light and dark separately. `prefers-reduced-transparency: reduce` replaces glass blur with solid elevated surfaces. Reduced-motion rules disable spring and shrink animations (the test-alert panel fades only).
- **Layout:** More section at the bottom of the rail/drawer; login ends with the sign-in card and video; alert cards use a roomy 16–20 px padded layout with two-column facts and full-width long values; Send test alert success panel closes after about 1.2 s, pauses on hover/focus, and stays open with a red failed step and Retry on error.
- **Teams list:** `src/components/TeamsSidebar.jsx` provides team rows with hover "..." menus, indented channels, unread bold, private lock, "See all channels", spring expand/collapse and remembered open state.

## PC-only layout and security surfaces (v1.1.0)

- The desktop layout has a minimum supported width of 1024 px. Mobile and tablet breakpoints, the mobile top bar, the mobile tab bar and the mobile Teams and channels sheet are deleted. Below 1024 px the app renders one frosted card with the FlowTeams logo and the text "FlowTeams is designed for desktop. Please open it on a PC or laptop." Nothing on that notice is interactive. Webhooks and the API are unaffected.
- Keyboard, mouse and trackpad remain the input model: hover states, focus rings, context menus and shortcuts (search, new message, Esc) are unchanged.
- Security UI uses the same Liquid Glass language: frosted cards, spring easing, segmented controls, sheets that bloom from their button, buttons that squish and ripple, and reduced-motion fallbacks. The new styles live in src/styles/security.css.
- Password strength uses a four-step meter under the password field. Sign-in methods, devices, notices and recovery codes use list rows inside glass cards. Admin delete uses a preview sheet with a permanent-delete warning and an animated result line.

## Home dashboard and scoped Liquid Glass (v1.3.0)

- **Scope:** the Liquid Glass treatment is used only on the Home dashboard. All new rules live in `src/styles/home.css` and are scoped to `.home-dashboard` and `.home-*`. Top-bar Back and What's new buttons and the Releases page use the existing shared components and tokens, so every other screen keeps its earlier look.
- **Material:** layered frosted cards with a hairline top highlight, a pointer-following specular edge and a soft depth shadow sit over the existing drifting accent blobs. Icon tiles use the same Lucide icon set (house, bell, workflow nodes, chart, sparkles). Typography uses the Apple system font stack; the welcome line is 40–48 px semibold, labels are 13 px muted, and metric numbers are 28–34 px bold with tabular figures.
- **Motion:** cards stagger in with a spring on the first Home load of a session only (`ft:homeEntered`); metric numbers count up once; the alert sparkline draws once; the system-status dot has a soft pulse; cards tilt slightly toward the pointer; buttons squish and ripple; returning Home cross-fades. Refresh runs every 30 seconds only while the page is visible.
- **Accessibility:** light and dark follow the system; text and numbers keep at least 4.5:1 contrast; `prefers-contrast: more` strengthens edges and text; `prefers-reduced-transparency: reduce` swaps frosted cards for solid surfaces; `prefers-reduced-motion: reduce` removes entrance, count-up, sparkline draw, pulse, tilt and blob drift. Desktop layout minimum is 1024 px.
- **Data:** every card shows only the signed-in user's own data. Unavailable metrics read "Not available"; empty accounts get friendly empty states. The backend endpoint is read-only and sends `Cache-Control: private, max-age=30` and `Vary: Cookie`.

## Reactions, alert notification island and side menu (v1.4.0)

- **Scope:** the new Liquid Glass parts use `src/styles/social.css` and shared semantic colour tokens. All new class names are prefixed (`emoji-`, `island-`, `side-switch`, `owner-badge`, `theme-fade`) so existing screens keep their layout.
- **Emoji reactions:** `src/components/EmojiPicker.jsx` opens a frosted popover that blooms from the React button with a quick row of 8 reactions and a "+" full picker. The full picker has 9 categories (Smileys, People, Animals, Food, Activities, Travel, Objects, Symbols, Flags), a search box, locally stored recents (`ft:emojiRecents`) and 6 skin tones where supported (`ft:emojiTone`). Data is bundled in `shared/emoji-data.js`; emoji use the system emoji font, with no CDN. Reactions are small glass pills with counts and a names-only tooltip; yours are highlighted, and they pop when added. Keyboard: arrows move, Enter selects, Esc closes and returns focus to React. Max 12 different emoji per alert.
- **Alert island:** `src/components/AlertIsland.jsx` is a top-centre Dynamic Island-style pill. It morphs with a spring between compact (status dot, workflow, channel, first line) and expanded (channel, workflow, time, status, severity, up to 6 safe lines, Open / Reply / Mute channel / Dismiss). Links in notification and island text become `[link]`, and all text is escaped. Inline reply has Enter to send, Esc to cancel, a sent checkmark, and an error state with Retry. A queue shows a counter ("1 of N") and a compact "N new alerts" label, with previous/next stepping. Bursts group to at most one new pill per 3 seconds. Auto-dismiss is about 6 seconds and pauses on hover, focus or while replying. It stays hidden for the open channel, while a sheet is open, during maintenance, for muted channels, and when notifications are off. Optional desktop notifications use the Notification API only when the tab is hidden, with permission explained first and a clear message when denied; only Open is offered there, and reply stays in the app. It uses `role="status"` and `aria-live="polite"`.
- **Side menu:** order from the top is Home, teams and channels (Owner badge), then pinned at the bottom-left the Notifications switch, the Dark mode switch and Settings. Switches are 51 x 31 px capsules with a 44 px touch target, `role="switch"`, `aria-checked`, a stretching knob with spring motion, green when on, labels with bell and moon icons, and visible focus. Collapsed, they are icon buttons with state tooltips. Notification preference saves with one small write and mirrors locally. Dark mode starts from the system setting, mirrors to `localStorage` (`ft:theme`) and applies in `index.html` before first paint (no flash); the per-account server setting is applied by `ThemeUserSync`; Settings > Appearance has "Use system setting". Every colour stays a semantic token, with a smooth cross-fade on change.
- **Motion and accessibility:** spring morphs, popover bloom, button squish/ripple, reaction pop. `prefers-reduced-motion: reduce` replaces them with a simple fade; `prefers-reduced-transparency: reduce` uses solid surfaces; contrast stays at least 4.5:1. Desktop minimum stays 1024 px.

## React Bits components (v1.5.0)

Six React Bits components (MIT with Commons Clause, see [THIRD_PARTY.md](THIRD_PARTY.md)) are local files in `src/components/ui/`. All colours come from one adapter hook, `useThemeTokens()` in `src/components/ui/theme-tokens.js`, which returns CSS custom-property strings and subscribes to the app theme, so light/dark and system changes update every component without a reload.

| Component | Used for | Props used |
| --- | --- | --- |
| SpotlightCard | Profile card in the profile menu, Settings > Profile and About me | `spotlightColor` = accent, `intensity` 0.15, `spotlightSize` 240, `softness` 0.7, `shape` circle, `borderGlow` 0.6, `proximity` 80, `smoothing` 0.3, `flare`, `grain` 0, `ambient` false, `--spotlight-card-surface` = translucent glass, `--spotlight-card-border` = stroke, radius 22 px |
| Stepper | New-account onboarding (lazy chunk) and Replay setup guide | `indicator="numbers"`, `orientation="horizontal"`, `transition="slide"`, `linear`, `frame`, `radius` 24, `width` 560, `accentColor` = accent, `theme`, `completedContent`, `nextButtonProps.disabled` |
| StatusMark | Step flows, workflow rows, run history, admin checks, Home health, onboarding test alert | `state` (pending/running/done/failed/cancelled), `size` (sm/md), `strike` (off for workflow names and history), `label` text always shown |
| SquishSwitch | Every toggle via `src/components/ui/Switch.jsx` | 51 x 31, radius 15.5, `checked` (optimistic) with rollback on error, `tone` (success green for notifications, accent for dark mode), neutral off track, extended hit area |
| HoldButton | Sign out, destructive confirmations, Publish/Maintenance, Send feedback | Click starts the fill (700 ms Sign out, up to 1000 ms destructive), second click or Esc cancels and rolls back, `onHold` fires only on completion; body = neutral surface, fill = danger red / accent / success green, text colours for 4.5:1 |
| CodeSlots | All 6-digit one-time code entry (lazy chunk) via `src/components/OtpInput.jsx` | `length` 6, numeric, autofocus, paste, `autocomplete="one-time-code"`, `onComplete`, `status` idle/success/error, `mask` false, `slotSize` 48, `gap` 6, `radius` 12; accent = success green, digits/caret = label, slot = neutral fill, danger = danger red |

Colour mapping: done/success = `--green`, failed/danger = `--red`, running/pending = label colour, surfaces = glass tokens, separators = `--stroke`, accent = `--teal-strong` / accent token. Status always shows text next to colour.

Accessibility and security: reduced motion keeps each component's fallback; `prefers-reduced-transparency: reduce` swaps blur for solid elevated surfaces; `prefers-contrast: more` strengthens edges and text; focus rings stay visible; desktop minimum 1024 px. Icons use the app's `Icon` set (no HugeIcons). Data-URL images were replaced by local files `public/ui-noise.svg`, `public/ui-wave-right.svg` and `public/ui-wave-up.svg`. CSP and Trusted Types are unchanged. No page load writes to the database; onboarding keeps progress in `localStorage` (`ft:onboarding:<userId>`) and writes the single `onboarded` flag when setup completes or is skipped.

Bundle (production build): before this work `index-Dvg_6-TQ.js` 585.16 kB (gzip 178.98 kB) and CSS 272.23 kB (gzip 45.97 kB). After: `index` JS 621.22 kB (gzip 190.72 kB), CSS 282.46 kB (gzip 47.85 kB), plus one shared `motion` chunk 177.25 kB (gzip 62.36 kB) and lazy `Stepper` 9.94 kB (gzip 3.78 kB) and `CodeSlots` 7.69 kB (gzip 3.47 kB) loaded only when used. Worker 547.2 kB.
