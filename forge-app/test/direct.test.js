'use strict';
// The agent-tool path (src/direct.js + src/filer.js) with in-memory fakes in place of the four
// modules that need the Forge runtime: store, confluence, jobs, render. The fakes are put into
// require.cache under the resolved paths BEFORE direct.js is loaded.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const settingsLib = require('../src/lib/settings');

const SRC = path.join(__dirname, '..', 'src');
const BASE = 'https://fake.atlassian.net/wiki';
const ALICE = 'account-alice-0001';
const BOB = 'account-bob-000002';
const SOURCE = 'github.com/acme/shop';

let S; // the state of the fakes; replaced by reset()

function reset(settingsInput) {
  S = {
    settings: settingsLib.normalize(settingsInput || {
      inboxSpaceId: '10',
      allowedAuthors: [ALICE],
      audiences: {
        product: { spaceId: '20', spaceKey: 'PROD', spaceName: 'Product', parentPageId: '200', parentTitle: 'Product home' },
        support: { spaceId: '30', spaceKey: 'SUP' },
      },
    }).settings,
    kv: new Map(), index: new Map(), pending: new Map(), results: new Map(), locks: new Set(), log: [], wants: [], site: null,
    pages: new Map(), nextId: 1000, calls: [], enqueued: [], enqueuedDoc: [],
  };
}
reset();

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

const fakeStore = {
  sha,
  getSettings: async () => S.settings,
  getIndex: async (key) => S.index.get(key) || null,
  setIndex: async (key, entry) => { S.index.set(key, { ...entry, key }); },
  deleteIndex: async (key) => { S.index.delete(key); },
  isOwnPage: async () => false,
  lock: async (id) => { if (S.locks.has(id)) return false; S.locks.add(id); return true; },
  unlock: async (id) => { S.locks.delete(id); },
  addLog: async (entry) => { S.log.unshift({ time: new Date().toISOString(), ...entry }); },
  readLog: async (limit = 200) => S.log.slice(0, limit),
  getSite: async () => S.site,
  setSite: async (b) => { S.site = b; },
  putPending: async (docId, meta, markdown) => { S.pending.set(docId, { ...meta, chunks: 1, markdown }); },
  getPending: async (docId) => S.pending.get(docId) || null,
  deletePending: async (docId) => { S.pending.delete(docId); },
  setResult: async (docId, r) => { S.results.set(docId, r); },
  getResult: async (docId) => S.results.get(docId) || null,
  addWant: async (key, pageId) => { S.wants.push([key, pageId]); },
  takeWants: async () => [],
  listIndex: async (source) => [...S.index.values()].filter((e) => String(e.key).startsWith(source + '#')),
};

const fakeConfluence = {
  siteBase: async () => BASE,
  getPageMeta: async (id) => {
    const p = S.pages.get(String(id));
    return p ? { id: p.id, status: p.status, spaceId: p.spaceId, parentId: p.parentId, title: p.title, version: { number: p.version } } : null;
  },
  createPage: async ({ spaceId, parentId, title, storage }) => {
    S.calls.push('createPage');
    const id = String(S.nextId++);
    S.pages.set(id, { id, status: 'current', spaceId: String(spaceId), parentId: parentId ? String(parentId) : null, title, storage, version: 1, props: {}, labels: [], attachments: [], messages: [] });
    return { id };
  },
  updatePage: async ({ id, title, storage, versionNumber, message }) => {
    S.calls.push('updatePage');
    const p = S.pages.get(String(id));
    Object.assign(p, { title, storage, version: versionNumber });
    p.messages.push(message);
    return { id };
  },
  trashPage: async (id) => { S.calls.push('trashPage'); S.pages.get(String(id)).status = 'trashed'; },
  findPageByTitle: async (spaceId, title) => {
    const p = [...S.pages.values()].find((x) => x.spaceId === String(spaceId) && x.title === title && x.status === 'current');
    return p ? { id: p.id } : null;
  },
  getProperty: async (id, key) => { const v = S.pages.get(String(id)).props[key]; return v === undefined ? null : { value: v }; },
  setProperty: async (id, key, value) => { S.pages.get(String(id)).props[key] = value; },
  setLabels: async (id, add) => { const p = S.pages.get(String(id)); for (const l of add) if (!p.labels.includes(l)) p.labels.push(l); },
  listAttachments: async (id) => S.pages.get(String(id)).attachments,
  uploadAttachment: async (id, name) => { S.pages.get(String(id)).attachments.push({ id: 'att-' + name, title: name }); },
  deleteAttachment: async () => {},
};

const fakeJobs = {
  enqueue: async (pageId, extra, delay) => { S.enqueued.push({ pageId, extra, delay }); },
  enqueueDoc: async (docId, extra, delay) => { S.enqueuedDoc.push({ docId, extra, delay }); },
};

const fakeRender = { drawPng: async () => ({ png: Buffer.from([0x89, 0x50]), width: 300, height: 100 }) };

for (const [name, exports] of [['store', fakeStore], ['confluence', fakeConfluence], ['jobs', fakeJobs], ['render', fakeRender]]) {
  const filename = require.resolve(path.join(SRC, name));
  require.cache[filename] = { id: filename, filename, loaded: true, exports, children: [], paths: [] };
}
const direct = require('../src/direct');
console.log = () => {};
console.error = () => {};
console.warn = () => {};

const IN = { source: SOURCE, path: 'docs/flow.md', commit: 'abcd1234', audience: 'product', markdown: '# Flow\n\nHello' };
const soon = () => Date.now() + 60000;
const accept = (input, ...rest) => direct.accept({ ...IN, ...input }, rest.length ? rest[0] : ALICE);
// accept + process
async function file(input) {
  const a = await accept(input);
  assert.equal(a.accepted, true, JSON.stringify(a));
  const r = await direct.processDocument({ docId: a.docId }, soon());
  return { a, r, result: S.results.get(a.docId) };
}
const pageByTitle = (t) => [...S.pages.values()].find((p) => p.title === t);

// ---- (1) accept refusals -----------------------------------------------------------------

test('accept refuses when the tool is switched off', async () => {
  reset({ inboxSpaceId: '10', allowedAuthors: [ALICE], audiences: { product: { spaceId: '20' } }, options: { agentTool: false } });
  const r = await accept({});
  assert.equal(r.accepted, false);
  assert.equal(r.outcome, 'rejected');
  assert.match(r.reason, /switched off/);
  assert.equal(S.pending.size, 0);
  assert.equal(S.enqueuedDoc.length, 0);
});

test('accept refuses a call without a caller id and a caller who is not allowed', async () => {
  reset();
  for (const caller of [undefined, null, '', BOB, 'ACCOUNT-ALICE-0001']) {
    const r = await accept({}, caller);
    assert.equal(r.accepted, false, String(caller));
    assert.match(r.reason, /no Atlassian account|not on the list/, String(caller));
  }
  assert.equal(S.pending.size, 0);
  assert.equal(S.enqueuedDoc.length, 0);
});

test('accept: the caller cannot be named through the tool inputs', async () => {
  reset();
  const r = await accept({ caller: ALICE, callerId: ALICE, allowedAuthors: [BOB], author: ALICE }, BOB);
  assert.equal(r.accepted, false);
});

test('accept refuses empty, too long and front-matter-only markdown', async () => {
  reset();
  for (const markdown of ['', '   \n\t', undefined, null, 42, { a: 1 }]) {
    const r = await accept({ markdown });
    assert.equal(r.accepted, false, JSON.stringify(markdown));
    assert.match(r.reason, /empty/, JSON.stringify(markdown));
  }
  const tooLong = await accept({ markdown: 'x'.repeat(direct.MAX_MARKDOWN + 1) });
  assert.match(tooLong.reason, /longer than 400000/);
  assert.equal((await accept({ markdown: 'x'.repeat(direct.MAX_MARKDOWN) })).accepted, true, 'exactly at the limit is accepted');
  reset();
  const fm = await accept({ markdown: '---\ntitle: T\njira: PETAL-1\n---\n\n  \n' });
  assert.equal(fm.accepted, false);
  assert.match(fm.reason, /front matter only/);
  assert.equal(S.pending.size, 0);
});

test('accept refuses an invalid field and says which', async () => {
  reset();
  for (const [field, value, re] of [
    ['commit', 'not-a-hash', /commit/], ['source', 'https://github.com/a/b', /scheme/], ['audience', 'bad label!', /audience/],
    ['jira', 'PETAL', /jira/], ['path', '', /path/], ['source', '', /source/],
  ]) {
    const r = await accept({ [field]: value });
    assert.equal(r.accepted, false, field + '=' + value);
    assert.match(r.reason, re, field + '=' + value);
  }
  const fmJira = await accept({ markdown: '---\njira: 12-3\n---\n# x' });
  assert.match(fmJira.reason, /jira/, 'a bad key in the front matter is refused too');
  assert.equal(S.pending.size, 0);
});

test('accept refuses an audience that is not mapped and lists the known ones', async () => {
  reset();
  const r = await accept({ audience: 'Marketing' });
  assert.equal(r.accepted, false);
  assert.match(r.reason, /audience "marketing" is not mapped/);
  assert.deepEqual(r.audiences, ['product', 'support']);
  assert.equal(S.pending.size, 0);
});

// ---- (2) accept ok -----------------------------------------------------------------------

test('accept stores the pending document and enqueues one doc job; nothing touches Confluence', async () => {
  reset();
  const r = await accept({});
  assert.equal(r.accepted, true);
  assert.match(r.docId, /^[0-9a-f]{24}$/);
  assert.equal(r.key, SOURCE + '#docs/flow.md');
  assert.equal(S.pending.size, 1);
  const p = S.pending.get(r.docId);
  assert.equal(p.caller, ALICE);
  assert.equal(p.markdown, '# Flow\n\nHello');
  assert.equal(p.fields.audience, 'product');
  assert.deepEqual(S.enqueuedDoc.map((j) => j.docId), [r.docId]);
  assert.equal(S.enqueued.length, 0);
  assert.equal(S.pages.size, 0);
  assert.deepEqual(S.calls, []);
});

test('accept: title and jira default to the front matter, explicit inputs win; the front matter is not kept in the body', async () => {
  reset();
  const md = '---\ntitle: From front matter\njira: petal-7\nowner: x\n---\n# Heading\n\ntext';
  const a = await accept({ markdown: md });
  assert.equal(S.pending.get(a.docId).fields.title, 'From front matter');
  assert.equal(S.pending.get(a.docId).fields.jira, 'petal-7');
  assert.equal(S.pending.get(a.docId).markdown, '# Heading\n\ntext');
  const b = await accept({ markdown: md, title: 'Explicit', jira: 'abc-1' });
  assert.equal(S.pending.get(b.docId).fields.title, 'Explicit');
  assert.equal(S.pending.get(b.docId).fields.jira, 'abc-1');
  const c = await accept({ markdown: md, title: '   ', jira: '' });
  assert.equal(S.pending.get(c.docId).fields.title, 'From front matter', 'blank inputs count as absent');
});

test('accept: "./" prefixes of path and parent are removed; unknown inputs are not kept', async () => {
  reset();
  const a = await accept({ path: './docs/flow.md', parent: './docs/index.md', action: 'delete', key: 'forged', bridge: '2' });
  assert.equal(a.accepted, true);
  assert.equal(a.key, SOURCE + '#docs/flow.md', 'key and action cannot be set through the tool');
  const f = S.pending.get(a.docId).fields;
  assert.equal(f.path, 'docs/flow.md');
  assert.equal(f.parent, 'docs/index.md');
  assert.deepEqual(Object.keys(f).sort(), ['audience', 'commit', 'parent', 'path', 'source']);
});

// ---- (3) processDocument -----------------------------------------------------------------

test('processDocument creates the page in the audience space with the provenance note, logs, stores a result, deletes the pending document', async () => {
  reset();
  const { a, r, result } = await file({ change: 'Add flow', changed: '2026-12-01' });
  assert.deepEqual([r.status, r.outcome], ['done', 'filed']);
  assert.equal(S.pages.size, 1);
  const page = pageByTitle('Flow');
  assert.equal(page.spaceId, '20');
  assert.equal(page.parentId, '200', 'under the audience parent page');
  assert.ok(page.storage.startsWith('<ac:structured-macro ac:name="info"'));
  assert.ok(page.storage.includes('Produced from Git'));
  assert.ok(page.storage.includes(SOURCE) && page.storage.includes('docs/flow.md') && page.storage.includes('abcd1234'));
  assert.ok(page.storage.includes('Last change:</strong> 2026-12-01: Add flow'));
  assert.ok(page.storage.includes('Hello'));
  assert.deepEqual(page.labels.sort(), ['audience-product', 'bridge']);
  assert.equal(page.props['bridge-meta'].key, SOURCE + '#docs/flow.md');
  assert.equal(page.props['bridge-meta'].inboxPageId, null);
  assert.equal(S.log.length, 1);
  assert.equal(S.log[0].via, 'agent tool');
  assert.equal(S.log[0].author, ALICE);
  assert.equal(S.log[0].outcome, 'filed');
  assert.equal(S.log[0].audiencePageId, page.id);
  assert.equal(result.outcome, 'filed');
  assert.equal(result.pageId, page.id);
  assert.equal(result.url, BASE + '/pages/viewpage.action?pageId=' + page.id);
  assert.equal(result.title, 'Flow');
  assert.equal(S.pending.has(a.docId), false);
  assert.equal(S.locks.size, 0, 'lock released');
  assert.equal(S.index.get(SOURCE + '#docs/flow.md').pageId, page.id);
});

test('processDocument: the jira field puts the "Work in Jira" section on the page', async () => {
  reset();
  await file({ markdown: '---\njira: petal-4\n---\n# Flow\n\ntext' });
  const page = pageByTitle('Flow');
  assert.ok(page.storage.includes('key = PETAL-4 OR parent = PETAL-4'));
  assert.match(S.log[0].reason, /Jira work of PETAL-4 shown/);
});

test('processDocument: a document that is no longer held is skipped', async () => {
  reset();
  const r = await direct.processDocument({ docId: 'gone' }, soon());
  assert.equal(r.status, 'skipped');
});

// ---- (4) unchanged and update ------------------------------------------------------------

test('the same document again is unchanged; a changed document updates the same page', async () => {
  reset();
  const first = await file({});
  const pageId = first.result.pageId;
  const again = await file({});
  assert.equal(again.r.outcome, 'unchanged');
  assert.equal(again.result.pageId, pageId);
  assert.equal(S.pages.size, 1);
  assert.equal(S.calls.filter((c) => c === 'updatePage').length, 0);
  assert.equal(S.log.length, 2);
  assert.equal(S.log[0].outcome, 'unchanged');

  const changed = await file({ markdown: '# Flow\n\nHello, changed' });
  assert.equal(changed.r.outcome, 'filed');
  assert.equal(changed.result.pageId, pageId);
  assert.equal(S.pages.size, 1, 'no second page');
  assert.equal(S.calls.filter((c) => c === 'createPage').length, 1);
  assert.equal(S.calls.filter((c) => c === 'updatePage').length, 1);
  const page = S.pages.get(pageId);
  assert.equal(page.version, 2);
  assert.ok(page.storage.includes('Hello, changed'));
  assert.match(page.messages[0], /^From Git abcd1234/);

  const newCommit = await file({ markdown: '# Flow\n\nHello, changed', commit: 'ffff0000' });
  assert.equal(newCommit.r.outcome, 'filed', 'a new commit is a header change');
  assert.equal(S.pages.size, 1);
});

test('a title change keeps the same page (found by key)', async () => {
  reset();
  const first = await file({});
  const renamed = await file({ title: 'Flow renamed' });
  assert.equal(renamed.result.pageId, first.result.pageId);
  assert.equal(S.pages.get(first.result.pageId).title, 'Flow renamed');
  assert.equal(S.pages.size, 1);
});

test('a page that someone else made with the same title is not overwritten', async () => {
  reset();
  S.pages.set('777', { id: '777', status: 'current', spaceId: '20', parentId: null, title: 'Flow', storage: 'mine', version: 1, props: {}, labels: [], attachments: [], messages: [] });
  const { r, result } = await file({});
  assert.equal(r.outcome, 'rejected');
  assert.match(result.reason, /already has a page titled "Flow"/);
  assert.equal(S.pages.get('777').storage, 'mine');
  assert.equal(S.pages.size, 1);
});

// ---- (5) caller removed between accept and process --------------------------------------

test('a caller removed from the allowed list before processing is rejected and nothing is written', async () => {
  reset();
  const a = await accept({});
  assert.equal(a.accepted, true);
  S.settings = { ...S.settings, allowedAuthors: [BOB] };
  const r = await direct.processDocument({ docId: a.docId }, soon());
  assert.deepEqual([r.status, r.outcome], ['done', 'rejected']);
  assert.equal(S.pages.size, 0);
  assert.deepEqual(S.calls, []);
  assert.equal(S.index.size, 0);
  assert.equal(S.results.get(a.docId).outcome, 'rejected');
  assert.match(S.results.get(a.docId).reason, /not on the list of allowed authors/);
  assert.equal(S.log[0].outcome, 'rejected');
  assert.equal(S.log[0].via, 'agent tool');
  assert.equal(S.pending.has(a.docId), false);
});

test('the tool switched off between accept and process is rejected and nothing is written', async () => {
  reset();
  const a = await accept({});
  S.settings = { ...S.settings, options: { ...S.settings.options, agentTool: false } };
  const r = await direct.processDocument({ docId: a.docId }, soon());
  assert.equal(r.outcome, 'rejected');
  assert.equal(S.pages.size, 0);
});

test('an audience unmapped between accept and process is rejected', async () => {
  reset();
  const a = await accept({});
  S.settings = { ...S.settings, audiences: {} };
  const r = await direct.processDocument({ docId: a.docId }, soon());
  assert.equal(r.outcome, 'rejected');
  assert.match(S.results.get(a.docId).reason, /not mapped to a place/);
  assert.equal(S.pages.size, 0);
});

test('an audience mapped to the inbox space is rejected at processing', async () => {
  reset();
  const a = await accept({});
  S.settings = { ...S.settings, inboxSpaceId: '20' };
  const r = await direct.processDocument({ docId: a.docId }, soon());
  assert.equal(r.outcome, 'rejected');
  assert.equal(S.pages.size, 0);
});

// ---- (6) parent ---------------------------------------------------------------------------

test('a parent that is not published is rejected naming the parent; once published the child is filed under it', async () => {
  reset();
  const child = { path: 'docs/child.md', parent: 'docs/index.md', markdown: '# Child\n\nx' };
  const rejected = await file(child);
  assert.equal(rejected.r.outcome, 'rejected');
  assert.match(rejected.result.reason, /parent document "docs\/index\.md"/);
  assert.match(rejected.result.reason, /publish the parent first/);
  assert.equal(S.pages.size, 0);
  assert.equal(S.log[0].outcome, 'rejected');
  assert.equal(S.locks.size, 0);

  const parent = await file({ path: 'docs/index.md', markdown: '# Index\n\nroot' });
  assert.equal(parent.r.outcome, 'filed');
  const ok = await file(child);
  assert.equal(ok.r.outcome, 'filed');
  assert.equal(pageByTitle('Child').parentId, parent.result.pageId);
  assert.equal(pageByTitle('Child').spaceId, '20');
});

test('a parent published for another audience does not count', async () => {
  reset();
  await file({ path: 'docs/index.md', audience: 'support', markdown: '# Index\n\nroot' });
  const r = await file({ path: 'docs/child.md', parent: 'docs/index.md', markdown: '# Child' });
  assert.equal(r.r.outcome, 'rejected');
  assert.match(r.result.reason, /audience "product"/);
});

// ---- (7) links ----------------------------------------------------------------------------

test('a link to an unpublished document is plain text; after the target exists, filing again makes it a link', async () => {
  reset();
  const md = '# A\n\nSee [the B document](b.md#x) now.';
  const first = await file({ path: 'docs/a.md', markdown: md });
  assert.equal(first.r.outcome, 'filed');
  const pageA = S.pages.get(first.result.pageId);
  assert.ok(pageA.storage.includes('the B document'));
  assert.ok(!/<a\b/.test(pageA.storage));
  assert.deepEqual(first.result.missingLinks, ['docs/b.md']);
  assert.match(S.log[0].reason, /not published yet, shown as plain text: docs\/b\.md/);
  assert.deepEqual(S.wants, [], 'the agent path has no inbox page to file again');

  const same = await file({ path: 'docs/a.md', markdown: md });
  assert.equal(same.r.outcome, 'unchanged');

  const b = await file({ path: 'docs/b.md', markdown: '# B\n\nbody' });
  const again = await file({ path: 'docs/a.md', markdown: md });
  assert.equal(again.r.outcome, 'filed');
  assert.equal(again.result.pageId, first.result.pageId);
  assert.deepEqual(again.result.missingLinks, []);
  const url = BASE + '/pages/viewpage.action?pageId=' + b.result.pageId;
  assert.ok(pageA.storage.includes('<a href="' + url + '">the B document</a>'));
  assert.equal(S.pages.size, 2);

  const stable = await file({ path: 'docs/a.md', markdown: md });
  assert.equal(stable.r.outcome, 'unchanged');
});

test('links that leave the repository or point at the document itself are plain text and not missing', async () => {
  reset();
  const { result } = await file({ path: 'docs/a.md', markdown: '# A\n\n[x](../../out.md) [y](a.md) [z](https://example.com/q.md)' });
  const page = S.pages.get(result.pageId);
  assert.deepEqual(result.missingLinks, []);
  assert.equal((page.storage.match(/<a\b/g) || []).length, 1, 'only the https link');
});

// ---- (8) scheme and status ----------------------------------------------------------------

test('scheme: allowed caller', async () => {
  reset();
  const s = await direct.scheme(ALICE);
  assert.equal(s.youMayPublish, true);
  assert.equal('why' in s, false);
  assert.equal(s.site, null);
  assert.deepEqual(s.audiences, [
    { audience: 'product', space: 'Product (PROD)', underPage: 'Product home' },
    { audience: 'support', space: 'SUP', underPage: null },
  ]);
  assert.equal(s.publishing.tool, 'publish-document');
  assert.match(s.publishing.limit, /400000/);
});

test('scheme: a caller who is not allowed, no caller, tool off', async () => {
  reset();
  for (const caller of [BOB, undefined]) {
    const s = await direct.scheme(caller);
    assert.equal(s.youMayPublish, false);
    assert.ok(s.why);
    assert.deepEqual(Object.keys(s).sort(), ['why', 'youMayPublish'], 'nothing about the site for a caller who is not allowed');
  }
  S.settings = { ...S.settings, options: { ...S.settings.options, agentTool: false } };
  assert.match((await direct.scheme(ALICE)).why, /switched off/);
});

test('scheme: a space without a key or name is shown by its id', async () => {
  reset({ allowedAuthors: [ALICE], audiences: { x: { spaceId: '55' } } });
  assert.equal((await direct.scheme(ALICE)).audiences[0].space, 'space 55');
});

test('status: refuses a caller who is not allowed and a call without source', async () => {
  reset();
  assert.equal((await direct.status({ source: SOURCE }, BOB)).ok, false);
  assert.equal((await direct.status({ source: SOURCE }, undefined)).ok, false);
  const r = await direct.status({}, ALICE);
  assert.equal(r.ok, false);
  assert.match(r.reason, /"source" is required/);
});

test('status: one path and the whole repository', async () => {
  reset();
  const a = await file({ path: 'docs/a.md', markdown: '# A' });
  const b = await file({ path: 'docs/b.md', markdown: '# B' });
  await file({ source: 'github.com/other/repo', path: 'docs/c.md', markdown: '# C' });

  const one = await direct.status({ source: SOURCE, path: './docs/a.md' }, ALICE);
  assert.equal(one.ok, true);
  assert.equal(one.published, true);
  assert.equal(one.page.title, 'A');
  assert.equal(one.page.url, BASE + '/pages/viewpage.action?pageId=' + a.result.pageId);
  assert.equal(one.lastDecision.outcome, 'filed');
  assert.equal(one.lastDecision.path, 'docs/a.md');

  const none = await direct.status({ source: SOURCE, path: 'docs/zzz.md' }, ALICE);
  assert.equal(none.published, false);
  assert.equal(none.page, null);
  assert.equal(none.lastDecision, null);

  const all = await direct.status({ source: SOURCE }, ALICE);
  assert.equal(all.publishedCount, 2, 'the other repository is not listed');
  assert.deepEqual(all.published.map((p) => p.path), ['docs/a.md', 'docs/b.md']);
  assert.equal(all.published[1].url, BASE + '/pages/viewpage.action?pageId=' + b.result.pageId);
  assert.deepEqual(all.lastRejectedOrFailed, []);
});

test('status: a rejected document shows under lastRejectedOrFailed until it is filed', async () => {
  reset();
  await file({ path: 'docs/child.md', parent: 'docs/index.md', markdown: '# Child' });
  const s1 = await direct.status({ source: SOURCE }, ALICE);
  assert.equal(s1.publishedCount, 0);
  assert.equal(s1.lastRejectedOrFailed.length, 1);
  assert.equal(s1.lastRejectedOrFailed[0].path, 'docs/child.md');
  assert.equal(s1.lastRejectedOrFailed[0].outcome, 'rejected');
  assert.match(s1.lastRejectedOrFailed[0].reason, /docs\/index\.md/);
  const one = await direct.status({ source: SOURCE, path: 'docs/child.md' }, ALICE);
  assert.equal(one.published, false);
  assert.equal(one.lastDecision.outcome, 'rejected');

  await file({ path: 'docs/index.md', markdown: '# Index' });
  await file({ path: 'docs/child.md', parent: 'docs/index.md', markdown: '# Child' });
  const s2 = await direct.status({ source: SOURCE }, ALICE);
  assert.equal(s2.publishedCount, 2);
  assert.deepEqual(s2.lastRejectedOrFailed, [], 'only the last decision per document counts');
});

test('status: a failure in Confluence is logged as failed and shown', async () => {
  reset();
  const original = fakeConfluence.createPage;
  fakeConfluence.createPage = async () => { throw new Error('Confluence said 500'); };
  try {
    const { r, result } = await file({ path: 'docs/a.md' });
    assert.deepEqual([r.status, r.outcome], ['done', 'failed']);
    assert.match(result.reason, /Confluence said 500/);
    assert.equal(S.pending.has(S.log.length ? [...S.results.keys()][0] : ''), false);
    assert.equal(S.locks.size, 0);
  } finally { fakeConfluence.createPage = original; }
  const s = await direct.status({ source: SOURCE }, ALICE);
  assert.equal(s.lastRejectedOrFailed[0].outcome, 'failed');
});

// ---- (9) waitForResult --------------------------------------------------------------------

test('waitForResult returns null when no result arrives within a short budget', async () => {
  reset();
  const t0 = Date.now();
  assert.equal(await direct.waitForResult('nothing', 100), null);
  assert.ok(Date.now() - t0 < 1500);
});

test('waitForResult returns a stored result at once, and one that arrives while it waits', async () => {
  reset();
  S.results.set('d1', { outcome: 'filed' });
  assert.deepEqual(await direct.waitForResult('d1', 5000), { outcome: 'filed' });
  setTimeout(() => S.results.set('d2', { outcome: 'unchanged' }), 200);
  assert.deepEqual(await direct.waitForResult('d2', 5000), { outcome: 'unchanged' });
});

// ---- (10) busy ----------------------------------------------------------------------------

test('a locked document key makes processDocument return busy and keeps the pending document', async () => {
  reset();
  const a = await accept({});
  const lockId = 'doc-' + sha(SOURCE + '#docs/flow.md').slice(0, 32);
  S.locks.add(lockId);
  const r = await direct.processDocument({ docId: a.docId }, soon());
  assert.deepEqual(r, { status: 'busy' });
  assert.equal(S.pending.has(a.docId), true, 'not consumed');
  assert.equal(S.results.has(a.docId), false);
  assert.equal(S.log.length, 0);
  assert.equal(S.pages.size, 0);
  assert.equal(S.locks.has(lockId), true, 'the other holder keeps its lock');
  S.locks.delete(lockId);
  const retry = await direct.processDocument({ docId: a.docId }, soon());
  assert.equal(retry.outcome, 'filed');
  assert.equal(S.pending.has(a.docId), false);
});

test('accept rejects an audience named like an Object.prototype member as not mapped', async () => {
  reset();
  for (const audience of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    let r;
    await assert.doesNotReject(async () => { r = await accept({ audience }); }, audience);
    assert.equal(r.accepted, false, audience);
    assert.match(r.reason, /not mapped|audience/, audience);
    assert.doesNotMatch(r.reason, /Cannot|undefined/, audience);
  }
  assert.equal(S.pending.size, 0);
  assert.equal(S.enqueuedDoc.length, 0);
});
