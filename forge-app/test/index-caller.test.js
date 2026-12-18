'use strict';
// callerOf (src/index.js) is not exported, so it is tested through toolScheme / toolStatus / toolPublish.
// store, confluence, jobs, filer and example are replaced by fakes; direct.js is the real one.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');
const ALICE = 'account-alice-0001';
const settings = {
  schema: 1, inboxSpaceId: '10', inboxSpaceKey: 'IN', allowedAuthors: [ALICE], rev: 1,
  audiences: { product: { spaceId: '20', spaceKey: 'PROD' } }, options: { agentTool: true },
};
const accepted = [];
const stub = (name, exports) => {
  const filename = require.resolve(path.join(SRC, name));
  require.cache[filename] = { id: filename, filename, loaded: true, exports, children: [], paths: [] };
};
stub('store', {
  getSettings: async () => settings, getSite: async () => 'https://x.atlassian.net/wiki',
  putPending: async (id) => { accepted.push(id); }, getPending: async () => null, getResult: async () => null,
  readLog: async () => [], listIndex: async () => [], getIndex: async () => null,
});
stub('confluence', {});
stub('jobs', { enqueue: async () => {}, enqueueDoc: async () => {} });
stub('filer', { processInboxPage: async () => {}, siteAddress: async () => null, META_KEY: 'k', publish: async () => {}, findAudiencePage: async () => null, short: (s) => s });
stub('example', { createExample: async () => ({}) });
console.log = () => {};
console.error = () => {};
const index = require('../src/index');

test('callerOf trusts context.principal.accountId', async () => {
  const r = await index.toolScheme({}, { principal: { accountId: ALICE } });
  assert.equal(r.youMayPublish, true);
});

test('callerOf ignores payload.context.accountId when the runtime principal is absent', async () => {
  for (const ctx of [undefined, null, {}, { principal: {} }]) {
    const r = await index.toolScheme({ context: { accountId: ALICE } }, ctx);
    assert.equal(r.youMayPublish, false, JSON.stringify(ctx));
    assert.match(r.why, /no Atlassian account/);
  }
});

test('callerOf ignores payload.context.principal.accountId when the runtime principal is absent', async () => {
  const r = await index.toolScheme({ context: { principal: { accountId: ALICE } } }, {});
  assert.equal(r.youMayPublish, false);
  assert.match(r.why, /no Atlassian account/);
});

test('callerOf ignores top-level payload.accountId and payload.principal', async () => {
  const r = await index.toolScheme({ accountId: ALICE, principal: { accountId: ALICE } }, {});
  assert.equal(r.youMayPublish, false);
});

test('a runtime principal wins over a different account in the payload', async () => {
  const r = await index.toolScheme({ context: { accountId: ALICE } }, { principal: { accountId: 'account-bob-000002' } });
  assert.equal(r.youMayPublish, false);
  assert.match(r.why, /not on the list/);
});

test('callerOf rejects a malformed principal account id', async () => {
  for (const id of ['', 'a b', 'short', 42, { x: 1 }, 'x'.repeat(129)]) {
    const r = await index.toolScheme({}, { principal: { accountId: id } });
    assert.equal(r.youMayPublish, false, String(id));
  }
});

test('toolStatus and toolPublish refuse a payload-only identity', async () => {
  const s = await index.toolStatus({ source: 'github.com/a/b', context: { accountId: ALICE } }, {});
  assert.equal(s.ok, false);
  const before = accepted.length;
  const p = await index.toolPublish({ source: 'github.com/a/b', path: 'a.md', commit: 'abcd1234', audience: 'product', markdown: '# x', context: { accountId: ALICE } }, {});
  assert.equal(p.accepted, false);
  assert.equal(accepted.length, before);
});
