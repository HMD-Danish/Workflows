import React, { useEffect, useRef, useState } from 'react';
import { useToast } from '../lib/context.jsx';
import {
  copyText, cx, formatDateTime, formatFriendlyLocal, formatFullUtc, formatRelative, statusLabel, truncateMiddle,
} from '../lib/utils.js';
import { Icon } from './Icon.jsx';
import AdaptiveCardView from './AdaptiveCardView.jsx';

// SF-style status symbols: warning triangle, half-filled clock, filled check circle.
function StatusSymbol({ status }) {
  if (status === 'resolved') {
    return (
      <svg className="status-symbol" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <circle cx="8" cy="8" r="7" fill="currentColor" />
        <path d="M4.7 8.2 6.9 10.4 11.4 5.8" fill="none" stroke="var(--white)" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (status === 'acknowledged') {
    return (
      <svg className="status-symbol" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <circle cx="8" cy="8" r="6.1" fill="none" stroke="currentColor" strokeWidth="1.6" opacity=".45" />
        <path d="M8 1.9a6.1 6.1 0 0 1 0 12.2z" fill="currentColor" />
        <circle cx="8" cy="8" r="1.35" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg className="status-symbol" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M8 1.3 2 13.7a.9.9 0 0 0 .8 1.3h10.4a.9.9 0 0 0 .8-1.3z" fill="currentColor" />
      <path d="M8 5.5v4" stroke="var(--white)" strokeWidth="1.7" strokeLinecap="round" />
      <circle cx="8" cy="12.1" r=".95" fill="var(--white)" />
    </svg>
  );
}

const MESSAGE_KEYS = new Set([
  'message', 'details', 'detail', 'description', 'state message', 'summary', 'body', 'text', 'msg',
  'alert details', 'error message', 'error',
]);
const TITLE_KEYS = new Set(['title', 'alert title', 'subject']);
const SEVERITY_KEYS = new Set(['severity', 'alert severity', 'priority', 'level', 'urgent']);
const STATUS_KEYS = new Set(['status', 'alert status', 'incident status', 'state', 'monitor status']);
const SOURCE_KEYS = new Set(['source', 'workflow', 'workflow name']);
const INCIDENT_KEYS = new Set(['incident number', 'incident', 'incident id']);
const SENT_KEYS = new Set(['sent at', 'sent', 'time', 'time utc', 'timestamp', 'created at', 'created', 'date', 'event time']);

function normText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function normKey(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function isHttpUrl(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim())) return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

// Small, safe inline renderer: links, bold and inline code. Text is never cut off.
function renderRichText(value) {
  const text = String(value ?? '');
  const pattern = /(\[[^\]\n]+\]\([^)\s]+\)|\*\*[^*\n]+\*\*|`[^`\n]+`)/g;
  const nodes = [];
  let last = 0;
  let match;
  let index = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith('[')) {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (link && isHttpUrl(link[2])) {
        nodes.push(
          <a key={`a${index}`} href={link[2].trim()} target="_blank" rel="noopener noreferrer nofollow">
            {renderRichText(link[1])}
          </a>,
        );
      } else {
        nodes.push(link ? link[1] : token);
      }
    } else if (token.startsWith('**')) {
      nodes.push(<strong key={`b${index}`}>{renderRichText(token.slice(2, -2))}</strong>);
    } else {
      nodes.push(<code key={`c${index}`}>{token.slice(1, -1)}</code>);
    }
    index += 1;
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function collectFacts(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    node.forEach((item) => collectFacts(item, out));
    return out;
  }
  if (node.type === 'FactSet' && Array.isArray(node.facts)) {
    for (const fact of node.facts) {
      if (!fact || typeof fact !== 'object') continue;
      const title = String(fact.title ?? '').trim() || 'Detail';
      const rawValue = fact.value;
      const value = typeof rawValue === 'string' ? rawValue : rawValue == null ? '' : String(rawValue);
      if (!value.trim()) continue;
      out.push({ title, value: value.trim() });
    }
  }
  for (const key of ['body', 'items', 'columns', 'cells', 'rows']) {
    if (node[key] && typeof node[key] === 'object') collectFacts(node[key], out);
  }
  return out;
}

function collectTextBlocks(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    node.forEach((item) => collectTextBlocks(item, out));
    return out;
  }
  // Table cells are rendered by the card itself, not as the structured alert message.
  if (node.type === 'Table') return out;
  if (node.type === 'TextBlock' && typeof node.text === 'string') {
    out.push({ text: node.text, subtle: Boolean(node.isSubtle) });
  }
  for (const key of ['body', 'items', 'columns', 'cells', 'rows']) {
    if (node[key] && typeof node[key] === 'object') collectTextBlocks(node[key], out);
  }
  return out;
}

const CHILD_KEYS = ['body', 'items', 'columns', 'cells', 'rows'];

function hasTableElement(node) {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(hasTableElement);
  if (node.type === 'Table') return true;
  return CHILD_KEYS.some((key) => hasTableElement(node[key]));
}

// Remove the title and message that the structured card already shows, and keep
// everything else (columns, tables, inputs, images and action buttons) interactive.
function stripResidualCard(node, suppress) {
  if (Array.isArray(node)) return node.map((item) => stripResidualCard(item, suppress)).filter(Boolean);
  if (!node || typeof node !== 'object') return node;
  if (node.type === 'FactSet') return null;
  if (node.type === 'TextBlock') {
    const plain = normText(node.text);
    if (plain && (suppress.exact.has(plain) || suppress.prefixes.some((prefix) => plain.startsWith(prefix)))) return null;
    return node;
  }
  const copy = { ...node };
  let hadChildren = false;
  let keptChildren = false;
  for (const key of CHILD_KEYS) {
    if (Array.isArray(node[key])) {
      hadChildren = true;
      copy[key] = node[key].map((child) => stripResidualCard(child, suppress)).filter(Boolean);
      if (copy[key].length > 0) keptChildren = true;
    }
  }
  if (hadChildren && !keptChildren) {
    const hasActions = Array.isArray(copy.actions) && copy.actions.length > 0;
    if (node.type !== 'AdaptiveCard' && !hasActions && !copy.selectAction) return null;
  }
  return copy;
}

function buildAlertModel(alert) {
  const hasCard = Boolean(alert.card && typeof alert.card === 'object');
  const title = normText(alert.title);
  const details = String(alert.details || '').trim();
  const facts = hasCard ? collectFacts(alert.card) : [];
  const tableCard = hasCard && hasTableElement(alert.card);

  // Long Message / Details: prefer a full fact value, then the longest card text block.
  let message = '';
  let messageFactIndex = -1;
  const factMessageIndex = facts.findIndex((fact) => MESSAGE_KEYS.has(normKey(fact.title)) && fact.value);
  if (factMessageIndex >= 0) {
    message = facts[factMessageIndex].value;
    messageFactIndex = factMessageIndex;
  } else if (hasCard) {
    const blocks = collectTextBlocks(alert.card)
      .map((block) => block.text.trim())
      .filter((text) => text && normText(text) !== title && (!details || normText(text) !== normText(details) || text.includes('\n')));
    if (blocks.length > 0) {
      message = blocks.reduce((best, text) => (text.length > best.length ? text : best), '');
    } else if (details && !tableCard && normText(details) !== title) {
      message = details;
    }
  }
  if (normText(message) === title) message = '';

  // Only hide text that is shown in the structured area. A long title can be truncated
  // in the alert record but full in the card, so also match its prefix without the ellipsis.
  const suppressed = { exact: new Set(), prefixes: [] };
  for (const value of [alert.title, message]) {
    const plain = normText(value);
    if (!plain) continue;
    suppressed.exact.add(plain);
    if (/(…|\.\.\.)$/.test(plain)) {
      const stem = plain.replace(/(…|\.\.\.)$/, '').trim();
      if (stem.length >= 12) suppressed.prefixes.push(stem);
    }
  }

  let residual = null;
  let showResidual = false;
  if (hasCard) {
    residual = stripResidualCard(alert.card, suppressed);
    const hasBody = Array.isArray(residual?.body) && residual.body.length > 0;
    const hasActions = Array.isArray(residual?.actions) && residual.actions.length > 0;
    showResidual = hasBody || hasActions;
  }

  const extraFacts = facts.filter((fact, index) => {
    if (index === messageFactIndex) return false;
    const key = normKey(fact.title);
    const value = normText(fact.value);
    if (!value) return false;
    if (MESSAGE_KEYS.has(key)) return false;
    if (TITLE_KEYS.has(key)) return false;
    if (normText(alert.title) && value === normText(alert.title)) return false;
    if (SEVERITY_KEYS.has(key)) return false;
    if (STATUS_KEYS.has(key)) return false;
    if (INCIDENT_KEYS.has(key)) return false;
    if (normText(alert.incidentNumber) && value === normText(alert.incidentNumber)) return false;
    if (SOURCE_KEYS.has(key)) return false;
    if (normText(alert.workflowName) && value === normText(alert.workflowName)) return false;
    if (SENT_KEYS.has(key)) return false;
    return true;
  });

  return { message, extraFacts, residual, showResidual, hasCard };
}

export default function AlertCard({ alert, onSubmit }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  const model = buildAlertModel(alert);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copyIncident = async (event) => {
    event.stopPropagation();
    const ok = await copyText(alert.incidentNumber);
    if (!ok) {
      toast('Could not copy the incident number.', 'error');
      return;
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1700);
  };

  const severity = alert.severity || '';
  const incident = alert.incidentNumber || '';
  const source = alert.workflowName || '';
  const sentAt = alert.createdAt ? new Date(Number(alert.createdAt)) : null;
  const sentValid = sentAt && !Number.isNaN(sentAt.getTime());

  return (
    <div className={cx('alert-card', `status-${alert.status}`)} data-testid="alert-card">
      <header className="alert-card-header">
        <div className="alert-post-head">
          <span className="alert-sender"><strong>{source}</strong> via Workflows</span>
          {sentValid && (
            <>
              <span className="alert-meta-sep" aria-hidden="true">·</span>
              <time
                className="alert-time"
                dateTime={sentAt.toISOString()}
                title={formatDateTime(alert.createdAt)}
              >
                {formatRelative(alert.createdAt)}
              </time>
            </>
          )}
          {severity && (
            <>
              <span className="alert-meta-sep" aria-hidden="true">·</span>
              <span className="alert-severity">Severity: {severity}</span>
            </>
          )}
        </div>
        <div className="alert-card-head">
          <h3 className="alert-title">{alert.title}</h3>
          <span className={cx('status-badge', `status-${alert.status}`)}>
            <StatusSymbol status={alert.status} />
            {statusLabel(alert.status)}
          </span>
        </div>
      </header>

      <div className="alert-card-groups">
        {(source || incident) && (
          <div className="alert-facts-group" data-group="source">
            {source && (
              <div className="alert-fact-row">
                <span className="alert-fact-label">Source</span>
                <span className="alert-fact-value">{source}</span>
              </div>
            )}
            {incident && (
              <div className="alert-fact-row">
                <span className="alert-fact-label">Incident Number</span>
                <span className="alert-fact-value alert-fact-id">
                  <span className="alert-id-text" title={incident}>{incident}</span>
                  <button
                    type="button"
                    className={cx('id-copy-btn', copied && 'is-copied')}
                    onClick={copyIncident}
                    aria-label={`Copy incident number ${incident}`}
                    title={`Copy incident number: ${incident}`}
                  >
                    {copied ? <Icon name="Check" size={13} /> : <Icon name="Copy" size={13} />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                </span>
              </div>
            )}
          </div>
        )}

        {model.message && (
          <div className="alert-message-block" data-group="message">
            <span className="alert-fact-label">Message</span>
            <p className="alert-message">{renderRichText(model.message)}</p>
          </div>
        )}

        {(sentValid || model.extraFacts.length > 0) && (
          <div className="alert-facts-group" data-group="details">
            {sentValid && (
              <div className="alert-fact-row">
                <span className="alert-fact-label">Sent At</span>
                <span className="alert-fact-value">
                  <time dateTime={sentAt.toISOString()} title={formatFullUtc(alert.createdAt)}>
                    {formatFriendlyLocal(alert.createdAt)}
                  </time>
                </span>
              </div>
            )}
            {model.extraFacts.map((fact, index) => (
              <div className="alert-fact-row" key={`${fact.title}-${index}`}>
                <span className="alert-fact-label">{fact.title}</span>
                <span className="alert-fact-value">{renderRichText(fact.value)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {!model.hasCard && (
        <p className="alert-no-card">This alert has no card content. See Details in Workflows for the original payload.</p>
      )}

      {model.showResidual && (
        <div className="alert-card-extra">
          <AdaptiveCardView
            card={model.residual}
            onSubmit={onSubmit}
            ariaLabel={`Alert card details: ${alert.title}`}
         />
        </div>
      )}

      <div className="alert-foot">
        {incident && (
          <button
            type="button"
            className={cx('incident-btn', copied && 'is-copied')}
            onClick={copyIncident}
            title={`Tap to copy incident number: ${incident}`}
            aria-label={`Copy incident number ${incident}`}
          >
            <span className="incident-text">{truncateMiddle(incident, 26)}</span>
            <span className="incident-copy-icon" aria-hidden="true">
              {copied ? <Icon name="Check" size={12} /> : <Icon name="Copy" size={12} />}
            </span>
          </button>
        )}
        {source && <span className="alert-foot-source" title={source}>{source}</span>}
      </div>
    </div>
  );
}
