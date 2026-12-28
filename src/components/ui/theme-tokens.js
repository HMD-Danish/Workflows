import { useMemo } from 'react';
import { useTheme } from '../../lib/context.jsx';

/**
 * Reads the app's semantic theme tokens for the React Bits components.
 * Returns CSS custom-property references, so a light/dark change updates every
 * component without a reload. The hook subscribes to the theme context so any
 * JS-side colour maths also re-runs when the theme changes.
 */
export function useThemeTokens() {
  const { mode, pref } = useTheme();
  return useMemo(() => ({
    mode,
    pref,
    accent: 'var(--teal)',
    accentStrong: 'var(--teal-strong)',
    accentDeep: 'var(--teal-deep)',
    accentSoft: 'var(--teal-soft)',
    accentLine: 'var(--teal-line)',
    success: 'var(--green)',
    successText: 'var(--green-text)',
    successBg: 'var(--green-bg)',
    danger: 'var(--red)',
    dangerText: 'var(--red-text)',
    dangerBg: 'var(--red-bg)',
    label: 'var(--text)',
    label2: 'var(--text-2)',
    label3: 'var(--text-3)',
    surface: 'var(--surface)',
    glass: 'var(--glass)',
    glassStrong: 'var(--glass-strong)',
    fill: 'var(--glass-inset)',
    separator: 'var(--stroke-2)',
    stroke: 'var(--stroke)',
    white: 'var(--white)',
    shadow: 'var(--shadow)',
    shadowLift: 'var(--shadow-lift)',
  }), [mode, pref]);
}
