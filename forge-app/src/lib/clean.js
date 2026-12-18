'use strict';
// Cleaner for untrusted Confluence storage format. SECURITY BOUNDARY.
//
// Allow-list approach: the input is parsed into a tree (xml.parse) and a new document is
// written from scratch. Nothing from the input is copied through as raw markup: element and
// attribute names come from the tables below, text is re-escaped, attribute values are
// validated and re-escaped, code bodies are re-wrapped in CDATA.
//
// Kept: ordinary text markup, lists, tables, links to http/https/mailto, images that are
// attachments of the same page, and the macros code, expand, info, note, warning, tip, panel,
// toc, status (with a per-macro list of plain-text parameters).
// Removed with a short visible note: every other macro, scripts, iframes, embeds, objects,
// forms, external images, links to other targets, event-handler attributes.
// Removed silently: style/class/id/data-* and any other attribute not in the table,
// comments, processing instructions.
//
// Optional: code blocks that are Mermaid diagrams can be replaced by a placeholder
// "\u0000D<n>\u0000". U+0000 is stripped from all input, so a placeholder cannot be forged.
// Optional: links to other Markdown files of the same repository ("../rfc/0001.md") are wrapped
// in "\u0000A<n>\u0000" ... "\u0000/A\u0000" and listed in `links`; the caller decides what each
// becomes (lib/document.js: a link to the page of that document, or plain text).
//
// No Forge imports: pure module.

const { parse, attr, textOf, decodeEntities, stripInvalid, escapeText, escapeAttr, cdata } = require('./xml');

const ALLOWED_MACROS = {
  code: { body: 'plain', params: { language: 'word', title: 'text', linenumbers: 'bool', firstline: 'int', collapse: 'bool' } },
  expand: { body: 'rich', params: { title: 'text' } },
  info: { body: 'rich', params: { title: 'text', icon: 'bool' } },
  note: { body: 'rich', params: { title: 'text', icon: 'bool' } },
  warning: { body: 'rich', params: { title: 'text', icon: 'bool' } },
  tip: { body: 'rich', params: { title: 'text', icon: 'bool' } },
  panel: { body: 'rich', params: { title: 'text', bgColor: 'color', borderColor: 'color', titleBGColor: 'color', titleColor: 'color', borderStyle: 'word' } },
  toc: { body: 'none', params: { maxLevel: 'int', minLevel: 'int', outline: 'bool', style: 'word', type: 'word', printable: 'bool' } },
  status: { body: 'none', params: { title: 'text', colour: 'word', subtle: 'bool' } },
};

const PARAM_CHECK = {
  text: (v) => v.length <= 500,
  word: (v) => /^[A-Za-z0-9_+#.-]{0,40}$/.test(v),
  bool: (v) => /^(true|false)$/i.test(v),
  int: (v) => /^[0-9]{1,4}$/.test(v),
  color: (v) => /^(#[0-9A-Fa-f]{3,8}|[A-Za-z]{1,20})$/.test(v),
};

const int = (max) => (v) => (/^[0-9]{1,6}$/.test(v) && Number(v) <= max ? v : null);

// Plain elements: name -> allowed attributes (name -> validator returning the value to write or null).
const ELEMENTS = {
  p: {}, h1: {}, h2: {}, h3: {}, h4: {}, h5: {}, h6: {},
  strong: {}, b: {}, em: {}, i: {}, u: {}, s: {}, del: {}, strike: {}, sub: {}, sup: {}, small: {},
  code: {}, pre: {}, blockquote: {}, br: {}, hr: {},
  ul: {}, ol: { start: int(100000) }, li: {},
  table: {}, thead: {}, tbody: {}, tfoot: {}, tr: {}, caption: {}, colgroup: {},
  col: { span: int(100) },
  th: { colspan: int(100), rowspan: int(1000) },
  td: { colspan: int(100), rowspan: int(1000) },
  time: { datetime: (v) => (/^[0-9:TZ+. -]{4,40}$/.test(v) ? v : null) },
};
const VOID_OUT = new Set(['br', 'hr', 'col']);

// Removed together with their content, with a note.
const DROP = new Set([
  'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'svg', 'math', 'form', 'input',
  'button', 'select', 'textarea', 'option', 'template', 'noscript', 'meta', 'link', 'base', 'head', 'title', 'audio',
  'video', 'source', 'track', 'canvas', 'img', 'picture', 'portal', 'dialog', 'slot',
]);
// Removed together with their content, silently (housekeeping elements).
const DROP_SILENT = new Set(['ac:placeholder', 'ac:task-id', 'ac:task-status', 'ac:task-uuid', 'ac:parameter']);
// Unwrapped (the element goes, its cleaned content stays), silently.
const UNWRAP = new Set([
  'div', 'span', 'font', 'center', 'section', 'article', 'header', 'footer', 'main', 'nav', 'aside', 'figure',
  'figcaption', 'label', 'abbr', 'cite', 'q', 'dfn', 'kbd', 'samp', 'var', 'mark', 'ins', 'big', 'tt', 'body', 'html',
  'details', 'summary', 'dl', 'dt', 'dd', 'address', 'nobr',
  'ac:inline-comment-marker', 'ac:layout', 'ac:layout-section', 'ac:layout-cell', 'ac:task-body', 'ac:link-body',
]);

// Parents that cannot hold text: a note found directly inside them is written after the container.
const NO_TEXT = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup', 'ul', 'ol']);
// Parents where a note is written as its own paragraph.
const BLOCK = new Set(['#root', 'ac:rich-text-body', 'blockquote', 'li', 'td', 'th']);

const MERMAID_START = /^\s*(?:%%[^\n]*\n\s*)*(?:---[\s\S]*?---\s*)?(flowchart|graph|sequenceDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|erDiagram|gantt|mindmap|journey|pie|gitGraph|timeline|quadrantChart|requirementDiagram|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment|sankey-beta|xychart-beta|block-beta|packet-beta|architecture-beta|kanban|radar-beta|treemap-beta)\b/;

function isMermaid(language, body) {
  const lang = String(language || '').trim().toLowerCase();
  if (lang === 'mermaid') return true;
  // A block with another language (python, json...) is never a diagram, whatever its first word.
  return (lang === '' || lang === 'none' || lang === 'text' || lang === 'plain') && MERMAID_START.test(String(body || ''));
}

function safeUrl(raw) {
  // Value is already entity-decoded by the parser. Remove whitespace and control characters
  // that browsers ignore inside a scheme, then require an allowed scheme at the very start.
  const v = String(raw).replace(/[\u0000- \u007f-\u009f\u00a0\u1680\u2000-\u200f\u2028\u2029\u202f\u205f\u3000\ufeff]/g, '');
  if (v.length > 2000) return null;
  if (/^https?:\/\/[^/\\]/i.test(v)) return v;
  if (/^mailto:[^\s]/i.test(v)) return v;
  return null;
}

// A relative link to a Markdown file ("rfc.md", "../x/prd.md#goals"): returns its path part,
// URL-decoded, or null for anything else (a scheme, a host, an absolute path, another file type).
function documentLink(raw) {
  const v = String(raw).trim();
  if (!v || v.length > 1000 || /^[a-z][a-z0-9+.-]*:/i.test(v) || /^[/\\#?]/.test(v) || /[\u0000-\u001f\\]/.test(v)) return null;
  let path = v.replace(/[?#].*$/, '');
  try { path = decodeURIComponent(path); } catch (e) { return null; }
  // The same checks again on the decoded form: "%6aavascript:x.md" must not pass as a path.
  if (!/\.(md|markdown)$/i.test(path) || /[\u0000-\u001f\\]/.test(path) || /^[a-z][a-z0-9+.-]*:/i.test(path.trim()) || /^[/#?]/.test(path.trim())) return null;
  return path;
}

function noteLabel(what) {
  return String(what).replace(/[^A-Za-z0-9 :._"/()-]/g, '').slice(0, 80);
}

class Cleaner {
  constructor(opts) {
    this.opts = opts || {};
    this.removed = new Map(); // label -> count
    this.attachments = new Set();
    this.diagrams = [];
    this.links = [];
    this.attrsDropped = 0;
  }

  count(label) { this.removed.set(label, (this.removed.get(label) || 0) + 1); }

  noteHtml(label, parentName) {
    const t = '<em>[removed: ' + escapeText(noteLabel(label)) + ']</em>';
    return BLOCK.has(parentName) ? '<p>' + t + '</p>' : t;
  }

  // Serialises children of `parent`. Notes that cannot be placed inside a NO_TEXT parent
  // are returned in `pending` so the caller writes them after the container.
  children(nodes, parentName, depthMacros) {
    let out = '';
    const pending = [];
    for (const n of nodes) {
      const r = this.node(n, parentName, depthMacros);
      out += r.html;
      for (const label of r.notes) {
        if (NO_TEXT.has(parentName)) pending.push(label);
        else out += this.noteHtml(label, parentName);
      }
      for (const label of r.pending) {
        if (NO_TEXT.has(parentName)) pending.push(label);
        else out += this.noteHtml(label, parentName);
      }
    }
    return { html: out, pending };
  }

  node(n, parentName, depthMacros) {
    const none = { html: '', notes: [], pending: [] };
    if (n.type === 'text') {
      if (NO_TEXT.has(parentName)) return none; // text directly inside a table row or list is invalid; whitespace mostly
      return { html: escapeText(decodeEntities(n.raw)), notes: [], pending: [] };
    }
    if (n.type === 'cdata') {
      // CDATA outside a code body is just text.
      if (NO_TEXT.has(parentName)) return none;
      return { html: escapeText(n.value), notes: [], pending: [] };
    }
    if (n.type !== 'el') return none;
    const name = n.name;

    // Event-handler attributes are reported visibly wherever they appear.
    const handlerNotes = n.attrs.some((a) => /^on/i.test(a.name.replace(/^[a-z]+:/, ''))) ? ['event-handler attribute'] : [];

    if (name === 'ac:structured-macro') return this.macro(n, parentName, depthMacros, handlerNotes);
    if (name === 'ac:image') return this.image(n, handlerNotes);
    if (name === 'ac:link') return this.acLink(n, parentName, depthMacros, handlerNotes);
    if (name === 'a') return this.anchor(n, parentName, depthMacros, handlerNotes);
    if (name === 'ac:emoticon') {
      const em = attr(n, 'ac:name');
      if (em && /^[a-z-]{1,40}$/.test(em)) return { html: '<ac:emoticon ac:name="' + em + '" />', notes: handlerNotes, pending: [] };
      return none;
    }
    if (name === 'ac:task-list') {
      const inner = this.children(n.children, 'ul', depthMacros);
      return { html: '<ul>' + inner.html + '</ul>', notes: handlerNotes, pending: inner.pending };
    }
    if (name === 'ac:task') {
      const status = (n.children.find((c) => c.type === 'el' && c.name === 'ac:task-status') || null);
      const done = status && textOf(status).trim() === 'complete';
      const inner = this.children(n.children, 'li', depthMacros);
      return { html: '<li>' + (done ? '\u2611 ' : '\u2610 ') + inner.html + '</li>', notes: handlerNotes, pending: inner.pending };
    }
    if (DROP_SILENT.has(name)) return none;
    if (DROP.has(name)) { this.count(name); return { html: '', notes: [name], pending: [] }; }
    if (Object.prototype.hasOwnProperty.call(ELEMENTS, name)) {
      const allowed = ELEMENTS[name];
      let attrs = '';
      for (const a of n.attrs) {
        const check = Object.prototype.hasOwnProperty.call(allowed, a.name) ? allowed[a.name] : null;
        const v = check ? check(a.value) : null;
        if (v != null) attrs += ' ' + a.name + '="' + escapeAttr(v) + '"';
        else this.attrsDropped += 1;
      }
      if (VOID_OUT.has(name)) return { html: '<' + name + attrs + ' />', notes: handlerNotes, pending: [] };
      const inner = this.children(n.children, name, depthMacros);
      // Notes bubbling out of a no-text container go after it.
      return { html: '<' + name + attrs + '>' + inner.html + '</' + name + '>', notes: handlerNotes, pending: inner.pending };
    }
    if (UNWRAP.has(name)) {
      const inner = this.children(n.children, parentName, depthMacros);
      return { html: inner.html, notes: handlerNotes, pending: inner.pending };
    }
    // Any other element: unknown HTML is unwrapped with a note if it is a Confluence element
    // (ac:*, ri:*, or other namespaced names), because those can carry behaviour.
    if (name.includes(':')) { this.count(name); return { html: '', notes: [name], pending: [] }; }
    const inner = this.children(n.children, parentName, depthMacros);
    return { html: inner.html, notes: handlerNotes, pending: inner.pending };
  }

  macro(n, parentName, depthMacros, handlerNotes) {
    const macroName = String(attr(n, 'ac:name') || '').trim().toLowerCase();
    const spec = Object.prototype.hasOwnProperty.call(ALLOWED_MACROS, macroName) ? ALLOWED_MACROS[macroName] : null;
    if (!spec) {
      const label = 'macro "' + (macroName.replace(/[^a-z0-9_.-]/g, '').slice(0, 40) || '?') + '"';
      this.count(label);
      return { html: '', notes: [label], pending: [] };
    }
    if (depthMacros >= 8) { this.count('macro nested too deep'); return { html: '', notes: ['macro nested too deep'], pending: [] }; }
    let params = '';
    const seen = new Set();
    let plain = null;
    let rich = null;
    const notes = [...handlerNotes];
    const pending = [];
    for (const c of n.children) {
      if (c.type !== 'el') continue; // whitespace or stray text between macro parts
      if (c.name === 'ac:parameter') {
        const pname = String(attr(c, 'ac:name') || '');
        const key = Object.keys(spec.params).find((k) => k.toLowerCase() === pname.toLowerCase());
        if (!key || seen.has(key)) continue;
        const value = textOf(c).trim();
        if (!PARAM_CHECK[spec.params[key]](value)) continue;
        seen.add(key);
        params += '<ac:parameter ac:name="' + key + '">' + escapeText(value) + '</ac:parameter>';
      } else if (c.name === 'ac:plain-text-body' && spec.body === 'plain' && plain === null) {
        plain = textOf(c);
      } else if (c.name === 'ac:rich-text-body' && spec.body === 'rich' && rich === null) {
        const inner = this.children(c.children, 'ac:rich-text-body', depthMacros + 1);
        rich = inner.html; // a rich body is a block container: it never returns pending notes
      } else if (c.name === 'ac:rich-text-body' || c.name === 'ac:plain-text-body') {
        // a body of the wrong kind for this macro: dropped
      } else {
        const label = c.name.replace(/[^a-z0-9:_-]/g, '') + ' inside macro';
        this.count(label);
        notes.push(label);
      }
    }
    if (macroName === 'code' && this.opts.mermaid) {
      const lang = (params.match(/<ac:parameter ac:name="language">([^<]*)<\/ac:parameter>/) || [])[1] || '';
      const source = plain || '';
      if (source.trim() && isMermaid(decodeEntities(lang), source)) {
        const html = '<ac:structured-macro ac:name="code" ac:schema-version="1">' + params + '<ac:plain-text-body>' + cdata(source) + '</ac:plain-text-body></ac:structured-macro>';
        const id = this.diagrams.length;
        this.diagrams.push({ id, source: stripInvalid(source), codeHtml: html, block: BLOCK.has(parentName) });
        return { html: '\u0000D' + id + '\u0000', notes, pending };
      }
    }
    let html = '<ac:structured-macro ac:name="' + macroName + '" ac:schema-version="1">' + params;
    if (spec.body === 'plain') html += '<ac:plain-text-body>' + cdata(plain || '') + '</ac:plain-text-body>';
    if (spec.body === 'rich') html += '<ac:rich-text-body>' + (rich || '') + '</ac:rich-text-body>';
    html += '</ac:structured-macro>';
    return { html, notes, pending };
  }

  image(n, handlerNotes) {
    let width = null;
    let alt = null;
    const w = attr(n, 'ac:width');
    if (w && /^[0-9]{1,4}$/.test(w)) width = w;
    const a = attr(n, 'ac:alt');
    if (a && a.length <= 300) alt = a;
    const targets = n.children.filter((c) => c.type === 'el');
    const att = targets.length === 1 && targets[0].name === 'ri:attachment' ? targets[0] : null;
    const filename = att && attr(att, 'ri:filename');
    const onOtherPage = att && (att.children.some((c) => c.type === 'el') || att.attrs.some((x) => x.name !== 'ri:filename' && x.name !== 'ri:version-at-save'));
    if (!att || !filename || onOtherPage || filename.length > 255 || /[\u0000-\u001f/\\]/.test(filename)) {
      this.count('image that is not an attachment of this page');
      return { html: '', notes: ['image that is not an attachment of this page', ...handlerNotes], pending: [] };
    }
    this.attachments.add(filename);
    let html = '<ac:image';
    if (width) html += ' ac:width="' + width + '"';
    if (alt) html += ' ac:alt="' + escapeAttr(alt) + '"';
    html += '><ri:attachment ri:filename="' + escapeAttr(filename) + '" /></ac:image>';
    return { html, notes: handlerNotes, pending: [] };
  }

  acLink(n, parentName, depthMacros, handlerNotes) {
    // Links to other Confluence content, users, attachments: the link goes, its visible text stays.
    let text = '';
    let pending = [];
    for (const c of n.children) {
      if (c.type !== 'el') continue;
      if (c.name === 'ac:link-body') {
        const inner = this.children(c.children, 'span', depthMacros);
        text += inner.html;
        pending = pending.concat(inner.pending);
      } else if (c.name === 'ac:plain-text-link-body') {
        text += escapeText(textOf(c));
      }
    }
    if (!text) {
      const target = n.children.find((c) => c.type === 'el' && /^ri:/.test(c.name));
      const t = target && (attr(target, 'ri:content-title') || attr(target, 'ri:filename'));
      if (t) text = escapeText(t);
    }
    this.count('link to Confluence content');
    return { html: text, notes: ['link to Confluence content', ...handlerNotes], pending };
  }

  anchor(n, parentName, depthMacros, handlerNotes) {
    const href = attr(n, 'href');
    const inner = this.children(n.children, 'a', depthMacros);
    const url = href == null ? null : safeUrl(href);
    if (url) {
      return { html: '<a href="' + escapeAttr(url) + '">' + inner.html + '</a>', notes: handlerNotes, pending: inner.pending };
    }
    const notes = [...handlerNotes];
    const doc = this.opts.links && href != null ? documentLink(href) : null;
    if (doc && !inner.html.includes('\u0000')) {
      const id = this.links.length;
      this.links.push({ id, href: doc });
      return { html: '\u0000A' + id + '\u0000' + inner.html + '\u0000/A\u0000', notes, pending: inner.pending };
    }
    if (href != null && href.trim() !== '' && !href.trim().startsWith('#')) {
      this.count('link with a disallowed target');
      notes.push('link with a disallowed target');
    }
    return { html: inner.html, notes, pending: inner.pending };
  }
}

// nodesOrString: storage format string, or an array of parsed nodes (from xml.parse(...).children).
// opts.mermaid: replace Mermaid code blocks by placeholders and return them in `diagrams`.
// opts.links: wrap links to other Markdown files in placeholders and return them in `links`.
function clean(nodesOrString, opts) {
  const nodes = typeof nodesOrString === 'string' ? parse(nodesOrString).children : nodesOrString;
  const c = new Cleaner(opts);
  const r = c.children(nodes, '#root', 0);
  let html = r.html;
  for (const p of r.pending) html += c.noteHtml(p, '#root');
  return {
    html,
    removed: Object.fromEntries(c.removed),
    attachments: [...c.attachments],
    diagrams: c.diagrams,
    links: c.links,
    attributesDropped: c.attrsDropped,
  };
}

module.exports = { clean, isMermaid, safeUrl, documentLink, ALLOWED_MACROS };
