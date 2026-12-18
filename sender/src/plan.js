// Builds the wanted inbox pages from the repository, and compares them with what the inbox holds.
import { matchRule, isMarkdown } from './rules.js';
import { audienceTitle, inboxTitle, parentPath, renderPage, splitFrontMatter, titlePrefix, JIRA_KEY } from './page.js';

export const TOMBSTONE_TEXT = 'This document was removed from the repository.\n';

export function resolveSource(config, repo, override) {
  const source = override || config.source || repo.source();
  if (!source) throw new Error('cannot tell the repository identity: set `source:` in the rules file or add a git remote "origin"');
  return source;
}

/**
 * Local half of the plan: no network.
 * Returns { source, pages: [{ path, title, body, hash, header, audience, dirty }], skipped: [{ path, reason }] }.
 */
export function buildPages(config, repo, { source } = {}) {
  source = resolveSource(config, repo, source);
  const pages = [];
  const skipped = [];
  for (const p of repo.files()) {
    const m = matchRule(config.rules, p);
    if (!m) continue; // the rules do not name it: never sent, not listed
    if (!m.publish) { skipped.push({ path: p, reason: `publish: false (${m.rule.origin})` }); continue; }
    if (!isMarkdown(p)) { skipped.push({ path: p, reason: `not a Markdown file (${m.rule.origin})` }); continue; }
    const doc = repo.read(p);
    // Front matter is not sent as text. Two of its fields are used: `title` (when the rule has no
    // title template) and `jira`, the key of the Jira epic or initiative the document belongs to.
    const fm = splitFrontMatter(doc);
    const jira = fm.fields.jira ? fm.fields.jira.toUpperCase() : null;
    if (jira && !JIRA_KEY.test(jira)) throw new Error(`${p}: front matter "jira: ${fm.fields.jira}" is not a Jira work item key like ABC-12`);
    const page = renderPage({
      source, path: p, commit: repo.commitOf(p), ...(repo.lastChange ? repo.lastChange(p) : {}),
      audience: m.audience, title: (!m.title && fm.fields.title) || audienceTitle(m.title, p, doc), parent: parentPath(m.parent, p), jira,
    }, fm.body);
    pages.push({ path: p, audience: m.audience, rule: m.rule.origin, dirty: repo.isDirty(p), ...page });
  }
  // A parent must be a document of this run for the same audience: the app files a page under
  // the audience page of its parent, which exists only if the parent is published too.
  const audienceOf = new Map(pages.map((x) => [x.path, x.audience]));
  for (const x of pages) {
    const parent = x.header.parent;
    if (parent && audienceOf.get(parent) !== x.audience) {
      throw new Error(`${x.path}: its parent "${parent}" is not a file published for the audience "${x.audience}" (${x.rule})`);
    }
  }
  return { source, pages, skipped };
}

// The page sent for a file that left the repository: same identity, `action: delete`.
export function tombstone(source, oldHeader, commit) {
  return renderPage({
    source, path: oldHeader.path, commit, audience: oldHeader.audience,
    title: oldHeader.title, key: oldHeader.key, action: 'delete',
  }, TOMBSTONE_TEXT);
}

/**
 * Compares wanted pages with inbox pages of the same source.
 * remote: [{ id, title, header }] where header is parsed from the page body (may be null).
 * Returns actions: { action: 'create'|'update'|'unchanged'|'delete'|'gone', title, page?, id? }.
 *  - delete: the file is gone and the inbox page still says publish -> send a tombstone
 *  - gone:   the inbox page already says action: delete -> nothing to do
 */
export function diffPlan(source, pages, remote, headCommit) {
  const prefix = titlePrefix(source);
  const byTitle = new Map(remote.filter((r) => r.title.startsWith(prefix)).map((r) => [r.title, r]));
  const actions = [];
  for (const page of pages) {
    const r = byTitle.get(page.title);
    byTitle.delete(page.title);
    if (!r) actions.push({ action: 'create', title: page.title, page });
    else if (r.header && r.header['content-hash'] === page.hash) actions.push({ action: 'unchanged', title: page.title, id: r.id, page });
    else actions.push({ action: 'update', title: page.title, id: r.id, page });
  }
  for (const r of byTitle.values()) {
    if (!r.header || !r.header.path) {
      actions.push({ action: 'unknown', title: r.title, id: r.id, reason: 'no header block on the inbox page' });
    } else if (r.header.action === 'delete') {
      actions.push({ action: 'gone', title: r.title, id: r.id });
    } else {
      const page = tombstone(source, r.header, headCommit);
      if (page.title !== r.title) actions.push({ action: 'unknown', title: r.title, id: r.id, reason: 'header path does not match the title' });
      else actions.push({ action: 'delete', title: r.title, id: r.id, page });
    }
  }
  return actions;
}

/**
 * Offline classification for `plan --since <ref>`: uses only Git history.
 * changes: { path: 'A'|'M'|'D' }. Deleted paths are matched against the rules by path.
 */
export function offlinePlan(config, source, pages, changes) {
  const rows = pages.map((p) => ({
    action: !changes ? 'publish' : changes[p.path] === 'A' ? 'create' : changes[p.path] ? 'update' : 'unchanged',
    path: p.path, title: p.title, audience: p.audience,
  }));
  if (changes) {
    for (const [p, c] of Object.entries(changes)) {
      if (c !== 'D' || !isMarkdown(p)) continue;
      const m = matchRule(config.rules, p);
      if (m && m.publish) rows.push({ action: 'delete', path: p, title: inboxTitle(source, p), audience: m.audience });
    }
  }
  return rows;
}
