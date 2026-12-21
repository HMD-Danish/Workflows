// Single source of truth for the FlowTeams logo geometry and app accent stops.
// The master SVG files in public/ are generated from these values by
// scripts/generate-brand-assets.mjs; Logo.jsx draws from the same values.

export const LOGO_VIEWBOX = '0 0 100 100';
export const LOGO_PATH = 'M18 30h34a14 14 0 0 1 0 28H34a14 14 0 0 0 0 28h48';
export const LOGO_RADIUS = 23;
export const LOGO_STROKE = 9;
export const LOGO_SMALL_STROKE = 11;

// Top-left to bottom-right, matching the 145deg gradient used in LoginAd.
export const LOGO_GRADIENT = { x1: '0.08', y1: '0', x2: '0.92', y2: '1' };

// Light values for static SVG/PNG assets. The Logo component uses the live
// --teal and --teal-strong tokens so light and dark modes stay identical to
// the retinted video logo.
export const LOGO_STOPS = [
  { offset: '0', light: '#007aff', dark: '#0a84ff' },
  { offset: '1', light: '#0071e3', dark: '#007aff' },
];
