import { isHttpUrl } from './security.js';

const CARD_SCHEMA = 'http://adaptivecards.io/schemas/adaptive-card.json';
const PLACEHOLDER_RE = /^\$\{\{[\s\S]*\}\}$/;

const INCIDENT_KEYS = [
  'incident_number', 'incidentnumber', 'incident_id', 'incidentid', 'INCIDENT.INCIDENT_ID',
  'IncidentNum', 'incident_num', 'incidentnum', 'alert_id', 'alertid', 'ALERT.alert_id',
  'number', 'ticket_id', 'entity_id', 'ENTITY_ID', 'ALERT.entity_id', 'id',
];
const TITLE_KEYS = [
  'INCIDENT.INCIDENT_NAME', 'incident_name', 'incidentname', 'IncidentNum', 'title', 'alert_title',
  'monitorname', 'monitor_name', 'monitor name', 'ALERT.monitor_name', 'subject',
  'entity_display_name', 'ALERT.entity_display_name', 'ALERT.entity_id',
  'summary', 'name',
];
const SEVERITY_KEYS = [
  'alertseverity', 'alert_severity', 'severity', 'SEVERITY', 'ALERT.severity', 'priority', 'PRIORITY', 'message_type',
  'ALERT.message_type', 'entity_state', 'ALERT.entity_state', 'SERVICESTATE', 'ALERT.SERVICESTATE',
];
const DETAIL_KEYS = [
  'state_message', 'ALERT.state_message', 'message', 'description', 'details', 'summary', 'msg', 'text',
];
const STATUS_KEYS = [
  'incident_status', 'incidentStatus', 'INCIDENT.STATUS', 'INCIDENT.CURRENT_PHASE', 'CURRENT_STATE',
  'CURRENT_ALERT_PHASE', 'alert_status', 'alertState', 'state', 'status', 'event_type', 'eventType',
];
const MESSAGE_TYPE_KEYS = ['message_type', 'ALERT.message_type', 'messageType', 'notification_type'];
const TEXT_FIELD_KEYS = ['title', 'subject', 'text', 'message', 'body'];

function isPlaceholder(value) {
  return typeof value === 'string' && PLACEHOLDER_RE.test(value.trim());
}

function text(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

// Unresolved template tokens such as ${{ALERT_VALUE}} from Splunk On-Call must never reach the feed.
function stripPlaceholders(value) {
  const raw = String(value ?? '');
  if (!raw.includes('${{')) return raw;
  const token = /\$\{\{[^{}]*\}\}/g;
  const leftover = raw.replace(token, '').replace(/[\s\-–—:,/.]/g, '');
  if (!leftover) return '';
  return raw
    .replace(token, '—')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:!?%])/g, '$1')
    .trim();
}

function oneLine(value, max = 200) {
  const s = stripPlaceholders(text(value)).replace(/\s+/g, ' ');
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

function stripHtml(value) {
  return String(value)
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function sanitizeMarkdownLinks(value) {
  // URL part may contain balanced parentheses, for example javascript:alert(1).
  return String(value).replace(/\[([^\]]*)\]\(\s*((?:[^()\s]|\([^()]*\))+)(?:\s+"[^"]*")?\s*\)/g, (whole, label, url) => {
    return isHttpUrl(url) ? `[${label}](${url})` : label;
  });
}

function cleanDisplay(value) {
  return stripPlaceholders(sanitizeMarkdownLinks(stripHtml(value)));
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

// Adaptive Card text stays as the sender wrote it (except unresolved placeholders and
// unsafe Markdown links). HTML tags are escaped by the renderer, never injected.
function cleanCardText(value) {
  return stripPlaceholders(sanitizeMarkdownLinks(String(value ?? '')));
}

// Feed summaries are plain text: drop Markdown emphasis markers and heading hashes.
function cleanSummary(value) {
  return cleanDisplay(value)
    .replace(/\[([^\]]*)\]\(\s*(?:[^()\s]|\([^()]*\))+\s*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/^#{1,6}\s+/gm, '');
}

function baseCard() {
  return { type: 'AdaptiveCard', $schema: CARD_SCHEMA, version: '1.5', body: [] };
}

function textBlock(value, options = {}) {
  const block = { type: 'TextBlock', text: String(value ?? ''), wrap: true };
  if (options.size) block.size = options.size;
  if (options.weight) block.weight = options.weight;
  if (options.color) block.color = options.color;
  if (options.spacing) block.spacing = options.spacing;
  if (options.isSubtle) block.isSubtle = true;
  if (options.maxLines) block.maxLines = options.maxLines;
  return block;
}

function factSet(facts) {
  if (!facts || facts.length === 0) return null;
  return {
    type: 'FactSet',
    facts: facts.map(([title, value]) => ({ title: String(title), value: String(value ?? '') })),
  };
}

function prettyKey(key) {
  return String(key)
    .replace(/^event\./i, '')
    .replace(/[._]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .slice(0, 80) || 'Field';
}

function collectFlat(value, prefix = '', out = [], depth = 0) {
  if (out.length > 300) return out;
  if (value === null || value === undefined) {
    if (prefix) out.push([prefix, '']);
    return out;
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    out.push([prefix, String(value)]);
    return out;
  }
  if (Array.isArray(value)) {
    if (value.every((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v))) {
      out.push([prefix, value.map((v) => (v == null ? '' : String(v))).join(', ')]);
    } else if (depth < 4) {
      value.forEach((item, i) => collectFlat(item, prefix ? `${prefix}[${i + 1}]` : `[${i + 1}]`, out, depth + 1));
    } else {
      out.push([prefix, safeJson(value)]);
    }
    return out;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      if (prefix) out.push([prefix, '{}']);
      return out;
    }
    if (depth >= 5) {
      out.push([prefix, safeJson(value)]);
      return out;
    }
    for (const [key, child] of entries) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) continue;
      collectFlat(child, prefix ? `${prefix}.${key}` : key, out, depth + 1);
      if (out.length > 300) break;
    }
  }
  return out;
}

function safeJson(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

function buildLookup(payload) {
  const map = new Map();
  const add = (entries) => {
    for (const [key, value] of entries) {
      const lower = String(key).toLowerCase();
      if (!map.has(lower)) map.set(lower, value);
      if (lower.startsWith('event.')) {
        const inner = lower.slice(6);
        if (!map.has(inner)) map.set(inner, value);
      }
    }
  };
  add(collectFlat(payload));
  if (payload && typeof payload === 'object' && payload.event && typeof payload.event === 'object') {
    add(collectFlat(payload.event));
  }
  return map;
}

function pick(map, keys, { allowPlaceholder = false } = {}) {
  for (const key of keys) {
    const value = map.get(String(key).toLowerCase());
    if (value === undefined || value === null) continue;
    const s = String(value).trim();
    if (!s) continue;
    if (!allowPlaceholder && isPlaceholder(s)) continue;
    return s;
  }
  return '';
}

function normalizeStatus(value) {
  const s = String(value ?? '').toLowerCase();
  if (!s || isPlaceholder(s)) return '';
  if (/(^|[^a-z])(resolv(?:ed|e)?|recover(?:ed|y)?|closed?|clear(?:ed)?|ok)([^a-z]|$)/.test(s)) return 'resolved';
  if (/(^|[^a-z])(acknowledg(?:e|ed|ement|ment)?|acked|ack)([^a-z]|$)/.test(s)) return 'acknowledged';
  if (/(^|[^a-z])(trigger|triggered|critical|warning|warn|firing|fire|alert|open|opened|new|page|paging)([^a-z]|$)/.test(s)) return 'triggered';
  return '';
}

function detectStatusFromText(values) {
  const joined = values.filter(Boolean).join(' ').toLowerCase();
  if (!joined) return '';
  if (/\bresolved\b|\brecovered\b|\brecovery\b|\bclosed\b/.test(joined)) return 'resolved';
  if (/\backnowledge(?:d|ment)?\b|\backnowledgement\b|\backnowledgment\b/.test(joined)) return 'acknowledged';
  if (/\btriggered\b|\btrigger\b/.test(joined)) return 'triggered';
  return '';
}

function formatSeverity(raw) {
  const s = oneLine(raw, 40);
  if (!s) return '';
  const low = s.toLowerCase();
  const map = {
    critical: 'Critical', crit: 'Critical', high: 'High', warning: 'Warning', warn: 'Warning',
    medium: 'Medium', med: 'Medium', info: 'Info', informational: 'Info', low: 'Low',
    acknowledgement: 'Acknowledged', acknowledgment: 'Acknowledged', acknowledged: 'Acknowledged',
    recovery: 'Recovery', resolved: 'Resolved', ok: 'OK', severe: 'Severe', error: 'Error',
  };
  if (map[low]) return map[low];
  return s.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function normalizeContentType(value) {
  if (typeof value === 'string') return value.toLowerCase();
  if (value && typeof value === 'object') {
    return String(value.type || value.contentType || value.subtype || '').toLowerCase();
  }
  return '';
}

function unwrapContent(content) {
  if (typeof content === 'string') {
    try {
      return JSON.parse(content);
    } catch {
      return null;
    }
  }
  return content && typeof content === 'object' ? content : null;
}

function detectFormat(payload) {
  if (Array.isArray(payload)) return 'json';
  if (!payload || typeof payload !== 'object') return 'json';
  if (String(payload.type || '').toLowerCase() === 'message' && Array.isArray(payload.attachments)) {
    for (const attachment of payload.attachments) {
      const ct = normalizeContentType(attachment?.contentType);
      if (ct.includes('adaptive')) return 'adaptive';
    }
    for (const attachment of payload.attachments) {
      const ct = normalizeContentType(attachment?.contentType);
      if (ct.includes('messagecard') || ct.includes('o365connector') || ct.includes('connector')) return 'messagecard';
    }
    return 'json';
  }
  if (String(payload.type || '').toLowerCase() === 'adaptivecard') return 'adaptive';
  if (Array.isArray(payload.body) && (payload.version || payload.$schema || payload['@type'] === 'AdaptiveCard')) return 'adaptive';
  if (
    String(payload['@type'] || '').toLowerCase() === 'messagecard' ||
    (Array.isArray(payload.sections) && (payload['@context'] || payload.summary || payload.title || payload.themeColor))
  ) {
    return 'messagecard';
  }
  if ('text' in payload && !('body' in payload) && !('sections' in payload) && !('attachments' in payload)) {
    return 'text';
  }
  return 'json';
}

function extractAdaptiveFromWrapper(payload) {
  let summary = '';
  let card = null;
  const attachments = Array.isArray(payload?.attachments) ? payload.attachments : [];
  for (const attachment of attachments) {
    const ct = normalizeContentType(attachment?.contentType);
    if (ct.includes('adaptive')) {
      card = unwrapContent(attachment?.content);
      if (card) break;
    }
  }
  if (!card && String(payload?.type || '').toLowerCase() === 'adaptivecard') card = payload;
  if (payload && typeof payload.summary === 'string') summary = payload.summary;
  return { card, summary };
}

function extractMessageCard(payload) {
  if (String(payload?.['@type'] || '').toLowerCase() === 'messagecard') return payload;
  if (Array.isArray(payload?.sections) || payload?.title || payload?.summary) return payload;
  const attachments = Array.isArray(payload?.attachments) ? payload.attachments : [];
  for (const attachment of attachments) {
    const ct = normalizeContentType(attachment?.contentType);
    if (ct.includes('messagecard') || ct.includes('o365connector') || ct.includes('connector')) {
      const content = unwrapContent(attachment?.content);
      if (content) return content;
    }
  }
  return null;
}

function factsCollector(visit, fact) {
  // Adaptive Card facts are plain { title, value } objects without a "type" field.
  visit({ ...fact, type: 'Fact' });
}

function walkAdaptive(node, visit, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 14) return;
  if (Array.isArray(node)) {
    node.forEach((item) => walkAdaptive(item, visit, depth + 1));
    return;
  }
  visit(node);
  if (Array.isArray(node.facts)) {
    for (const fact of node.facts) {
      if (fact && typeof fact === 'object') {
        factsCollector(visit, fact);
      }
    }
  }
  for (const key of ['body', 'items', 'columns', 'cells', 'rows', 'card', 'actions', 'choices']) {
    if (node[key] && typeof node[key] === 'object') walkAdaptive(node[key], visit, depth + 1);
  }
}

function extractAdaptiveInfo(card, summary) {
  const blocks = [];
  const facts = [];
  walkAdaptive(card, (node) => {
    if (node.type === 'TextBlock' && typeof node.text === 'string' && node.text.trim()) {
      blocks.push({ text: node.text.trim(), weight: node.weight, size: node.size });
    }
    if (node.type === 'Fact' && (node.title || node.value)) {
      facts.push({ title: text(node.title), value: text(node.value) });
    }
  });
  const fact = (names) => {
    const wanted = names.map((n) => n.toLowerCase());
    const hit = facts.find((f) => wanted.includes(f.title.toLowerCase()));
    return hit ? hit.value : '';
  };
  const firstStrong = blocks.find((b) => String(b.weight).toLowerCase() === 'bolder' || ['large', 'extralarge'].includes(String(b.size).toLowerCase()));
  const title = text(card?.title) || firstStrong?.text || blocks[0]?.text || text(summary);
  const summaryText = text(summary);
  const secondBlock = blocks.find((b) => b.text !== title)?.text || '';
  const details = text(card?.description) || (summaryText && summaryText !== title ? summaryText : '') || secondBlock;
  return {
    blocks,
    facts,
    title: oneLine(title, 200),
    details: oneLine(details, 400),
    fact,
    allText: blocks.map((b) => b.text).join(' '),
  };
}

function messageCardToAdaptive(mc, fallbackTitle) {
  const body = [];
  const actions = [];
  const title = text(mc.title) || text(mc.summary) || fallbackTitle;
  if (title) body.push(textBlock(title, { size: 'Large', weight: 'Bolder' }));
  if (text(mc.summary) && text(mc.summary) !== title) body.push(textBlock(mc.summary));
  if (text(mc.text)) body.push(textBlock(mc.text));

  const pushAction = (action) => {
    if (!action || typeof action !== 'object') return;
    const type = String(action['@type'] || action.type || '').toLowerCase();
    if (type === 'openuri') {
      const target = action.targets && typeof action.targets === 'object' ? action.targets : null;
      const uri = target ? Object.values(target).find((v) => isHttpUrl(v)) : action.uri;
      if (uri && isHttpUrl(uri)) actions.push({ type: 'Action.OpenUrl', title: text(action.name) || 'Open', url: uri });
    }
  };

  const sections = Array.isArray(mc.sections) ? mc.sections : [];
  for (const section of sections) {
    if (!section || typeof section !== 'object') continue;
    const items = [];
    if (text(section.activityTitle)) items.push(textBlock(section.activityTitle, { weight: 'Bolder' }));
    if (text(section.activitySubtitle)) items.push(textBlock(section.activitySubtitle, { isSubtle: true }));
    if (text(section.activityText)) items.push(textBlock(section.activityText));
    if (isHttpUrl(section.activityImage)) {
      items.push({ type: 'Image', url: section.activityImage, size: 'Small', altText: text(section.activityTitle) || 'Alert image' });
    }
    if (Array.isArray(section.facts) && section.facts.length) {
      const facts = section.facts
        .filter((f) => f && typeof f === 'object')
        .map((f) => [text(f.name) || 'Field', text(f.value)]);
      const set = factSet(facts);
      if (set) items.push(set);
    }
    if (text(section.text)) items.push(textBlock(section.text));
    const images = Array.isArray(section.images) ? section.images : [];
    for (const image of images) {
      if (image && isHttpUrl(image.image)) items.push({ type: 'Image', url: image.image, altText: text(image.title) || 'Image' });
    }
    if (Array.isArray(section.potentialAction)) section.potentialAction.forEach(pushAction);
    if (items.length) body.push({ type: 'Container', items, spacing: 'Medium' });
  }
  if (Array.isArray(mc.potentialAction)) mc.potentialAction.forEach(pushAction);

  if (body.length === 0) body.push(textBlock(text(mc.text) || 'Alert', { weight: 'Bolder' }));
  const card = baseCard();
  card.body = body;
  if (actions.length) card.actions = actions;
  return card;
}

function extractMessageCardInfo(mc) {
  const sections = Array.isArray(mc.sections) ? mc.sections : [];
  const facts = [];
  const texts = [];
  for (const section of sections) {
    if (!section || typeof section !== 'object') continue;
    for (const key of ['activityTitle', 'activitySubtitle', 'activityText', 'text', 'title']) {
      if (text(section[key])) texts.push(text(section[key]));
    }
    for (const f of Array.isArray(section.facts) ? section.facts : []) {
      if (f && typeof f === 'object') facts.push({ title: text(f.name), value: text(f.value) });
    }
    if (Array.isArray(section.sections)) {
      for (const sub of section.sections) {
        if (text(sub?.activityTitle)) texts.push(text(sub.activityTitle));
        for (const f of Array.isArray(sub?.facts) ? sub.facts : []) {
          if (f && typeof f === 'object') facts.push({ title: text(f.name), value: text(f.value) });
        }
      }
    }
  }
  const fact = (names) => {
    const wanted = names.map((n) => n.toLowerCase());
    const hit = facts.find((f) => wanted.includes(f.title.toLowerCase()));
    return hit ? hit.value : '';
  };
  const title = text(mc.title) || fact(['incident', 'incident number', 'alert']) || text(sections[0]?.activityTitle) || text(mc.summary) || texts[0] || '';
  const details = text(mc.summary) && text(mc.summary) !== title ? text(mc.summary) : texts.find((t) => t !== title) || text(mc.text) || '';
  return { facts, fact, title: oneLine(title, 200), details: oneLine(details, 400), allText: texts.join(' ') };
}

function themeStatus(themeColor) {
  if (typeof themeColor !== 'string') return '';
  const hex = themeColor.replace('#', '').trim();
  if (!/^[0-9a-f]{6}$/i.test(hex)) return '';
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  if (g > r + 40 && g > b + 20) return 'resolved';
  if (r > 160 && g < 100 && b < 100) return 'triggered';
  return '';
}

function sanitizeCard(input) {
  const urlKeys = new Set(['url', 'href', 'uri', 'src', 'iconurl', 'backgroundimage', 'image']);
  const displayKeys = new Set(['text', 'title', 'alttext', 'fallbacktext', 'label', 'placeholder']);
  const blocked = new Set(['__proto__', 'prototype', 'constructor']);
  let nodes = 0;

  const cleanValue = (key, value, parentType, depth) => {
    if (value == null) return value;
    if (depth > 24 || nodes > 6000) return undefined;
    if (typeof value === 'string') {
      if (displayKeys.has(key)) return cleanCardText(value);
      if (key === 'value' && (parentType === 'Fact' || parentType === 'FactSet' || parentType === 'TextRun' || parentType === 'Input')) return cleanCardText(value);
      return value;
    }
    if (Array.isArray(value)) {
      const out = [];
      const childParent = key === 'facts' ? 'Fact' : parentType;
      for (const item of value) {
        const cleaned = cleanValue(key, item, childParent, depth + 1);
        if (cleaned === undefined) continue;
        if (key === 'actions' && cleaned && typeof cleaned === 'object' && /^action\.openurl$/i.test(cleaned.type || '') && !cleaned.url) continue;
        if (key === 'selectAction' && cleaned && typeof cleaned === 'object' && /^action\.openurl$/i.test(cleaned.type || '') && !cleaned.url) continue;
        out.push(cleaned);
      }
      return out;
    }
    if (typeof value === 'object') {
      nodes += 1;
      if (nodes > 6000 || depth > 24) return undefined;
      const out = {};
      const rawType = typeof value.type === 'string' ? value.type : '';
      const nodeType = rawType || parentType;
      const isImage = String(nodeType || '').toLowerCase() === 'image';
      const isAction = /^action\./i.test(rawType);
      for (const [childKey, childValue] of Object.entries(value)) {
        const lower = childKey.toLowerCase();
        if (blocked.has(childKey)) continue;
        if (lower.startsWith('on')) continue;
        if (lower === 'backgroundimage' || lower === 'iconurl') continue;
        if (lower === 'url' && isImage && typeof childValue === 'string') {
          if (!isHttpsUrl(childValue)) return undefined;
          out[childKey] = childValue.trim();
          continue;
        }
        if (urlKeys.has(lower) && typeof childValue === 'string') {
          const valid = isImage ? isHttpsUrl(childValue) : isHttpUrl(childValue);
          if (!valid) {
            if (isImage || isAction) return undefined;
            continue;
          }
          out[childKey] = childValue.trim();
          continue;
        }
        const cleaned = cleanValue(lower, childValue, nodeType, depth + 1);
        if (cleaned === undefined) continue;
        if (lower === 'selectaction' && cleaned && typeof cleaned === 'object' && /^action\.openurl$/i.test(cleaned.type || '') && !cleaned.url) continue;
        out[childKey] = cleaned;
      }
      if (isImage && !out.url) return undefined;
      if (/^action\.openurl$/i.test(out.type || '') && !out.url) return undefined;
      return out;
    }
    return value;
  };

  const root = cleanValue('', input, 'AdaptiveCard', 0);
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    const card = baseCard();
    card.body.push(textBlock('Alert', { weight: 'Bolder' }));
    return card;
  }
  root.type = 'AdaptiveCard';
  // Keep the sender's $schema and version (for example 1.0); never fetch the schema.
  const version = parseFloat(String(root.version ?? ''));
  if (!Number.isFinite(version)) root.version = '1.5';
  if (!Array.isArray(root.body) || root.body.length === 0) {
    if (Array.isArray(root.actions) && root.actions.length > 0) root.body = [];
    else root.body = [textBlock(text(root.fallbackText) || 'Alert', { weight: 'Bolder' })];
  }
  if (root.actions !== undefined && !Array.isArray(root.actions)) delete root.actions;
  return root;
}

function jsonFacts(payload) {
  const entries = collectFlat(payload);
  const facts = [];
  const seen = new Set();
  for (const [key, value] of entries) {
    if (key === '' || seen.has(key)) continue;
    seen.add(key);
    const cleanKey = prettyKey(key);
    const cleanValue = stripPlaceholders(cleanDisplay(text(value)));
    if (cleanValue === '' || cleanValue === '{}' || cleanValue === '[]') continue;
    facts.push([cleanKey, cleanValue]);
    if (facts.length >= 60) break;
  }
  return facts;
}

/**
 * Turn any accepted JSON payload into a compact alert summary plus a safe Adaptive Card.
 */
export function normalizeAlertPayload(payload, workflowName = 'Workflow') {
  if (payload === null || payload === undefined) {
    throw new Error('JSON body cannot be empty.');
  }
  const isObject = payload && typeof payload === 'object' && !Array.isArray(payload);
  const map = buildLookup(payload);
  let format = detectFormat(payload);

  let card = null;
  let title = '';
  let details = '';
  let cardText = '';
  let factLookup = () => '';
  let explicitSummary = '';

  if (format === 'adaptive') {
    const { card: rawCard, summary } = extractAdaptiveFromWrapper(payload);
    explicitSummary = text(summary);
    if (rawCard) {
      const info = extractAdaptiveInfo(rawCard, explicitSummary);
      title = info.title;
      details = info.details;
      cardText = info.allText;
      factLookup = info.fact;
      card = sanitizeCard(rawCard);
    } else {
      card = null;
    }
  } else if (format === 'messagecard') {
    const mc = extractMessageCard(payload);
    if (mc) {
      const info = extractMessageCardInfo(mc);
      title = info.title;
      details = info.details;
      cardText = info.allText;
      factLookup = info.fact;
      card = sanitizeCard(messageCardToAdaptive(mc, workflowName));
    }
  }

  if (!card && format === 'text') {
    const bodyText = stripPlaceholders(String(payload.text ?? '')).replace(/\r\n/g, '\n');
    title = pick(map, TEXT_FIELD_KEYS.filter((k) => k !== 'text' && k !== 'body'), { allowPlaceholder: true }) || oneLine(bodyText.split(/\r?\n/)[0] || '', 110);
    details = bodyText;
    card = baseCard();
    card.body.push(textBlock(bodyText || 'Alert', bodyText ? {} : { weight: 'Bolder' }));
    card = sanitizeCard(card);
  }

  if (!card) {
    // Unreadable card attachments fall back to the generic key/value fact list.
    format = format === 'adaptive' || format === 'messagecard' ? 'json' : format;
    const facts = jsonFacts(payload);
    card = baseCard();
    const genericTitle = pick(map, ['title', 'subject', 'alert'], { allowPlaceholder: true }) || oneLine(pick(map, ['state_message', 'message', 'summary'], { allowPlaceholder: true }), 100) || 'New alert';
    title = genericTitle;
    details = oneLine(pick(map, ['state_message', 'message', 'description', 'details', 'summary'], { allowPlaceholder: true }), 320);
    const set = factSet(facts);
    if (set) card.body.push(set);
    else card.body.push(textBlock('No fields were included in this payload.', { isSubtle: true }));
    card = sanitizeCard(card);
  }

  // Metadata comes from payload fields first, then from card facts, then from the card text.
  const payloadTitle = pick(map, TITLE_KEYS);
  const payloadDetails = pick(map, DETAIL_KEYS);
  const payloadIncident = pick(map, INCIDENT_KEYS);
  const payloadSeverity = pick(map, SEVERITY_KEYS);
  const explicitStatus = pick(map, STATUS_KEYS);
  const messageType = pick(map, MESSAGE_TYPE_KEYS);

  const factSeverity = factLookup(['severity', 'priority', 'level']);
  const factIncident = factLookup(['incident', 'incident number', 'incident id', 'alert id', 'id']);
  const factStatus = factLookup(['status', 'state', 'incident status']);
  const factTitle = factLookup(['incident', 'title', 'alert', 'summary']);

  const finalTitle = oneLine(cleanSummary(
    payloadTitle || (format === 'adaptive' || format === 'messagecard' ? title || factTitle || explicitSummary : '') || title || workflowName,
  ), 160) || 'New alert';
  const finalDetails = oneLine(cleanSummary(payloadDetails || details || ''), 360);
  const finalSeverity = formatSeverity(payloadSeverity || factSeverity || '');
  const finalIncident = oneLine(payloadIncident || factIncident || '', 80);
  const explicitTheme = format === 'messagecard' ? themeStatus(extractMessageCard(payload)?.themeColor) : '';

  let status = normalizeStatus(explicitStatus) || normalizeStatus(factStatus);
  if (!status) status = normalizeStatus(messageType);
  if (!status) status = explicitTheme;
  if (!status) status = detectStatusFromText([finalTitle, finalDetails, cardText, payloadTitle, payloadDetails]);
  if (!status) status = 'triggered';

  // Add a small header with the incident label when the source card did not include one.
  // The feed already shows it, so the card itself stays exactly as the sender built it.

  return {
    format,
    card,
    status,
    incidentNumber: finalIncident,
    title: finalTitle,
    severity: finalSeverity,
    details: finalDetails,
  };
}

export function validateAdaptiveCard(card) {
  return sanitizeCard(card);
}

export { cleanDisplay, isPlaceholder };
