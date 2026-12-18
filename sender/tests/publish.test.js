// End to end: the command-line tool against the fake MCP server (stdio, in-memory store kept in a file).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, '..', 'bin', 'confluence-inbox.js');
const FAKE = path.join(here, 'fake-mcp-server.js');

function workspace(fixture, rulesYaml) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-test-'));
  const repo = path.join(tmp, 'repo');
  fs.cpSync(path.join(here, 'fixtures', fixture), repo, { recursive: true });
  const config = fs.readFileSync(path.join(repo, '.confluence-inbox.yml'), 'utf8').replace(/^server:[\s\S]*$/m, '');
  fs.writeFileSync(path.join(repo, '.confluence-inbox.yml'), `${config}${rulesYaml ?? `server:\n  command: ${JSON.stringify(process.execPath)}\n  args: [${JSON.stringify(FAKE)}]\n`}`);
  const store = path.join(tmp, 'store.json');
  return { tmp, repo, store, db: () => JSON.parse(fs.readFileSync(store, 'utf8')) };
}

async function cli(ws, args, env = {}) {
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [CLI, ...args, '--dir', ws.repo], { env: { ...process.env, FAKE_STORE: ws.store, ...env } });
    return { code: 0, stdout, stderr };
  } catch (e) {
    return { code: e.code, stdout: e.stdout, stderr: e.stderr };
  }
}

const actions = (r) => JSON.parse(r.stdout).actions.map((a) => [a.action, a.title.split(' :: ')[1]]);
const writes = (db) => db.calls.filter((c) => !['confluence_search', 'confluence_get_page'].includes(c.tool));

test('kiro repository: create, unchanged, update, delete, gone, and back again', async (t) => {
  const ws = workspace('kiro-shop');
  t.after(() => fs.rmSync(ws.tmp, { recursive: true, force: true }));
  // Pages that must never be touched: same title in another space, another source in the inbox.
  fs.writeFileSync(ws.store, JSON.stringify({ nextId: 1, calls: [], pages: [
    { id: '900', space: 'PRODUCT', title: 'github.com/acme/shop :: docs/support/refunds.md', body: 'audience page', labels: [], version: 1 },
    { id: '901', space: 'INBOX', title: 'github.com/other/repo :: a.md', body: '```bridge\nbridge: 1\nsource: github.com/other/repo\npath: a.md\n```\n', labels: [], version: 1 },
  ] }));

  let r = await cli(ws, ['publish', '--commit', 'c1', '--json']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(actions(r), [['create', '.kiro/specs/checkout/design.md'], ['create', '.kiro/specs/checkout/requirements.md'], ['create', 'docs/support/refunds.md']]);
  let db = ws.db();
  const req = db.pages.find((p) => p.title.endsWith('requirements.md'));
  assert.equal(req.space, 'INBOX');
  assert.match(req.body, /^```bridge\nbridge: 1\nsource: github.com\/acme\/shop\npath: .kiro\/specs\/checkout\/requirements.md\ncommit: c1\naudience: product\n/);
  assert.match(req.body, /```mermaid\nflowchart LR/);
  assert.equal(req.labels.length, 1);

  // Same files, same commit: nothing is written.
  const before = writes(db).length;
  r = await cli(ws, ['publish', '--commit', 'c1', '--json']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(actions(r), [['unchanged', '.kiro/specs/checkout/design.md'], ['unchanged', '.kiro/specs/checkout/requirements.md'], ['unchanged', 'docs/support/refunds.md']]);
  assert.equal(writes(ws.db()).length, before);

  // One file edited, one removed. The dry run writes nothing, the real run updates and retires.
  fs.appendFileSync(path.join(ws.repo, 'docs/support/refunds.md'), '\nRefunds take five days.\n');
  fs.rmSync(path.join(ws.repo, '.kiro/specs/checkout/requirements.md'));
  r = await cli(ws, ['publish', '--commit', 'c2', '--dry-run', '--json']);
  assert.deepEqual(actions(r), [['update', '.kiro/specs/checkout/design.md'], ['update', 'docs/support/refunds.md'], ['delete', '.kiro/specs/checkout/requirements.md']]);
  assert.equal(writes(ws.db()).length, before);
  r = await cli(ws, ['publish', '--commit', 'c2']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /0 created, 2 updated, 1 marked deleted, 0 unchanged, 0 failed/);
  db = ws.db();
  const tomb = db.pages.find((p) => p.id === req.id);
  assert.match(tomb.body, /\naudience: product\ntitle: checkout: requirements\naction: delete\n/);
  assert.match(db.pages.find((p) => p.title.endsWith('refunds.md') && p.space === 'INBOX').body, /five days/);

  // Already retired: nothing more to send.
  r = await cli(ws, ['publish', '--commit', 'c2', '--json']);
  assert.deepEqual(actions(r), [['unchanged', '.kiro/specs/checkout/design.md'], ['unchanged', 'docs/support/refunds.md'], ['gone', '.kiro/specs/checkout/requirements.md']]);

  // The file comes back: the same inbox page is published again.
  fs.copyFileSync(path.join(here, 'fixtures/kiro-shop/.kiro/specs/checkout/requirements.md'), path.join(ws.repo, '.kiro/specs/checkout/requirements.md'));
  r = await cli(ws, ['publish', '--commit', 'c3', '--json']);
  assert.deepEqual(actions(r).find((a) => a[1].endsWith('requirements.md')), ['update', '.kiro/specs/checkout/requirements.md']);

  // Every write went to the inbox, to pages of this source; the untouchable pages are as they were.
  db = ws.db();
  const ids = new Map(db.pages.map((p) => [p.id, p]));
  for (const c of writes(db)) {
    if (c.tool === 'confluence_create_page') assert.equal(c.args.space_key, 'INBOX');
    else assert.equal(ids.get(String(c.args.page_id)).space, 'INBOX');
    if (c.args.title) assert.ok(c.args.title.startsWith('github.com/acme/shop :: '));
    assert.ok(['confluence_create_page', 'confluence_update_page', 'confluence_add_label'].includes(c.tool), c.tool);
  }
  assert.equal(ids.get('900').version, 1);
  assert.equal(ids.get('901').version, 1);
});

test('openspec repository: first publish creates the spec, the proposal and its design', async (t) => {
  const ws = workspace('openspec-billing');
  t.after(() => fs.rmSync(ws.tmp, { recursive: true, force: true }));
  const r = await cli(ws, ['publish', '--commit', 'abc123', '--json']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(actions(r), [['create', 'openspec/changes/add-credit-notes/design.md'], ['create', 'openspec/changes/add-credit-notes/proposal.md'], ['create', 'openspec/specs/invoices/spec.md']]);
  assert.ok(ws.db().pages.every((p) => p.space === 'INBOX' && p.title.startsWith('gitlab.example.com/fin/billing :: ')));
});

test('refuses a server older than 0.24.8 before reading or writing anything', async (t) => {
  const ws = workspace('kiro-shop');
  t.after(() => fs.rmSync(ws.tmp, { recursive: true, force: true }));
  const r = await cli(ws, ['publish', '--commit', 'c1'], { FAKE_VERSION: '0.24.7' });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /mcp-atlassian 0.24.7 is older than 0.24.8/);
  assert.ok(!fs.existsSync(ws.store) || ws.db().calls.length === 0);
});

test('warns and goes on when the version cannot be determined', async (t) => {
  const ws = workspace('kiro-shop');
  t.after(() => fs.rmSync(ws.tmp, { recursive: true, force: true }));
  const r = await cli(ws, ['publish', '--commit', 'c1'], { FAKE_NO_VERSION: '1' });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /could not determine the mcp-atlassian version/);
});

test('a failing write is reported and the run exits non-zero', async (t) => {
  const ws = workspace('kiro-shop');
  t.after(() => fs.rmSync(ws.tmp, { recursive: true, force: true }));
  assert.equal((await cli(ws, ['publish', '--commit', 'c1'])).code, 0);
  const r = await cli(ws, ['publish', '--commit', 'c2'], { FAKE_FAIL_TOOL: 'confluence_update_page' });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /update +github.com\/acme\/shop :: docs\/support\/refunds.md FAILED: confluence_update_page failed: Confluence said no/);
  assert.match(r.stdout, /3 failed/);
});

test('plan needs no server at all; publish without a server section fails clearly', async (t) => {
  const ws = workspace('kiro-shop', '');
  t.after(() => fs.rmSync(ws.tmp, { recursive: true, force: true }));
  let r = await cli(ws, ['plan', '--commit', 'c1', '--json']);
  assert.equal(r.code, 0, r.stderr);
  const plan = JSON.parse(r.stdout);
  assert.deepEqual(plan.pages.map((p) => [p.action, p.path, p.audience]), [
    ['publish', '.kiro/specs/checkout/design.md', 'product'], ['publish', '.kiro/specs/checkout/requirements.md', 'product'], ['publish', 'docs/support/refunds.md', 'support']]);
  assert.equal(plan.skipped.length, 2);
  r = await cli(ws, ['publish', '--commit', 'c1']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /no `server:` section/);
});

test('render writes the exact pages and an index', async (t) => {
  const ws = workspace('kiro-shop');
  t.after(() => fs.rmSync(ws.tmp, { recursive: true, force: true }));
  const out = path.join(ws.tmp, 'out');
  const r = await cli(ws, ['render', '--commit', 'c1', '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  const index = JSON.parse(fs.readFileSync(path.join(out, 'pages.json'), 'utf8'));
  assert.deepEqual(index.map((p) => p.title), ['github.com/acme/shop :: .kiro/specs/checkout/design.md', 'github.com/acme/shop :: .kiro/specs/checkout/requirements.md', 'github.com/acme/shop :: docs/support/refunds.md']);
  assert.match(fs.readFileSync(path.join(out, '.kiro/specs/checkout/requirements.md'), 'utf8'), /^```bridge\nbridge: 1\n/);
});
