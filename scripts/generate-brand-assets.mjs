import { mkdir, writeFile } from 'node:fs/promises';
import {
  LOGO_GRADIENT, LOGO_PATH, LOGO_RADIUS, LOGO_SMALL_STROKE, LOGO_STOPS, LOGO_STROKE, LOGO_VIEWBOX,
} from '../src/lib/brand.js';

const stops = LOGO_STOPS.map((stop) => `<stop offset="${stop.offset}" stop-color="${stop.light}"/>`).join('');

function gradient(id) {
  return `<linearGradient id="${id}" x1="${LOGO_GRADIENT.x1}" y1="${LOGO_GRADIENT.y1}" x2="${LOGO_GRADIENT.x2}" y2="${LOGO_GRADIENT.y2}">${stops}</linearGradient>`;
}

const logo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${LOGO_VIEWBOX}" role="img" aria-label="FlowTeams logo">
  <defs>${gradient('ft-logo-gradient')}</defs>
  <rect width="100" height="100" rx="${LOGO_RADIUS}" fill="url(#ft-logo-gradient)"/>
  <path d="${LOGO_PATH}" fill="none" stroke="#ffffff" stroke-width="${LOGO_STROKE}" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;

const logoMark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${LOGO_VIEWBOX}" role="img" aria-label="FlowTeams logo mark">
  <path d="${LOGO_PATH}" fill="none" stroke="currentColor" stroke-width="${LOGO_STROKE}" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;

const logoMono = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${LOGO_VIEWBOX}" role="img" aria-label="FlowTeams logo">
  <defs>
    <mask id="ft-logo-mono-mask">
      <rect width="100" height="100" fill="#ffffff"/>
      <path d="${LOGO_PATH}" fill="none" stroke="#000000" stroke-width="${LOGO_STROKE}" stroke-linecap="round" stroke-linejoin="round"/>
    </mask>
  </defs>
  <rect width="100" height="100" rx="${LOGO_RADIUS}" fill="currentColor" mask="url(#ft-logo-mono-mask)"/>
</svg>
`;

const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${LOGO_VIEWBOX}">
  <defs>${gradient('ft-favicon-gradient')}</defs>
  <rect width="100" height="100" rx="${LOGO_RADIUS}" fill="url(#ft-favicon-gradient)"/>
  <path d="${LOGO_PATH}" fill="none" stroke="#ffffff" stroke-width="${LOGO_SMALL_STROKE}" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;

await mkdir('public', { recursive: true });
await writeFile('public/logo.svg', logo);
await writeFile('public/logo-mark.svg', logoMark);
await writeFile('public/logo-mono.svg', logoMono);
await writeFile('public/favicon.svg', favicon);

console.log('Wrote public/logo.svg, public/logo-mark.svg, public/logo-mono.svg, public/favicon.svg');
