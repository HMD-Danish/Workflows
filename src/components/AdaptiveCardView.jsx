import React, { useEffect, useRef, useState } from 'react';
import * as AdaptiveCards from 'adaptivecards';
import markdownit from 'markdown-it';
import { useTheme } from '../lib/context.jsx';

// Adaptive Cards v3 leaves Markdown rendering to the host and looks for window.markdownit.
function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  if (!/^https?:\/\//i.test(value.trim())) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

if (typeof window !== 'undefined' && !window.markdownit) {
  // html: false keeps raw HTML out; validateLink blocks javascript:, data: and vbscript: links.
  window.markdownit = () => markdownit({
    html: false,
    linkify: false,
    breaks: false,
    validateLink: (url) => isHttpUrl(String(url || '').trim()),
  });
}

const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", system-ui, sans-serif';
const MONO = '"SF Mono", ui-monospace, Menlo, monospace';

let hostConfigs = null;

function buildHostConfig(themeMode) {
  const dark = themeMode === 'dark';
  // v3 requires an object argument; with no argument the legacy font type is not initialised.
  const hc = new AdaptiveCards.HostConfig({});
  hc.supportsInteractivity = true;
  hc.fontFamily = FONT;
  if (hc.fontTypes?.default) hc.fontTypes.default.fontFamily = FONT;
  if (hc.fontTypes?.monospace) hc.fontTypes.monospace.fontFamily = MONO;
  Object.assign(hc.fontSizes, { small: 12, default: 14, medium: 16, large: 20, extraLarge: 25 });
  Object.assign(hc.fontWeights, { lighter: 300, default: 400, bolder: 650 });
  if (hc.imageSizes) Object.assign(hc.imageSizes, { small: 56, medium: 112, large: 180 });
  if (hc.separator) {
    hc.separator.lineThickness = 1;
    hc.separator.lineColor = dark ? 'rgba(255,255,255,0.12)' : 'rgba(29,29,31,0.10)';
  }
  if (hc.factSet) {
    if (hc.factSet.title) hc.factSet.title.maxWidth = 150;
    if (hc.factSet.value) hc.factSet.value.wrap = true;
  }
  if (hc.actions) {
    hc.actions.buttonSpacing = 8;
    hc.actions.allowTitleToWrap = true;
    // Leave actions.showCard.actionMode at its default (Inline enum value); it is numeric, not a string.
  }

  const text = dark ? '#F5F5F7' : '#1D1D1F';
  const subtle = dark ? '#98989D' : '#6E6E73';
  const accent = dark ? '#0A84FF' : '#007AFF';
  const good = dark ? '#30D158' : '#248A3D';
  const warning = dark ? '#FF9F0A' : '#C93400';
  const attention = dark ? '#FF6961' : '#D70015';
  const backgrounds = {
    default: 'transparent',
    emphasis: dark ? 'rgba(255,255,255,0.07)' : 'rgba(118,118,128,0.08)',
    accent: dark ? 'rgba(10,132,255,0.18)' : 'rgba(0,122,255,0.10)',
    good: dark ? 'rgba(48,209,88,0.16)' : 'rgba(52,199,89,0.12)',
    warning: dark ? 'rgba(255,159,10,0.16)' : 'rgba(255,149,0,0.13)',
    attention: dark ? 'rgba(255,69,58,0.17)' : 'rgba(255,59,48,0.11)',
  };

  for (const styleName of ['default', 'emphasis', 'accent', 'good', 'warning', 'attention']) {
    const style = hc.containerStyles.getStyleByName(styleName);
    if (!style) continue;
    style.backgroundColor = backgrounds[styleName];
    if (style.borderColor !== undefined) style.borderColor = dark ? 'rgba(255,255,255,0.12)' : 'rgba(29,29,31,0.10)';
    const fg = style.foregroundColors;
    for (const key of ['default', 'dark', 'light']) {
      if (!fg[key]) continue;
      fg[key].default = text;
      fg[key].subtle = subtle;
    }
    if (fg.accent) { fg.accent.default = accent; fg.accent.subtle = accent; }
    if (fg.good) { fg.good.default = good; fg.good.subtle = good; }
    if (fg.warning) { fg.warning.default = warning; fg.warning.subtle = warning; }
    if (fg.attention) { fg.attention.default = attention; fg.attention.subtle = attention; }
  }
  return hc;
}

function getHostConfig(themeMode) {
  if (!hostConfigs) hostConfigs = {};
  if (!hostConfigs[themeMode]) hostConfigs[themeMode] = buildHostConfig(themeMode);
  return hostConfigs[themeMode];
}

function sanitizeRenderedDom(container) {
  // Remote and data: images are blocked: cards must not load third-party content.
  container.querySelectorAll('script, iframe, object, embed, base, form, img, picture, source, video, audio, link').forEach((node) => node.remove());
  container.querySelectorAll('*').forEach((node) => {
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) node.removeAttribute(attr.name);
      if (['srcdoc', 'formaction', 'srcset', 'ping'].includes(name)) node.removeAttribute(attr.name);
      if (name === 'style' && /url\s*\(|expression\s*\(/i.test(attr.value || '')) node.removeAttribute(attr.name);
    }
  });
  container.querySelectorAll('a').forEach((anchor) => {
    const href = anchor.getAttribute('href') || anchor.getAttribute('xlink:href');
    if (!href || !isHttpUrl(href)) {
      anchor.removeAttribute('href');
      anchor.removeAttribute('xlink:href');
      anchor.removeAttribute('target');
      return;
    }
    anchor.setAttribute('target', '_blank');
    anchor.setAttribute('rel', 'noopener noreferrer nofollow');
  });
}

export default function AdaptiveCardView({ card, onSubmit, className = '', ariaLabel = 'Alert card', dedupeTitle = '' }) {
  const { mode } = useTheme();
  const containerRef = useRef(null);
  const submitRef = useRef(onSubmit);
  const [error, setError] = useState('');
  submitRef.current = onSubmit;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    setError('');
    if (!card || typeof card !== 'object') {
      setError('This alert does not have a card to show.');
      return undefined;
    }

    let adaptiveCard;
    try {
      adaptiveCard = new AdaptiveCards.AdaptiveCard();
      adaptiveCard.hostConfig = getHostConfig(mode);
      adaptiveCard.onAnchorClicked = (element, anchor, event) => {
        const href = anchor?.getAttribute('href') || anchor?.href || '';
        if (!isHttpUrl(href)) {
          event?.preventDefault?.();
          return true;
        }
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer nofollow';
        return false;
      };
      adaptiveCard.onExecuteAction = (action) => {
        const actionType = typeof action?.getJsonTypeName === 'function'
          ? action.getJsonTypeName()
          : action?.constructor?.name;
        if (actionType === 'Action.Submit' || actionType === 'Action.Execute') {
          let data = {};
          try {
            data = action.data && typeof action.data === 'object' ? action.data : {};
          } catch {
            data = {};
          }
          const payload = {
            actionId: String(action.id || action.title || actionType || 'submit').slice(0, 100),
            data: JSON.parse(JSON.stringify(data)),
          };
          Promise.resolve(submitRef.current?.(payload)).catch(() => {});
        }
      };
      const parsed = adaptiveCard.parse(card);
      if (parsed === false) {
        setError('This card has an invalid format and could not be shown.');
        return undefined;
      }
      adaptiveCard.render(container);
      sanitizeRenderedDom(container);
      // The post heading already shows the alert title. Hide the same title inside the card so it is not repeated.
      if (dedupeTitle) {
        const wanted = String(dedupeTitle).replace(/\s+/g, ' ').trim();
        for (const block of container.querySelectorAll('.ac-textBlock')) {
          if (block.textContent.replace(/\s+/g, ' ').trim() === wanted) {
            block.classList.add('ac-dedupe-title');
            break;
          }
        }
      }
    } catch (renderError) {
      console.error('Adaptive Card render failed', renderError);
      if (typeof window !== 'undefined') window.__ftAcError = String(renderError?.stack || renderError);
      container.replaceChildren();
      setError('This card could not be shown. Open Details to see the original payload.');
    }
    return () => {
      try { container.replaceChildren(); } catch { /* ignore */ }
    };
  }, [card, mode, dedupeTitle]);

  if (error) {
    return (
      <div className={`ac-wrap ac-failed ${className}`} role="note">
        <p>{error}</p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`ac-wrap ac-theme-${mode} ${className}`}
      data-ac-theme={mode}
      role="group"
      aria-label={ariaLabel}
    />
  );
}
