import React, { useId } from 'react';
import { Link } from 'react-router-dom';
import {
  LOGO_GRADIENT, LOGO_PATH, LOGO_RADIUS, LOGO_SMALL_STROKE, LOGO_STOPS, LOGO_STROKE, LOGO_VIEWBOX,
} from '../lib/brand.js';
import { cx } from '../lib/utils.js';

function a11yProps(label) {
  return label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' };
}

/**
 * The FlowTeams logo mark. One component for every screen and the login ad.
 * variant="color" uses the app accent gradient; "mark" is the line only;
 * "mono" is a single-colour rounded square with the line cut out.
 */
export function LogoMark({
  size = 30,
  variant = 'color',
  draw = false,
  glow = false,
  label = '',
  className = '',
}) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const gradId = `ft-logo-grad-${uid}`;
  const maskId = `ft-logo-mono-mask-${uid}`;
  const strokeWidth = size <= 20 ? LOGO_SMALL_STROKE : LOGO_STROKE;
  const classes = cx(
    'brand-logo',
    `brand-logo-${variant}`,
    draw && 'is-drawing',
    glow && 'is-glowing',
    className,
  );
  const common = {
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: LOGO_VIEWBOX,
    width: size,
    height: size,
    className: classes,
    focusable: 'false',
    ...a11yProps(label),
  };

  if (variant === 'mark') {
    return (
      <svg {...common}>
        <path
          className="brand-logo-path"
          d={LOGO_PATH}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (variant === 'mono') {
    return (
      <svg {...common}>
        <defs>
          <mask id={maskId}>
            <rect width="100" height="100" fill="#ffffff" />
            <path
              d={LOGO_PATH}
              fill="none"
              stroke="#000000"
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </mask>
        </defs>
        <rect width="100" height="100" rx={LOGO_RADIUS} fill="currentColor" mask={`url(#${maskId})`} />
      </svg>
    );
  }

  return (
    <svg {...common}>
      <defs>
        <linearGradient
          id={gradId}
          x1={LOGO_GRADIENT.x1}
          y1={LOGO_GRADIENT.y1}
          x2={LOGO_GRADIENT.x2}
          y2={LOGO_GRADIENT.y2}
        >
          <stop offset={LOGO_STOPS[0].offset} style={{ stopColor: `var(--teal, ${LOGO_STOPS[0].light})` }} />
          <stop offset={LOGO_STOPS[1].offset} style={{ stopColor: `var(--teal-strong, ${LOGO_STOPS[1].light})` }} />
        </linearGradient>
      </defs>
      <rect width="100" height="100" rx={LOGO_RADIUS} fill={`url(#${gradId})`} />
      <path
        className="brand-logo-path"
        d={LOGO_PATH}
        fill="none"
        stroke="#ffffff"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Brand lockup: mark in a small rounded square with the FlowTeams wordmark
 * on wide screens. Pass to="/..." to make it a home link with a spring lift.
 */
export function Logo({ compact = false, to = null, size = 30, className = '' }) {
  const classes = cx('logo', compact && 'logo-compact', to && 'logo-link', className);
  const content = (
    <>
      <LogoMark size={size} variant="color" className="logo-mark" />
      {!compact && <span className="logo-word">Flow<span>Teams</span></span>}
    </>
  );
  if (to) {
    return (
      <Link to={to} className={classes} aria-label="FlowTeams home">
        {content}
      </Link>
    );
  }
  return <span className={classes}>{content}</span>;
}

export default Logo;
