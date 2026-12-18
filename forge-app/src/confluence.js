'use strict';
// Thin wrapper over the Confluence REST API, always as the app.
const crypto = require('node:crypto');
const api = require('@forge/api');
const { route } = api;

class HttpError extends Error {
  constructor(what, status, text) {
    super(what + ' failed: HTTP ' + status + (text ? ' ' + text.slice(0, 300) : ''));
    this.status = status;
  }
}

const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

async function call(what, r, opts = {}, okStatuses = []) {
  const res = await api.asApp().requestConfluence(r, { headers: { Accept: 'application/json' }, ...opts });
  if (!res.ok && !okStatuses.includes(res.status)) throw new HttpError(what, res.status, await res.text().catch(() => ''));
  if (res.status === 204 || okStatuses.includes(res.status)) return { status: res.status, body: null };
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function getPage(id) {
  const r = await call('read page ' + id, route`/wiki/api/v2/pages/${id}?body-format=storage`, {}, [404]);
  return r.status === 404 ? null : r.body;
}

async function getPageMeta(id) {
  const r = await call('read page ' + id, route`/wiki/api/v2/pages/${id}`, {}, [404]);
  return r.status === 404 ? null : r.body;
}

async function createPage({ spaceId, parentId, title, storage }) {
  const body = { spaceId, status: 'current', title, body: { representation: 'storage', value: storage } };
  if (parentId) body.parentId = parentId;
  return (await call('create page', route`/wiki/api/v2/pages`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) })).body;
}

async function updatePage({ id, title, storage, versionNumber, message }) {
  const body = { id, status: 'current', title, body: { representation: 'storage', value: storage }, version: { number: versionNumber, message: message || '' } };
  return (await call('update page ' + id, route`/wiki/api/v2/pages/${id}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(body) })).body;
}

// Moves the page to the trash.
async function trashPage(id) {
  await call('delete page ' + id, route`/wiki/api/v2/pages/${id}`, { method: 'DELETE' }, [404]);
}

async function findPageByTitle(spaceId, title) {
  const r = await call('find page', route`/wiki/api/v2/pages?space-id=${spaceId}&title=${title}&status=current&limit=5`);
  return (r.body.results || [])[0] || null;
}

async function getLabels(id) {
  const r = await call('read labels ' + id, route`/wiki/api/v2/pages/${id}/labels?limit=100`);
  return (r.body.results || []).map((l) => l.name);
}

async function addLabels(id, names) {
  if (!names.length) return;
  await call('add labels ' + id, route`/wiki/rest/api/content/${id}/label`, {
    method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(names.map((name) => ({ prefix: 'global', name }))),
  });
}

async function removeLabel(id, name) {
  await call('remove label ' + id, route`/wiki/rest/api/content/${id}/label?name=${name}`, { method: 'DELETE' }, [404]);
}

// Adds `add` labels and removes `remove` labels, touching only what differs.
async function setLabels(id, add, remove = []) {
  const have = new Set(await getLabels(id));
  await addLabels(id, add.filter((l) => !have.has(l)));
  for (const l of remove) if (have.has(l)) await removeLabel(id, l);
}

async function listAttachments(pageId) {
  const out = [];
  let r = await call('list attachments ' + pageId, route`/wiki/api/v2/pages/${pageId}/attachments?limit=100`);
  for (;;) {
    out.push(...(r.body.results || []));
    const next = r.body._links && r.body._links.next;
    const cursor = next && new URL(next, 'https://x').searchParams.get('cursor');
    if (!cursor || out.length > 1000) break;
    r = await call('list attachments ' + pageId, route`/wiki/api/v2/pages/${pageId}/attachments?limit=100&cursor=${cursor}`);
  }
  return out;
}

async function uploadAttachment(pageId, filename, data, contentType) {
  const safeName = String(filename).replace(/["\r\n\\]/g, '_');
  const boundary = '----bridge' + crypto.randomBytes(8).toString('hex');
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${contentType}\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}\r\nContent-Disposition: form-data; name="minorEdit"\r\n\r\ntrue\r\n--${boundary}--\r\n`);
  await call('upload ' + safeName, route`/wiki/rest/api/content/${pageId}/child/attachment`, {
    method: 'PUT',
    headers: { 'X-Atlassian-Token': 'nocheck', 'Content-Type': `multipart/form-data; boundary=${boundary}`, Accept: 'application/json' },
    body: Buffer.concat([head, data, tail]),
  });
}

async function deleteAttachment(id) {
  await call('delete attachment ' + id, route`/wiki/api/v2/attachments/${id}`, { method: 'DELETE' }, [404]);
}

async function downloadAttachment(pageId, attachmentId) {
  const res = await api.asApp().requestConfluence(route`/wiki/rest/api/content/${pageId}/child/attachment/${attachmentId}/download`);
  if (!res.ok) throw new HttpError('download attachment ' + attachmentId, res.status, '');
  return Buffer.from(await res.arrayBuffer());
}

async function getProperty(pageId, key) {
  const r = await call('read property', route`/wiki/api/v2/pages/${pageId}/properties?key=${key}`);
  return (r.body.results || [])[0] || null;
}

async function setProperty(pageId, key, value) {
  const existing = await getProperty(pageId, key);
  if (!existing) {
    await call('create property', route`/wiki/api/v2/pages/${pageId}/properties`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ key, value }) });
  } else {
    await call('update property', route`/wiki/api/v2/pages/${pageId}/properties/${existing.id}`, {
      method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ key, value, version: { number: existing.version.number + 1 } }),
    });
  }
}

async function listSpaces() {
  const out = [];
  let r = await call('list spaces', route`/wiki/api/v2/spaces?limit=250&status=current`);
  for (;;) {
    out.push(...(r.body.results || []).map((s) => ({ id: String(s.id), key: s.key, name: s.name, type: s.type, homepageId: s.homepageId })));
    const next = r.body._links && r.body._links.next;
    const cursor = next && new URL(next, 'https://x').searchParams.get('cursor');
    if (!cursor || out.length > 2000) break;
    r = await call('list spaces', route`/wiki/api/v2/spaces?limit=250&status=current&cursor=${cursor}`);
  }
  return out;
}

// Address of the site's wiki ("https://example.atlassian.net/wiki"), as the API itself reports it.
async function siteBase() {
  const r = await call('read site address', route`/wiki/api/v2/spaces?limit=1`);
  const base = r.body && r.body._links && r.body._links.base;
  return base && /^https:\/\/[a-z0-9.-]+\/wiki$/i.test(base) ? base : null;
}

async function getSpaceByKey(key) {
  const r = await call('find space', route`/wiki/api/v2/spaces?keys=${key}`);
  const s = (r.body.results || [])[0];
  return s ? { id: String(s.id), key: s.key, name: s.name, homepageId: s.homepageId } : null;
}

async function createSpace(key, name, description) {
  const r = await call('create space', route`/wiki/api/v2/spaces`, {
    method: 'POST', headers: JSON_HEADERS,
    body: JSON.stringify({ key, name, description: { value: description, representation: 'plain' } }),
  });
  const s = r.body;
  return { id: String(s.id), key: s.key, name: s.name, homepageId: s.homepageId };
}

module.exports = {
  HttpError, getPage, getPageMeta, createPage, updatePage, trashPage, findPageByTitle, getLabels, setLabels,
  listAttachments, uploadAttachment, deleteAttachment, downloadAttachment, getProperty, setProperty, listSpaces,
  getSpaceByKey, createSpace, siteBase,
};
