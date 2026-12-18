import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, parseConfig } from '../src/config.js';
import { openRepo } from '../src/repo.js';
import { buildPages, diffPlan, offlinePlan } from '../src/plan.js';
import { renderPage, parseHeader } from '../src/page.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => path.join(here, 'fixtures', name);

test('kiro fixture: requirements (with Mermaid), design and the support note are planned; the rest skipped', () => {
  const dir = fixture('kiro-shop');
  const { source, pages, skipped } = buildPages(loadConfig(dir), openRepo(dir, { commit: '3f2a9c1e' }));
  assert.equal(source, 'github.com/acme/shop');
  assert.deepEqual(pages.map((p) => [p.path, p.audience, p.header.title]), [
    ['.kiro/specs/checkout/design.md', 'product', 'checkout: design'],
    ['.kiro/specs/checkout/requirements.md', 'product', 'checkout: requirements'],
    ['docs/support/refunds.md', 'support', 'Support: Refunds for one-step checkout'],
  ]);
  assert.match(pages[1].body, /```mermaid\nflowchart LR/);
  assert.deepEqual(skipped.map((s) => s.path), ['.kiro/specs/checkout/tasks.md', '.kiro/steering/product.md']);
});

test('openspec fixture: spec, open proposal and its design planned; archive, tasks, delta specs skipped', () => {
  const dir = fixture('openspec-billing');
  const { pages, skipped } = buildPages(loadConfig(dir), openRepo(dir, { commit: 'abc123' }));
  assert.deepEqual(pages.map((p) => [p.path, p.header.title]), [
    ['openspec/changes/add-credit-notes/design.md', 'Proposed change add-credit-notes: design'],
    ['openspec/changes/add-credit-notes/proposal.md', 'Proposed change add-credit-notes: Credit notes'],
    ['openspec/specs/invoices/spec.md', 'invoices: Invoices'],
  ]);
  assert.equal(skipped.length, 4);
});

test('non-Markdown files named by a rule are skipped, not sent', () => {
  const repo = { files: () => ['docs/a.md', 'docs/b.png'], read: () => '# A', commitOf: () => 'c1', isDirty: () => false, source: () => null };
  const { pages, skipped } = buildPages(parseConfig('inbox: I\nsource: s/r\nrules: [{files: "docs/**", audience: product}]'), repo);
  assert.deepEqual(pages.map((p) => p.path), ['docs/a.md']);
  assert.match(skipped[0].reason, /not a Markdown file/);
});

test('missing source is an error that says how to fix it', () => {
  const repo = { files: () => [], source: () => null };
  assert.throws(() => buildPages(parseConfig('inbox: I'), repo), /set `source:`/);
});

const src = 'github.com/acme/shop';
const page = (p, doc = '# Doc', commit = 'c1') => ({ path: p, ...renderPage({ source: src, path: p, commit, audience: 'product', title: 'T' }, doc) });
const remoteOf = (pg, id) => ({ id, title: pg.title, header: parseHeader(pg.body.replace('```bridge', '```none')) });

test('diff: create, unchanged, update, delete, gone, unknown; other sources ignored', () => {
  const a = page('a.md'); const b = page('b.md'); const c = page('c.md');
  const gone = renderPage({ source: src, path: 'old.md', commit: 'c0', audience: 'product', title: 'Old', action: 'delete' }, 'x');
  const remote = [
    remoteOf(b, '2'),
    remoteOf(page('c.md', '# Old text'), '3'),
    remoteOf(page('d.md'), '4'),
    { id: '5', title: gone.title, header: parseHeader(gone.body) },
    { id: '6', title: `${src} :: hand-made.md`, header: null },
    remoteOf(renderPage({ source: 'github.com/other/repo', path: 'x.md', commit: 'c', audience: 'p', title: 'x' }, 'x'), '7'),
  ];
  const actions = diffPlan(src, [a, b, c], remote, 'head1');
  assert.deepEqual(actions.map((x) => [x.action, x.title.split(' :: ')[1], x.id]), [
    ['create', 'a.md', undefined], ['unchanged', 'b.md', '2'], ['update', 'c.md', '3'],
    ['delete', 'd.md', '4'], ['gone', 'old.md', '5'], ['unknown', 'hand-made.md', '6'],
  ]);
  const del = actions[3].page;
  assert.equal(del.header.action, 'delete');
  assert.equal(del.header.commit, 'head1');
  assert.equal(del.header.audience, 'product');
  assert.equal(del.title, `${src} :: d.md`);
});

test('offline plan: publish for all without history; create/update/unchanged/delete with --since', () => {
  const config = parseConfig('preset: kiro');
  const pages = [page('.kiro/specs/a/requirements.md'), page('.kiro/specs/b/requirements.md'), page('.kiro/specs/c/requirements.md')];
  assert.deepEqual(offlinePlan(config, src, pages, null).map((r) => r.action), ['publish', 'publish', 'publish']);
  const rows = offlinePlan(config, src, pages, {
    '.kiro/specs/a/requirements.md': 'A', '.kiro/specs/b/requirements.md': 'M',
    '.kiro/specs/z/requirements.md': 'D', '.kiro/specs/z/tasks.md': 'D', 'notes.md': 'D',
  });
  assert.deepEqual(rows.map((r) => [r.action, r.path]), [
    ['create', '.kiro/specs/a/requirements.md'], ['update', '.kiro/specs/b/requirements.md'],
    ['unchanged', '.kiro/specs/c/requirements.md'], ['delete', '.kiro/specs/z/requirements.md'],
  ]);
});

test('in a Git checkout the header names the date and subject of the last commit of each file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-change-'));
  const g = (args, env = {}) => execFileSync('git', args, { cwd: dir, env: { ...process.env, ...env }, stdio: 'pipe' });
  g(['init', '-q']);
  fs.mkdirSync(path.join(dir, 'support'));
  fs.writeFileSync(path.join(dir, 'support/refunds.md'), '# Refunds\n');
  g(['add', '.']);
  const when = { GIT_AUTHOR_DATE: '2026-05-12T10:00:00+0000', GIT_COMMITTER_DATE: '2026-05-12T10:00:00+0000' };
  g(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'Support: refunds now take 3 working days'], when);
  const config = parseConfig('source: github.com/acme/docs\npreset: docs-repo');
  const config2 = parseConfig('source: github.com/acme/docs\nrules:\n  - files: support/*.md\n    audience: support');
  const [page] = buildPages(config2, openRepo(dir)).pages;
  assert.equal(page.header.changed, '2026-05-12');
  assert.equal(page.header.change, 'Support: refunds now take 3 working days');
  assert.match(page.body, /\ncommit: [0-9a-f]{12}\nchanged: 2026-05-12\nchange: Support: refunds now take 3 working days\naudience: support\n/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('parent: a document names the page it is filed under; a parent that is not published is an error', () => {
  const files = { 'initiatives/a/README.md': '# A', 'initiatives/a/prd-0001-a.md': '# PRD 0001: A', 'support/x.md': '# X' };
  const repo = { files: () => Object.keys(files), read: (p) => files[p], commitOf: () => 'c1', isDirty: () => false, source: () => null };
  const config = parseConfig('source: github.com/acme/docs\npreset: docs-repo');
  const { pages } = buildPages(config, repo);
  assert.deepEqual(pages.map((p) => [p.path, p.header.parent]), [
    ['initiatives/a/README.md', null], ['initiatives/a/prd-0001-a.md', 'initiatives/a/README.md'], ['support/x.md', null]]);
  assert.match(pages[1].body, /\ntitle: PRD 0001: A\nparent: initiatives\/a\/README.md\naction: publish\n/);
  assert.ok(!pages[0].body.includes('parent:'));
  delete files['initiatives/a/README.md'];
  assert.throws(() => buildPages(config, repo), /its parent "initiatives\/a\/README.md" is not a file published for the audience "product"/);
});
