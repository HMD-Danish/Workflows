// Safe, tiny Markdown renderer for release note descriptions. Everything is escaped
// first, then a small whitelist is applied: **bold**, *italic*, `code`, [text](https://...)
// and line breaks. Raw HTML and non-http(s) links never become markup.

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function safeUrl(raw) {
  const url = String(raw ?? '').trim();
  if (!/^https?:\/\//i.test(url)) return '';
  if (/[\s<>"']/.test(url)) return '';
  return url;
}

function inlineMarkdown(raw) {
  let html = escapeHtml(raw);
  html = html.replace(/\[([^\]]{1,120})\]\(([^)\s]{1,300})\)/g, (match, label, url) => {
    const href = safeUrl(url.replace(/&amp;/g, '&'));
    if (!href) return label;
    return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer nofollow">${label}</a>`;
  });
  html = html.replace(/\*\*([^*]{1,300})\*\*/g, '<strong>$1</strong>');
  html = html.replace(/(^|[^*])\*([^*\n]{1,300})\*/g, '$1<em>$2</em>');
  html = html.replace(/`([^`\n]{1,200})`/g, '<code>$1</code>');
  return html;
}

export function renderSafeMarkdown(input, max = 2000) {
  const text = String(input ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\r\n?/g, '\n').trim().slice(0, max);
  if (!text) return '';
  const paragraphs = text.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  return paragraphs.map((block) => {
    const lines = block.split('\n');
    if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
      return `<ul>${lines.map((line) => `<li>${inlineMarkdown(line.replace(/^\s*[-*]\s+/, ''))}</li>`).join('')}</ul>`;
    }
    return `<p>${lines.map((line) => inlineMarkdown(line)).join('<br />')}</p>`;
  }).join('');
}
