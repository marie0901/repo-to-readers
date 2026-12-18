'use strict';
// A forgiving parser for Confluence storage format (XHTML with ac:/ri: elements).
// It never throws on bad input: anything that is not well-formed markup becomes text.
// Element and attribute names are lower-cased, so matching is case-insensitive.
// No Forge imports: pure module.

const MAX_DEPTH = 100;
// Void elements never take children. Dropped elements such as embed are deliberately NOT void,
// so that any content written inside them is dropped with them.
const VOID = new Set(['br', 'hr', 'img', 'col', 'meta', 'link', 'input', 'base', 'area', 'wbr']);

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '\u00a9', reg: '\u00ae', trade: '\u2122',
  hellip: '\u2026', mdash: '\u2014', ndash: '\u2013', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d',
  laquo: '\u00ab', raquo: '\u00bb', bull: '\u2022', middot: '\u00b7', times: '\u00d7', divide: '\u00f7', deg: '\u00b0',
  plusmn: '\u00b1', euro: '\u20ac', pound: '\u00a3', yen: '\u00a5', cent: '\u00a2', sect: '\u00a7', para: '\u00b6',
  larr: '\u2190', rarr: '\u2192', uarr: '\u2191', darr: '\u2193', harr: '\u2194', rArr: '\u21d2', lArr: '\u21d0',
  hArr: '\u21d4', le: '\u2264', ge: '\u2265', ne: '\u2260', zwj: '\u200d', zwnj: '\u200c', shy: '\u00ad',
};

function fromCodePoint(n) {
  if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return '\ufffd';
  return String.fromCodePoint(n);
}

// Decodes character references. Unknown named references are kept literally (the "&" is later escaped).
function decodeEntities(s) {
  return String(s).replace(/&(#[0-9]{1,8}|#[xX][0-9a-fA-F]{1,7}|[A-Za-z][A-Za-z0-9]{1,31});/g, (m, ref) => {
    if (ref[0] === '#') {
      const n = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return fromCodePoint(n);
    }
    return Object.prototype.hasOwnProperty.call(NAMED, ref) ? NAMED[ref] : m;
  });
}

// Characters not allowed in XML 1.0 (C0 controls except tab, LF, CR; U+FFFE/FFFF) are removed.
// This also guarantees that U+0000 can never come from input, so it is safe as a placeholder marker.
function stripInvalid(s) {
  return String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
}

function escapeText(s) {
  return stripInvalid(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(s) {
  return escapeText(s).replace(/"/g, '&quot;');
}
// CDATA cannot contain "]]>": split it the standard way.
function cdata(s) {
  return '<![CDATA[' + stripInvalid(s).replace(/\]\]>/g, ']]]]><![CDATA[>') + ']]>';
}

const NAME_RE = /[A-Za-z_][A-Za-z0-9_:.-]*/y;
const ATTR_NAME_RE = /[^\s"'>\/=]+/y;
const WS_RE = /\s*/y;

function readName(s, i, re = NAME_RE) {
  re.lastIndex = i;
  const m = re.exec(s);
  return m ? m[0] : null;
}
function skipWs(s, i) {
  WS_RE.lastIndex = i;
  WS_RE.exec(s);
  return WS_RE.lastIndex;
}

// Tries to read a start tag at s[i] === '<'. Returns null if it is not a complete, well-formed tag.
function readStartTag(s, i) {
  const name = readName(s, i + 1);
  if (!name) return null;
  let j = i + 1 + name.length;
  const attrs = [];
  for (;;) {
    const k = skipWs(s, j);
    if (k >= s.length) return null;
    if (s[k] === '>') return { name, attrs, selfClosing: false, end: k + 1 };
    if (s[k] === '/' && s[k + 1] === '>') return { name, attrs, selfClosing: true, end: k + 2 };
    if (k === j && attrs.length) return null; // attributes must be separated by whitespace
    const an = readName(s, k, ATTR_NAME_RE);
    if (!an) return null;
    j = k + an.length;
    let value = '';
    const e = skipWs(s, j);
    if (s[e] === '=') {
      const v = skipWs(s, e + 1);
      const q = s[v];
      if (q === '"' || q === "'") {
        const close = s.indexOf(q, v + 1);
        if (close < 0) return null;
        value = s.slice(v + 1, close);
        j = close + 1;
      } else {
        const m = /[^\s>]+/y;
        m.lastIndex = v;
        const mm = m.exec(s);
        if (!mm) return null;
        value = mm[0];
        if (value.endsWith('/') && s[v + value.length] === '>') value = value.slice(0, -1);
        j = v + value.length;
      }
    }
    attrs.push({ name: an.toLowerCase(), value: decodeEntities(value) });
  }
}

// Tokens: {t:'text', v (raw, entities not decoded)}, {t:'cdata', v}, {t:'start', name, attrs, selfClosing}, {t:'end', name}
function tokenize(s) {
  s = String(s == null ? '' : s);
  const out = [];
  let i = 0;
  let text = '';
  const flush = () => { if (text) { out.push({ t: 'text', v: text }); text = ''; } };
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { text += s.slice(i); break; }
    text += s.slice(i, lt);
    i = lt;
    if (s.startsWith('<!--', i)) {
      const e = s.indexOf('-->', i + 4);
      i = e < 0 ? s.length : e + 3; // comments are dropped
      continue;
    }
    if (s.startsWith('<![CDATA[', i)) {
      const e = s.indexOf(']]>', i + 9);
      flush();
      out.push({ t: 'cdata', v: e < 0 ? s.slice(i + 9) : s.slice(i + 9, e) });
      i = e < 0 ? s.length : e + 3;
      continue;
    }
    if (s[i + 1] === '!' || s[i + 1] === '?') { // doctype, processing instruction: dropped
      const e = s.indexOf('>', i + 2);
      i = e < 0 ? s.length : e + 1;
      continue;
    }
    if (s[i + 1] === '/') {
      const name = readName(s, i + 2);
      if (name) {
        const k = skipWs(s, i + 2 + name.length);
        if (s[k] === '>') {
          flush();
          out.push({ t: 'end', name: name.toLowerCase() });
          i = k + 1;
          continue;
        }
      }
      text += '<';
      i += 1;
      continue;
    }
    const tag = readStartTag(s, i);
    if (!tag) { text += '<'; i += 1; continue; }
    flush();
    out.push({ t: 'start', name: tag.name.toLowerCase(), attrs: tag.attrs, selfClosing: tag.selfClosing });
    i = tag.end;
  }
  flush();
  return out;
}

// Builds a tree. Unclosed elements are closed at the end; stray end tags are ignored;
// nesting deeper than MAX_DEPTH is flattened (the start tag is dropped and counted).
function parse(s) {
  const root = { type: 'root', name: '#root', attrs: [], children: [] };
  const stack = [root];
  let flattened = 0;
  for (const tok of tokenize(s)) {
    const parent = stack[stack.length - 1];
    if (tok.t === 'text') parent.children.push({ type: 'text', raw: tok.v });
    else if (tok.t === 'cdata') parent.children.push({ type: 'cdata', value: tok.v });
    else if (tok.t === 'start') {
      const el = { type: 'el', name: tok.name, attrs: tok.attrs, children: [] };
      if (stack.length > MAX_DEPTH) { flattened += 1; continue; }
      parent.children.push(el);
      if (!tok.selfClosing && !VOID.has(tok.name)) stack.push(el);
    } else if (tok.t === 'end') {
      for (let k = stack.length - 1; k > 0; k -= 1) {
        if (stack[k].name === tok.name) { stack.length = k; break; }
      }
    }
  }
  root.flattened = flattened;
  return root;
}

function attr(el, name) {
  const a = el.attrs && el.attrs.find((x) => x.name === name);
  return a ? a.value : undefined;
}

// Plain text of a node: text decoded, CDATA as is, elements recursed.
function textOf(node) {
  if (node.type === 'text') return stripInvalid(decodeEntities(node.raw));
  if (node.type === 'cdata') return stripInvalid(node.value);
  return (node.children || []).map(textOf).join('');
}

function isBlank(node) {
  if (node.type === 'text') return decodeEntities(node.raw).replace(/[\s\u00a0]/g, '') === '';
  if (node.type === 'el' && (node.name === 'p' || node.name === 'br' || node.name === 'div')) return node.children.every(isBlank);
  return false;
}

module.exports = { tokenize, parse, attr, textOf, isBlank, decodeEntities, stripInvalid, escapeText, escapeAttr, cdata, MAX_DEPTH };
