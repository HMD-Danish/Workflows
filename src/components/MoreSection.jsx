import React, { useId } from 'react';
import { Info, Linkedin, MessageSquareHeart, Share2 } from 'lucide-react';
import { cx } from '../lib/utils.js';

export const LINKEDIN_PROFILE_URL = 'https://www.linkedin.com/in/hakeem-mohammad-danish-631188324/';
export const SITE_SHARE_URL = 'https://workflows.freebuff.site/';
export const LINKEDIN_SHARE_URL = `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(SITE_SHARE_URL)}`;
export const APP_VERSION = '1.0.0';

/**
 * The small "More" menu at the bottom of the side menu and the mobile drawer.
 * In the collapsed rail it shows icons only, with native tooltips via title.
 */
export default function MoreSection({ onFeedback, onAbout, className = '' }) {
  const titleId = useId();
  const items = [
    { key: 'feedback', label: 'Give feedback', icon: MessageSquareHeart, type: 'button', onClick: onFeedback },
    {
      key: 'linkedin',
      label: 'Connect on LinkedIn',
      icon: Linkedin,
      type: 'link',
      href: LINKEDIN_PROFILE_URL,
      external: true,
    },
    {
      key: 'share',
      label: 'Share on LinkedIn',
      icon: Share2,
      type: 'link',
      href: LINKEDIN_SHARE_URL,
      external: true,
    },
    { key: 'about', label: 'About me', icon: Info, type: 'button', onClick: onAbout },
  ];

  return (
    <section className={cx('more-section', className)} aria-labelledby={titleId}>
      <h2 id={titleId} className="more-title">More</h2>
      <div className="more-list">
        {items.map((item) => {
          const Icon = item.icon;
          const content = (
            <>
              <span className="more-icon" aria-hidden="true"><Icon size={17} strokeWidth={1.9} /></span>
              <span className="more-label">{item.label}</span>
            </>
          );
          if (item.type === 'link') {
            return (
              <a
                key={item.key}
                className="more-item"
                href={item.href}
                target="_blank"
                rel={item.external ? 'noopener noreferrer' : undefined}
                title={item.label}
                aria-label={item.label}
                data-tooltip={item.label}
              >
                {content}
              </a>
            );
          }
          return (
            <button
              key={item.key}
              type="button"
              className="more-item"
              onClick={item.onClick}
              title={item.label}
              aria-label={item.label}
              data-tooltip={item.label}
            >
              {content}
            </button>
          );
        })}
      </div>
    </section>
  );
}
