'use strict';
// Markdown in, Confluence storage format out. Used by the agent tool, where the document arrives
// as Markdown and no MCP server has converted it. No Forge imports: pure module.
//
// The output is NOT trusted: raw HTML in the Markdown is passed through on purpose and the result
// always goes through lib/clean.js, which is the security boundary.

const MarkdownIt = require('markdown-it');
const { cdata, escapeText } = require('./xml');

const LANGUAGE = /^[A-Za-z0-9_+#.-]{1,40}$/;

function codeMacro(language, body) {
  const lang = String(language || '').trim().split(/\s+/)[0];
  return '<ac:structured-macro ac:name="code" ac:schema-version="1">'
    + (LANGUAGE.test(lang) ? '<ac:parameter ac:name="language">' + escapeText(lang) + '</ac:parameter>' : '')
    + '<ac:plain-text-body>' + cdata(String(body).replace(/\n$/, '')) + '</ac:plain-text-body></ac:structured-macro>\n';
}

let md;
function engine() {
  if (md) return md;
  md = new MarkdownIt({ html: true, xhtmlOut: true, linkify: false, typographer: false });
  md.renderer.rules.fence = (tokens, idx) => codeMacro(tokens[idx].info, tokens[idx].content);
  md.renderer.rules.code_block = (tokens, idx) => codeMacro('', tokens[idx].content);
  return md;
}

const FRONT_MATTER_MAX_LINES = 200;

// Returns the plain value, or '' for a value this reader does not take (a list, a mapping, a block).
function scalar(v) {
  const s = v.trim();
  if (s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'"))) return s.slice(1, -1);
  if (/^[[{|>&*!]/.test(s)) return '';
  return s.replace(/\s+#.*$/, ''); // a trailing YAML comment
}

// Splits a leading front matter block ("---" ... "---") from a Markdown document.
// Only flat "name: value" lines are read; nested values and lists are ignored.
// Returns { fields, body }. Field names are lower-cased.
function splitFrontMatter(text) {
  const src = String(text == null ? '' : text).replace(/^﻿/, '');
  const lines = src.split(/\r?\n/);
  if (lines[0].trim() !== '---') return { fields: {}, body: src };
  let end = -1;
  for (let i = 1; i < lines.length && i <= FRONT_MATTER_MAX_LINES; i += 1) {
    if (/^(---|\.\.\.)\s*$/.test(lines[i])) { end = i; break; }
  }
  if (end < 0) return { fields: {}, body: src };
  const fields = {};
  for (const line of lines.slice(1, end)) {
    const m = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(\S.*)$/.exec(line);
    if (!m) continue;
    const name = m[1].toLowerCase();
    const value = scalar(m[2]);
    if (value && !Object.prototype.hasOwnProperty.call(fields, name)) fields[name] = value;
  }
  return { fields, body: lines.slice(end + 1).join('\n') };
}

// Markdown (without front matter) -> storage format fragment.
function toStorage(markdown) {
  return engine().render(String(markdown == null ? '' : markdown));
}

module.exports = { toStorage, splitFrontMatter, codeMacro };
