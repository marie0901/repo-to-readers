import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitFrontMatter, JIRA_KEY, renderPage, parseHeader, contentHash } from '../src/page.js';
import { parseConfig } from '../src/config.js';
import { buildPages } from '../src/plan.js';

const fields = { source: 'github.com/acme/shop', path: 'docs/a.md', commit: '3f2a9c1e', audience: 'product', title: 'A' };

// ---- splitFrontMatter ---------------------------------------------------------------

test('splitFrontMatter: no front matter leaves the text alone', () => {
  assert.deepEqual(splitFrontMatter('# Hi\n\ntext'), { fields: {}, body: '# Hi\n\ntext' });
  assert.deepEqual(splitFrontMatter(''), { fields: {}, body: '' });
  assert.deepEqual(splitFrontMatter(undefined), { fields: {}, body: '' });
  assert.deepEqual(splitFrontMatter('text\n---\na: b\n---\n').fields, {});
});

test('splitFrontMatter: flat fields, lower-cased names, body after the block, CRLF', () => {
  const r = splitFrontMatter('---\r\nTitle: Login flow\r\nJira: PETAL-1\r\n---\r\n# Body\r\n');
  assert.deepEqual(r.fields, { title: 'Login flow', jira: 'PETAL-1' });
  assert.equal(r.body, '# Body\n', 'line endings of the body are normalised to LF');
});

test('splitFrontMatter: quoted values and a trailing comment', () => {
  const r = splitFrontMatter('---\ntitle: "A: b # not a comment"\nowner: \'me\'\njira: PETAL-2   # epic\n---\nbody');
  assert.equal(r.fields.title, 'A: b # not a comment');
  assert.equal(r.fields.owner, 'me');
  assert.equal(r.fields.jira, 'PETAL-2');
});

test('splitFrontMatter: lists, nested values, block scalars and empty values are ignored', () => {
  const r = splitFrontMatter('---\ntags:\n  - a\nnested:\n  child: x\nflow: [a, b]\nmap: {a: 1}\ntext: |\n  more\nempty:\nok: yes\n---\nb');
  assert.deepEqual(r.fields, { ok: 'yes' });
});

test('splitFrontMatter: unterminated block (or end beyond 200 lines) returns the text unchanged', () => {
  const t = '---\ntitle: x\nno end here\n';
  assert.deepEqual(splitFrontMatter(t), { fields: {}, body: t });
  const long = '---\n' + 'a: b\n'.repeat(300) + '---\nbody';
  assert.deepEqual(splitFrontMatter(long), { fields: {}, body: long });
});

test('splitFrontMatter: BOM, duplicate names keep the first, "..." terminator', () => {
  const r = splitFrontMatter('﻿---\ntitle: First\ntitle: Second\n...\nbody');
  assert.equal(r.fields.title, 'First');
  assert.equal(r.body, 'body');
});

test('splitFrontMatter: an empty quoted value is dropped', () => {
  assert.deepEqual(splitFrontMatter('---\ntitle: ""\n---\nb').fields, {});
});

test('JIRA_KEY accepts keys and nothing else', () => {
  for (const ok of ['PETAL-1', 'AB-12', 'A_B9-100', 'ABCDEFGHIJKLMNOPQRST-999999999']) assert.ok(JIRA_KEY.test(ok), ok);
  for (const bad of ['PETAL', 'petal-1', 'PETAL-0', 'PETAL-01', '12-3', 'A-1', 'A-1; DROP', 'PETAL-1 ', ' PETAL-1', 'PETAL-1\nX-2', 'PETAL-1234567890', '']) assert.ok(!JIRA_KEY.test(bad), JSON.stringify(bad));
});

// ---- renderPage ---------------------------------------------------------------------

test('renderPage: jira line sits between parent and key/action, in the documented order', () => {
  const { body, header } = renderPage({ ...fields, changed: '2026-12-01', change: 'x', parent: 'docs/index.md', jira: 'PETAL-1', key: 'k' }, 'doc');
  const lines = body.split('\n').slice(1, body.split('\n').indexOf('```', 1));
  assert.deepEqual(lines.map((l) => l.split(':')[0]), [
    'bridge', 'source', 'path', 'commit', 'changed', 'change', 'audience', 'title', 'parent', 'jira', 'key', 'action', 'content-hash',
  ]);
  assert.ok(lines.includes('jira: PETAL-1'));
  assert.equal(header.jira, 'PETAL-1');
  assert.equal(parseHeader(body).jira, 'PETAL-1');
});

test('renderPage: no jira line when the field is absent, null or empty; the hash is the same as before the field existed', () => {
  const plain = renderPage(fields, '# A\n');
  for (const jira of [undefined, null, '']) {
    const r = renderPage({ ...fields, jira }, '# A\n');
    assert.ok(!/^jira:/m.test(r.body));
    assert.equal(r.body, plain.body);
    assert.equal(r.hash, plain.hash);
  }
  // hard expectation: the hash covers title and the page without its content-hash line
  const bodyWithoutHash = ['```bridge', 'bridge: 1', 'source: github.com/acme/shop', 'path: docs/a.md', 'commit: 3f2a9c1e', 'audience: product', 'title: A', 'action: publish', '```', '', '# A', ''].join('\n');
  assert.equal(plain.hash, contentHash('github.com/acme/shop :: docs/a.md', bodyWithoutHash));
});

test('renderPage: a jira value changes the hash; a multi-line jira value is refused', () => {
  assert.notEqual(renderPage({ ...fields, jira: 'PETAL-1' }, 'x').hash, renderPage(fields, 'x').hash);
  assert.throws(() => renderPage({ ...fields, jira: 'A-1\nkey: forged' }, 'x'), /one line/);
});

// ---- buildPages ---------------------------------------------------------------------

const planOf = (files, rules = '[{files: "docs/**", audience: product}]', extra = {}) => {
  const repo = { files: () => Object.keys(files), read: (p) => files[p], commitOf: () => 'c1', isDirty: () => false, source: () => null, ...extra };
  return buildPages(parseConfig(`inbox: I\nsource: s/r\nrules: ${rules}`), repo);
};

test('buildPages: front matter is stripped from the body; jira (upper-cased) and title come from it', () => {
  const { pages } = planOf({ 'docs/a.md': '---\ntitle: Front title\njira: petal-5\nowner: x\n---\n# Heading\n\nText\n' });
  const [p] = pages;
  assert.equal(p.header.title, 'Front title');
  assert.equal(p.header.jira, 'PETAL-5');
  assert.ok(!p.body.includes('owner: x'));
  assert.ok(!p.body.includes('---'));
  assert.ok(p.body.endsWith('\n\n# Heading\n\nText\n'));
  assert.match(p.body, /\njira: PETAL-5\n/);
  assert.match(p.body, /\ntitle: Front title\n/);
});

test('buildPages: front matter without title uses the first heading; no jira means no jira line', () => {
  const { pages } = planOf({ 'docs/a.md': '---\nowner: x\n---\n# Heading\n' });
  assert.equal(pages[0].header.title, 'Heading');
  assert.ok(!('jira' in pages[0].header) || !pages[0].header.jira);
  assert.ok(!/^jira:/m.test(pages[0].body));
});

test('buildPages: a rule title template wins over the front matter title', () => {
  const { pages } = planOf({ 'docs/a.md': '---\ntitle: Front title\n---\n# Heading\n' }, '[{files: "docs/**", audience: product, title: "{dir}: {heading}"}]');
  assert.equal(pages[0].header.title, 'docs: Heading');
});

test('buildPages: a bad jira value throws an error naming the file', () => {
  for (const bad of ['PETAL', 'petal-0', '12-3', 'A-1; DROP']) {
    assert.throws(
      () => planOf({ 'docs/ok.md': '# ok', 'docs/bad.md': `---\njira: ${bad}\n---\n# x` }),
      (e) => e.message.startsWith('docs/bad.md:') && /jira/.test(e.message),
      bad,
    );
  }
});

test('buildPages: a quoted jira value is read, and a jira in a code block of the body is not', () => {
  const { pages } = planOf({ 'docs/a.md': '---\njira: "petal-9"\n---\n# A\n\n```\n---\njira: nope\n---\n```\n' });
  assert.equal(pages[0].header.jira, 'PETAL-9');
});

test('buildPages: a document without front matter gives the same page as before the change', () => {
  const doc = '# Plain\n\nText with --- and jira: x\n\n---\n\nmore\n';
  const { pages } = planOf({ 'docs/p.md': doc });
  const before = renderPage({ source: 's/r', path: 'docs/p.md', commit: 'c1', audience: 'product', title: 'Plain', parent: null }, doc);
  assert.equal(pages[0].title, before.title);
  assert.equal(pages[0].body, before.body);
  assert.equal(pages[0].hash, before.hash);
  assert.ok(!/^jira:/m.test(pages[0].body));
});

test('buildPages: a document that starts with a thematic break but has no closing marker is left alone', () => {
  const doc = '---\n\n# Title\n\nno closing marker\n';
  const { pages } = planOf({ 'docs/p.md': doc });
  assert.ok(pages[0].body.endsWith('\n\n' + doc));
});
