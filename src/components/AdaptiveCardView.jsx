import React, { useEffect, useRef, useState } from 'react';
import * as AdaptiveCards from 'adaptivecards';
// The package marks itself side-effect free, so import Table explicitly to keep the module
// that registers the "Table" card element in the bundle.
import { Table as AdaptiveTable } from 'adaptivecards';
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

function isHttpsUrl(value) {
  if (typeof value !== 'string') return false;
  if (!/^https:\/\//i.test(value.trim())) return false;
  try {
    return new URL(value).protocol === 'https:';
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

// Register the Table card element once at load; importing it also keeps its module in the bundle.
// Registering from v1.0 lets a card keep its original payload version (for example 1.0 or 1.4)
// and still render Table elements when the sender includes them.
AdaptiveCards.GlobalRegistry.defaultElements.register('Table', AdaptiveTable, AdaptiveCards.Versions.v1_0 || AdaptiveCards.Versions.v1_5);

// Read the active design tokens from the CSS token file so Adaptive Card colours always match the theme.
function readThemeTokens(themeMode) {
  if (typeof document === 'undefined') return {};
  const probe = document.createElement('div');
  probe.dataset.theme = themeMode;
  probe.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden;pointer-events:none';
  document.body.appendChild(probe);
  const style = getComputedStyle(probe);
  const value = (name) => style.getPropertyValue(name).trim();
  const tokens = {
    text: value('--text'),
    subtle: value('--text-2'),
    accent: value('--teal'),
    good: value('--green-text'),
    warning: value('--amber-text'),
    attention: value('--red-text'),
    stroke: value('--stroke-2'),
    emphasisBg: value('--glass-inset'),
    accentBg: value('--teal-soft'),
    goodBg: value('--green-bg'),
    warningBg: value('--amber-bg'),
    attentionBg: value('--red-bg'),
  };
  probe.remove();
  return tokens;
}

function buildHostConfig(themeMode) {
  const tokens = readThemeTokens(themeMode);
  // v3 requires an object argument; with no argument the legacy font type is not initialised.
  const hc = new AdaptiveCards.HostConfig({});
  hc.supportsInteractivity = true;
  hc.fontFamily = FONT;
  if (hc.fontTypes?.default) hc.fontTypes.default.fontFamily = FONT;
  if (hc.fontTypes?.monospace) hc.fontTypes.monospace.fontFamily = MONO;
  Object.assign(hc.fontSizes, { small: 12, default: 14, medium: 16, large: 20, extraLarge: 25 });
  Object.assign(hc.fontWeights, { lighter: 300, default: 400, bolder: 700 });
  if (hc.imageSizes) Object.assign(hc.imageSizes, { small: 56, medium: 112, large: 180 });
  if (hc.separator) {
    hc.separator.lineThickness = 1;
    hc.separator.lineColor = tokens.stroke;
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

  const backgrounds = {
    default: 'transparent',
    emphasis: tokens.emphasisBg,
    accent: tokens.accentBg,
    good: tokens.goodBg,
    warning: tokens.warningBg,
    attention: tokens.attentionBg,
  };

  for (const styleName of ['default', 'emphasis', 'accent', 'good', 'warning', 'attention']) {
    const style = hc.containerStyles.getStyleByName(styleName);
    if (!style) continue;
    style.backgroundColor = backgrounds[styleName];
    if (style.borderColor !== undefined) style.borderColor = tokens.stroke;
    const fg = style.foregroundColors;
    for (const key of ['default', 'dark', 'light']) {
      if (!fg[key]) continue;
      fg[key].default = tokens.text;
      fg[key].subtle = tokens.subtle;
    }
    for (const tone of ['accent', 'good', 'warning', 'attention']) {
      if (!fg[tone]) continue;
      fg[tone].default = tokens[tone];
      fg[tone].subtle = tokens[tone];
    }
  }
  return hc;
}

function sanitizeRenderedDom(container) {
  // Scripts, frames and media are removed. Images are allowed only from https URLs.
  container.querySelectorAll('script, iframe, object, embed, base, form, picture, source, video, audio, link').forEach((node) => node.remove());
  container.querySelectorAll('img').forEach((image) => {
    const src = image.getAttribute('src') || '';
    if (!isHttpsUrl(src)) {
      image.remove();
      return;
    }
    image.setAttribute('src', src.trim());
    image.setAttribute('loading', 'lazy');
    image.setAttribute('decoding', 'async');
    image.setAttribute('referrerpolicy', 'no-referrer');
    image.removeAttribute('srcset');
  });
  container.querySelectorAll('*').forEach((node) => {
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) node.removeAttribute(attr.name);
      if (['srcdoc', 'formaction', 'srcset', 'ping', 'background'].includes(name)) node.removeAttribute(attr.name);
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

export default function AdaptiveCardView({ card, onSubmit, className = '', ariaLabel = 'Alert card' }) {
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

    let serialized = '';
    try {
      serialized = JSON.stringify(card);
    } catch {
      setError('This card has an invalid format and could not be shown.');
      return undefined;
    }
    if (serialized.length > 512 * 1024) {
      setError('This card is too large to display safely.');
      return undefined;
    }

    let adaptiveCard;
    try {
      adaptiveCard = new AdaptiveCards.AdaptiveCard();
      adaptiveCard.hostConfig = buildHostConfig(mode);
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
        if (actionType === 'Action.OpenUrl') {
          const url = typeof action?.url === 'string' ? action.url.trim() : '';
          if (isHttpUrl(url)) {
            window.open(url, '_blank', 'noopener,noreferrer');
          }
          return;
        }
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
        container.replaceChildren();
        setError('This card has an invalid format and could not be shown.');
        return undefined;
      }
      adaptiveCard.render(container);
      sanitizeRenderedDom(container);
    } catch (renderError) {
      console.error('Adaptive Card render failed', renderError);
      if (typeof window !== 'undefined') window.__ftAcError = String(renderError?.stack || renderError);
      container.replaceChildren();
      setError('This card could not be shown safely. The original payload is in Run history.');
    }
    return () => {
      try { container.replaceChildren(); } catch { /* ignore */ }
    };
  }, [card, mode]);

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
