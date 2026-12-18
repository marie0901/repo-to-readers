'use strict';
// "Create example": sets up what is missing (an inbox and two audience targets) and writes sample
// inbox pages in the contract format. The sample pages are written by the app's own account,
// which is NOT on the allowed-author list; each sample page id and the exact version the app wrote
// are registered as trusted (store.setTrusted), and decide.js accepts only that combination.
const { enqueue } = require('./jobs');
const cf = require('./confluence');
const store = require('./store');

const SPACES = {
  inbox: { key: 'BRIDGEINBOX', name: 'Agent inbox (example)', description: 'Pages sent from Git repositories. Repo to Readers files them.' },
  product: { key: 'BRIDGEPRODUCT', name: 'Product docs (example)', description: 'Filed by Repo to Readers for the audience "product".' },
  support: { key: 'BRIDGESUPPORT', name: 'Support docs (example)', description: 'Filed by Repo to Readers for the audience "support".' },
};

const SOURCE = 'github.com/example/shop';
const cdata = (s) => '<![CDATA[' + s.replace(/\]\]>/g, ']]]]><![CDATA[>') + ']]>';
const code = (lang, body) => '<ac:structured-macro ac:name="code" ac:schema-version="1"><ac:parameter ac:name="language">' + lang
  + '</ac:parameter><ac:plain-text-body>' + cdata(body) + '</ac:plain-text-body></ac:structured-macro>';
const header = (fields) => code('none', Object.entries({ bridge: '1', ...fields }).map(([k, v]) => k + ': ' + v).join('\n'));

function samples() {
  return [
    {
      path: 'docs/checkout/flow.md',
      body: header({ source: SOURCE, path: 'docs/checkout/flow.md', commit: '3f2a9c1e', audience: 'product', action: 'publish' })
        + '<h1>Checkout: how an order is placed</h1>'
        + '<p>This page was written by a coding agent from <code>docs/checkout/flow.md</code>. The diagram below was drawn by the app.</p>'
        + code('mermaid', 'flowchart LR\n  Cart[Cart] --> Pay{Payment ok?}\n  Pay -- yes --> Order[Order placed]\n  Pay -- no --> Retry[Ask again]\n  Retry --> Pay')
        + '<table><tbody><tr><th>Step</th><th>Owner</th></tr><tr><td>Cart</td><td>Web team</td></tr><tr><td>Payment</td><td>Payments team</td></tr></tbody></table>'
        + '<p>More: <a href="https://example.com/checkout">checkout overview</a>.</p>',
    },
    {
      path: 'runbooks/restart-worker.md',
      body: header({ source: SOURCE, path: 'runbooks/restart-worker.md', commit: '3f2a9c1e', audience: 'support', title: 'Runbook: restart the order worker' })
        + '<h1>Restart the order worker</h1>'
        + code('none', 'sequenceDiagram\n  participant S as Support\n  participant W as Worker\n  participant Q as Queue\n  S->>W: stop\n  W-->>Q: hand back jobs\n  S->>W: start\n  W->>Q: take jobs')
        + '<ac:structured-macro ac:name="info"><ac:rich-text-body><p>Safe at any time; jobs are not lost.</p></ac:rich-text-body></ac:structured-macro>'
        + '<p>This sample also carries content the app must remove: an HTML macro, an iframe macro, a picture from an outside site and a link to another Confluence page.</p>'
        + '<ac:structured-macro ac:name="html"><ac:plain-text-body>' + cdata('<script>alert("x")</script>') + '</ac:plain-text-body></ac:structured-macro>'
        + '<ac:structured-macro ac:name="iframe"><ac:parameter ac:name="src"><ri:url ri:value="https://example.com/" /></ac:parameter></ac:structured-macro>'
        + '<p><ac:image><ri:url ri:value="https://example.com/pixel.png" /></ac:image></p>'
        + '<p>See <ac:link><ri:page ri:content-title="Some other page" /><ac:plain-text-link-body>' + cdata('the other page') + '</ac:plain-text-link-body></ac:link>.</p>',
    },
    {
      path: 'finance/budget.md',
      body: header({ source: SOURCE, path: 'finance/budget.md', commit: '3f2a9c1e', audience: 'finance' })
        + '<h1>Budget</h1><p>This sample names the audience "finance", which no one has mapped, so the app rejects it.</p>',
    },
  ];
}

async function ensureSpace(spec, notes) {
  const found = await cf.getSpaceByKey(spec.key);
  if (found) return found;
  try {
    const s = await cf.createSpace(spec.key, spec.name, spec.description);
    notes.push('created space ' + spec.key);
    return s;
  } catch (e) {
    notes.push('could not create space ' + spec.key + ': ' + String(e.message).slice(0, 200));
    return null;
  }
}

async function setup() {
  const notes = [];
  const settings = await store.getSettings();
  const next = JSON.parse(JSON.stringify(settings));
  let inbox = settings.inboxSpaceId ? { id: settings.inboxSpaceId, key: settings.inboxSpaceKey } : await ensureSpace(SPACES.inbox, notes);
  const product = await ensureSpace(SPACES.product, notes);
  const support = await ensureSpace(SPACES.support, notes);
  // Never take over a space the admin did not choose: without the example spaces, stop and say so.
  const missing = [];
  if (!inbox) missing.push(SPACES.inbox.key);
  if (!product) missing.push(SPACES.product.key);
  if (!support) missing.push(SPACES.support.key);
  if (missing.length) {
    throw new Error('the app could not create the example spaces ' + missing.join(', ') + ' (' + notes.join('; ') + '). Create them yourself, or choose an inbox space and audiences on the Settings tab.');
  }
  next.inboxSpaceId = String(inbox.id);
  next.inboxSpaceKey = inbox.key || next.inboxSpaceKey;
  const targets = { product, support };
  for (const label of ['product', 'support']) {
    if (next.audiences[label]) continue;
    const t = targets[label];
    next.audiences[label] = { spaceId: String(t.id), spaceKey: t.key, spaceName: t.name, parentPageId: null };
  }

  const saved = await store.saveSettings(next);
  if (!saved.ok) throw new Error('settings: ' + saved.errors.join('; '));
  return { settings: saved.settings, notes };
}

// Creates or updates the sample inbox pages and registers each written version as trusted.
async function writeSamples(settings) {
  const out = [];
  for (const s of samples()) {
    const title = SOURCE + ' :: ' + s.path;
    const existing = await cf.findPageByTitle(settings.inboxSpaceId, title);
    let page;
    if (existing) {
      const meta = await cf.getPageMeta(existing.id);
      page = await cf.updatePage({ id: String(existing.id), title, storage: s.body, versionNumber: meta.version.number + 1, message: 'Create example' });
    } else {
      page = await cf.createPage({ spaceId: settings.inboxSpaceId, title, storage: s.body });
    }
    const pageId = String(page.id);
    let version = page.version;
    if (!version || !version.authorId) version = (await cf.getPageMeta(pageId)).version;
    await store.setTrusted({ pageId, authorId: version.authorId, versionNumber: version.number, at: new Date().toISOString(), by: 'Create example' });
    // The page event normally arrives a second or two later; this job covers the case where the
    // event was handled before the trust record above existed (it re-runs only after a rejection).
    await enqueue(pageId, { example: true }, 10);
    out.push({ title, pageId, version: version.number, appAccountId: version.authorId });
  }
  return out;
}

async function createExample() {
  const { settings, notes } = await setup();
  const pages = await writeSamples(settings);
  return { notes, pages, inboxSpaceId: settings.inboxSpaceId, audiences: settings.audiences };
}

module.exports = { createExample, setup, writeSamples, samples, SOURCE };
