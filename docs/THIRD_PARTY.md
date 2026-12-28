# Third-party notices

FlowTeams uses the following third-party software and assets.

## React Bits components

Source: https://github.com/DavidHDev/react-bits (folders `src/content/Components` and `src/content/Micro`).

Licence: **MIT License with the Commons Clause License Condition v1.0**

Copyright (c) 2026 David Haz

The MIT License gives permission to use, copy, modify, merge, publish, distribute, sublicense and sell copies of the software, subject to including the copyright and permission notice. The Commons Clause condition adds one limit: you may not sell, sublicense or redistribute the components themselves (or a product whose main value is the components). Using the components inside an application, including a commercial application, is allowed.

The full licence text is in the React Bits repository (`LICENSE.md`):
https://github.com/DavidHDev/react-bits/blob/main/LICENSE.md

### Components used in FlowTeams

The components were copied into the app as local files and adapted for the app's theme tokens, icons, security policy and accessibility rules. They are not distributed as a separate component library or sold.

| Component | Local files | Notes |
| --- | --- | --- |
| SpotlightCard | `src/components/ui/SpotlightCard.jsx`, `SpotlightCard.css` | Used for the profile card. Grain image is `public/ui-noise.svg` (local static file). |
| Stepper | `src/components/ui/Stepper.jsx`, `Stepper.css` | Loaded lazily. Arrows and ticks use the app's `Icon` set instead of HugeIcons. |
| StatusMark | `src/components/ui/StatusMark.jsx`, `StatusMark.css` | Uses `motion`. |
| SquishSwitch | `src/components/ui/SquishSwitch.jsx`, `SquishSwitch.css` | Uses `motion`. Wrapped by `src/components/ui/Switch.jsx`. |
| HoldButton | `src/components/ui/HoldButton.jsx`, `HoldButton.css` | Adapted to click-to-confirm with click/Escape cancel. Wave/mask images are local static files `public/ui-wave-right.svg` and `public/ui-wave-up.svg`. |
| CodeSlots | `src/components/ui/CodeSlots.jsx`, `CodeSlots.css` | Loaded lazily, wrapped by `src/components/OtpInput.jsx`. Tick icon uses the app's `Icon` set. |

The copyright and permission notice above applies to all six components and their adapted versions.

## Other libraries

- React and React DOM — MIT License
- Vite — MIT License
- `lucide-react` icons — ISC License
- `motion` (Framer Motion) — MIT License
- `adaptivecards` — MIT License
- `markdown-it` — MIT License
