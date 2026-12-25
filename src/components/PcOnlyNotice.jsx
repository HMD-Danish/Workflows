import React from 'react';
import { LogoMark } from './Logo.jsx';

/** Full-page notice shown below 1024 px. Nothing here is interactive. */
export default function PcOnlyNotice() {
  return (
    <div className="pc-only-notice" role="note" aria-label="Desktop only notice">
      <div className="pc-only-card glass">
        <LogoMark size={64} variant="color" label="FlowTeams logo" />
        <h1>FlowTeams is designed for desktop.</h1>
        <p>Please open it on a PC or laptop.</p>
      </div>
    </div>
  );
}
