// The inbox page format of CONTRACT.md: title convention, header block, hash of the page.
import { createHash } from 'node:crypto';
import path from 'node:path';

export const TITLE_SEPARATOR = ' :: ';
export const MAX_TITLE_LENGTH = 255; // Confluence limit for page titles

// `<source> :: <path>`
export function inboxTitle(source, filePath) {
  const title = `${source}${TITLE_SEPARATOR}${filePath}`;
  if (title.length > MAX_TITLE_LENGTH) {
    throw new Error(`inbox title is longer than ${MAX_TITLE_LENGTH} characters: ${title}`);
  }
  return title;
}

export function titlePrefix(source) {
  return `${source}${TITLE_SEPARATOR}`;
}

// First `# heading` of a Markdown document, outside fenced code and front matter.
export function firstHeading(markdown) {
  const lines = markdown.split(/\r?\n/);
  let i = 0;
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) i = end + 1;
  }
  let fence = null;
  for (; i < lines.length; i++) {
    const line = lines[i];
    const f = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (f) {
      if (!fence) fence = f[1];
      else if (line.trim().startsWith(fence[0].repeat(fence.length))) fence = null;
      continue;
    }
    if (fence) continue;
    const h = line.match(/^\s{0,3}#\s+(.+?)\s*#*\s*$/);
    if (h) return h[1];
  }
  return null;
}

// Splits a leading front matter block ("---" ... "---") from a Markdown document. Only flat
// "name: value" lines are read. Returns { fields, body }; field names are lower-cased.
export function splitFrontMatter(markdown) {
  const src = String(markdown ?? '').replace(/^\ufeff/, '');
  const lines = src.split(/\r?\n/);
  if (lines[0].trim() !== '---') return { fields: {}, body: src };
  let end = -1;
  for (let i = 1; i < lines.length && i <= 200; i++) {
    if (/^(---|\.\.\.)\s*$/.test(lines[i])) { end = i; break; }
  }
  if (end < 0) return { fields: {}, body: src };
  const fields = {};
  for (const line of lines.slice(1, end)) {
    const m = line.match(/^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(\S.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    const quoted = value.length >= 2 && ((value[0] === '"' && value.at(-1) === '"') || (value[0] === "'" && value.at(-1) === "'"));
    value = quoted ? value.slice(1, -1) : value.replace(/\s+#.*$/, '');
    const name = m[1].toLowerCase();
    if (value && (quoted || !/^[[{|>&*!]/.test(value)) && !(name in fields)) fields[name] = value;
  }
  return { fields, body: lines.slice(end + 1).join('\n') };
}

export const JIRA_KEY = /^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,8}$/;

// Fills a title template. Placeholders: {heading} {name} {dir} {dirpath} {path}.
export function audienceTitle(template, filePath, markdown) {
  const name = path.posix.basename(filePath).replace(/\.[^.]+$/, '');
  const heading = firstHeading(markdown);
  if (!template) return heading || name;
  return fill(template, { heading: heading || name, ...pathValues(filePath) }, 'title');
}

const pathValues = (filePath) => ({
  name: path.posix.basename(filePath).replace(/\.[^.]+$/, ''),
  dir: path.posix.basename(path.posix.dirname(filePath)),
  dirpath: path.posix.dirname(filePath),
  path: filePath,
});

function fill(template, values, what) {
  return template.replace(/\{(\w+)\}/g, (m, k) => {
    if (!(k in values)) throw new Error(`unknown placeholder ${m} in ${what} template "${template}"`);
    return values[k];
  }).trim();
}

// Path of the document whose audience page is the parent of this one, from a rule's `parent`
// template. Placeholders: {name} {dir} {dirpath} {path}. Null when the rule has none or it names the file itself.
export function parentPath(template, filePath) {
  if (!template) return null;
  const p = path.posix.normalize(fill(template, pathValues(filePath), 'parent'));
  return p === filePath ? null : p;
}

const HEADER_ORDER = ['bridge', 'source', 'path', 'commit', 'changed', 'change', 'audience', 'title', 'parent', 'jira', 'key', 'action', 'content-hash'];

function headerLines(fields) {
  const lines = [];
  for (const name of HEADER_ORDER) {
    const value = fields[name];
    if (value === undefined || value === null || value === '') continue;
    const text = String(value);
    if (/[\r\n]/.test(text)) throw new Error(`header field ${name} must be one line`);
    lines.push(`${name}: ${text}`);
  }
  return lines;
}

export function contentHash(title, bodyWithoutHash) {
  return createHash('sha256').update(`${title}\n${bodyWithoutHash}`).digest('hex').slice(0, 16);
}

/**
 * Renders one inbox page.
 * fields: { source, path, commit, changed?, change?, audience, title, parent?, jira?, key?, action? }; document: Markdown text
 * without its front matter.
 * `changed` and `change` are the date and subject of the commit, shown to readers of the audience page.
 * The header carries `content-hash`, an extra field (the contract says unknown fields are ignored):
 * the hash of everything else on the page, so `publish` can tell an unchanged page without
 * comparing a Markdown round trip through Confluence.
 */
export function renderPage(fields, document) {
  const title = inboxTitle(fields.source, fields.path);
  const header = { bridge: 1, ...fields, action: fields.action || 'publish' };
  delete header['content-hash'];
  const doc = document.endsWith('\n') ? document : `${document}\n`;
  const bodyOf = (lines) => ['```bridge', ...lines, '```', '', doc].join('\n');
  const hash = contentHash(title, bodyOf(headerLines(header)));
  const body = bodyOf(headerLines({ ...header, 'content-hash': hash }));
  return { title, body, hash, header: { ...header, 'content-hash': hash } };
}

/**
 * Reads the header block back from a page body as Confluence returns it (Markdown with a fenced
 * block, or storage XHTML with a CDATA section). Recognised by content: a line `bridge: 1`,
 * then `name: value` lines. Returns null when there is none.
 */
export function parseHeader(text) {
  if (!text) return null;
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const first = lines[i].replace(/^.*?(<!\[CDATA\[|```\w*|~~~\w*)/, '').trim();
    if (!/^bridge:\s*1$/.test(first)) continue;
    const fields = { bridge: '1' };
    for (let j = i + 1; j < lines.length; j++) {
      const m = lines[j].match(/^\s*([A-Za-z][\w-]*):[ \t]?(.*?)(\]\]>.*)?$/);
      if (!m) break;
      fields[m[1]] = m[2].trim();
      if (m[3]) break;
    }
    return fields;
  }
  return null;
}
