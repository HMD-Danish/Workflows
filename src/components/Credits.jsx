import React from 'react';
import { Linkedin, MessageSquareHeart, Share2 } from 'lucide-react';
import { cx } from '../lib/utils.js';

export const LINKEDIN_PROFILE_URL = 'https://www.linkedin.com/in/hakeem-mohammad-danish-631188324/';
export const SITE_SHARE_URL = 'https://workflows.freebuff.site/';
export const LINKEDIN_SHARE_URL = `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(SITE_SHARE_URL)}`;

/**
 * Credits line with the LinkedIn profile and share buttons.
 * Used on the login footer, in Settings > About and in the app footer.
 */
export default function Credits({ showFeedback = false, onFeedback = undefined, className = '' }) {
  return (
    <div className={cx('credits', className)}>
      <p className="credits-line">
        Designed and built by <strong>Hakeem Mohammad Danish</strong>, Cloud Infrastructure Services, Cognizant
      </p>
      <p className="credits-note">Personal project, not an official Cognizant product.</p>
      <div className="credits-actions">
        <a
          className="credits-btn credits-btn-primary"
          href={LINKEDIN_PROFILE_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Linkedin size={15} aria-hidden="true" />
          <span>Connect on LinkedIn</span>
        </a>
        <a
          className="credits-btn"
          href={LINKEDIN_SHARE_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Share2 size={15} aria-hidden="true" />
          <span>Share on LinkedIn</span>
        </a>
        {showFeedback && onFeedback && (
          <button type="button" className="credits-btn" onClick={onFeedback}>
            <MessageSquareHeart size={15} aria-hidden="true" />
            <span>Give feedback</span>
          </button>
        )}
      </div>
    </div>
  );
}
