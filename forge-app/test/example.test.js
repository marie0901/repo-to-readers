'use strict';
// example.setup when the example spaces cannot be created.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const settingsLib = require('../src/lib/settings');

const SRC = path.join(__dirname, '..', 'src');
let calls;
let current;
const stub = (name, exports) => {
  const filename = require.resolve(path.join(SRC, name));
  require.cache[filename] = { id: filename, filename, loaded: true, exports, children: [], paths: [] };
};
const failing = (name) => async (...a) => { calls.push(name); throw new Error('forbidden: no permission to create space'); };
stub('store', {
  getSettings: async () => current,
  saveSettings: async (s) => { calls.push('saveSettings'); return { ok: true, settings: s }; },
  setTrusted: async () => { calls.push('setTrusted'); },
});
stub('confluence', {
  getSpaceByKey: async (k) => { calls.push('getSpaceByKey:' + k); return null; },
  createSpace: async (k) => { calls.push('createSpace:' + k); throw new Error('forbidden: no permission to create space'); },
  listSpaces: async () => { calls.push('listSpaces'); return [{ id: '1', key: 'OTHER', name: 'Someone else' }]; },
  createPage: async () => { calls.push('createPage'); return { id: '1' }; },
  findPageByTitle: async () => null,
});
stub('jobs', { enqueue: async () => { calls.push('enqueue'); } });
const { setup } = require('../src/example');

test('setup names the missing space keys, saves nothing and picks no existing space', async () => {
  calls = [];
  current = settingsLib.empty();
  await assert.rejects(setup(), (e) => {
    for (const k of ['BRIDGEINBOX', 'BRIDGEPRODUCT', 'BRIDGESUPPORT']) assert.match(e.message, new RegExp(k));
    assert.match(e.message, /could not create/);
    return true;
  });
  assert.ok(!calls.includes('saveSettings'));
  assert.ok(!calls.includes('listSpaces'));
  assert.ok(!calls.includes('createPage'));
  assert.ok(!calls.includes('setTrusted'));
});

test('setup with an inbox already chosen names only the spaces that failed', async () => {
  calls = [];
  current = settingsLib.normalize({ inboxSpaceId: '10', inboxSpaceKey: 'IN' }).settings;
  await assert.rejects(setup(), (e) => {
    assert.doesNotMatch(e.message, /BRIDGEINBOX/);
    assert.match(e.message, /BRIDGEPRODUCT/);
    assert.match(e.message, /BRIDGESUPPORT/);
    return true;
  });
  assert.ok(!calls.includes('saveSettings'));
});
