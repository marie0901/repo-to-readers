// The only path through which the tool talks to Confluence. Every write goes through `write()`,
// which refuses anything that is not a page of this source in the inbox space.
import { titlePrefix } from './page.js';

export class InboxGuardError extends Error {}

export const READ_TOOLS = new Set(['confluence_search', 'confluence_get_page']);
// Allowed write tools and the arguments each may carry. confluence_delete_page is deliberately absent:
// removal is announced with `action: delete` in the header, the inbox page itself stays.
export const WRITE_TOOLS = {
  confluence_create_page: new Set(['space_key', 'title', 'content', 'content_format']),
  confluence_update_page: new Set(['page_id', 'title', 'content', 'content_format', 'is_minor_edit', 'version_comment']),
  confluence_add_label: new Set(['page_id', 'name']),
};

// `call(name, args)` returns the parsed JSON a tool returned, or throws.
export function createInbox({ call, inbox, source }) {
  if (!inbox) throw new InboxGuardError('no inbox space key');
  const prefix = titlePrefix(source);
  const knownPages = new Map(); // page id -> title, only pages seen inside the inbox space

  const spaceOf = (page) => page?.space?.key;

  function remember(page) {
    if (spaceOf(page) !== inbox) return false;
    knownPages.set(String(page.id), page.title);
    return true;
  }

  async function read(tool, args) {
    if (!READ_TOOLS.has(tool)) throw new InboxGuardError(`not a read tool: ${tool}`);
    return call(tool, args);
  }

  // The single guarded write path.
  async function write(tool, args) {
    const allowed = WRITE_TOOLS[tool];
    if (!allowed) throw new InboxGuardError(`write tool not allowed: ${tool}`);
    for (const k of Object.keys(args)) if (!allowed.has(k)) throw new InboxGuardError(`${tool}: argument not allowed: ${k}`);
    if (tool === 'confluence_create_page') {
      if (args.space_key !== inbox) throw new InboxGuardError(`refusing to create a page in space "${args.space_key}"; the inbox is "${inbox}"`);
    } else {
      const id = String(args.page_id ?? '');
      if (!knownPages.has(id)) throw new InboxGuardError(`refusing to write page ${id || '(none)'}: not seen in the inbox space "${inbox}"`);
    }
    if ('title' in args && !String(args.title).startsWith(prefix)) {
      throw new InboxGuardError(`refusing title "${args.title}": inbox titles of this repository start with "${prefix}"`);
    }
    const result = await call(tool, args);
    if (tool !== 'confluence_add_label') {
      const page = result?.page ?? result;
      if (!remember(page)) throw new Error(`${tool} returned a page outside the inbox space: ${JSON.stringify(page?.space)}`);
    }
    return result;
  }

  return {
    inbox,
    read,
    write,
    remember,
    // CQL string literal
    quote: (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`,
  };
}
