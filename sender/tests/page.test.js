import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inboxTitle, renderPage, parseHeader, firstHeading, audienceTitle, contentHash } from '../src/page.js';

const fields = { source: 'github.com/acme/shop', path: '.kiro/specs/login/requirements.md', commit: '3f2a9c1e', audience: 'product', title: 'Login: requirements' };

test('title convention is "<source> :: <path>"', () => {
  assert.equal(inboxTitle('github.com/acme/shop', '.kiro/specs/login/requirements.md'), 'github.com/acme/shop :: .kiro/specs/login/requirements.md');
  assert.throws(() => inboxTitle('github.com/acme/shop', `${'x/'.repeat(130)}a.md`), /longer than 255/);
});

test('header block matches CONTRACT.md: first block, info string bridge, fields in order', () => {
  const { title, body, hash } = renderPage(fields, '# Login\n\nText.\n');
  assert.equal(title, 'github.com/acme/shop :: .kiro/specs/login/requirements.md');
  assert.equal(body, [
    '```bridge', 'bridge: 1', 'source: github.com/acme/shop', 'path: .kiro/specs/login/requirements.md', 'commit: 3f2a9c1e',
    'audience: product', 'title: Login: requirements', 'action: publish', `content-hash: ${hash}`, '```', '', '# Login', '', 'Text.', '',
  ].join('\n'));
});

test('document follows the header unchanged, Mermaid blocks included', () => {
  const doc = '# A\n\n```mermaid\ngraph TD\n  A-->B\n```\n';
  const { body } = renderPage(fields, doc);
  assert.ok(body.endsWith(`\n\n${doc}`));
});

test('optional key and action delete are written; one-line values only', () => {
  const { body } = renderPage({ ...fields, key: 'shop#login', action: 'delete' }, 'x');
  assert.match(body, /\nkey: shop#login\naction: delete\n/);
  assert.throws(() => renderPage({ ...fields, title: 'a\nb' }, 'x'), /one line/);
});

test('content hash changes with any part of the page and nothing else', () => {
  const a = renderPage(fields, 'doc');
  assert.equal(renderPage(fields, 'doc').hash, a.hash);
  assert.notEqual(renderPage(fields, 'doc2').hash, a.hash);
  assert.notEqual(renderPage({ ...fields, commit: 'beef' }, 'doc').hash, a.hash);
  assert.notEqual(renderPage({ ...fields, audience: 'support' }, 'doc').hash, a.hash);
  assert.equal(contentHash('t', 'b').length, 16);
});

test('header is parsed back from Markdown, from a fence without language, and from storage XHTML', () => {
  const { body, hash } = renderPage(fields, '# Doc\n\nname: not a header\n');
  const expect = { bridge: '1', source: 'github.com/acme/shop', path: '.kiro/specs/login/requirements.md', commit: '3f2a9c1e', audience: 'product', title: 'Login: requirements', action: 'publish', 'content-hash': hash };
  assert.deepEqual(parseHeader(body), expect);
  assert.deepEqual(parseHeader(body.replace('```bridge', '```none')), expect);
  const storage = `<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">none</ac:parameter><ac:plain-text-body><![CDATA[${body.split('\n').slice(1, 9).join('\n')}]]></ac:plain-text-body></ac:structured-macro><h1>Doc</h1>`;
  assert.deepEqual(parseHeader(storage), expect);
  assert.equal(parseHeader('# no header\n'), null);
});

test('first heading skips front matter and fenced code', () => {
  assert.equal(firstHeading('---\ntitle: x\n---\n```\n# not this\n```\nIntro\n# Real one #\n## Sub'), 'Real one');
  assert.equal(firstHeading('no heading'), null);
});

test('audience title: default heading else file name; template placeholders', () => {
  assert.equal(audienceTitle(undefined, 'docs/a/refunds.md', '# Refunds\n'), 'Refunds');
  assert.equal(audienceTitle(undefined, 'docs/a/refunds.md', 'text'), 'refunds');
  assert.equal(audienceTitle('{dir}: {name} / {heading}', '.kiro/specs/login/requirements.md', '# Requirements Document'), 'login: requirements / Requirements Document');
  assert.throws(() => audienceTitle('{nope}', 'a.md', ''), /unknown placeholder/);
});
