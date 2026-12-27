import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon.jsx';
import { cx, prefersReducedMotion } from '../lib/utils.js';
import {
  EMOJI_CATEGORIES, QUICK_REACTION_EMOJIS, SKIN_TONES, applySkinTone, searchEmojis,
} from '../../shared/emoji-data.js';

const RECENT_KEY = 'ft:emojiRecent';
const TONE_KEY = 'ft:emojiTone';

function readRecent() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(list) ? list.filter((item) => typeof item === 'string').slice(0, 16) : [];
  } catch { return []; }
}

function readTone() {
  try { return localStorage.getItem(TONE_KEY) || ''; } catch { return ''; }
}

/**
 * Apple-style frosted popover that blooms from the React button.
 * Quick row of 8 common reactions + a "+" button that opens the full picker:
 * categories, search, recently used and skin-tone choice.
 */
export default function EmojiPicker({ open, anchorEl, onPick, onClose, onRecentPick }) {
  const panelRef = useRef(null);
  const searchRef = useRef(null);
  const [pos, setPos] = useState(null);
  const [full, setFull] = useState(false);
  const [category, setCategory] = useState(EMOJI_CATEGORIES[0].id);
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState(readRecent);
  const [tone, setTone] = useState(readTone);

  useEffect(() => {
    if (!open) return;
    setFull(false);
    setQuery('');
    setRecent(readRecent());
    setTone(readTone());
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !anchorEl) { setPos(null); return undefined; }
    const update = () => {
      const anchor = anchorEl.getBoundingClientRect();
      const panel = panelRef.current;
      const width = panel?.offsetWidth || 336;
      const height = panel?.offsetHeight || 280;
      let left = anchor.left + anchor.width / 2 - width / 2;
      left = Math.max(8, Math.min(window.innerWidth - width - 8, left));
      let top = anchor.top - height - 10;
      let originY = 'bottom';
      if (top < 8) {
        top = anchor.bottom + 10;
        originY = 'top';
      }
      const originX = Math.max(0, Math.min(width, anchor.left + anchor.width / 2 - left));
      const originYPx = originY === 'bottom'
        ? Math.max(0, Math.min(height, anchor.top - top))
        : Math.max(0, Math.min(height, anchor.bottom - top));
      setPos({ left, top, originX, originYPx });
    };
    update();
    const raf = requestAnimationFrame(update);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, anchorEl, full, category, query]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (panelRef.current?.contains(event.target)) return;
      if (anchorEl?.contains?.(event.target)) return;
      onClose?.();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open, anchorEl, onClose]);

  useEffect(() => {
    if (open && full) {
      const timer = setTimeout(() => searchRef.current?.focus({ preventScroll: true }), 30);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [open, full]);

  const gridEmojis = useMemo(() => {
    if (query.trim()) return searchEmojis(query, tone).slice(0, 96);
    const found = EMOJI_CATEGORIES.find((item) => item.id === category);
    return (found?.emojis || []).map((item) => ({ ...item, emoji: applySkinTone(item.e, tone, item.tone) }));
  }, [query, category, tone]);

  const pick = (emoji) => {
    const next = [emoji, ...recent.filter((item) => item !== emoji)].slice(0, 16);
    setRecent(next);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* storage is optional */ }
    onPick?.(emoji);
    onClose?.();
  };

  const chooseTone = (value) => {
    setTone(value);
    try { localStorage.setItem(TONE_KEY, value); } catch { /* storage is optional */ }
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose?.();
      try { anchorEl?.focus?.({ preventScroll: true }); } catch { /* ignore */ }
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const target = event.target;
    if (target instanceof HTMLInputElement) return;
    const items = [...(panelRef.current?.querySelectorAll('[data-emoji-btn]') || [])];
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement);
    const cols = full ? 8 : 9;
    let next = 0;
    if (event.key === 'ArrowRight') next = index < 0 ? 0 : (index + 1) % items.length;
    else if (event.key === 'ArrowLeft') next = index <= 0 ? items.length - 1 : index - 1;
    else if (event.key === 'ArrowDown') next = index < 0 ? 0 : Math.min(items.length - 1, index + cols);
    else if (event.key === 'ArrowUp') next = index < 0 ? 0 : Math.max(0, index - cols);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    event.preventDefault();
    items[next]?.focus();
  };

  if (!open) return null;

  return createPortal(
    <div
      ref={panelRef}
      className={cx('emoji-popover glass', full && 'is-full', !pos && 'is-unpositioned')}
      role="dialog"
      aria-label="Choose an emoji reaction"
      style={{
        left: pos?.left ?? -9999,
        top: pos?.top ?? -9999,
        '--bloom-x': `${pos?.originX ?? 60}px`,
        '--bloom-y': `${pos?.originYPx ?? 28}px`,
      }}
      onKeyDown={onKeyDown}
    >
      <div className="emoji-quick" role="group" aria-label="Quick reactions">
        {QUICK_REACTION_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            data-emoji-btn
            className="emoji-cell"
            onClick={() => pick(emoji)}
            title={`React with ${emoji}`}
            aria-label={`React with ${emoji}`}
          >
            {emoji}
          </button>
        ))}
        <button
          type="button"
          data-emoji-btn
          className={cx('emoji-cell emoji-more', full && 'is-active')}
          onClick={() => setFull((value) => !value)}
          title={full ? 'Show quick reactions' : 'More emoji'}
          aria-label={full ? 'Show quick reactions' : 'More emoji'}
          aria-expanded={full}
        >
          <Icon name={full ? 'ChevronDown' : 'Plus'} size={16} />
        </button>
      </div>

      {full && (
        <div className="emoji-full">
          <div className="emoji-search">
            <Icon name="Search" size={15} />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search emoji"
              aria-label="Search emoji"
            />
          </div>

          <div className="emoji-tone-row" role="group" aria-label="Skin tone">
            <span className="emoji-tone-label">Skin tone</span>
            {SKIN_TONES.map((item) => (
              <button
                key={item.id || 'default'}
                type="button"
                className={cx('emoji-tone', tone === item.id && 'is-active')}
                onClick={() => chooseTone(item.id)}
                aria-pressed={tone === item.id}
                title={item.label}
                aria-label={`Skin tone: ${item.label}`}
              >
                {item.id ? applySkinTone('👋', item.id, true) : '👋'}
              </button>
            ))}
          </div>

          {!query.trim() && (
            <div className="emoji-cats" role="tablist" aria-label="Emoji categories">
              {EMOJI_CATEGORIES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={category === item.id}
                  className={cx('emoji-cat', category === item.id && 'is-active')}
                  onClick={() => setCategory(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}

          {!query.trim() && recent.length > 0 && (
            <div className="emoji-recent">
              <span className="emoji-section-label">Recently used</span>
              <div className="emoji-grid is-recent">
                {recent.map((emoji) => (
                  <button
                    key={`recent-${emoji}`}
                    type="button"
                    data-emoji-btn
                    className="emoji-cell"
                    onClick={() => { onRecentPick?.(emoji); onClose?.(); }}
                    aria-label={`Recently used ${emoji}`}
                    title="Recently used"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="emoji-grid" role="group" aria-label={query.trim() ? 'Search results' : EMOJI_CATEGORIES.find((item) => item.id === category)?.label}>
            {gridEmojis.map((item) => (
              <button
                key={`${item.e}-${item.emoji}`}
                type="button"
                data-emoji-btn
                className="emoji-cell"
                onClick={() => pick(item.emoji)}
                title={item.n}
                aria-label={item.n}
              >
                {item.emoji}
              </button>
            ))}
            {gridEmojis.length === 0 && <p className="emoji-empty">No emoji match that search.</p>}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}

export function burstEmoji(anchorEl) {
  if (!anchorEl || prefersReducedMotion()) return;
  anchorEl.animate?.(
    [{ transform: 'scale(1)' }, { transform: 'scale(0.9)' }, { transform: 'scale(1.08)' }, { transform: 'scale(1)' }],
    { duration: 320, easing: 'cubic-bezier(.34,1.56,.64,1)' },
  );
}
