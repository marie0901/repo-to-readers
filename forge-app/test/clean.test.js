'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { clean, safeUrl, isMermaid } = require('../src/lib/clean');
const { parse } = require('../src/lib/xml');

const c = (s, o) => clean(s, o).html;

// Every element name in the output must be one the cleaner can write.
const OUTPUT_NAMES = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'strike', 'sub', 'sup', 'small',
  'code', 'pre', 'blockquote', 'br', 'hr', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'caption', 'colgroup', 'col', 'th', 'td', 'time',
  'a', 'ac:structured-macro', 'ac:parameter', 'ac:plain-text-body', 'ac:rich-text-body', 'ac:image', 'ri:attachment', 'ac:emoticon']);
const ALLOWED_ATTRS = new Set(['href', 'start', 'span', 'colspan', 'rowspan', 'datetime', 'ac:name', 'ac:schema-version', 'ac:width', 'ac:alt', 'ri:filename']);
const MACROS = new Set(['code', 'expand', 'info', 'note', 'warning', 'tip', 'panel', 'toc', 'status']);

function assertSafe(html) {
  const tree = parse(html);
  const walk = (n) => {
    for (const ch of n.children || []) {
      if (ch.type !== 'el') continue;
      assert.ok(OUTPUT_NAMES.has(ch.name), 'unexpected element ' + ch.name + ' in ' + html);
      for (const a of ch.attrs) {
        assert.ok(ALLOWED_ATTRS.has(a.name), 'unexpected attribute ' + a.name + ' in ' + html);
        if (a.name === 'href') assert.match(a.value, /^(https?:\/\/|mailto:)/i);
      }
      if (ch.name === 'ac:structured-macro') {
        const name = ch.attrs.find((a) => a.name === 'ac:name').value;
        assert.ok(MACROS.has(name), 'macro ' + name + ' in ' + html);
      }
      walk(ch);
    }
  };
  walk(tree);
  // Outside CDATA, a "<" in the output must always start an element the walk above accepted.
  const outside = html.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  for (const m of outside.matchAll(/<\/?([^\s/>]+)/g)) assert.ok(OUTPUT_NAMES.has(m[1]), 'raw tag ' + m[1] + ' in ' + html);
}

test('keeps ordinary markup, tables and lists', () => {
  const src = '<h1>Title</h1><p>Some <strong>bold</strong> and <em>it</em> <code>x</code></p><ul><li>a</li><li>b</li></ul>'
    + '<table><tbody><tr><th colspan="2">H</th></tr><tr><td>1</td><td rowspan="1">2</td></tr></tbody></table><ol start="3"><li>c</li></ol>';
  assert.equal(c(src), src);
});

test('re-escapes text and keeps known entities as characters', () => {
  assert.equal(c('<p>a &amp; b &lt; c &nbsp; &unknown; &#x41;</p>'), '<p>a &amp; b &lt; c \u00a0 &amp;unknown; A</p>');
  assert.equal(c('<p>1 < 2 & 3 > 2</p>'), '<p>1 &lt; 2 &amp; 3 &gt; 2</p>');
});

test('removes style, class, id and unknown attributes silently', () => {
  assert.equal(c('<p style="color:red" class="x" id="y" data-foo="1" align="center">t</p>'), '<p>t</p>');
});

test('removes event handler attributes with a visible note', () => {
  const out = c('<p onclick="alert(1)">t</p>');
  assert.match(out, /^<p>t<\/p><p><em>\[removed: event-handler attribute\]<\/em><\/p>$/);
  const mixed = c('<p OnMouseOver="x" ONLOAD=y>t</p>');
  assert.ok(!/onmouseover|onload/i.test(mixed.replace(/removed: event-handler attribute/g, '')));
  assertSafe(mixed);
});

test('drops scripts, iframes, embeds, objects, forms, svg with their content and a note', () => {
  for (const tag of ['script', 'iframe', 'embed', 'object', 'form', 'svg', 'style', 'video', 'math', 'template', 'noscript']) {
    const out = c(`<p>a</p><${tag} src="x">secret <b>b</b></${tag}><p>z</p>`);
    assert.ok(!out.includes('secret'), tag + ': ' + out);
    assert.match(out, new RegExp('removed: ' + tag), tag);
    assertSafe(out);
  }
});

test('mixed-case tags are recognised', () => {
  const out = c('<SCRIPT>alert(1)</SCRIPT><ScRiPt>alert(2)</sCrIpT><P>ok</P>');
  assert.ok(!out.includes('alert'));
  assert.ok(out.includes('<p>ok</p>'));
  assertSafe(out);
});

test('links: http, https, mailto kept; javascript, data, vbscript, relative dropped', () => {
  assert.equal(c('<p><a href="https://example.com/a?b=1&amp;c=2">x</a></p>'), '<p><a href="https://example.com/a?b=1&amp;c=2">x</a></p>');
  assert.equal(c('<p><a href="mailto:a@b.c">m</a></p>'), '<p><a href="mailto:a@b.c">m</a></p>');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'java&#x09;script:alert(1)', '&#106;avascript:alert(1)',
    'javascript&colon;alert(1)', 'data:text/html;base64,PHNjcmlwdD4=', 'vbscript:x', '//evil.com', 'http:evil', '/wiki/x', 'https:\\\\evil.com']) {
    const out = c(`<p><a href="${bad}">t</a></p>`);
    assert.ok(!out.includes('<a '), bad + ' -> ' + out);
    assert.ok(out.includes('t'));
    assertSafe(out);
  }
  assert.equal(c('<p><a href="#sec">t</a></p>'), '<p>t</p>'); // in-page anchors: unlinked silently
});

test('safeUrl strips whitespace and controls inside the scheme before checking', () => {
  assert.equal(safeUrl('\u0001java\nscript:alert(1)'), null);
  assert.equal(safeUrl('  https://ok.example/x'), 'https://ok.example/x');
});

test('allowed macros are rebuilt with allowed parameters only', () => {
  const src = '<ac:structured-macro ac:name="info" ac:schema-version="1" ac:macro-id="abc"><ac:parameter ac:name="title">Hi</ac:parameter>'
    + '<ac:parameter ac:name="evil">x</ac:parameter><ac:rich-text-body><p>body</p></ac:rich-text-body></ac:structured-macro>';
  assert.equal(c(src), '<ac:structured-macro ac:name="info" ac:schema-version="1"><ac:parameter ac:name="title">Hi</ac:parameter><ac:rich-text-body><p>body</p></ac:rich-text-body></ac:structured-macro>');
});

test('disallowed macros are removed with a note', () => {
  for (const name of ['html', 'html-include', 'iframe', 'widget', 'jira', 'include', 'excerpt-include', 'children', 'HTML', 'unknown-thing']) {
    const out = c(`<p>a</p><ac:structured-macro ac:name="${name}"><ac:plain-text-body><![CDATA[<script>alert(1)</script>]]></ac:plain-text-body></ac:structured-macro>`);
    assert.ok(!out.includes('alert'), name);
    assert.match(out, /removed: macro/);
    assertSafe(out);
  }
  const old = c('<ac:macro ac:name="html"><ac:plain-text-body><![CDATA[x]]></ac:plain-text-body></ac:macro>');
  assert.equal(old, '<p><em>[removed: ac:macro]</em></p>');
});

test('nested forbidden macro inside an allowed macro is removed', () => {
  const src = '<ac:structured-macro ac:name="expand"><ac:rich-text-body><p>keep</p>'
    + '<ac:structured-macro ac:name="note"><ac:rich-text-body><ac:structured-macro ac:name="html"><ac:plain-text-body><![CDATA[<img src=x onerror=alert(1)>]]></ac:plain-text-body></ac:structured-macro></ac:rich-text-body></ac:structured-macro>'
    + '</ac:rich-text-body></ac:structured-macro>';
  const out = c(src);
  assert.ok(out.includes('<p>keep</p>'));
  assert.ok(!out.includes('onerror'));
  assert.match(out, /removed: macro "html"/);
  assertSafe(out);
});

test('forbidden macro disguised by case and whitespace in ac:name', () => {
  const out = c('<AC:STRUCTURED-MACRO AC:NAME=" Html "><ac:plain-text-body><![CDATA[x]]></ac:plain-text-body></AC:STRUCTURED-MACRO>');
  assert.match(out, /macro "html"/);
  assertSafe(out);
});

test('macro nesting is capped', () => {
  let s = '<p>deep</p>';
  for (let i = 0; i < 20; i += 1) s = `<ac:structured-macro ac:name="expand"><ac:rich-text-body>${s}</ac:rich-text-body></ac:structured-macro>`;
  const out = c(s);
  assert.match(out, /macro nested too deep/);
  assertSafe(out);
});

test('very deep element nesting does not crash and stays bounded', () => {
  const s = '<div>'.repeat(5000) + 'x' + '</div>'.repeat(5000);
  const out = c(s);
  assert.equal(out, 'x');
  const s2 = '<blockquote>'.repeat(3000) + 'y';
  assertSafe(c(s2));
});

test('code macro body is re-wrapped in CDATA; CDATA tricks cannot escape it', () => {
  const src = '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">js</ac:parameter><ac:plain-text-body><![CDATA[a ]]]]><![CDATA[> </ac:plain-text-body><script>x</script>]]></ac:plain-text-body></ac:structured-macro>';
  const out = c(src);
  assert.equal(out, '<ac:structured-macro ac:name="code" ac:schema-version="1"><ac:parameter ac:name="language">js</ac:parameter><ac:plain-text-body><![CDATA[a ]]]]><![CDATA[> </ac:plain-text-body><script>x</script>]]></ac:plain-text-body></ac:structured-macro>');
  assertSafe(out);
});

test('CDATA outside a code body becomes escaped text', () => {
  assert.equal(c('<p><![CDATA[<script>alert(1)</script>]]></p>'), '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
});

test('unclosed CDATA, comments and tags at the end are harmless', () => {
  assertSafe(c('<p>a</p><![CDATA[<script>alert(1)'));
  assert.equal(c('<p>a</p><!-- <script>alert(1)</script>'), '<p>a</p>');
  assert.equal(c('<p>a<script src=x'), '<p>a&lt;script src=x</p>');
  assert.equal(c('<p>a <b>b'), '<p>a <b>b</b></p>');
  assert.equal(c('<p>x</p></p></div></table>'), '<p>x</p>');
});

test('comments and processing instructions are dropped', () => {
  assert.equal(c('<p>a<!-- hidden --><?php echo 1 ?>b</p>'), '<p>ab</p>');
  assert.equal(c('<!DOCTYPE html><p>x</p>'), '<p>x</p>');
});

test('attribute quoting tricks do not inject markup', () => {
  const out = c('<p title="a><script>alert(1)</script>">t</p><a href="https://x.example/&quot;onmouseover=&quot;alert(1)">l</a>');
  assertSafe(out);
  assert.ok(!out.includes('<script'));
  assert.ok(out.includes('href="https://x.example/&quot;onmouseover=&quot;alert(1)"'));
});

test('images: same-page attachments kept, others removed', () => {
  const r = clean('<ac:image ac:width="300" ac:style="x"><ri:attachment ri:filename="a.png" /></ac:image>');
  assert.equal(r.html, '<ac:image ac:width="300"><ri:attachment ri:filename="a.png" /></ac:image>');
  assert.deepEqual(r.attachments, ['a.png']);
  for (const bad of [
    '<ac:image><ri:url ri:value="https://evil/x.png" /></ac:image>',
    '<ac:image><ri:attachment ri:filename="a.png"><ri:page ri:content-title="Other" /></ri:attachment></ac:image>',
    '<ac:image><ri:attachment ri:filename="../x.png" /></ac:image>',
    '<ac:image></ac:image>',
    '<img src="https://evil/x.png">',
  ]) {
    const out = clean(bad);
    assert.equal(out.attachments.length, 0, bad);
    assert.match(out.html, /removed/);
  }
});

test('ac:link keeps its text only', () => {
  const out = c('<p><ac:link><ri:page ri:content-title="Secret" /><ac:plain-text-link-body><![CDATA[see <b>this</b>]]></ac:plain-text-link-body></ac:link></p>');
  assert.equal(out, '<p>see &lt;b&gt;this&lt;/b&gt;<em>[removed: link to Confluence content]</em></p>');
});

test('notes found inside tables and lists are placed outside them', () => {
  const out = c('<table><tbody><tr><script>x</script><td>1</td></tr></tbody></table>');
  assert.equal(out, '<table><tbody><tr><td>1</td></tr></tbody></table><p><em>[removed: script]</em></p>');
  const inCell = c('<table><tbody><tr><td><iframe src="x"></iframe>1</td></tr></tbody></table>');
  assert.equal(inCell, '<table><tbody><tr><td><p><em>[removed: iframe]</em></p>1</td></tr></tbody></table>');
});

test('unknown Confluence elements are removed with a note, unknown HTML is unwrapped', () => {
  assert.match(c('<ac:adf-extension><ac:adf-node type="x">y</ac:adf-node></ac:adf-extension>'), /removed: ac:adf-extension/);
  assert.equal(c('<div><span style="x">t</span></div>'), 't');
  assert.equal(c('<custom-el foo="1">t</custom-el>'), 't');
  assert.match(c('<custom-el onx="1">t</custom-el>'), /event-handler attribute/);
});

test('control characters and NUL cannot forge a Mermaid placeholder', () => {
  const out = clean('<p>\u0000D0\u0000</p>', { mermaid: true });
  assert.equal(out.html, '<p>D0</p>');
  const out2 = clean('<p>&#0;D0&#0;</p>', { mermaid: true });
  assert.ok(!out2.html.includes('\u0000'));
});

test('Mermaid detection by language or by first keyword', () => {
  assert.ok(isMermaid('mermaid', 'anything'));
  assert.ok(isMermaid('none', 'flowchart LR\nA-->B'));
  assert.ok(isMermaid('', '%% comment\nsequenceDiagram\nA->>B: x'));
  assert.ok(isMermaid('', '---\ntitle: x\n---\ngraph TD\nA-->B'));
  assert.ok(!isMermaid('js', 'const graph = 1'));
  assert.ok(!isMermaid('text', 'graphics are nice'));
});

test('Mermaid code blocks become placeholders with the cleaned code kept aside', () => {
  const src = '<p>a</p><ac:structured-macro ac:name="code"><ac:parameter ac:name="language">mermaid</ac:parameter><ac:plain-text-body><![CDATA[graph TD\nA-->B]]></ac:plain-text-body></ac:structured-macro>'
    + '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">none</ac:parameter><ac:plain-text-body><![CDATA[sequenceDiagram\nA->>B: hi]]></ac:plain-text-body></ac:structured-macro>'
    + '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">python</ac:parameter><ac:plain-text-body><![CDATA[print(1)]]></ac:plain-text-body></ac:structured-macro>';
  const r = clean(src, { mermaid: true });
  assert.equal(r.diagrams.length, 2);
  assert.equal(r.diagrams[0].source, 'graph TD\nA-->B');
  assert.ok(r.html.startsWith('<p>a</p>\u0000D0\u0000\u0000D1\u0000<ac:structured-macro ac:name="code"'));
});

test('a fuzz of random markup fragments always produces safe output', () => {
  const parts = ['<', '>', '/', '"', "'", '=', 'script', 'SCRIPT', 'a', 'href', 'javascript:', 'onclick', 'ac:structured-macro', 'ac:name', 'html',
    '<![CDATA[', ']]>', '<!--', '-->', 'p', 'iframe', ' ', '\n', 'ac:rich-text-body', 'ac:plain-text-body', 'code', 'expand', '&#106;', '&lt;', 'img', 'src', 'onerror', 'data:'];
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
  for (let k = 0; k < 2000; k += 1) {
    let s = '';
    const len = 5 + (rnd() % 60);
    for (let j = 0; j < len; j += 1) s += parts[rnd() % parts.length];
    const out = c(s);
    assertSafe(out);
    // output is stable: cleaning twice gives the same result (idempotence)
    assert.equal(c(out), out, 'not idempotent for ' + JSON.stringify(s));
  }
});

// ---- prototype-named attributes, mermaid detection --------------------------------------

test('attributes named like Object.prototype members are dropped without throwing', () => {
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
    let out;
    assert.doesNotThrow(() => { out = clean('<p ' + name + '="x">hi</p><a ' + name + '="y" href="https://example.com/">l</a>'); }, name);
    assert.ok(!out.html.includes(name), name + ' in ' + out.html);
    assert.match(out.html, /<p>hi<\/p>/);
    assert.match(out.html, /href="https:\/\/example.com\/"/);
    assert.ok(out.attributesDropped >= 1, name);
  }
});

test('isMermaid: mermaid language, no language with graph TD, python with graph = {}', () => {
  assert.equal(isMermaid('mermaid', 'whatever'), true);
  assert.equal(isMermaid('', 'graph TD\nA-->B'), true);
  assert.equal(isMermaid(undefined, 'graph TD\nA-->B'), true);
  assert.equal(isMermaid('python', 'graph = {}\nprint(graph)'), false);
});

test('clean turns a code macro by language into a diagram only when it is one', () => {
  const macro = (lang, body) => '<ac:structured-macro ac:name="code">' + (lang == null ? '' : '<ac:parameter ac:name="language">' + lang + '</ac:parameter>')
    + '<ac:plain-text-body><![CDATA[' + body + ']]></ac:plain-text-body></ac:structured-macro>';
  assert.equal(clean(macro('mermaid', 'graph TD\nA-->B'), { mermaid: true }).diagrams.length, 1);
  assert.equal(clean(macro(null, 'graph TD\nA-->B'), { mermaid: true }).diagrams.length, 1);
  assert.equal(clean(macro('python', 'graph = {}\nprint(graph)'), { mermaid: true }).diagrams.length, 0);
});
