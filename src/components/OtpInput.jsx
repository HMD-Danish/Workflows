import React, { lazy, Suspense } from 'react';
import { useThemeTokens } from './ui/theme-tokens.js';

// CodeSlots (React Bits, MIT + Commons Clause) is loaded lazily as a separate chunk.
const CodeSlots = lazy(() => import('./ui/CodeSlots.jsx'));

/**
 * One-time code entry for the app. Six digits, numeric, autofocus, paste and
 * autocomplete="one-time-code". Colours come from the theme tokens.
 */
export default function OtpInput({
  value,
  onChange,
  onComplete,
  status = 'idle',
  disabled = false,
  autoFocus = false,
  ariaLabel = 'Six-digit code',
  className = '',
}) {
  const tokens = useThemeTokens();
  return (
    <Suspense fallback={<span className={`otp-fallback${className ? ` ${className}` : ''}`} aria-hidden="true" />}>
      <CodeSlots
        length={6}
        value={value}
        onChange={onChange}
        onComplete={onComplete}
        status={status}
        disabled={disabled}
        autoFocus={autoFocus}
        mask={false}
        caret
        accentColor={tokens.success}
        inkColor={tokens.label}
        slotColor={tokens.fill}
        digitColor={tokens.label}
        dangerColor={tokens.danger}
        slotSize={48}
        gap={6}
        radius={12}
        ariaLabel={ariaLabel}
        className={className}
      />
    </Suspense>
  );
}
