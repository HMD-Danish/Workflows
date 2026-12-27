// Shared release-notes policy: categories, validation and safe text cleanup.

export const RELEASE_CATEGORIES = [
  { key: 'new', label: 'New' },
  { key: 'improved', label: 'Improved' },
  { key: 'fixed', label: 'Fixed' },
  { key: 'security', label: 'Security' },
];

export const RELEASE_STATUSES = ['draft', 'approved', 'published'];

export const RELEASE_VERSION_PATTERN = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;

export function cleanReleaseText(value, max = 200) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

// Descriptions allow basic Markdown only. Raw HTML angle brackets are removed so
// stored text can never become markup, even before the renderer escapes it.
export function cleanReleaseMarkdown(value, max = 2000) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[<>]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .slice(0, max);
}

export function cleanReleaseDate(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
  const date = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

export function validateReleaseInput(body) {
  const errors = [];
  const version = String(body?.version ?? '').trim();
  if (!RELEASE_VERSION_PATTERN.test(version)) errors.push('Use a version number like 1.2.0.');
  const title = cleanReleaseText(body?.title, 120);
  if (!title) errors.push('Enter a release title.');
  const date = cleanReleaseDate(body?.date);
  if (!date) errors.push('Choose a release date.');
  const rawItems = Array.isArray(body?.items) ? body.items.slice(0, 80) : [];
  const items = [];
  for (const raw of rawItems) {
    const category = RELEASE_CATEGORIES.some((entry) => entry.key === raw?.category) ? raw.category : '';
    const text = cleanReleaseText(raw?.text, 200);
    const description = cleanReleaseMarkdown(raw?.description, 2000);
    if (!category || !text) continue;
    items.push({ category, text, description });
  }
  if (items.length === 0) errors.push('Add at least one release item.');
  return {
    errors,
    value: {
      version,
      title,
      date,
      items,
      needsMaintenance: !!body?.needsMaintenance,
    },
  };
}

// User-facing release notes must never mention admin-only or platform-internal
// topics. These terms trigger a warning in the editor and must be edited or
// explicitly confirmed as user-facing before publishing.
export const RELEASE_INTERNAL_TERMS = [
  'admin', 'admins', 'audit', 'audits', 'secret', 'secrets', 'token', 'tokens',
  'database', 'databases', 'd1', 'server', 'servers', 'hosting', 'limit', 'limits',
  'role', 'roles', 'permission', 'permissions', 'vulnerability', 'vulnerabilities',
  'moderation', 'monitoring', 'infrastructure', 'internal', 'cleanup', 'audit log',
];

// Returns the internal terms found in one line of release text.
export function lintReleaseLine(value) {
  const text = String(value ?? '');
  if (!text.trim()) return [];
  const found = [];
  for (const term of RELEASE_INTERNAL_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(^|[^A-Za-z0-9])${escaped}([^A-Za-z0-9]|$)`, 'i');
    if (pattern.test(text)) found.push(term);
  }
  return found;
}

// Returns items whose line or description mentions an internal term.
export function lintReleaseItems(items = []) {
  const flagged = [];
  (items || []).forEach((item, index) => {
    const terms = [...new Set([...lintReleaseLine(item?.text), ...lintReleaseLine(item?.description)])];
    if (terms.length > 0) flagged.push({ index, terms });
  });
  return flagged;
}

export function compareVersions(a, b) {
  const pa = String(a || '0.0.0').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

export function suggestNextVersion(versions = []) {
  const valid = versions.filter((value) => RELEASE_VERSION_PATTERN.test(String(value || '')));
  if (valid.length === 0) return '1.0.0';
  const highest = valid.sort(compareVersions)[valid.length - 1];
  const [major, minor] = highest.split('.').map((n) => Number.parseInt(n, 10) || 0);
  return `${major}.${minor + 1}.0`;
}
