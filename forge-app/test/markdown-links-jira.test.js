'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { splitFrontMatter, toStorage } = require('../src/lib/markdown');
const { validate, withTitle, JIRA_KEY } = require('../src/lib/header');
const { clean, documentLink } = require('../src/lib/clean');
const { parse } = require('../src/lib/xml');
const document = require('../src/lib/document');
const { prepare, prepareMarkdown, assemble, finalHash, resolveLinkPath, sha256, PIPELINE_VERSION } = document;
const { normalize } = require('../src/lib/settings');

// ---- markdown.js: splitFrontMatter ---------------------------------------------------

test('splitFrontMatter: no front matter leaves the text alone', () => {
  assert.deepEqual(splitFrontMatter('# Hi\n\ntext'), { fields: {}, body: '# Hi\n\ntext' });
  assert.deepEqual(splitFrontMatter(''), { fields: {}, body: '' });
  assert.deepEqual(splitFrontMatter(null), { fields: {}, body: '' });
  assert.deepEqual(splitFrontMatter('text\n---\na: b\n---\n').fields, {}, 'a block that is not first is not front matter');
});

test('splitFrontMatter: flat fields, names lower-cased, body after the block', () => {
  const r = splitFrontMatter('---\nTitle: Login flow\nJira: PETAL-1\n---\n# Body\n');
  assert.deepEqual(r.fields, { title: 'Login flow', jira: 'PETAL-1' });
  assert.equal(r.body, '# Body\n');
});

test('splitFrontMatter: quoted values, trailing comment, CRLF', () => {
  const r = splitFrontMatter('---\r\ntitle: "A: b # not a comment"\r\nowner: \'me\'\r\njira: PETAL-2   # epic\r\n---\r\nbody');
  assert.equal(r.fields.title, 'A: b # not a comment');
  assert.equal(r.fields.owner, 'me');
  assert.equal(r.fields.jira, 'PETAL-2');
  assert.equal(r.body, 'body');
});

test('splitFrontMatter: lists, nested values, block scalars and empty values are ignored', () => {
  const r = splitFrontMatter('---\ntags:\n  - a\n  - b\nnested:\n  child: x\nflow: [a, b]\nmap: {a: 1}\ntext: |\n  more\nempty:\nok: yes\n---\nb');
  assert.deepEqual(r.fields, { ok: 'yes' });
});

test('splitFrontMatter: unterminated block returns the text unchanged', () => {
  const t = '---\ntitle: x\nno end here\n';
  assert.deepEqual(splitFrontMatter(t), { fields: {}, body: t });
  const long = '---\n' + 'a: b\n'.repeat(300) + '---\nbody';
  assert.deepEqual(splitFrontMatter(long), { fields: {}, body: long }, 'the end marker must be within 200 lines');
});

test('splitFrontMatter: BOM, duplicate names keep the first, "..." terminator', () => {
  const r = splitFrontMatter('﻿---\ntitle: First\ntitle: Second\n...\nbody');
  assert.equal(r.fields.title, 'First');
  assert.equal(r.body, 'body');
});

test('splitFrontMatter: a quoted value that starts with a YAML indicator character is kept', () => {
  assert.equal(splitFrontMatter('---\ntitle: "[draft] Plan"\n---\nb').fields.title, '[draft] Plan');
});

// ---- markdown.js: toStorage -----------------------------------------------------------

test('toStorage: fenced code becomes a code macro with CDATA and a sane language', () => {
  const out = toStorage('```js\nconst a = 1 < 2;\n```\n');
  assert.ok(out.includes('<ac:structured-macro ac:name="code" ac:schema-version="1">'));
  assert.ok(out.includes('<ac:parameter ac:name="language">js</ac:parameter>'));
  assert.ok(out.includes('<![CDATA[const a = 1 < 2;]]>'));
});

test('toStorage: no language, or a language that is not a plain word, gives no language parameter', () => {
  assert.ok(!toStorage('```\nx\n```').includes('ac:name="language"'));
  assert.ok(!toStorage('```"><script>\nx\n```').includes('ac:name="language"'));
  assert.ok(!toStorage('```' + 'a'.repeat(41) + '\nx\n```').includes('ac:name="language"'));
  assert.ok(toStorage('```c++ extra words\nx\n```').includes('>c++</ac:parameter>'), 'only the first word of the info string counts');
  assert.ok(!toStorage('```js\nx\n```').includes('<script'));
});

test('toStorage: indented code is a code macro without language', () => {
  const out = toStorage('para\n\n    indented <b>\n    more\n');
  assert.ok(out.includes('ac:name="code"'));
  assert.ok(!out.includes('ac:name="language"'));
  assert.ok(out.includes('<![CDATA[indented <b>\nmore]]>'));
});

test('toStorage: a code body with "]]>" stays well-formed and round-trips through the parser', () => {
  const body = 'a ]]> b\nc';
  const out = toStorage('```\n' + body + '\n```');
  assert.ok(!/<!\[CDATA\[[^]*?a ]]>\s*b/.test(out), 'the raw terminator must not end the CDATA early');
  const macro = parse(out).children.find((n) => n.type === 'el' && n.name === 'ac:structured-macro');
  const bodyNode = macro.children.find((c) => c.name === 'ac:plain-text-body');
  assert.equal(require('../src/lib/xml').textOf(bodyNode), body);
});

test('toStorage: tables and XHTML-style void tags', () => {
  const out = toStorage('| a | b |\n|---|---|\n| 1 | 2 |\n\nline  \nbreak\n\n---\n');
  assert.match(out, /<table>[\s\S]*<th>a<\/th>[\s\S]*<td>2<\/td>[\s\S]*<\/table>/);
  assert.ok(out.includes('<br />'));
  assert.ok(out.includes('<hr />'));
});

test('toStorage: raw HTML is passed through (cleaning happens later)', () => {
  const out = toStorage('<script>alert(1)</script>\n\n<p onclick="x()">hi</p>');
  assert.ok(out.includes('<script>alert(1)</script>'));
  assert.ok(out.includes('onclick="x()"'));
  const cleaned = clean(out).html;
  assert.ok(!/<script|onclick=/i.test(cleaned));
  assert.ok(cleaned.includes('<p>hi</p>'));
});

// ---- header.js: jira ------------------------------------------------------------------

const base = { bridge: '1', source: 's/r', path: 'a.md', commit: 'abcd', audience: 'product' };

test('validate: jira is upper-cased and kept', () => {
  assert.equal(validate({ ...base, jira: 'petal-12' }).header.jira, 'PETAL-12');
  assert.equal(validate({ ...base, jira: ' PETAL-1 ' }).header.jira, 'PETAL-1');
  assert.equal(validate({ ...base, jira: 'a_b9-100' }).header.jira, 'A_B9-100');
});

test('validate: absent or blank jira gives no jira property', () => {
  assert.equal('jira' in validate(base).header, false);
  assert.equal('jira' in validate({ ...base, jira: '' }).header, false);
  assert.equal('jira' in validate({ ...base, jira: '   ' }).header, false);
});

test('validate: bad jira values are errors', () => {
  for (const bad of ['PETAL', 'petal-0', '12-3', 'A-1; DROP', 'A-01', 'A-1234567890', 'P-1', 'PETAL-1 OR 1=1', 'PETAL-1\nx', '"PETAL-1"']) {
    const r = validate({ ...base, jira: bad });
    assert.equal(r.header, null, JSON.stringify(bad));
    assert.match(r.errors.join(), /jira/, JSON.stringify(bad));
  }
});

test('JIRA_KEY is exported and anchored', () => {
  assert.ok(JIRA_KEY.test('PETAL-1'));
  assert.ok(!JIRA_KEY.test('PETAL-1 '));
  assert.ok(!JIRA_KEY.test('xPETAL-1\nPETAL-2'));
});

test('withTitle: own title, else first heading, else file name; whitespace collapsed; 255 limit', () => {
  const nodes = parse('<p>x</p><h1>Head  ing</h1>').children;
  assert.equal(withTitle({ path: 'a/b.md', title: 'Own   title' }, nodes).title, 'Own title');
  assert.equal(withTitle({ path: 'a/b.md' }, nodes).title, 'Head ing');
  assert.equal(withTitle({ path: 'a/b.md' }, []).title, 'b.md');
  assert.equal(withTitle({ path: 'a/b.md', title: 'x'.repeat(300) }, []).title.length, 255);
});

// ---- clean.js: links ------------------------------------------------------------------

const A = (href, text = 't') => '<p><a href="' + href + '">' + text + '</a></p>';
const links = (href, text) => clean(A(href, text), { links: true });

test('links: relative Markdown link is wrapped and listed', () => {
  const r = links('../rfc/0001.md', 'RFC');
  assert.equal(r.html, '<p>\u0000A0\u0000RFC\u0000/A\u0000</p>');
  assert.deepEqual(r.links, [{ id: 0, href: '../rfc/0001.md' }]);
  assert.deepEqual(r.removed, {});
});

test('links: ids count up in order; .markdown and upper-case extensions count', () => {
  const r = clean('<p><a href="a.md">1</a> <a href="b/c.markdown">2</a> <a href="D.MD">3</a></p>', { links: true });
  assert.deepEqual(r.links.map((l) => [l.id, l.href]), [[0, 'a.md'], [1, 'b/c.markdown'], [2, 'D.MD']]);
  assert.ok(r.html.includes('\u0000A2\u0000'));
});

test('links: fragment and query are cut from the recorded href, and the link text stays', () => {
  assert.equal(links('x.md#goals').links[0].href, 'x.md');
  assert.equal(links('x.md?a=1#b').links[0].href, 'x.md');
  assert.equal(links('x.md?a=1').links[0].href, 'x.md');
});

test('links: URL-encoded paths are decoded', () => {
  assert.equal(links('my%20doc.md').links[0].href, 'my doc.md');
  assert.equal(links('dir%2Fa.md').links[0].href, 'dir/a.md');
  assert.equal(links('%E2%82%AC.md').links[0].href, '€.md');
  assert.equal(links('bad%zz.md').links.length, 0, 'invalid escape is not a document link');
});

test('links: not document links', () => {
  const notLinks = [
    'https://example.com/x.md', 'http://example.com/x.md', 'ftp://h/x.md', 'file:///etc/x.md',
    '//host/x.md', '/x.md', '\\\\host\\x.md', 'a\\b.md', 'dir\\x.md',
    'x.txt', 'x.md.txt', 'x.html', 'x', 'x.mdx', 'dir/', '#x.md', '?a=x.md',
    'x%5Cy.md', 'a%00.md', 'a%0A.md', 'x.md%00', '',
    'javascript:alert(1)//x.md', 'JaVaScRiPt:x.md', 'data:text/html,x.md', 'vbscript:x.md',
  ];
  for (const h of notLinks) {
    const r = links(h);
    assert.equal(r.links.length, 0, JSON.stringify(h));
    assert.ok(!r.html.includes('\u0000'), JSON.stringify(h));
    assert.ok(!/<a\b/.test(r.html.replace(/<a href="https?:[^"]*"/g, '')), JSON.stringify(h));
  }
});

test('links: hostile scheme tricks never produce an href', () => {
  for (const h of ['java\tscript:x.md', 'java&#10;script:x.md', '\u0001x.md', ' javascript:x.md', 'JaVaScRiPt:x.md', ' %6aavascript:x.md', '%6aavascript:x.md']) {
    const r = links(h);
    assert.ok(!/<a\b/.test(r.html), JSON.stringify(h));
    assert.ok(!/href/i.test(r.html), JSON.stringify(h));
  }
  // A scheme hidden behind percent-encoding is refused after decoding too.
  for (const h of [' %6aavascript:x.md', '%6aavascript:x.md']) {
    assert.equal(links(h).links.length, 0, JSON.stringify(h));
    assert.equal(documentLink(h), null, JSON.stringify(h));
  }
});

test('links: documentLink directly', () => {
  assert.equal(documentLink('a/b.md'), 'a/b.md');
  assert.equal(documentLink('  a.md  '), 'a.md');
  assert.equal(documentLink('./a.md#x'), './a.md');
  assert.equal(documentLink('a b.md'), 'a b.md');
  assert.equal(documentLink('x.md/'), null);
  assert.equal(documentLink('a:b.md'), null, 'looks like a scheme');
  assert.equal(documentLink('a/b:c.md'), 'a/b:c.md', 'a colon after a slash is not a scheme');
  assert.equal(documentLink('x'.repeat(1001) + '.md'), null);
});

test('links: assemble() writes an href only from an https address of the link map', () => {
  const prep = prepareMarkdown({ source: 's/r', path: 'a.md', commit: 'abcd', audience: 'p' }, '[x](other.md)');
  const html = assemble(prep, new Map(), Date.now(), new Map([[0, 'javascript:alert(1)']]));
  assert.ok(!/href="javascript/i.test(html));
  assert.ok(!/<a\b/.test(html));
});

test('links: without the option the behaviour is as before', () => {
  const r = clean(A('x.md', 'T'));
  assert.ok(r.html.startsWith('<p>T'));
  assert.ok(!r.html.includes('\u0000'));
  assert.ok(!/<a\b/.test(r.html));
  assert.deepEqual(r.links, []);
  assert.deepEqual(r.removed, { 'link with a disallowed target': 1 });
  assert.deepEqual(clean(A('x.md', 'T'), { links: false }), r);
  assert.deepEqual(clean(A('x.md', 'T'), { mermaid: true }), r);
});

test('links: https links stay real links, also with the option', () => {
  const r = links('https://example.com/a');
  assert.ok(r.html.includes('<a href="https://example.com/a">'));
  assert.equal(r.links.length, 0);
});

test('links: input that already contains U+0000 cannot forge a placeholder', () => {
  const forged = clean('<p>a \u0000A0\u0000 evil \u0000/A\u0000 \u0000D0\u0000</p>', { links: true, mermaid: true });
  assert.equal(forged.html, '<p>a A0 evil /A D0</p>');
  assert.equal(forged.links.length, 0);
  assert.equal(forged.diagrams.length, 0);
  const inText = clean('<p><a href="x.md">te\u0000/A\u0000xt</a></p>', { links: true });
  assert.equal(inText.html, '<p>\u0000A0\u0000te/Axt\u0000/A\u0000</p>', 'only the real wrapper keeps its NULs');
});

test('links: a NUL inside href is not a document link', () => {
  const r = clean('<p><a href="x\u0000.md">t</a></p>', { links: true });
  assert.equal(r.links.length, 0);
  assert.ok(!r.html.includes('\u0000'));
});

test('links: NUL in link text cannot close the wrapper early (end to end through assemble)', () => {
  const prep = prepareMarkdown({ source: 's/r', path: 'a.md', commit: 'abcd', audience: 'p' }, '[te\u0000/A\u0000xt](b.md) tail');
  const html = assemble(prep, new Map(), Date.now(), new Map([[0, 'https://x.example/p']]));
  assert.ok(!html.includes('\u0000'));
  assert.equal((html.match(/<a href="https:\/\/x\.example\/p">/g) || []).length, 1);
});

test('links: a link whose text holds a placeholder (nested diagram or link) is not wrapped', () => {
  const r = clean('<p><a href="x.md">a <a href="y.md">b</a></a></p>', { links: true });
  for (const l of r.links) assert.ok(r.html.includes('\u0000A' + l.id + '\u0000'));
  assert.ok(!/<a\b/.test(r.html));
});

// ---- document.js ----------------------------------------------------------------------

const FIELDS = { source: 'github.com/acme/shop', path: 'docs/flow.md', commit: '3f2a9c1e', audience: 'product' };

test('resolveLinkPath', () => {
  assert.equal(resolveLinkPath('docs/flow.md', 'other.md'), 'docs/other.md');
  assert.equal(resolveLinkPath('docs/flow.md', '../rfc/1.md'), 'rfc/1.md');
  assert.equal(resolveLinkPath('docs/a/flow.md', './../x.md'), 'docs/x.md');
  assert.equal(resolveLinkPath('flow.md', 'x.md'), 'x.md');
  assert.equal(resolveLinkPath('docs/flow.md', '../../x.md'), null, 'leaves the repository');
  assert.equal(resolveLinkPath('flow.md', '../x.md'), null);
  assert.equal(resolveLinkPath('docs/flow.md', '../..'), null);
});

test('prepareMarkdown: a valid document', () => {
  const p = prepareMarkdown({ ...FIELDS, parent: 'docs/index.md', jira: 'petal-3' }, '# Flow\n\ntext');
  assert.equal(p.parsed.header.title, 'Flow');
  assert.equal(p.parsed.header.jira, 'PETAL-3');
  assert.equal(p.parsed.header.parentKey, 'github.com/acme/shop#docs/index.md');
  assert.match(p.hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(p.cleaned.links, []);
});

test('prepareMarkdown: invalid fields give header null with errors and no hash', () => {
  const p = prepareMarkdown({ ...FIELDS, commit: 'zz', jira: 'nope' }, '# x');
  assert.equal(p.parsed.header, null);
  assert.match(p.parsed.errors.join(), /commit/);
  assert.match(p.parsed.errors.join(), /jira/);
  assert.equal(p.cleaned, null);
  assert.equal(p.hash, null);
  assert.equal(prepareMarkdown({}, 'x').parsed.header, null);
});

test('prepareMarkdown: a caller cannot choose bridge or action via fields beyond the contract', () => {
  const p = prepareMarkdown({ ...FIELDS, bridge: '2', action: 'delete' }, '# x');
  assert.equal(p.parsed.header.bridge, 1);
  assert.equal(p.parsed.header.action, 'delete', 'validate accepts action; direct.js never passes it (FIELDS list)');
});

test('prepareMarkdown: title default is the first heading, then the file name; explicit title wins', () => {
  assert.equal(prepareMarkdown(FIELDS, 'intro\n\n## Two\n\n# One\n').parsed.header.title, 'One');
  assert.equal(prepareMarkdown(FIELDS, 'just text').parsed.header.title, 'flow.md');
  assert.equal(prepareMarkdown({ ...FIELDS, title: 'Mine' }, '# One').parsed.header.title, 'Mine');
  assert.equal(prepareMarkdown(FIELDS, '```\n# not a heading\n```').parsed.header.title, 'flow.md');
});

test('prepareMarkdown: link keys are source#resolvedPath; outside the repository or self is null', () => {
  const md = '[a](other.md) [b](../rfc/1.md#x) [c](../../../out.md) [d](flow.md) [e](./flow.md?x=1) [f](https://x.example/y.md)';
  const p = prepareMarkdown(FIELDS, md);
  const byHref = Object.fromEntries(p.cleaned.links.map((l) => [l.href, l]));
  assert.equal(p.cleaned.links.length, 5);
  assert.equal(byHref['other.md'].key, 'github.com/acme/shop#docs/other.md');
  assert.equal(byHref['other.md'].path, 'docs/other.md');
  assert.equal(byHref['../rfc/1.md'].key, 'github.com/acme/shop#rfc/1.md');
  assert.equal(byHref['../../../out.md'].key, null);
  assert.equal(byHref['../../../out.md'].path, null);
  assert.equal(byHref['flow.md'].key, null, 'a link to the document itself');
  assert.equal(byHref['./flow.md'].key, null);
});

test('finalHash: equals prep.hash with no links; changes when a link resolves; stable otherwise', () => {
  const none = prepareMarkdown(FIELDS, '# x\n\ntext');
  assert.equal(finalHash(none, new Map()), none.hash);
  assert.equal(finalHash(none, new Map([[0, 'https://x/y']])), none.hash);
  const p = prepareMarkdown(FIELDS, '# x\n\n[a](a.md) [b](b.md)');
  const unresolved = finalHash(p, new Map());
  assert.notEqual(unresolved, p.hash);
  assert.equal(finalHash(p, undefined), unresolved);
  assert.equal(finalHash(p, new Map()), unresolved, 'stable');
  const one = finalHash(p, new Map([[0, 'https://c/a']]));
  assert.notEqual(one, unresolved);
  assert.equal(finalHash(p, new Map([[0, 'https://c/a']])), one);
  assert.notEqual(finalHash(p, new Map([[1, 'https://c/b']])), one, 'which link resolved matters');
  assert.notEqual(finalHash(p, new Map([[0, 'https://c/a2']])), one, 'the address matters');
});

test('assemble: resolved link becomes <a href>, unresolved stays plain text', () => {
  const p = prepareMarkdown(FIELDS, '# x\n\nsee [one](a.md) and [two](b.md) end');
  const html = assemble(p, new Map(), Date.UTC(2026, 11, 13), new Map([[0, 'https://s.atlassian.net/wiki/pages/viewpage.action?pageId=5&x=1']]));
  assert.ok(html.includes('<a href="https://s.atlassian.net/wiki/pages/viewpage.action?pageId=5&amp;x=1">one</a>'));
  assert.ok(html.includes('two'));
  assert.equal((html.match(/<a\b/g) || []).length, 1);
  assert.ok(!html.includes('\u0000'));
  assert.ok(!html.includes('b.md'));
  const none = assemble(p, new Map(), Date.UTC(2026, 11, 13));
  assert.ok(!/<a\b/.test(none));
  assert.ok(none.includes('one') && none.includes('two'));
});

test('assemble: a non-https URL in the map is not written as a link', () => {
  const p = prepareMarkdown(FIELDS, '# x\n\n[one](a.md)');
  for (const url of ['http://s/x', 'javascript:alert(1)', 'data:text/html,x', '//s/x', ' https://s/x', '"><script>']) {
    const html = assemble(p, new Map(), Date.now(), new Map([[0, url]]));
    assert.ok(!/<a\b/.test(html), url);
    assert.ok(!html.includes('\u0000'), url);
    assert.ok(html.includes('one'), url);
  }
});

test('assemble: the Jira section appears only with a jira field, and its JQL holds only the validated key', () => {
  const without = assemble(prepareMarkdown(FIELDS, '# x\n\ntext'), new Map(), Date.now());
  assert.ok(!without.includes('Work in Jira'));
  assert.ok(!without.includes('ac:name="jira"'));
  const p = prepareMarkdown({ ...FIELDS, jira: 'petal-1' }, '# x\n\ntext');
  const html = assemble(p, new Map(), Date.now());
  assert.ok(html.endsWith('</ac:structured-macro>'));
  assert.ok(html.includes('<h2>Work in Jira</h2>'));
  assert.ok(html.includes('<ac:structured-macro ac:name="jira" ac:schema-version="1">'));
  assert.ok(html.includes('<ac:parameter ac:name="jqlQuery">key = PETAL-1 OR parent = PETAL-1 ORDER BY created ASC</ac:parameter>'));
  assert.ok(html.indexOf('Produced from Git') < html.indexOf('Work in Jira'));
  parse(html); // does not throw
  // a hostile value is refused before it can reach the JQL
  const bad = prepareMarkdown({ ...FIELDS, jira: 'PETAL-1 OR project = SECRET' }, '# x');
  assert.equal(bad.parsed.header, null);
});

test('assemble: a document that mentions "Work in Jira" itself does not get a section', () => {
  const html = assemble(prepareMarkdown(FIELDS, '# x\n\n## Work in Jira\n'), new Map(), Date.now());
  assert.ok(!html.includes('ac:name="jira"'));
});

test('hash: documents without jira keep the hashed header as before; jira changes the hash', () => {
  const storage = '<ac:structured-macro ac:name="code" ac:schema-version="1"><ac:plain-text-body><![CDATA[bridge: 1\nsource: s/r\npath: a.md\ncommit: abcd\naudience: product]]></ac:plain-text-body></ac:structured-macro><h1>T</h1><p>x</p>';
  const p = prepare(storage);
  const h = p.parsed.header;
  const expected = sha256(JSON.stringify({
    v: PIPELINE_VERSION,
    header: ['s/r', 'a.md', 'abcd', 'product', 'T', 's/r#a.md', '', '', ''],
    html: p.cleaned.html,
    diagrams: [],
  }));
  assert.equal(p.hash, expected, 'the header array of a document without jira has exactly nine entries');
  assert.equal(h.jira, undefined);
  const withJira = prepare(storage.replace('audience: product', 'audience: product\njira: PETAL-1'));
  assert.notEqual(withJira.hash, p.hash);
  const lower = prepare(storage.replace('audience: product', 'audience: product\njira: petal-1'));
  assert.equal(lower.hash, withJira.hash, 'case does not matter');
  const other = prepare(storage.replace('audience: product', 'audience: product\njira: PETAL-2'));
  assert.notEqual(other.hash, withJira.hash);
});

test('hash: prepare and prepareMarkdown agree for the same document', () => {
  const md = prepareMarkdown({ source: 's/r', path: 'a.md', commit: 'abcd', audience: 'product' }, '# T\n\nx');
  const storage = '<ac:structured-macro ac:name="code" ac:schema-version="1"><ac:plain-text-body><![CDATA[bridge: 1\nsource: s/r\npath: a.md\ncommit: abcd\naudience: product]]></ac:plain-text-body></ac:structured-macro>' + toStorage('# T\n\nx');
  assert.equal(prepare(storage).hash, md.hash);
});

// ---- settings.js ----------------------------------------------------------------------

test('settings: options.agentTool defaults to true, false is kept, non-boolean ignored', () => {
  assert.equal(normalize({}).settings.options.agentTool, true);
  assert.equal(normalize(null).settings.options.agentTool, true);
  assert.equal(normalize({ options: { agentTool: false } }).settings.options.agentTool, false);
  assert.equal(normalize({ options: { agentTool: true } }).settings.options.agentTool, true);
  for (const v of ['false', 0, null, 'no', [], {}]) {
    assert.equal(normalize({ options: { agentTool: v } }).settings.options.agentTool, true, JSON.stringify(v));
  }
});

test('settings: spaceName and parentTitle are kept and length-limited; parentTitle needs parentPageId', () => {
  const r = normalize({ audiences: {
    a: { spaceId: '1', spaceKey: 'AA', spaceName: 'Team A', parentPageId: '42', parentTitle: 'Home' },
    b: { spaceId: '2', spaceName: 'N'.repeat(400), parentPageId: '43', parentTitle: 'T'.repeat(400) },
    c: { spaceId: '3', parentTitle: 'Orphan title' },
    d: { spaceId: '4', parentPageId: '', parentTitle: 'Empty parent' },
  } });
  assert.deepEqual(r.errors, []);
  assert.equal(r.settings.audiences.a.spaceName, 'Team A');
  assert.equal(r.settings.audiences.a.parentTitle, 'Home');
  assert.equal(r.settings.audiences.b.spaceName.length, 255);
  assert.equal(r.settings.audiences.b.parentTitle.length, 255);
  assert.equal(r.settings.audiences.c.parentTitle, null);
  assert.equal(r.settings.audiences.c.parentPageId, null);
  assert.equal(r.settings.audiences.c.spaceName, null);
  assert.equal(r.settings.audiences.d.parentTitle, null);
});
