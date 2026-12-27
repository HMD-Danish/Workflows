import React from 'react';
import { renderSafeMarkdown } from '../../shared/safe-markdown.js';
import { RELEASE_CATEGORIES } from '../../shared/release-policy.js';

export function SafeMarkdown({ text, className = '' }) {
  const html = renderSafeMarkdown(text);
  if (!html) return null;
  return <div className={`release-markdown ${className}`.trim()} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function formatReleaseDate(value) {
  if (!value) return '';
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  } catch {
    return String(value);
  }
}

export default function ReleaseNotes({ release, compact = false }) {
  if (!release) return null;
  const groups = RELEASE_CATEGORIES
    .map(({ key, label }) => ({ key, label, items: (release.items || []).filter((item) => item.category === key) }))
    .filter((group) => group.items.length > 0);
  return (
    <article className={`release-notes ${compact ? 'is-compact' : ''}`.trim()}>
      <header className="release-notes-head">
        <div>
          <p className="release-version">Version {release.version}</p>
          <h3>{release.title || `What's new in v${release.version}`}</h3>
        </div>
        {release.date && <p className="release-date">{formatReleaseDate(release.date)}</p>}
      </header>
      {groups.map((group) => (
        <section key={group.key} className={`release-group is-${group.key}`} aria-label={group.label}>
          <h4>{group.label}</h4>
          <ul>
            {group.items.map((item, index) => (
              <li key={`${group.key}-${index}`}>
                <span className="release-item-text">{item.text}</span>
                {item.description && <SafeMarkdown text={item.description} />}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </article>
  );
}
