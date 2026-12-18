'use strict';
// DEVELOPMENT ONLY. Used by manifest.dev.yml, never by the shippable manifest.yml.
// A web trigger that drives test scenarios. Every request must carry the header
// x-dev-key equal to the Forge environment variable DEV_TRIGGER_KEY (random, development only).
const crypto = require('node:crypto');
const api = require('@forge/api');
const { route } = api;
const cf = require('./confluence');
const store = require('./store');
const { enqueue } = require('./jobs');
const example = require('./example');
const { findAudiencePage } = require('./filer');
const { kvs } = require('@forge/kvs');

function authorised(req) {
  const want = process.env.DEV_TRIGGER_KEY || '';
  const h = req.headers || {};
  const got = [].concat(h['x-dev-key'] || h['X-Dev-Key'] || [])[0] || '';
  if (want.length < 32 || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const reply = (status, obj) => ({ statusCode: status, headers: { 'Content-Type': ['application/json'] }, body: JSON.stringify(obj) });

async function handle(cmd) {
  switch (cmd.action) {
    case 'setup': return example.setup();
    case 'example': return example.createExample();
    case 'settings': return store.getSettings();
    case 'patchSettings': {
      const s = await store.getSettings();
      return store.saveSettings({ ...s, ...cmd.patch });
    }
    case 'whoami': {
      const r = await api.asApp().requestConfluence(route`/wiki/rest/api/user/current?expand=operations`, { headers: { Accept: 'application/json' } });
      return { status: r.status, body: await r.json().catch(() => null) };
    }
    case 'put': { // create or update an inbox page as the app; optionally register it as trusted
      const s = await store.getSettings();
      const existing = await cf.findPageByTitle(s.inboxSpaceId, cmd.title);
      let page;
      if (existing) {
        const meta = await cf.getPageMeta(existing.id);
        page = await cf.updatePage({ id: String(existing.id), title: cmd.title, storage: cmd.storage, versionNumber: meta.version.number + 1, message: 'dev test' });
      } else {
        page = await cf.createPage({ spaceId: s.inboxSpaceId, title: cmd.title, storage: cmd.storage });
      }
      const version = (page.version && page.version.authorId) ? page.version : (await cf.getPageMeta(page.id)).version;
      if (cmd.trusted) await store.setTrusted({ pageId: String(page.id), authorId: version.authorId, versionNumber: version.number, at: new Date().toISOString(), by: 'dev trigger' });
      return { pageId: String(page.id), version: version.number, authorId: version.authorId, trusted: Boolean(cmd.trusted) };
    }
    case 'read': {
      const p = await cf.getPage(cmd.pageId);
      if (!p) return { missing: true };
      const meta = await cf.getPageMeta(cmd.pageId);
      const labels = await cf.getLabels(cmd.pageId);
      const att = await cf.listAttachments(cmd.pageId);
      const prop = await cf.getProperty(cmd.pageId, 'bridge-meta').catch(() => null);
      return {
        id: p.id, title: p.title, spaceId: p.spaceId, parentId: meta.parentId, status: p.status, version: p.version, labels,
        attachments: att.map((a) => ({ id: a.id, title: a.title, mediaType: a.mediaType, fileSize: a.fileSize })),
        property: prop && prop.value, body: cmd.full ? p.body.storage.value : p.body.storage.value.slice(0, cmd.chars || 1500),
      };
    }
    case 'status': { // page status even if trashed
      const r = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${cmd.pageId}?status=trashed&status=current`, { headers: { Accept: 'application/json' } });
      const b = await r.json().catch(() => null);
      return { http: r.status, status: b && b.status, title: b && b.title };
    }
    case 'log': return (await store.readLog(cmd.limit || 15));
    case 'index': return { index: await store.getIndex(cmd.key), seen: cmd.pageId ? await store.getSeen(cmd.pageId) : undefined };
    case 'dropIndex': { // simulate a lost index entry
      const idx = await store.getIndex(cmd.key);
      await store.deleteIndex(cmd.key, idx && idx.pageId);
      return { dropped: idx };
    }
    case 'find': {
      const f = await findAudiencePage(cmd.key, cmd.title, cmd.target);
      return { via: f.via, pageId: f.idx && f.idx.pageId };
    }
    case 'lockTest': { // two parallel attempts on the same lock: exactly one must win
      const id = 'locktest-' + Date.now();
      const r = await Promise.all([store.lock(id), store.lock(id), store.lock(id)]);
      const again = await store.lock(id);
      await store.unlock(id);
      const afterUnlock = await store.lock(id);
      await store.unlock(id);
      return { parallel: r, whileHeld: again, afterUnlock };
    }
    case 'enqueue': return enqueue(cmd.pageId, { force: Boolean(cmd.force) }, 0);
    case 'trash': await cf.trashPage(cmd.pageId); return { ok: true };
    case 'kvsKeys': {
      const r = await kvs.query().where('key', require('@forge/kvs').WhereConditions.beginsWith(cmd.prefix || '')).limit(50).getMany();
      return r.results.map((x) => x.key);
    }
    default: return { error: 'unknown action' };
  }
}

exports.devTrigger = async (req) => {
  if (!authorised(req)) return reply(403, { error: 'forbidden' });
  try {
    const cmd = JSON.parse(req.body || '{}');
    return reply(200, await handle(cmd));
  } catch (e) {
    return reply(500, { error: String(e && e.stack ? e.stack : e).slice(0, 1500) });
  }
};
