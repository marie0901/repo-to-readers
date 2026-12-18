#!/usr/bin/env node
// A stand-in for mcp-atlassian over stdio: the handful of Confluence tools the sender uses, over an
// in-memory store that is loaded from and saved to the JSON file named by FAKE_STORE (so state
// survives between runs, each of which starts a new server process).
// Tool names and required parameters follow mcp-atlassian 0.24.8; results have the same JSON shape.
// `--version` prints what the real server prints; FAKE_VERSION sets the number, FAKE_NO_VERSION hides it.
// FAKE_FAIL_TOOL=<tool> makes every call of that tool fail.
import fs from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

if (process.argv.includes('--version')) {
  if (process.env.FAKE_NO_VERSION) process.exit(2);
  process.stdout.write(`mcp-atlassian, version ${process.env.FAKE_VERSION || '0.24.8'}\n`);
  process.exit(0);
}

const STORE = process.env.FAKE_STORE;
const load = () => (STORE && fs.existsSync(STORE) ? JSON.parse(fs.readFileSync(STORE, 'utf8')) : { nextId: 1000, pages: [], calls: [] });
const save = (db) => STORE && fs.writeFileSync(STORE, JSON.stringify(db, null, 2));

const str = (description) => ({ type: 'string', description });
const TOOLS = [
  { name: 'confluence_search', required: ['query'], props: { query: str('CQL'), limit: { type: 'integer', default: 10 }, spaces_filter: str('spaces') } },
  { name: 'confluence_get_page', required: [], props: { page_id: str('id'), title: str('title'), space_key: str('space'), include_metadata: { type: 'boolean' }, convert_to_markdown: { type: 'boolean' } } },
  { name: 'confluence_create_page', required: ['space_key', 'title'], props: { space_key: str('space'), title: str('title'), content: str('body'), content_format: str('format'), parent_id: str('parent'), content_file: str('file'), include_content: { type: 'boolean' } } },
  { name: 'confluence_update_page', required: ['page_id', 'title'], props: { page_id: str('id'), title: str('title'), content: str('body'), is_minor_edit: { type: 'boolean' }, version_comment: str('comment'), parent_id: str('parent'), content_format: str('format') } },
  { name: 'confluence_delete_page', required: ['page_id'], props: { page_id: str('id') } },
  { name: 'confluence_add_label', required: ['page_id', 'name'], props: { page_id: str('id'), name: str('label') } },
  { name: 'confluence_upload_attachment', required: ['content_id', 'file_path'], props: { content_id: str('id'), file_path: str('path') } },
];

// What mcp-atlassian 0.24.8 gives back after its Markdown -> storage -> Markdown trip, roughly: code
// blocks keep their text, but a language Confluence does not know (bridge, mermaid) becomes `none`.
const roundTrip = (md) => md.replace(/^```(bridge|mermaid)$/gm, '```none');

function simplified(p, withContent) {
  const out = { id: p.id, title: p.title, type: 'page', created: p.created, updated: p.updated, url: `https://fake.invalid/wiki/pages/${p.id}`,
    space: { key: p.space, name: p.space }, version: p.version, attachments: [] };
  if (withContent) out.content = { value: roundTrip(p.body), format: 'markdown' };
  return out;
}

// Supports the CQL this sender writes: clauses `field = "value"` or `field = word`, joined by AND.
function cqlFilter(query) {
  const clauses = [...query.matchAll(/(\w+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|(\w+))/g)].map((m) => [m[1], (m[2] ?? m[3]).replace(/\\(.)/g, '$1')]);
  const rest = query.replace(/(\w+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|(\w+))/g, '').replace(/\bAND\b/g, '').trim();
  if (rest) throw new Error(`fake server: unsupported CQL: ${query}`);
  return (p) => clauses.every(([k, v]) => (k === 'space' ? p.space === v : k === 'type' ? v === 'page' : k === 'title' ? p.title === v : k === 'label' ? p.labels.includes(v) : false));
}

const json = (x) => ({ content: [{ type: 'text', text: JSON.stringify(x, null, 2) }] });
const error = (msg) => ({ isError: true, content: [{ type: 'text', text: msg }] });

function handle(db, name, a) {
  const now = new Date().toISOString();
  const find = (id) => db.pages.find((p) => p.id === String(id));
  switch (name) {
    case 'confluence_search': {
      const spaces = a.spaces_filter ? a.spaces_filter.split(',') : null;
      const hits = db.pages.filter(cqlFilter(a.query)).filter((p) => !spaces || spaces.includes(p.space));
      return json(hits.slice(0, a.limit ?? 10).map((p) => simplified(p, false)));
    }
    case 'confluence_get_page': {
      const p = a.page_id ? find(a.page_id) : db.pages.find((x) => x.title === a.title && x.space === a.space_key);
      if (!p) return json({ error: `Failed to retrieve page by ID '${a.page_id}'` });
      return json({ metadata: simplified(p, true) });
    }
    case 'confluence_create_page': {
      if (db.pages.some((p) => p.space === a.space_key && p.title === a.title)) return error('A page with this title already exists in this space');
      const p = { id: String(db.nextId++), space: a.space_key, title: a.title, body: a.content ?? '', labels: [], version: 1, created: now, updated: now };
      db.pages.push(p);
      return json({ message: 'Page created successfully', page: simplified(p, false) });
    }
    case 'confluence_update_page': {
      const p = find(a.page_id);
      if (!p) return error(`Page ${a.page_id} not found`);
      Object.assign(p, { title: a.title, body: a.content ?? p.body, version: p.version + 1, updated: now });
      return json({ message: 'Page updated successfully', page: simplified(p, false) });
    }
    case 'confluence_delete_page': {
      db.pages = db.pages.filter((p) => p.id !== String(a.page_id));
      return json({ success: true });
    }
    case 'confluence_add_label': {
      const p = find(a.page_id);
      if (!p) return error(`Page ${a.page_id} not found`);
      if (!p.labels.includes(a.name)) p.labels.push(a.name);
      return json(p.labels.map((n) => ({ name: n, prefix: 'global' })));
    }
    default:
      return error(`fake server: tool ${name} is not implemented`);
  }
}

const server = new Server({ name: 'Atlassian MCP', version: '3.4.13' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS.map((t) => ({ name: t.name, description: t.name, inputSchema: { type: 'object', properties: t.props, required: t.required } })),
}));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const db = load();
  const { name, arguments: args = {} } = req.params;
  const missing = (TOOLS.find((t) => t.name === name)?.required || []).filter((r) => args[r] === undefined);
  db.calls.push({ tool: name, args });
  let result;
  try {
    if (missing.length) result = error(`missing required ${missing.join(', ')}`);
    else if (process.env.FAKE_FAIL_TOOL === name) result = error('Confluence said no (FAKE_FAIL_TOOL)');
    else result = handle(db, name, args);
  } catch (e) {
    result = error(e.message);
  }
  save(db);
  return result;
});
await server.connect(new StdioServerTransport());
