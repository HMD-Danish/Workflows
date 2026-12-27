import { one, many, run } from './db.js';
import { newId, requestIp } from './security.js';
import { audit } from './access.js';
import { verifyAdminReauth } from './admin.js';
import { resetOrigin } from './reset.js';
import { validateReleaseInput, suggestNextVersion, lintReleaseItems, RELEASE_VERSION_PATTERN } from '../shared/release-policy.js';
import { notifyReleasePublished } from './subscribers.js';
import { postSystemHealthEvent } from './maintenance.js';
import { getDailyUsage, dailyEmailCap } from './mailer.js';
import { EMAIL_BATCH_SIZE } from '../shared/maintenance-policy.js';

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

function jsonWithCache(data, headers) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

function mapItems(rows) {
  return (rows || []).map((row) => ({
    id: row.id,
    category: row.category,
    text: row.text,
    description: row.description || '',
  }));
}

async function itemsFor(env, releaseId) {
  const rows = await many(env, 'SELECT id, category, text, description FROM release_items WHERE release_id = ? ORDER BY position ASC, id ASC', releaseId);
  return mapItems(rows);
}

async function mapRelease(env, row, withItems = true) {
  if (!row) return null;
  const items = withItems ? await itemsFor(env, row.id) : undefined;
  return {
    id: row.id,
    version: row.version,
    title: row.title,
    date: row.date,
    authorId: row.author_id || null,
    authorName: row.author_name || '',
    status: row.status,
    hidden: !!row.hidden,
    needsMaintenance: !!row.needs_maintenance,
    correctionOf: row.correction_of || '',
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    publishedAt: row.published_at ? Number(row.published_at) : null,
    publishedBy: row.published_by || '',
    ...(withItems ? { items } : {}),
  };
}

async function allVersions(env, exceptId = '') {
  const rows = await many(env, 'SELECT version FROM releases WHERE id != ?', exceptId);
  return rows.map((row) => row.version);
}

async function versionTaken(env, version, exceptId = '') {
  const row = await one(env, 'SELECT id FROM releases WHERE version = ? AND id != ?', version, exceptId);
  return Boolean(row);
}

async function insertItems(env, releaseId, items) {
  await run(env, 'DELETE FROM release_items WHERE release_id = ?', releaseId);
  let position = 0;
  for (const item of items) {
    await run(env, 'INSERT INTO release_items (release_id, category, text, description, position) VALUES (?, ?, ?, ?, ?)', releaseId, item.category, item.text, item.description || '', position);
    position += 1;
  }
}

// ---------------------------------------------------------------------------
// Admin > Releases
// ---------------------------------------------------------------------------

export async function listReleasesAdmin({ env }) {
  const rows = await many(env, 'SELECT * FROM releases ORDER BY updated_at DESC, created_at DESC');
  const releases = [];
  for (const row of rows) releases.push(await mapRelease(env, row));
  const versions = rows.map((row) => row.version);
  return { releases, nextVersion: suggestNextVersion(versions), categories: ['new', 'improved', 'fixed', 'security'] };
}

export async function createReleaseAdmin({ env, user, body, request }) {
  const checked = validateReleaseInput(body || {});
  if (checked.errors.length) throw httpError(400, checked.errors[0]);
  const value = checked.value;
  if (await versionTaken(env, value.version)) throw httpError(409, 'A release with this version already exists.');
  let correctionOf = '';
  if (body?.correctionOf) {
    const original = await one(env, 'SELECT id, version FROM releases WHERE id = ?', String(body.correctionOf));
    if (!original || !['published'].includes(original.status)) throw httpError(404, 'Only a published release can get a correction.');
    correctionOf = original.id;
  }
  const now = Date.now();
  const id = newId('rel_');
  await run(env, `INSERT INTO releases (id, version, title, date, author_id, author_name, status, hidden, needs_maintenance, correction_of, created_at, updated_at, published_at, published_by)
    VALUES (?, ?, ?, ?, ?, ?, 'draft', 0, ?, ?, ?, ?, NULL, '')`,
  id, value.version, value.title, value.date, user?.id || null, user?.name || 'admin', value.needsMaintenance ? 1 : 0, correctionOf, now, now);
  await insertItems(env, id, value.items);
  await audit(env, null, user, 'admin.release.created', 'release', id, `${correctionOf ? 'Created correction draft' : 'Created draft'} v${value.version} "${value.title}"`, requestIp(request));
  const row = await one(env, 'SELECT * FROM releases WHERE id = ?', id);
  return { release: await mapRelease(env, row) };
}

export async function updateReleaseAdmin({ env, user, params, body, request }) {
  const row = await one(env, 'SELECT * FROM releases WHERE id = ?', String(params.id || ''));
  if (!row) throw httpError(404, 'Release not found.');
  if (row.status === 'published') throw httpError(409, 'Published releases cannot be changed. Create a correction instead.');
  const checked = validateReleaseInput(body || {});
  if (checked.errors.length) throw httpError(400, checked.errors[0]);
  const value = checked.value;
  if (await versionTaken(env, value.version, row.id)) throw httpError(409, 'A release with this version already exists.');
  const now = Date.now();
  await run(env, `UPDATE releases SET version = ?, title = ?, date = ?, needs_maintenance = ?, status = 'draft', updated_at = ? WHERE id = ?`,
    value.version, value.title, value.date, value.needsMaintenance ? 1 : 0, now, row.id);
  await insertItems(env, row.id, value.items);
  await audit(env, null, user, 'admin.release.edited', 'release', row.id, `Edited draft v${value.version} "${value.title}"`, requestIp(request));
  const next = await one(env, 'SELECT * FROM releases WHERE id = ?', row.id);
  return { release: await mapRelease(env, next) };
}

export async function approveReleaseAdmin({ env, user, params, request }) {
  const row = await one(env, 'SELECT * FROM releases WHERE id = ?', String(params.id || ''));
  if (!row) throw httpError(404, 'Release not found.');
  if (row.status === 'published') throw httpError(409, 'This release is already published.');
  if (row.status !== 'approved') {
    await run(env, "UPDATE releases SET status = 'approved', updated_at = ? WHERE id = ?", Date.now(), row.id);
    await audit(env, null, user, 'admin.release.approved', 'release', row.id, `Approved v${row.version} "${row.title}"`, requestIp(request));
  }
  const next = await one(env, 'SELECT * FROM releases WHERE id = ?', row.id);
  return { release: await mapRelease(env, next) };
}

export async function correctionReleaseAdmin({ env, user, params, body, request }) {
  const original = await one(env, 'SELECT * FROM releases WHERE id = ?', String(params.id || ''));
  if (!original) throw httpError(404, 'Release not found.');
  if (original.status !== 'published') throw httpError(400, 'Only a published release can get a correction.');
  const items = (await itemsFor(env, original.id)).map((item) => ({ category: item.category, text: item.text, description: item.description }));
  const versions = await allVersions(env);
  let version = String(body?.version || '').trim();
  if (version && !RELEASE_VERSION_PATTERN.test(version)) throw httpError(400, 'Use a version number like 1.2.1.');
  if (version && await versionTaken(env, version)) throw httpError(409, 'A release with this version already exists.');
  if (!version) version = suggestNextVersion(versions);
  const title = String(body?.title || '').trim() ? String(body.title).trim().slice(0, 120) : `${original.title} (correction)`;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.date || '')) ? body.date : new Date().toISOString().slice(0, 10);
  const now = Date.now();
  const id = newId('rel_');
  await run(env, `INSERT INTO releases (id, version, title, date, author_id, author_name, status, hidden, needs_maintenance, correction_of, created_at, updated_at, published_at, published_by)
    VALUES (?, ?, ?, ?, ?, ?, 'draft', 0, ?, ?, ?, ?, NULL, '')`,
  id, version, title, date, user?.id || null, user?.name || 'admin', Number(original.needs_maintenance) ? 1 : 0, original.id, now, now);
  await insertItems(env, id, items);
  await audit(env, null, user, 'admin.release.created', 'release', id, `Created correction draft v${version} for v${original.version}`, requestIp(request));
  const row = await one(env, 'SELECT * FROM releases WHERE id = ?', id);
  return { release: await mapRelease(env, row) };
}

export async function publishReleaseAdmin({ env, user, params, body, request }) {
  await verifyAdminReauth(env, user, body);
  const row = await one(env, 'SELECT * FROM releases WHERE id = ?', String(params.id || ''));
  if (!row) throw httpError(404, 'Release not found.');
  if (row.status === 'published' && !Number(row.hidden)) throw httpError(409, 'This release is already published.');
  if (row.status !== 'approved' && row.status !== 'published') throw httpError(400, 'Approve this release before publishing.');
  const confirmVersion = String(body?.confirmVersion || '').trim();
  if (confirmVersion !== row.version) throw httpError(400, `Type the release version ${row.version} to confirm publishing.`);
  const lintFlagged = lintReleaseItems(await itemsFor(env, row.id));
  if (lintFlagged.length > 0 && body?.confirmUserFacing !== true) {
    throw httpError(400, 'Some lines mention admin-only or internal topics. Edit them or confirm they are user-facing before publishing.');
  }
  const now = Date.now();
  await run(env, "UPDATE releases SET status = 'published', hidden = 0, published_at = ?, updated_at = ?, published_by = ? WHERE id = ?", now, now, user?.name || 'admin', row.id);
  await audit(env, null, user, 'admin.release.published', 'release', row.id, `Published v${row.version} "${row.title}"`, requestIp(request));
  let systemHealth = null;
  if (body?.postSystemHealth === true) {
    systemHealth = await postSystemHealthEvent(env, {
      incidentNumber: `RELEASE-${row.version}-${now}`,
      title: `FlowTeams v${row.version} published`,
      message: `${row.title}. See What's new in FlowTeams.`,
      severity: 'Info',
      source: 'FlowTeams releases',
    });
  }
  let emailed = null;
  if (body?.emailSubscribers === true) {
    const origin = resetOrigin(env, new URL(request.url).origin);
    emailed = await notifyReleasePublished(env, { releaseId: row.id, origin });
  }
  const next = await one(env, 'SELECT * FROM releases WHERE id = ?', row.id);
  return {
    release: await mapRelease(env, next),
    systemHealth,
    emailed,
    limits: { dailyCap: dailyEmailCap(env), dailyUsed: (await getDailyUsage(env)).count, batchSize: EMAIL_BATCH_SIZE },
  };
}

export async function unpublishReleaseAdmin({ env, user, params, body, request }) {
  await verifyAdminReauth(env, user, body);
  const row = await one(env, 'SELECT * FROM releases WHERE id = ?', String(params.id || ''));
  if (!row) throw httpError(404, 'Release not found.');
  if (row.status !== 'published') throw httpError(400, 'Only a published release can be unpublished.');
  if (Number(row.hidden)) return { release: await mapRelease(env, row), alreadyHidden: true };
  await run(env, 'UPDATE releases SET hidden = 1, updated_at = ? WHERE id = ?', Date.now(), row.id);
  await audit(env, null, user, 'admin.release.unpublished', 'release', row.id, `Unpublished (hidden) v${row.version} "${row.title}"`, requestIp(request));
  const next = await one(env, 'SELECT * FROM releases WHERE id = ?', row.id);
  return { release: await mapRelease(env, next) };
}

export async function deleteReleaseAdmin({ env, user, params, body, request }) {
  await verifyAdminReauth(env, user, body);
  const row = await one(env, 'SELECT * FROM releases WHERE id = ?', String(params.id || ''));
  if (!row) throw httpError(404, 'Release not found.');
  if (body?.confirm !== true || String(body?.confirmVersion || '').trim() !== row.version) {
    throw httpError(400, `Type the release version ${row.version} and confirm to delete it.`);
  }
  await run(env, 'DELETE FROM subscriber_queue WHERE kind = ? AND release_id = ?', 'release', row.id);
  await run(env, 'DELETE FROM release_items WHERE release_id = ?', row.id);
  await run(env, 'DELETE FROM releases WHERE id = ?', row.id);
  await audit(env, null, user, 'admin.release.deleted', 'release', row.id, `Deleted v${row.version} "${row.title}"`, requestIp(request));
  return { deleted: true };
}

// ---------------------------------------------------------------------------
// What users see
// ---------------------------------------------------------------------------

export async function listPublishedReleases({ env, request }) {
  const url = new URL(request.url);
  const limit = Math.min(30, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '10', 10) || 10));
  const beforeRaw = Number.parseInt(url.searchParams.get('before') || '', 10);
  const before = Number.isFinite(beforeRaw) && beforeRaw > 0 ? beforeRaw : null;
  const rows = before
    ? await many(env, "SELECT * FROM releases WHERE status = 'published' AND hidden = 0 AND published_at < ? ORDER BY published_at DESC, id DESC LIMIT ?", before, limit + 1)
    : await many(env, "SELECT * FROM releases WHERE status = 'published' AND hidden = 0 ORDER BY published_at DESC, id DESC LIMIT ?", limit + 1);
  const hasMore = rows.length > limit;
  const visible = rows.slice(0, limit);
  const releases = [];
  for (const row of visible) {
    const full = await mapRelease(env, row);
    releases.push({
      id: full.id, version: full.version, title: full.title, date: full.date,
      publishedAt: full.publishedAt, items: full.items,
    });
  }
  const nextBefore = hasMore && visible.length ? visible[visible.length - 1].published_at : null;
  return jsonWithCache({ releases, hasMore, nextBefore }, { 'Cache-Control': 'private, max-age=30' });
}
