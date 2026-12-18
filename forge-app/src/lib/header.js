'use strict';
// Finds and parses the header block of an inbox page (CONTRACT.md, "Inbox page").
// The header block is the first block of the body: a code block (any language parameter,
// or none) whose first non-empty line is "bridge: 1". No Forge imports: pure module.

const { parse, attr, textOf, isBlank } = require('./xml');

const LIMITS = { source: 300, path: 1000, commit: 64, audience: 50, title: 255, key: 1000 };
const CHANGE_MAX = 200;
const JIRA_KEY = /^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,8}$/;

function codeText(node) {
  if (node.type !== 'el') return null;
  if (node.name === 'ac:structured-macro') {
    const name = String(attr(node, 'ac:name') || '').trim().toLowerCase();
    if (name !== 'code' && name !== 'noformat') return null;
    const body = node.children.find((c) => c.type === 'el' && c.name === 'ac:plain-text-body');
    return body ? textOf(body) : null;
  }
  if (node.name === 'pre') return textOf(node); // <pre><code>...</code></pre> from HTML converters
  return null;
}

function firstLine(text) {
  return String(text).split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '') || '';
}

function isHeaderText(text) {
  return text != null && /^bridge\s*:\s*1$/.test(firstLine(text));
}

// Parses "name: value" lines. Returns { fields, errors }.
function parseHeaderText(text) {
  const fields = {};
  const errors = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([A-Za-z][A-Za-z0-9_-]*)\s*:(.*)$/.exec(line);
    if (!m) { errors.push('header line is not "name: value": ' + line.slice(0, 60)); continue; }
    const name = m[1].toLowerCase();
    if (Object.prototype.hasOwnProperty.call(fields, name)) { errors.push('header field "' + name + '" appears twice'); continue; }
    fields[name] = m[2].trim();
  }
  return { fields, errors };
}

const CONTROL = /[\u0000-\u001f\u007f]/;
const CONTROL_ALL = /[\u0000-\u001f\u007f]/g;

// Validates header fields against the contract. Returns { header, errors }.
function validate(fields) {
  const errors = [];
  const h = {};
  if (fields.bridge !== '1') errors.push('header field "bridge" must be 1');
  for (const f of ['source', 'path', 'commit', 'audience']) {
    if (!fields[f]) errors.push('header field "' + f + '" is missing');
  }
  for (const [f, max] of Object.entries(LIMITS)) {
    const v = fields[f];
    if (v == null || v === '') continue;
    if (v.length > max) errors.push('header field "' + f + '" is longer than ' + max);
    else if (CONTROL.test(v)) errors.push('header field "' + f + '" has control characters');
  }
  if (fields.source && /^[a-z][a-z0-9+.-]*:\/\//i.test(fields.source)) errors.push('header field "source" must not have a scheme');
  if (fields.commit && !/^[0-9a-fA-F]{4,64}$/.test(fields.commit)) errors.push('header field "commit" is not a commit hash');
  const audience = (fields.audience || '').toLowerCase();
  if (audience && !/^[a-z0-9][a-z0-9_-]{0,49}$/.test(audience)) errors.push('header field "audience" may only contain a-z, 0-9, "-" and "_"');
  const action = (fields.action || 'publish').toLowerCase();
  if (action !== 'publish' && action !== 'delete') errors.push('header field "action" must be publish or delete');
  const jira = (fields.jira || '').trim().toUpperCase();
  if (jira && !JIRA_KEY.test(jira)) errors.push('header field "jira" is not a Jira work item key like ABC-12');
  if (errors.length) return { header: null, errors };
  h.bridge = 1;
  h.source = fields.source;
  h.path = fields.path;
  h.commit = fields.commit.toLowerCase();
  h.audience = audience;
  h.action = action;
  h.key = fields.key || h.source + '#' + h.path;
  if (fields.title) h.title = fields.title;
  // Optional: key of the Jira work item (an epic or initiative) this document belongs to.
  if (jira) h.jira = jira;
  // Optional: path of another document of the same source whose audience page is the parent of this one.
  if (fields.parent && fields.parent !== fields.path) {
    if (fields.parent.length > LIMITS.path || CONTROL.test(fields.parent)) return { header: null, errors: ['header field "parent" is not a valid path'] };
    h.parent = fields.parent;
    h.parentKey = h.source + '#' + fields.parent;
  }
  // Optional, for readers: date and subject of the commit. Anything malformed is dropped, not an error.
  if (fields.changed && /^\d{4}-\d{2}-\d{2}$/.test(fields.changed)) h.changed = fields.changed;
  if (fields.change) {
    const c = fields.change.replace(CONTROL_ALL, ' ').replace(/\s+/g, ' ').trim().slice(0, CHANGE_MAX);
    if (c) h.change = c;
  }
  return { header: h, errors: [] };
}

function firstHeading(nodes) {
  for (const n of nodes) {
    if (n.type !== 'el') continue;
    if (n.name === 'h1') {
      const t = textOf(n).replace(/\s+/g, ' ').trim();
      if (t) return t;
    }
    if (n.name === 'ac:structured-macro') continue; // do not look inside code blocks
    const inner = firstHeading(n.children || []);
    if (inner) return inner;
  }
  return null;
}

function fileName(path) {
  const parts = String(path).split('/').filter(Boolean);
  return parts[parts.length - 1] || String(path);
}

// storage: inbox page body in storage format.
// Returns { found, header, errors, bodyNodes, title }.
//  found=false: no header block at the start of the page.
function extract(storage) {
  const root = parse(storage);
  const nodes = root.children;
  let i = 0;
  while (i < nodes.length && isBlank(nodes[i])) i += 1;
  const first = nodes[i];
  const text = first ? codeText(first) : null;
  if (!isHeaderText(text)) return { found: false, header: null, errors: ['no header block (a code block starting with "bridge: 1") at the start of the page'], bodyNodes: nodes };
  const parsed = parseHeaderText(text);
  const v = validate(parsed.fields);
  const errors = parsed.errors.concat(v.errors);
  const bodyNodes = nodes.slice(i + 1);
  if (errors.length) return { found: true, header: null, errors, bodyNodes };
  return { found: true, header: withTitle(v.header, bodyNodes), errors: [], bodyNodes };
}

// Title of the audience page: the header's own, else the first heading of the document, else the file name.
function withTitle(header, bodyNodes) {
  header.title = (header.title || firstHeading(bodyNodes) || fileName(header.path)).replace(/\s+/g, ' ').trim().slice(0, 255);
  return header;
}

module.exports = { extract, parseHeaderText, validate, withTitle, isHeaderText, fileName, JIRA_KEY };
