'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract } = require('../src/lib/header');
const { decide } = require('../src/lib/decide');
const { normalize } = require('../src/lib/settings');

const code = (lang, body) => `<ac:structured-macro ac:name="code" ac:schema-version="1">${lang == null ? '' : `<ac:parameter ac:name="language">${lang}</ac:parameter>`}<ac:plain-text-body><![CDATA[${body}]]></ac:plain-text-body></ac:structured-macro>`;
const HEADER = 'bridge: 1\nsource: github.com/acme/shop\npath: .kiro/specs/login/requirements.md\ncommit: 3f2a9c1e\naudience: product\ntitle: Login: requirements\naction: publish';

test('header found whatever the language parameter is', () => {
  for (const lang of ['bridge', 'none', null, 'yaml', 'Text']) {
    const r = extract(code(lang, HEADER) + '<h1>Doc</h1><p>x</p>');
    assert.equal(r.found, true, String(lang));
    assert.deepEqual(r.errors, []);
    assert.equal(r.header.title, 'Login: requirements');
    assert.equal(r.header.key, 'github.com/acme/shop#.kiro/specs/login/requirements.md');
    assert.equal(r.header.action, 'publish');
    assert.equal(r.bodyNodes.length, 2);
  }
});

test('header in <pre><code> and after empty paragraphs', () => {
  const r = extract('<p> </p><p>&nbsp;</p><pre><code class="language-bridge">' + HEADER.replace(/&/g, '&amp;') + '</code></pre><p>x</p>');
  assert.equal(r.found, true);
  assert.equal(r.header.audience, 'product');
});

test('no header when the first block is something else, or first line is not bridge: 1', () => {
  assert.equal(extract('<p>intro</p>' + code('bridge', HEADER)).found, false);
  assert.equal(extract(code('bridge', 'bridge: 2\nsource: a')).found, false);
  assert.equal(extract(code('bridge', 'source: a\nbridge: 1')).found, false);
  assert.equal(extract('').found, false);
});

test('first non-empty line counts, leading blank lines ok', () => {
  const r = extract(code(null, '\n\n  bridge: 1\nsource: s\npath: p.md\ncommit: abcd\naudience: Support'));
  assert.equal(r.found, true);
  assert.equal(r.header.audience, 'support');
  assert.equal(r.header.title, 'p.md');
});

test('title defaults to first h1, then file name', () => {
  const h = 'bridge: 1\nsource: s\npath: docs/a/b.md\ncommit: abcd\naudience: x';
  assert.equal(extract(code(null, h) + '<p>x</p><h2>no</h2><h1>Real <em>title</em></h1>').header.title, 'Real title');
  assert.equal(extract(code(null, h) + '<p>x</p>').header.title, 'b.md');
});

test('header errors: missing fields, bad commit, bad action, duplicates, scheme', () => {
  const bad = (body) => extract(code(null, body));
  assert.match(bad('bridge: 1\nsource: s\npath: p\ncommit: abcd').errors.join(), /audience/);
  assert.match(bad('bridge: 1\nsource: s\npath: p\ncommit: zz\naudience: a').errors.join(), /commit/);
  assert.match(bad('bridge: 1\nsource: s\npath: p\ncommit: abcd\naudience: a\naction: purge').errors.join(), /action/);
  assert.match(bad('bridge: 1\nsource: s\npath: p\ncommit: abcd\naudience: a\naudience: b').errors.join(), /twice/);
  assert.match(bad('bridge: 1\nsource: https://github.com/a\npath: p\ncommit: abcd\naudience: a').errors.join(), /scheme/);
  assert.match(bad('bridge: 1\nsource: s\npath: p\ncommit: abcd\naudience: a b').errors.join(), /audience/);
});

test('unknown fields are ignored; key and delete action read', () => {
  const r = extract(code(null, 'bridge: 1\nsource: s\npath: p\ncommit: ABCD\naudience: a\nkey: my-doc\naction: DELETE\nfoo: bar'));
  assert.deepEqual(r.errors, []);
  assert.equal(r.header.key, 'my-doc');
  assert.equal(r.header.action, 'delete');
  assert.equal(r.header.commit, 'abcd');
});

const settings = normalize({ inboxSpaceId: '100', allowedAuthors: ['557058:aaaa-bbbb'], audiences: { product: { spaceId: '200' } } }).settings;
const goodParsed = extract(code('bridge', HEADER) + '<p>x</p>');
const page = { id: '5', spaceId: '100', versionNumber: 3, authorId: '557058:aaaa-bbbb' };

test('decide: ignores pages outside the inbox', () => {
  assert.equal(decide({ page: { ...page, spaceId: '999' }, settings, parsed: goodParsed }).action, 'ignore');
  assert.equal(decide({ page, settings: normalize({}).settings, parsed: goodParsed }).action, 'ignore');
});

test('decide: allowed author publishes', () => {
  const d = decide({ page, settings, parsed: goodParsed });
  assert.equal(d.action, 'publish');
  assert.equal(d.target.spaceId, '200');
});

test('decide: author not allowed is rejected, even with a valid header', () => {
  const d = decide({ page: { ...page, authorId: '557058:evil' }, settings, parsed: goodParsed });
  assert.equal(d.action, 'reject');
  assert.match(d.reason, /not on the list/);
});

test('decide: example trust needs same page, same author, same version', () => {
  const appId = '712020:app-account';
  const p = { ...page, authorId: appId };
  const trusted = { pageId: '5', authorId: appId, versionNumber: 3 };
  assert.equal(decide({ page: p, settings, parsed: goodParsed, trusted }).action, 'publish');
  assert.equal(decide({ page: { ...p, versionNumber: 4 }, settings, parsed: goodParsed, trusted }).action, 'reject');
  assert.equal(decide({ page: { ...p, id: '6' }, settings, parsed: goodParsed, trusted }).action, 'reject');
  assert.equal(decide({ page: { ...p, authorId: '557058:someone' }, settings, parsed: goodParsed, trusted }).action, 'reject');
  assert.equal(decide({ page: p, settings, parsed: goodParsed, trusted: null }).action, 'reject');
});

test('decide: unknown audience and missing header are rejected', () => {
  const other = extract(code(null, HEADER.replace('audience: product', 'audience: finance')));
  assert.match(decide({ page, settings, parsed: other }).reason, /finance/);
  assert.match(decide({ page, settings, parsed: extract('<p>hi</p>') }).reason, /no header/);
});

test('decide: delete action', () => {
  const del = extract(code(null, HEADER.replace('action: publish', 'action: delete')));
  assert.equal(decide({ page, settings, parsed: del }).action, 'delete');
});

test('settings: validation', () => {
  const r = normalize({ inboxSpaceId: '1', allowedAuthors: ['bad id!', '557058:x-y-z', '557058:x-y-z'], audiences: { 'Bad Label': { spaceId: '2' }, ok: { spaceId: '1' }, fine: { spaceId: '3', parentPageId: '44' } } });
  assert.deepEqual(r.settings.allowedAuthors, ['557058:x-y-z']);
  assert.ok(r.errors.some((e) => /account id/.test(e)));
  assert.ok(r.errors.some((e) => /inbox space/.test(e)));
  assert.deepEqual(Object.keys(r.settings.audiences), ['fine']);
});

test('decide rejects an audience named like an Object.prototype member as not mapped', () => {
  const settings = normalize({ inboxSpaceId: '10', allowedAuthors: ['account-alice-0001'], audiences: { product: { spaceId: '20' } } }).settings;
  for (const audience of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    let r;
    assert.doesNotThrow(() => {
      r = decide({
        page: { id: '1', spaceId: '10', versionNumber: 1, authorId: 'account-alice-0001' },
        settings,
        parsed: { found: true, errors: [], header: { audience, action: 'publish' } },
        trusted: null,
      });
    }, audience);
    assert.equal(r.action, 'reject', audience);
    assert.match(r.reason, /not mapped/, audience);
  }
});
