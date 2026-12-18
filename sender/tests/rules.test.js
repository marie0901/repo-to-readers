import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig } from '../src/config.js';
import { matchRule } from '../src/rules.js';
import { sourceFromRemote } from '../src/repo.js';

const decide = (config, p) => {
  const m = matchRule(config.rules, p);
  return m ? (m.publish ? m.audience : 'skip') : null;
};

test('config: minimal file, defaults, and errors', () => {
  const c = parseConfig('inbox: INBOX\npreset: kiro\n');
  assert.equal(c.inbox, 'INBOX');
  assert.equal(c.source, null);
  assert.equal(c.server, null);
  assert.deepEqual(c.presets, ['kiro']);
  assert.equal(parseConfig('preset: none').inbox, null);
  assert.throws(() => parseConfig('inbox: "IN BOX"'), /space key/);
  assert.throws(() => parseConfig('inbox: X\npreset: foo'), /unknown preset/);
  assert.throws(() => parseConfig('inbox: X\nspace: Y'), /unknown field "space"/);
  assert.throws(() => parseConfig('inbox: X\nsource: https://github.com/a/b'), /without a scheme/);
  assert.throws(() => parseConfig('inbox: X\nrules: [{files: a.md}]'), /audience/);
  assert.throws(() => parseConfig('inbox: X\nrules: [{files: a.md, audience: product, publish: false}]'), /either audience or publish: false/);
  assert.throws(() => parseConfig('inbox: X\nrules: [{files: a.md, audience: Product}]'), /audience/);
  assert.throws(() => parseConfig('inbox: X\nrules: [{audience: product}]'), /files/);
  assert.throws(() => parseConfig('inbox: X\nserver: {command: a, url: b}'), /exactly one/);
  assert.throws(() => parseConfig('inbox: X\nserver: {command: a, env: {T: x}}'), /unknown field "server.env"/);
});

test('team rules come before the preset and the first match wins', () => {
  const c = parseConfig(`
inbox: INBOX
preset: kiro
rules:
  - files: docs/support/**/*.md
    audience: support
  - files: .kiro/specs/secret-*/**
    publish: false
  - files: .kiro/specs/*/design.md
    audience: architecture
`);
  assert.equal(decide(c, 'docs/support/billing/refunds.md'), 'support');
  assert.equal(decide(c, '.kiro/specs/secret-x/requirements.md'), 'skip');
  assert.equal(decide(c, '.kiro/specs/login/requirements.md'), 'product');
  assert.equal(decide(c, '.kiro/specs/login/design.md'), 'architecture');
  assert.equal(decide(c, 'README.md'), null);
});

test('preset kiro: requirements, bug fixes and designs published, tasks and steering not', () => {
  const c = parseConfig('preset: kiro');
  assert.equal(decide(c, '.kiro/specs/login/requirements.md'), 'product');
  assert.equal(decide(c, '.kiro/specs/login/bugfix.md'), 'product');
  assert.equal(decide(c, '.kiro/specs/login/design.md'), 'product');
  assert.equal(decide(c, '.kiro/specs/login/tasks.md'), 'skip');
  assert.equal(decide(c, '.kiro/steering/product.md'), 'skip');
});

test('preset spec-kit: spec.md, plan.md and product/*.md published; tasks, research, constitution not', () => {
  const c = parseConfig('preset: spec-kit');
  assert.equal(decide(c, 'specs/001-photo-albums/spec.md'), 'product');
  assert.equal(decide(c, 'product/vision.md'), 'product');
  assert.equal(decide(c, 'specs/001-photo-albums/plan.md'), 'product');
  assert.equal(decide(c, 'specs/001-photo-albums/research.md'), 'skip');
  assert.equal(decide(c, 'specs/001-photo-albums/tasks.md'), 'skip');
  assert.equal(decide(c, 'specs/001-photo-albums/contracts/api.md'), 'skip');
  assert.equal(decide(c, '.specify/memory/constitution.md'), 'skip');
});

test('preset openspec: current specs, open proposals and their designs; archive, tasks, delta specs not', () => {
  const c = parseConfig('preset: openspec');
  assert.equal(decide(c, 'openspec/specs/auth/spec.md'), 'product');
  assert.equal(decide(c, 'openspec/changes/add-2fa/proposal.md'), 'product');
  assert.equal(decide(c, 'openspec/changes/add-2fa/design.md'), 'product');
  assert.equal(decide(c, 'openspec/changes/add-2fa/tasks.md'), 'skip');
  assert.equal(decide(c, 'openspec/changes/archive/2025-01-01-add-2fa/design.md'), 'skip');
  assert.equal(decide(c, 'openspec/changes/add-2fa/specs/auth/spec.md'), 'skip');
  assert.equal(decide(c, 'openspec/changes/archive/2025-01-01-add-2fa/proposal.md'), 'skip');
});

test('preset bmad: PRD, brief, PRFAQ, launch, architecture published; the rest of _bmad-output not', () => {
  const c = parseConfig('preset: bmad');
  assert.equal(decide(c, '_bmad-output/planning-artifacts/prd.md'), 'product');
  assert.equal(decide(c, '_bmad-output/planning-artifacts/product-brief-shop-2026-01-01.md'), 'product');
  assert.equal(decide(c, '_bmad-output/PRFAQ.md'), 'product');
  assert.equal(decide(c, '_bmad-output/launch-plan.md'), 'product');
  assert.equal(decide(c, '_bmad-output/planning-artifacts/prd-checkout/prd-checkout.md'), 'product');
  assert.equal(decide(c, '_bmad-output/planning-artifacts/architecture.md'), 'product');
  assert.equal(decide(c, '_bmad-output/planning-artifacts/solution-design.md'), 'skip');
  assert.equal(decide(c, '_bmad-output/implementation-artifacts/story-1.1.md'), 'skip');
});

test('preset docs-repo: initiative pages with their documents under them, support guides apart', () => {
  const c = parseConfig('preset: docs-repo');
  assert.equal(decide(c, 'initiatives/one-step-checkout/README.md'), 'product');
  assert.equal(decide(c, 'initiatives/one-step-checkout/prd-0006-one-step-checkout.md'), 'product');
  assert.equal(decide(c, 'support/payments.md'), 'support');
  assert.equal(decide(c, 'support/README.md'), 'skip');
  assert.equal(decide(c, 'README.md'), null);
  assert.equal(decide(c, 'initiatives/notes.md'), null);
  assert.equal(matchRule(c.rules, 'initiatives/a/rfc-0001-x.md').parent, '{dirpath}/README.md');
  assert.equal(matchRule(c.rules, 'initiatives/a/README.md').parent, undefined);
  assert.throws(() => parseConfig('rules:\n  - files: a.md\n    publish: false\n    parent: b.md'), /parent must be/);
});

test('preset prd-tasks: PRD files published, task lists not, other files in tasks/ not named', () => {
  const c = parseConfig('preset: prd-tasks');
  assert.equal(decide(c, 'tasks/prd-one-step-checkout.md'), 'product');
  assert.equal(decide(c, 'tasks/tasks-prd-one-step-checkout.md'), 'skip');
  assert.equal(decide(c, 'tasks/notes.md'), null);
});

test('preset superpowers: design documents published, plans not named', () => {
  const c = parseConfig('preset: superpowers');
  assert.equal(decide(c, 'docs/superpowers/specs/2026-11-30-saved-cards-design.md'), 'product');
  assert.equal(decide(c, 'docs/superpowers/plans/2026-11-30-saved-cards.md'), null);
});

test('preset rfcs: numbered RFC files published; templates and read-me files not', () => {
  const c = parseConfig('preset: rfcs');
  assert.equal(decide(c, 'text/0007-one-step-checkout.md'), 'product');
  assert.equal(decide(c, 'docs/rfcs/0007-one-step-checkout.md'), 'product');
  assert.equal(decide(c, 'rfcs/2026/saved-cards.md'), 'product');
  assert.equal(decide(c, 'text/0000-template.md'), 'skip');
  assert.equal(decide(c, 'docs/rfcs/README.md'), 'skip');
  assert.equal(decide(c, 'text/notes.md'), null);
});

test('several presets can be combined', () => {
  const c = parseConfig('preset: [kiro, bmad]');
  assert.equal(decide(c, '.kiro/specs/a/requirements.md'), 'product');
  assert.equal(decide(c, '_bmad-output/prd.md'), 'product');
});

test('source is derived from the git remote without scheme, user or .git', () => {
  assert.equal(sourceFromRemote('git@github.com:acme/shop.git'), 'github.com/acme/shop');
  assert.equal(sourceFromRemote('https://x-access-token:abc@github.com/acme/shop.git'), 'github.com/acme/shop');
  assert.equal(sourceFromRemote('ssh://git@gitlab.example.com:2222/fin/billing.git'), 'gitlab.example.com/fin/billing');
  assert.equal(sourceFromRemote('https://dev.azure.com/org/proj/_git/repo'), 'dev.azure.com/org/proj/_git/repo');
  assert.equal(sourceFromRemote(''), null);
});
