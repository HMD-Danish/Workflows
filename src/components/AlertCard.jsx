import React from 'react';
import { cx, formatFriendlyLocal, formatFullUtc } from '../lib/utils.js';
import AdaptiveCardView from './AdaptiveCardView.jsx';

/**
 * One alert post body: sender line, optional New pill, then exactly one bordered
 * card with only the payload's Adaptive Card (or the fallback text/list layout).
 * No app fields, copy buttons, footer or status badge are added inside the card.
 */
export default function AlertCard({ alert, onSubmit, isNew = false }) {
  const source = alert.workflowName || '';
  const sentAt = alert.createdAt ? new Date(Number(alert.createdAt)) : null;
  const sentValid = sentAt && !Number.isNaN(sentAt.getTime());
  const hasCard = Boolean(alert.card && typeof alert.card === 'object');
  const fallbackText = String(alert.details || alert.title || '').trim();

  return (
    <div className="alert-post-wrap" data-testid="alert-post-body">
      <header className="alert-post-head">
        <span className="alert-sender"><strong>{source}</strong> via Workflows</span>
        {sentValid && (
          <>
            <span className="alert-meta-sep" aria-hidden="true">·</span>
            <time
              className="alert-time"
              dateTime={sentAt.toISOString()}
              title={formatFullUtc(alert.createdAt)}
            >
              {formatFriendlyLocal(alert.createdAt)}
            </time>
          </>
        )}
        {isNew && <span className="alert-new-pill">New</span>}
      </header>

      <div className={cx('alert-card', `status-${alert.status || 'triggered'}`)} data-testid="alert-card">
        {hasCard ? (
          <AdaptiveCardView
            card={alert.card}
            onSubmit={onSubmit}
            ariaLabel="Alert card"
          />
        ) : (
          <p className="alert-fallback-text">{fallbackText || 'No card content was included in this payload.'}</p>
        )}
      </div>
    </div>
  );
}
