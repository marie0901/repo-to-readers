'use strict';
// Turns an inbox page body into an audience page body. No Forge imports: pure module.
//   prepare(storage)  -> header, cleaned body with Mermaid placeholders, diagrams, content hash
//   prepareMarkdown(fields, markdown) -> the same for a document handed over as Markdown (agent tool)
//   assemble(prep, drawn, filedAt, links) -> final storage format with provenance note, pictures,
//                                            links between documents and the Jira section

const crypto = require('node:crypto');
const path = require('node:path');
const { extract, validate, withTitle } = require('./header');
const { clean } = require('./clean');
const { toStorage } = require('./markdown');
const { parse, escapeText, escapeAttr, decodeEntities } = require('./xml');

// Bump when the output format changes, so every audience page is rewritten once.
const PIPELINE_VERSION = 5;
// Bump when the drawing changes, so every picture is drawn again under a new file name.
const RENDER_VERSION = 2;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function diagramFile(source) {
  return 'mermaid-' + sha256('r' + RENDER_VERSION + '\n' + String(source)).slice(0, 16) + '.png';
}

// Path inside the repository that a relative link in the document at `fromPath` points to,
// or null when it leaves the repository.
function resolveLinkPath(fromPath, href) {
  const p = path.posix.normalize(path.posix.join(path.posix.dirname(String(fromPath)), String(href)));
  return p === '.' || p.startsWith('../') || p === '..' || p.startsWith('/') ? null : p;
}

function prepareParsed(parsed) {
  if (!parsed.header) return { parsed, cleaned: null, hash: null };
  const cleaned = clean(parsed.bodyNodes, { mermaid: true, links: true });
  for (const d of cleaned.diagrams) d.file = diagramFile(d.source);
  const h = parsed.header;
  for (const l of cleaned.links) {
    l.path = resolveLinkPath(h.path, l.href);
    l.key = l.path && l.path !== h.path ? h.source + '#' + l.path : null;
  }
  const header = [h.source, h.path, h.commit, h.audience, h.title, h.key, h.changed || '', h.change || '', h.parent || ''];
  if (h.jira) header.push('jira ' + h.jira); // only when present, so pages without it keep their hash
  const hash = sha256(JSON.stringify({
    v: PIPELINE_VERSION,
    header,
    html: cleaned.html,
    diagrams: cleaned.diagrams.map((d) => d.source),
  }));
  return { parsed, cleaned, hash };
}

// storage: body of an inbox page (header block first), as Confluence stores it.
function prepare(storage) {
  return prepareParsed(extract(storage));
}

// fields: the header fields as plain strings (source, path, commit, audience, title?, parent?, jira?,
// changed?, change?); markdown: the document without its front matter.
function prepareMarkdown(fields, markdown) {
  const v = validate({ ...fields, bridge: '1' });
  if (!v.header) return { parsed: { found: true, header: null, errors: v.errors, bodyNodes: [] }, cleaned: null, hash: null };
  const bodyNodes = parse(toStorage(markdown)).children;
  return prepareParsed({ found: true, header: withTitle(v.header, bodyNodes), errors: [], bodyNodes });
}

// The hash that decides whether the audience page must be rewritten: the document itself plus what
// its links to other documents currently resolve to (a link becomes live once its target is published).
function finalHash(prep, links) {
  if (!prep.cleaned.links.length) return prep.hash;
  return sha256(prep.hash + '\n' + JSON.stringify(prep.cleaned.links.map((l) => (links && links.get(l.id)) || '')));
}

function removedSummary(removed) {
  const parts = Object.entries(removed || {}).map(([what, n]) => (n > 1 ? n + ' \u00d7 ' : '') + what);
  return parts.join(', ');
}

function provenance(h, filedAt, removed) {
  const date = new Date(filedAt).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  let body = '<p><strong>Source:</strong> ' + escapeText(h.source)
    + '<br /><strong>Path:</strong> <code>' + escapeText(h.path) + '</code>'
    + '<br /><strong>Commit:</strong> <code>' + escapeText(h.commit) + '</code>'
    + (h.changed || h.change ? '<br /><strong>Last change:</strong> ' + escapeText([h.changed, h.change].filter(Boolean).join(': ')) : '')
    + '<br /><strong>Filed:</strong> ' + escapeText(date) + '</p>'
    + '<p>This page is produced from Git and will be overwritten. Change the file in the repository instead of this page.</p>';
  const summary = removedSummary(removed);
  if (summary) body += '<p>Removed from the document because they are not allowed here: ' + escapeText(summary) + '.</p>';
  return '<ac:structured-macro ac:name="info" ac:schema-version="1"><ac:parameter ac:name="title">Produced from Git</ac:parameter>'
    + '<ac:rich-text-body>' + body + '</ac:rich-text-body></ac:structured-macro>';
}

// drawn: Map id -> { ok: true, file, width } | { ok: false, error }
function diagramHtml(d, r) {
  if (r && r.ok) {
    const width = Math.max(50, Math.min(760, Math.round(r.width || 600))); // 760 = Confluence fixed-width column
    const img = '<ac:image ac:width="' + width + '" ac:alt="Diagram"><ri:attachment ri:filename="' + escapeAttr(r.file) + '" /></ac:image>';
    const expand = '<ac:structured-macro ac:name="expand" ac:schema-version="1"><ac:parameter ac:name="title">Diagram source</ac:parameter>'
      + '<ac:rich-text-body>' + d.codeHtml + '</ac:rich-text-body></ac:structured-macro>';
    return (d.block ? '<p>' + img + '</p>' : img) + expand;
  }
  const why = String((r && r.error) || 'not drawn').replace(/\s+/g, ' ').slice(0, 200);
  const note = '<em>This diagram could not be drawn (' + escapeText(why) + '); its source is shown instead.</em>';
  return d.codeHtml + (d.block ? '<p>' + note + '</p>' : note);
}

// Confluence shows the page title above the body, so a first heading that repeats it is dropped.
const norm = (s) => decodeEntities(String(s).replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim().toLowerCase();
function dropRepeatedTitle(html, title) {
  const m = /^\s*<h1(?:\s[^>]*)?>([\s\S]*?)<\/h1>/.exec(html);
  if (!m || !title || norm(m[1]) !== norm(escapeText(title))) return html;
  return html.slice(m[0].length);
}

// The work items of the document's Jira epic or initiative, shown with Confluence's own Jira macro.
// Measured on Confluence Cloud (13 Dec 2026): the macro needs no server parameters.
const JIRA_COLUMNS = 'key,summary,type,status,assignee';
function jiraSection(key) {
  const param = (name, value) => '<ac:parameter ac:name="' + name + '">' + escapeText(value) + '</ac:parameter>';
  return '<h2>Work in Jira</h2>'
    + '<ac:structured-macro ac:name="jira" ac:schema-version="1">'
    + param('jqlQuery', 'key = ' + key + ' OR parent = ' + key + ' ORDER BY created ASC')
    + param('columns', JIRA_COLUMNS) + param('maximumIssues', '50')
    + '</ac:structured-macro>';
}

// links: Map link id -> URL of the Confluence page of the linked document (absent: not published).
function assemble(prep, drawn, filedAt, links) {
  const h = prep.parsed.header;
  const byId = new Map(prep.cleaned.diagrams.map((d) => [d.id, d]));
  const body = dropRepeatedTitle(prep.cleaned.html, h.title)
    .replace(/\u0000A(\d+)\u0000([\s\S]*?)\u0000\/A\u0000/g, (m, id, inner) => {
      const url = links && links.get(Number(id));
      return url && /^https:\/\//.test(url) ? '<a href="' + escapeAttr(url) + '">' + inner + '</a>' : inner;
    })
    .replace(/\u0000D(\d+)\u0000/g, (m, id) => {
      const d = byId.get(Number(id));
      return d ? diagramHtml(d, drawn.get(d.id)) : '';
    });
  return provenance(h, filedAt, prep.cleaned.removed) + body + (h.jira ? jiraSection(h.jira) : '');
}

module.exports = {
  prepare, prepareMarkdown, assemble, finalHash, resolveLinkPath, jiraSection, diagramFile, provenance, PIPELINE_VERSION, sha256,
};
