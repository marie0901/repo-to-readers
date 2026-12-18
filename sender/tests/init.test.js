import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectPresets, init } from '../src/init.js';
import { loadConfig, RULES_FILE } from '../src/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmpRepo = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-init-'));
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), '# x\n'); }
  return dir;
};

test('detects each workflow from its folders', () => {
  assert.deepEqual(detectPresets(path.join(here, 'fixtures/kiro-shop')), ['kiro']);
  assert.deepEqual(detectPresets(path.join(here, 'fixtures/openspec-billing')), ['openspec']);
  assert.deepEqual(detectPresets(tmpRepo(['specs/001-a/spec.md'])), ['spec-kit']);
  assert.deepEqual(detectPresets(tmpRepo(['specs/readme.md'])), []); // a bare specs/ folder is not Spec Kit
  assert.deepEqual(detectPresets(tmpRepo(['_bmad-output/prd.md', '.kiro/steering/tech.md'])), ['kiro', 'bmad']);
  assert.deepEqual(detectPresets(tmpRepo(['tasks/prd-checkout.md', 'docs/rfcs/0007-checkout.md'])), ['prd-tasks', 'rfcs']);
  assert.deepEqual(detectPresets(tmpRepo(['initiatives/a/README.md', 'support/b.md'])), ['docs-repo']);
  assert.deepEqual(detectPresets(tmpRepo(['tasks/todo.md', 'text/notes.md'])), []); // tasks/ and text/ alone say nothing
  assert.deepEqual(detectPresets(tmpRepo(['text/0001-first.md', 'docs/superpowers/specs/2026-11-30-x-design.md'])), ['superpowers', 'rfcs']);
});

test('writes a starter file that loads, and never overwrites one', () => {
  const dir = tmpRepo(['initiatives/a/README.md', 'initiatives/a/prd-0001-a.md', 'support/c.md']);
  const first = init(dir, { inbox: 'INBOX', source: 'github.com/acme/shop' });
  assert.equal(first.written, true);
  const c = loadConfig(dir);
  assert.equal(c.inbox, 'INBOX');
  assert.deepEqual(c.presets, ['docs-repo']);
  assert.equal(c.server.command, 'uvx');
  fs.writeFileSync(path.join(dir, RULES_FILE), 'inbox: MINE\n');
  assert.equal(init(dir, { inbox: 'OTHER' }).written, false);
  assert.equal(fs.readFileSync(path.join(dir, RULES_FILE), 'utf8'), 'inbox: MINE\n');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('working specs of a team are recognised but never turned on', () => {
  const dir = tmpRepo(['.kiro/specs/a/requirements.md', 'openspec/specs/a/spec.md']);
  const r = init(dir, { inbox: 'INBOX' });
  assert.deepEqual(r.presets, []);
  assert.deepEqual(r.found, ['kiro', 'openspec']);
  assert.deepEqual(loadConfig(dir).presets, []);
  assert.match(fs.readFileSync(path.join(dir, RULES_FILE), 'utf8'), /# Found here and left in Git: kiro, openspec\.\npreset: none/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('without --inbox the starter file loads with no inbox (publish will refuse)', () => {
  const dir = tmpRepo(['openspec/specs/a/spec.md']);
  init(dir, {});
  assert.equal(loadConfig(dir).inbox, null);
  fs.rmSync(dir, { recursive: true, force: true });
});
