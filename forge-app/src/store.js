'use strict';
// Everything the app keeps in Forge key-value storage (@forge/kvs). Keys:
//   settings                 the admin settings (schema in README.md)
//   idx:<sha256(key)>        audience page index: { key, pageId, spaceId, hash, files, title, inboxPageId }
//   own:<audiencePageId>     reverse index: audience page -> key (used to ignore events on our own pages)
//   trusted:<inboxPageId>    pages written by "Create example": { pageId, authorId, versionNumber, at }
//   seen:<inboxPageId>       last processed { versionNumber, settingsRev, outcome }
//   lock:<inboxPageId>       processing lock, expires after 16 minutes
//   log:<inverted time>:<rand>  decision log entry (newest first by key order)
//   site                     { base } address of the site's wiki, e.g. https://example.atlassian.net/wiki
//   pend:<docId>             a document handed over through the agent tool, waiting for the queue:
//                            { fields, caller, at, chunks }; its Markdown is in pend:<docId>:<n>
//   res:<docId>              what became of that document (read by the tool that is waiting for it)
//   want:<sha256(key)>:<inboxPageId>  inbox page that links to a document not published yet
const crypto = require('node:crypto');
const { kvs, WhereConditions } = require('@forge/kvs');
const settingsLib = require('./lib/settings');

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const LOG_KEEP = 200;

async function getSettings() {
  const raw = await kvs.get('settings');
  return raw ? settingsLib.normalize(raw).settings : settingsLib.empty();
}

async function saveSettings(input) {
  const current = await getSettings();
  // Refuse a save made from an older copy (for example a settings tab opened before "Create example").
  if (input && Number.isInteger(input.rev) && input.rev !== (current.rev || 0)) {
    return { ok: false, errors: ['the settings were changed since this page was loaded: reload the page and try again'] };
  }
  const { settings, errors } = settingsLib.normalize(input);
  if (errors.length) return { ok: false, errors };
  settings.rev = (current.rev || 0) + 1;
  await kvs.set('settings', settings);
  return { ok: true, settings };
}

const idxKey = (key) => 'idx:' + sha(key);
const getIndex = (key) => kvs.get(idxKey(key));
async function setIndex(key, entry) {
  await kvs.set(idxKey(key), { ...entry, key });
  if (entry.pageId) await kvs.set('own:' + entry.pageId, { key });
}
async function deleteIndex(key, pageId) {
  await kvs.delete(idxKey(key));
  if (pageId) await kvs.delete('own:' + pageId);
}
const isOwnPage = async (pageId) => Boolean(await kvs.get('own:' + pageId));

const getTrusted = (pageId) => kvs.get('trusted:' + pageId);
const setTrusted = (rec) => kvs.set('trusted:' + rec.pageId, rec);

const getSeen = (pageId) => kvs.get('seen:' + pageId);
const setSeen = (pageId, v) => kvs.set('seen:' + pageId, v);

// Returns true if the lock was taken. A lock older than its TTL has expired in storage.
async function lock(pageId) {
  try {
    await kvs.set('lock:' + pageId, { at: Date.now() }, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 16, unit: 'MINUTES' } });
    return true;
  } catch (e) {
    const held = await kvs.get('lock:' + pageId);
    if (held && Date.now() - held.at > 16 * 60 * 1000) { await kvs.delete('lock:' + pageId); return lock(pageId); }
    if (!held) { // expired between the two calls
      try { await kvs.set('lock:' + pageId, { at: Date.now() }, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 16, unit: 'MINUTES' } }); return true; } catch (e2) { return false; }
    }
    return false;
  }
}
const unlock = (pageId) => kvs.delete('lock:' + pageId);

// ---- Site address -------------------------------------------------------------------
const getSite = async () => ((await kvs.get('site')) || {}).base || null;
const setSite = (base) => kvs.set('site', { base: String(base) });

// ---- Documents handed over through the agent tool -------------------------------------
// A storage value holds at most 240 KiB; a chunk of 60 000 UTF-16 units is at most 180 kB of UTF-8.
const CHUNK = 60000;
const HOLD = { ttl: { value: 60, unit: 'MINUTES' } };

async function putPending(docId, meta, markdown) {
  const text = String(markdown);
  const chunks = Math.max(1, Math.ceil(text.length / CHUNK));
  for (let i = 0; i < chunks; i += 1) await kvs.set('pend:' + docId + ':' + i, { t: text.slice(i * CHUNK, (i + 1) * CHUNK) }, HOLD);
  await kvs.set('pend:' + docId, { ...meta, chunks }, HOLD);
}

async function getPending(docId) {
  const meta = await kvs.get('pend:' + docId);
  if (!meta) return null;
  let markdown = '';
  for (let i = 0; i < meta.chunks; i += 1) {
    const c = await kvs.get('pend:' + docId + ':' + i);
    if (!c) return null; // expired half-way: treat the document as gone
    markdown += c.t;
  }
  return { ...meta, markdown };
}

async function deletePending(docId, chunks) {
  for (let i = 0; i < (chunks || 0); i += 1) await kvs.delete('pend:' + docId + ':' + i);
  await kvs.delete('pend:' + docId);
}

const setResult = (docId, result) => kvs.set('res:' + docId, result, HOLD);
const getResult = (docId) => kvs.get('res:' + docId);

// ---- Links waiting for their target ---------------------------------------------------
const addWant = (targetKey, inboxPageId) => kvs.set('want:' + sha(targetKey) + ':' + inboxPageId, { pageId: String(inboxPageId) });

// Returns the inbox pages that wait for `targetKey` and forgets them.
async function takeWants(targetKey) {
  const r = await kvs.query().where('key', WhereConditions.beginsWith('want:' + sha(targetKey) + ':')).limit(100).getMany();
  const ids = [];
  for (const x of r.results) { ids.push(String(x.value.pageId)); await kvs.delete(x.key); }
  return ids;
}

// Index entries of one repository (for the status tool). At most `limit` entries are read.
async function listIndex(source, limit = 300) {
  const out = [];
  let cursor;
  let read = 0;
  while (read < limit) {
    let q = kvs.query().where('key', WhereConditions.beginsWith('idx:')).limit(100);
    if (cursor) q = q.cursor(cursor);
    const r = await q.getMany();
    read += r.results.length;
    for (const x of r.results) if (x.value && String(x.value.key || '').startsWith(source + '#')) out.push(x.value);
    cursor = r.nextCursor;
    if (!cursor) break;
  }
  return out;
}

// Log entries: one key each, so concurrent writers never overwrite each other.
async function addLog(entry) {
  const inverted = String(9999999999999 - Date.now()).padStart(13, '0');
  const key = 'log:' + inverted + ':' + crypto.randomBytes(3).toString('hex');
  await kvs.set(key, { time: new Date().toISOString(), ...entry });
  if (Math.random() < 0.2) await pruneLog().catch((e) => console.warn('log prune failed', String(e)));
}

async function readLog(limit = LOG_KEEP) {
  const out = [];
  let cursor;
  while (out.length < limit) {
    let q = kvs.query().where('key', WhereConditions.beginsWith('log:')).limit(Math.min(100, limit - out.length));
    if (cursor) q = q.cursor(cursor);
    const r = await q.getMany();
    out.push(...r.results.map((x) => x.value));
    cursor = r.nextCursor;
    if (!cursor) break;
  }
  return out;
}

async function pruneLog() {
  let cursor;
  let seen = 0;
  for (;;) {
    let q = kvs.query().where('key', WhereConditions.beginsWith('log:')).limit(100);
    if (cursor) q = q.cursor(cursor);
    const r = await q.getMany();
    for (const x of r.results) {
      seen += 1;
      if (seen > LOG_KEEP) await kvs.delete(x.key);
    }
    cursor = r.nextCursor;
    if (!cursor) break;
  }
}

module.exports = {
  getSettings, saveSettings, getIndex, setIndex, deleteIndex, isOwnPage, getTrusted, setTrusted, getSeen, setSeen,
  lock, unlock, addLog, readLog, pruneLog, sha,
  getSite, setSite, putPending, getPending, deletePending, setResult, getResult, addWant, takeWants, listIndex,
};
