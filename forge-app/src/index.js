'use strict';
// Forge entry points. See manifest.yml for which module uses which export.
const Resolver = require('@forge/resolver').default || require('@forge/resolver');
const api = require('@forge/api');
const { route } = api;
const store = require('./store');
const cf = require('./confluence');
const { enqueue, enqueueDoc } = require('./jobs');
const { processInboxPage, siteAddress, META_KEY } = require('./filer');
const direct = require('./direct');
const { createExample } = require('./example');

const CONSUMER_BUDGET_MS = 840 * 1000; // consumer timeout is 900 s; keep a margin for writing and logging
const TOOL_WAIT_MS = 18 * 1000; // how long a tool call waits for the queue before it answers "being filed"

// Product event trigger (avi:confluence:created:page / updated:page). Must return quickly:
// it only filters and hands the page to the queue.
async function onPageEvent(event) {
  const id = event && event.content && event.content.id;
  if (!id) return;
  const spaceId = event.content.space && (event.content.space.id || event.content.space.spaceId);
  const settings = await store.getSettings();
  if (!settings.inboxSpaceId) return;
  if (spaceId && String(spaceId) !== String(settings.inboxSpaceId)) return; // not the inbox: nothing to do
  if (await store.isOwnPage(String(id))) return; // our own audience page
  console.log('EVENT', event.eventType, 'page', id, 'author', event.atlassianId ? 'set' : 'none', 'selfGenerated', Boolean(event.selfGenerated));
  await enqueue(String(id), { eventType: event.eventType }, 3);
}

// Queue consumer: does the real work, up to 900 s.
async function onJob(event) {
  const job = (event && (event.body || (event.payload && event.payload.body))) || {};
  const started = Date.now();
  if (job.docId) { // a document handed over through the agent tool
    const r = await direct.processDocument(job, started + CONSUMER_BUDGET_MS);
    if (r.status === 'busy') {
      const attempt = (job.attempt || 0) + 1;
      if (attempt <= 10) await enqueueDoc(job.docId, { attempt }, 10);
      console.log('BUSY doc', job.docId, 'requeued attempt', attempt);
      return;
    }
    console.log('JOB doc', job.docId, r.status, r.outcome || r.why || '', Date.now() - started, 'ms');
    return;
  }
  if (!job.pageId) return;
  const r = await processInboxPage(job, started + CONSUMER_BUDGET_MS);
  if (r.status === 'busy') {
    const attempt = (job.attempt || 0) + 1;
    if (attempt <= 10) await enqueue(job.pageId, { ...job, attempt }, 30);
    console.log('BUSY', job.pageId, 'requeued attempt', attempt);
    return;
  }
  console.log('JOB', job.pageId, r.status, r.outcome || r.why || '', Date.now() - started, 'ms');
}

// ---- Admin page resolver ------------------------------------------------------------
// Every call checks, as the calling user, that the user is a Confluence administrator.
async function requireAdmin() {
  const res = await api.asUser().requestConfluence(route`/wiki/rest/api/user/current?expand=operations`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error('cannot check your permissions (HTTP ' + res.status + ')');
  const me = await res.json();
  const ops = me.operations || [];
  const admin = ops.some((o) => o.operation === 'administer' && (o.targetType === 'application' || o.targetType === 'confluence'));
  if (!admin) throw new Error('only Confluence administrators can use this page');
  return me.accountId;
}

const admin = new Resolver();
// Adds the names an assistant needs to read the scheme (space key and name, title of the parent
// page) and refuses a parent page that is not in the audience's space.
async function describePlaces(input, spaces) {
  const s = JSON.parse(JSON.stringify(input || {}));
  const byId = new Map(spaces.map((x) => [String(x.id), x]));
  const errors = [];
  const inbox = byId.get(String(s.inboxSpaceId || ''));
  if (inbox) s.inboxSpaceKey = inbox.key;
  for (const [label, t] of Object.entries(s.audiences && typeof s.audiences === 'object' ? s.audiences : {})) {
    if (!t) continue;
    const space = byId.get(String(t.spaceId || ''));
    if (space) { t.spaceKey = space.key; t.spaceName = space.name; }
    t.parentTitle = null;
    if (t.parentPageId && /^[0-9]{1,20}$/.test(String(t.parentPageId))) {
      const meta = await cf.getPageMeta(String(t.parentPageId)).catch(() => null);
      if (!meta || meta.status !== 'current') errors.push('audience "' + label + '": parent page ' + t.parentPageId + ' was not found');
      else if (String(meta.spaceId) !== String(t.spaceId)) errors.push('audience "' + label + '": parent page ' + t.parentPageId + ' is in another space');
      else t.parentTitle = meta.title;
    }
  }
  return { settings: s, errors };
}

// Address of the app's tools for an MCP client: it ends with the app id.
function toolEndpoint(req) {
  let id = null;
  try {
    const ari = api.getAppContext().appAri;
    id = (ari && ari.appId) || (/([0-9a-f]{8}-[0-9a-f-]{27})/.exec(String(ari)) || [])[1];
  } catch (e) { /* older runtime: fall back to the module's localId */ }
  if (!id) id = (/extension\/([0-9a-f]{8}-[0-9a-f-]{27})\//.exec(String((req.context && req.context.localId) || '')) || [])[1];
  return id && /^[0-9a-f-]{36}$/.test(id) ? 'https://mcp.atlassian.com/forge/' + id : null;
}

// How long a tool call may still wait for the queue: the fixed budget, cut to what the platform leaves.
function toolWait() {
  try {
    const left = api.getAppContext().invocationRemainingTimeInMillis();
    if (Number.isFinite(left)) return Math.max(0, Math.min(TOOL_WAIT_MS, left - 5000));
  } catch (e) { /* not available: use the fixed budget */ }
  return TOOL_WAIT_MS;
}

admin.define('getState', async (req) => {
  await requireAdmin();
  const [settings, spaces, log] = await Promise.all([store.getSettings(), cf.listSpaces(), store.readLog(200)]);
  await siteAddress().catch(() => null);
  return { settings, spaces, log, toolEndpoint: toolEndpoint(req) };
});
admin.define('saveSettings', async (req) => {
  await requireAdmin();
  const described = await describePlaces(req.payload && req.payload.settings, await cf.listSpaces());
  if (described.errors.length) return { ok: false, errors: described.errors };
  const r = await store.saveSettings(described.settings);
  if (r.ok) console.log('SETTINGS saved by an admin, rev', r.settings.rev);
  return r;
});
admin.define('createExample', async () => {
  await requireAdmin();
  console.log('EXAMPLE requested by an admin');
  try {
    return { ok: true, ...(await createExample()) };
  } catch (e) {
    return { ok: false, error: String(e.message || e).slice(0, 500) };
  }
});
admin.define('reprocess', async (req) => {
  await requireAdmin();
  const id = String((req.payload && req.payload.pageId) || '');
  if (!/^[0-9]{1,20}$/.test(id)) return { ok: false, error: 'not a page id' };
  await enqueue(id, { force: true }, 0);
  return { ok: true };
});

// ---- Byline item on audience pages ---------------------------------------------------
const byline = new Resolver();
byline.define('provenance', async (req) => {
  const ext = (req.context && req.context.extension) || {};
  const id = ext.content && ext.content.id;
  if (!id || !/^[0-9]{1,20}$/.test(String(id))) return null;
  if (!(await store.isOwnPage(String(id)))) return null;
  const prop = await cf.getProperty(String(id), META_KEY).catch(() => null);
  const v = prop && prop.value;
  if (!v) return null;
  return { source: v.source, path: v.path, commit: v.commit, filedAt: v.filedAt };
});

// ---- The app's own tools, offered through the Atlassian MCP server (rovo:mcp) ------------
// A tool call touches only app storage and the queue; the queue consumer does the Confluence work.
// The caller's account comes from the platform (the function context), never from the tool inputs.
function callerOf(payload, context) {
  // Measured on 14 Dec 2026: the platform puts the account in context.principal. The tool inputs
  // (payload) are never trusted for identity, since a caller could put any account id there.
  const id = context && context.principal && context.principal.accountId;
  return typeof id === 'string' && /^[A-Za-z0-9:_-]{6,128}$/.test(id) ? id : null;
}

async function toolPublish(payload, context) {
  const caller = callerOf(payload, context);
  console.log('TOOL publish-document', 'caller', caller ? 'known' : 'unknown', 'inputs', Object.keys(payload || {}).join(','));
  try {
    const a = await direct.accept(payload || {}, caller);
    if (!a.accepted) return a;
    const r = await direct.waitForResult(a.docId, toolWait());
    if (r) return { accepted: true, ...r };
    return {
      accepted: true, outcome: 'pending',
      reason: 'The document was accepted and is still being filed (drawing diagrams can take a minute). Call get-publication-status with the same source and path to get the page.',
    };
  } catch (e) {
    console.error('TOOL publish-document failed', String(e && e.message ? e.message : e).slice(0, 300));
    return { accepted: false, outcome: 'failed', reason: 'the app could not take the document: ' + String(e && e.message ? e.message : e).slice(0, 200) };
  }
}

async function toolScheme(payload, context) {
  console.log('TOOL get-publishing-scheme');
  return direct.scheme(callerOf(payload, context));
}

async function toolStatus(payload, context) {
  console.log('TOOL get-publication-status');
  return direct.status(payload || {}, callerOf(payload, context));
}

module.exports = {
  onPageEvent,
  onJob,
  toolPublish,
  toolScheme,
  toolStatus,
  adminResolver: admin.getDefinitions(),
  bylineResolver: byline.getDefinitions(),
};
