import { useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from './utils.js';

/**
 * Droplet-style tab indicator: the pill stretches across the gap between the
 * old and new tab, then settles. Shared by Settings team tabs and Admin tabs.
 */
export function useDropletTabs(dep) {
  const ref = useRef(null);
  const prevRef = useRef(null);

  useLayoutEffect(() => {
    const wrap = ref.current;
    if (!wrap) return undefined;
    wrap.classList.add('droplet-tabs');
    let pill = [...wrap.children].find((child) => child.classList?.contains('tab-droplet'));
    if (!pill) {
      pill = document.createElement('span');
      pill.className = 'tab-droplet';
      pill.setAttribute('aria-hidden', 'true');
      wrap.prepend(pill);
    }

    const measure = (animate = true) => {
      const active = wrap.querySelector('[role="tab"][aria-selected="true"]');
      if (!active) {
        pill.style.opacity = '0';
        return;
      }
      const wrapRect = wrap.getBoundingClientRect();
      const activeRect = active.getBoundingClientRect();
      const next = {
        left: activeRect.left - wrapRect.left - wrap.clientLeft + wrap.scrollLeft,
        top: activeRect.top - wrapRect.top - wrap.clientTop + wrap.scrollTop,
        width: activeRect.width,
        height: activeRect.height,
      };
      const prev = prevRef.current;
      const moved = prev && (
        prev.left !== next.left || prev.top !== next.top
        || prev.width !== next.width || prev.height !== next.height
      );
      if (animate && moved && !prefersReducedMotion()) {
        const left = Math.min(prev.left, next.left);
        const top = Math.min(prev.top, next.top);
        const right = Math.max(prev.left + prev.width, next.left + next.width);
        const bottom = Math.max(prev.top + prev.height, next.top + next.height);
        pill.getAnimations?.().forEach((animation) => animation.cancel());
        pill.animate([
          { left: `${prev.left}px`, top: `${prev.top}px`, width: `${prev.width}px`, height: `${prev.height}px` },
          { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px`, offset: 0.45 },
          { left: `${next.left}px`, top: `${next.top}px`, width: `${next.width}px`, height: `${next.height}px` },
        ], { duration: 560, easing: 'cubic-bezier(.3,.9,.3,1)' });
      }
      pill.style.left = `${next.left}px`;
      pill.style.top = `${next.top}px`;
      pill.style.width = `${next.width}px`;
      pill.style.height = `${next.height}px`;
      pill.style.opacity = '1';
      prevRef.current = next;
    };

    measure(true);
    const observer = new ResizeObserver(() => measure(false));
    observer.observe(wrap);
    if (wrap.parentElement) observer.observe(wrap.parentElement);
    const onResize = () => measure(false);
    window.addEventListener('resize', onResize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [dep]);

  return ref;
}
