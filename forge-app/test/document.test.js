'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { prepare, assemble, diagramFile } = require('../src/lib/document');
const { parse } = require('../src/lib/xml');

const code = (lang, body) => `<ac:structured-macro ac:name="code" ac:schema-version="1"><ac:parameter ac:name="language">${lang}</ac:parameter><ac:plain-text-body><![CDATA[${body}]]></ac:plain-text-body></ac:structured-macro>`;
const HEADER = 'bridge: 1\nsource: github.com/acme/shop\npath: docs/flow.md\ncommit: 3f2a9c1e\naudience: product';
const BODY = '<h1>Flow</h1><p>Intro</p>' + code('mermaid', 'graph TD\nA-->B') + '<p>end</p>';

test('prepare: header, diagrams, stable hash', () => {
  const a = prepare(code('bridge', HEADER) + BODY);
  const b = prepare(code('none', HEADER) + BODY);
  assert.equal(a.parsed.header.title, 'Flow');
  assert.equal(a.cleaned.diagrams.length, 1);
  assert.equal(a.cleaned.diagrams[0].file, diagramFile('graph TD\nA-->B'));
  assert.match(a.cleaned.diagrams[0].file, /^mermaid-[0-9a-f]{16}\.png$/);
  assert.equal(a.hash, b.hash, 'language of header block does not change the hash');
  const c = prepare(code('bridge', HEADER.replace('3f2a9c1e', '3f2a9c1f')) + BODY);
  assert.notEqual(a.hash, c.hash, 'commit change is a header change');
  const d = prepare(code('bridge', HEADER) + BODY.replace('Intro', 'Intro2'));
  assert.notEqual(a.hash, d.hash);
});

test('assemble: provenance first, picture with folded source, valid nesting', () => {
  const p = prepare(code('bridge', HEADER) + BODY);
  const html = assemble(p, new Map([[0, { ok: true, file: p.cleaned.diagrams[0].file, width: 400 }]]), Date.UTC(2026, 11, 6, 12, 0, 0));
  assert.ok(html.startsWith('<ac:structured-macro ac:name="info"'));
  assert.ok(html.includes('github.com/acme/shop'));
  assert.ok(html.includes('<code>3f2a9c1e</code>'));
  assert.ok(html.includes('2026-12-06 12:00:00 UTC'));
  assert.ok(html.includes('will be overwritten'));
  assert.ok(html.includes(`<p><ac:image ac:width="400" ac:alt="Diagram"><ri:attachment ri:filename="${p.cleaned.diagrams[0].file}" /></ac:image></p>`));
  assert.ok(html.includes('<ac:parameter ac:name="title">Diagram source</ac:parameter><ac:rich-text-body><ac:structured-macro ac:name="code"'));
  assert.ok(!html.includes('\u0000'));
  assert.ok(!html.includes('bridge: 1'), 'header block is not copied');
  // well-formed: every element closes
  const t = parse(html);
  assert.ok(t.children.length > 0);
});

test('assemble: failed diagram stays as code with a note', () => {
  const p = prepare(code('bridge', HEADER) + BODY);
  const html = assemble(p, new Map([[0, { ok: false, error: 'Parse error on line 2' }]]), Date.now());
  assert.ok(html.includes('could not be drawn (Parse error on line 2)'));
  assert.ok(html.includes('<![CDATA[graph TD\nA-->B]]>'));
  assert.ok(!html.includes('ac:image'));
});

test('assemble: removed things are summarised in the provenance note', () => {
  const p = prepare(code('bridge', HEADER) + '<p>x</p><ac:structured-macro ac:name="html"><ac:plain-text-body><![CDATA[<script>]]></ac:plain-text-body></ac:structured-macro><script>1</script>');
  const html = assemble(p, new Map(), Date.now());
  assert.match(html, /Removed from the document because they are not allowed here: macro "html", script\./);
  assert.ok(!html.includes('<script'));
});

test('prepare: page without header gives no hash', () => {
  const p = prepare('<p>hello</p>');
  assert.equal(p.hash, null);
  assert.equal(p.parsed.found, false);
});

// Facts measured on the sender side with mcp-atlassian 0.24.8: both the header block and Mermaid
// blocks arrive as code macros with language "none"; some converters write no language at all.
const noLang = (body) => `<ac:structured-macro ac:name="code" ac:schema-version="1"><ac:plain-text-body><![CDATA[${body}]]></ac:plain-text-body></ac:structured-macro>`;

test('mcp-atlassian shape: header and Mermaid with language none, and with no language parameter', () => {
  const hdr = HEADER + '\ncontent-hash: 9f86d081884c7d65';
  for (const wrap of [(b) => code('none', b), noLang]) {
    const p = prepare(wrap(hdr) + '<h1>T</h1>' + wrap('sequenceDiagram\n  A->>B: hi') + wrap('flowchart TD\n  X-->Y') + wrap('plain text, not a diagram'));
    assert.equal(p.parsed.found, true);
    assert.deepEqual(p.parsed.errors, []);
    assert.equal(p.cleaned.diagrams.length, 2);
    assert.ok(p.cleaned.html.includes('plain text, not a diagram'));
  }
});

test('content-hash header field is ignored (not trusted, not part of identity)', () => {
  const a = prepare(code('none', HEADER + '\ncontent-hash: aaaa') + BODY);
  const b = prepare(code('none', HEADER + '\ncontent-hash: bbbb') + BODY);
  assert.equal(a.parsed.header['content-hash'], undefined);
  assert.equal(a.hash, b.hash, 'our own hash decides, not the sender-supplied one');
});

test('assemble: a first heading that repeats the page title is dropped, another one is kept', () => {
  const head = (title) => '<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[bridge: 1\nsource: github.com/a/b\npath: docs/x.md\ncommit: abc1234\naudience: product\ntitle: ' + title + ']]></ac:plain-text-body></ac:structured-macro>';
  const same = assemble(prepare(head('Orders &amp; refunds'.replace('&amp;', '&')) + '<h1>Orders &amp;  Refunds</h1><p>Text</p>'), new Map(), Date.now());
  assert.ok(!same.includes('<h1'));
  assert.ok(same.includes('<p>Text</p>'));
  const other = assemble(prepare(head('Orders') + '<h1>Overview</h1><p>Text</p>'), new Map(), Date.now());
  assert.ok(other.includes('<h1>Overview</h1>'));
  const later = assemble(prepare(head('Orders') + '<p>Intro</p><h1>Orders</h1>'), new Map(), Date.now());
  assert.ok(later.includes('<h1>Orders</h1>'));
});

test('last change: date and subject reach the provenance note; malformed values are dropped', () => {
  const h = HEADER + '\nchanged: 2026-05-12\nchange: Support: refunds now take 3 working days <b>';
  const p = prepare(code('none', h) + BODY);
  assert.equal(p.parsed.header.changed, '2026-05-12');
  assert.equal(p.parsed.header.change, 'Support: refunds now take 3 working days <b>');
  const html = assemble(p, new Map(), Date.UTC(2026, 11, 6, 12, 0, 0));
  assert.ok(html.includes('<strong>Last change:</strong> 2026-05-12: Support: refunds now take 3 working days &lt;b&gt;'));
  assert.notEqual(p.hash, prepare(code('none', HEADER) + BODY).hash, 'a new last change is a header change');
  const bad = prepare(code('none', HEADER + '\nchanged: yesterday\nchange: ' + 'x'.repeat(400)) + BODY);
  assert.equal(bad.parsed.header.changed, undefined);
  assert.equal(bad.parsed.header.change.length, 200);
  assert.ok(!assemble(prepare(code('none', HEADER) + BODY), new Map(), 0).includes('Last change'));
});

test('parent: the header names another document of the same source; naming itself is ignored', () => {
  const p = prepare(code('none', HEADER + '\nparent: docs/README.md') + BODY);
  assert.equal(p.parsed.header.parent, 'docs/README.md');
  assert.equal(p.parsed.header.parentKey, 'github.com/acme/shop#docs/README.md');
  assert.notEqual(p.hash, prepare(code('none', HEADER) + BODY).hash, 'a new parent is a header change');
  assert.equal(prepare(code('none', HEADER + '\nparent: docs/flow.md') + BODY).parsed.header.parentKey, undefined);
});
