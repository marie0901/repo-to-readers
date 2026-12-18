// `publish`: reads the inbox through the MCP server, works out the actions, and carries them out
// through the guarded inbox path.
import { createHash } from 'node:crypto';
import { buildPages, diffPlan } from './plan.js';
import { createInbox } from './inbox.js';
import { parseHeader, titlePrefix } from './page.js';
import { connect } from './mcp.js';

export const SEARCH_LIMIT = 50; // the most confluence_search returns in one call

// Label put on every inbox page of one source, so the pages of a source can be found again with
// an exact CQL query (CQL has no exact title-prefix search). Labels allow few characters, hence a hash.
export function sourceLabel(source) {
  return `inbox-src-${createHash('sha256').update(source).digest('hex').slice(0, 12)}`;
}

async function readPage(inbox, id) {
  const data = await inbox.read('confluence_get_page', { page_id: String(id), include_metadata: true, convert_to_markdown: true });
  const meta = data.metadata || data;
  if (!inbox.remember(meta)) return null; // not in the inbox space: never touched
  return { id: String(meta.id), title: meta.title, header: parseHeader(meta.content?.value) };
}

// Finds what the inbox holds for these pages and this source. Read-only.
export async function readInbox(inbox, source, pages, warn) {
  const q = inbox.quote;
  const remote = new Map();
  const space = `space = ${q(inbox.inbox)} AND type = page`;
  for (const page of pages) {
    const hits = await inbox.read('confluence_search', { query: `${space} AND title = ${q(page.title)}`, limit: 5, spaces_filter: inbox.inbox });
    const exact = hits.filter((h) => h.title === page.title);
    if (exact.length > 1) throw new Error(`more than one inbox page is titled "${page.title}"`);
    if (exact.length === 1) {
      const r = await readPage(inbox, exact[0].id);
      if (r) remote.set(r.title, r);
    }
  }
  // Pages published earlier whose files are gone: found by the source label, checked by title prefix.
  const prefix = titlePrefix(source);
  const labelled = await inbox.read('confluence_search', { query: `${space} AND label = ${q(sourceLabel(source))}`, limit: SEARCH_LIMIT, spaces_filter: inbox.inbox });
  if (labelled.length >= SEARCH_LIMIT) warn(`the inbox search returned ${SEARCH_LIMIT} pages, the most one call returns; pages beyond that are not checked for deletion`);
  for (const h of labelled) {
    if (!h.title.startsWith(prefix) || remote.has(h.title)) continue;
    const r = await readPage(inbox, h.id);
    if (r) remote.set(r.title, r);
  }
  return [...remote.values()];
}

/**
 * opts: { source, dryRun, allowDirty, env, log, warn }
 * Returns { source, actions, results, failed, version }.
 */
export async function publish(config, repo, opts = {}) {
  if (!config.inbox) throw new Error('the rules file names no inbox space (`inbox:`)');
  const log = opts.log || (() => {});
  const warn = opts.warn || log;
  const { source, pages } = buildPages(config, repo, { source: opts.source });
  const dirty = pages.filter((p) => p.dirty);
  if (dirty.length && !opts.allowDirty && !opts.dryRun) {
    throw new Error(`uncommitted changes in ${dirty.map((p) => p.path).join(', ')}; commit them or pass --allow-dirty`);
  }

  const conn = await connect(config.server, { inbox: config.inbox, env: opts.env, log: warn });
  try {
    if (conn.verdict.level === 'refuse') throw new Error(`refusing to publish: ${conn.verdict.message}`);
    if (conn.verdict.level === 'warn') warn(`warning: ${conn.verdict.message}`);
    const { problems } = await conn.checkTools();
    if (problems.length) throw new Error(`the MCP server does not offer what this tool needs: ${problems.join('; ')}`);

    const inbox = createInbox({ call: conn.call, inbox: config.inbox, source });
    const remote = await readInbox(inbox, source, pages, warn);
    const actions = diffPlan(source, pages, remote, repo.head());
    const results = [];
    if (!opts.dryRun) {
      const label = sourceLabel(source);
      for (const a of actions) {
        if (!['create', 'update', 'delete'].includes(a.action)) continue;
        try {
          let id = a.id;
          if (a.action === 'create') {
            const res = await inbox.write('confluence_create_page', { space_key: config.inbox, title: a.page.title, content: a.page.body, content_format: 'markdown' });
            id = String(res.page.id);
          } else {
            await inbox.write('confluence_update_page', {
              page_id: id, title: a.page.title, content: a.page.body, content_format: 'markdown',
              is_minor_edit: false, version_comment: `confluence-inbox: ${a.action === 'delete' ? 'removed' : a.page.header.commit}`,
            });
          }
          await inbox.write('confluence_add_label', { page_id: id, name: label });
          results.push({ ...a, id, ok: true });
        } catch (e) {
          results.push({ ...a, ok: false, error: e.message });
        }
      }
    }
    return { source, actions, results, failed: results.filter((r) => !r.ok), version: conn.verdict.version };
  } finally {
    await conn.close();
  }
}
