import React from 'react';
import SquishSwitch from './SquishSwitch.jsx';
import { useThemeTokens } from './theme-tokens.js';

/**
 * The one switch used across FlowTeams. Wraps the React Bits SquishSwitch with
 * Apple dimensions (51 x 31, radius 15.5) and the app's theme tokens.
 * tone="success" is the Apple-style green for Notifications; "danger" is red.
 */
export default function Switch({
  checked,
  onChange,
  label = '',
  ariaLabel,
  disabled = false,
  tone = 'accent',
  id,
  className = '',
  showLabel = false,
}) {
  const tokens = useThemeTokens();
  const onColor = tone === 'success' ? tokens.success : tone === 'danger' ? tokens.danger : tokens.accent;
  return (
    <SquishSwitch
      id={id}
      checked={Boolean(checked)}
      onChange={onChange}
      label={showLabel ? label : ''}
      ariaLabel={ariaLabel || label || 'Toggle'}
      disabled={disabled}
      trackColor="color-mix(in srgb, var(--text-3) 38%, transparent)"
      trackOnColor={onColor}
      thumbColor={tokens.white}
      thumbOnColor={tokens.white}
      width={51}
      height={31}
      radius={15.5}
      className={className}
    />
  );
}
