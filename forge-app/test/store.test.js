'use strict';
// store.saveSettings with an in-memory @forge/kvs.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const mem = new Map();
const kvs = {
  get: async (k) => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : undefined),
  set: async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); },
  delete: async (k) => { mem.delete(k); },
};
const filename = require.resolve('@forge/kvs', { paths: [path.join(__dirname, '..', 'src')] });
require.cache[filename] = { id: filename, filename, loaded: true, exports: { kvs, WhereConditions: {} }, children: [], paths: [] };
const store = require('../src/store');

const base = { inboxSpaceId: '10', allowedAuthors: ['account-alice-0001'], audiences: { product: { spaceId: '20' } } };

test('saveSettings without rev still works and starts rev counting', async () => {
  mem.clear();
  const r = await store.saveSettings(base);
  assert.equal(r.ok, true);
  assert.equal(r.settings.rev, 1);
  const r2 = await store.saveSettings(base); // no rev again: allowed, rev still increments
  assert.equal(r2.ok, true);
  assert.equal(r2.settings.rev, 2);
});

test('saveSettings with the current rev succeeds and increments rev', async () => {
  mem.clear();
  const first = await store.saveSettings({ ...base, rev: 0 });
  assert.equal(first.ok, true);
  assert.equal(first.settings.rev, 1);
  const second = await store.saveSettings({ ...base, inboxSpaceId: '11', rev: 1 });
  assert.equal(second.ok, true);
  assert.equal(second.settings.rev, 2);
  assert.equal((await store.getSettings()).rev, 2);
  assert.equal((await store.getSettings()).inboxSpaceId, '11');
});

test('saveSettings with a stale or future rev is refused and stores nothing', async () => {
  mem.clear();
  await store.saveSettings(base);
  await store.saveSettings(base); // rev 2
  for (const rev of [0, 1, 3, 99]) {
    const r = await store.saveSettings({ ...base, inboxSpaceId: '77', rev });
    assert.equal(r.ok, false, 'rev ' + rev);
    assert.match(r.errors[0], /changed since/);
  }
  const now = await store.getSettings();
  assert.equal(now.rev, 2);
  assert.equal(now.inboxSpaceId, '10');
});

test('saveSettings with rev 0 on a never-saved store is accepted', async () => {
  mem.clear();
  const r = await store.saveSettings({ ...base, rev: 0 });
  assert.equal(r.ok, true);
});
