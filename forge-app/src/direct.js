'use strict';
// The agent tool's path: a document handed over as Markdown, with no inbox page.
//   accept()           runs inside the tool call. It checks the caller and the input, keeps the
//                      document in storage and puts a job on the queue. It makes no Confluence call.
//   processDocument()  runs in the queue consumer: converts, cleans, draws, files, logs.
//   waitForResult()    lets the tool call answer with the outcome when the job is quick.
const crypto = require('node:crypto');
const store = require('./store');
const { publish, findAudiencePage, short } = require('./filer');
const { prepareMarkdown } = require('./lib/document');
const { splitFrontMatter } = require('./lib/markdown');
const { validate } = require('./lib/header');
const { enqueueDoc } = require('./jobs');

const MAX_MARKDOWN = 400000; // characters
const FIELDS = ['source', 'path', 'commit', 'audience', 'title', 'parent', 'jira', 'changed', 'change'];
const BASIS = 'allowed author (agent tool)';

const refusal = (reason, extra = {}) => ({ accepted: false, outcome: 'rejected', reason, ...extra });

// The caller must be on the admin's list of allowed authors. `callerId` comes from the platform,
// never from the tool's inputs.
function callerCheck(settings, callerId) {
  if (!settings.options.agentTool) return 'publishing through the agent tool is switched off by the Confluence admin';
  if (!callerId) return 'the call carries no Atlassian account, so the author cannot be checked';
  if (!(settings.allowedAuthors || []).includes(callerId)) {
    return 'your Atlassian account is not on the list of allowed authors; a Confluence admin adds it on the settings page of Repo to Readers';
  }
  return null;
}

const audienceList = (settings) => Object.keys(settings.audiences || {});

// input: the tool's inputs. Returns a refusal, or { accepted: true, docId, key }.
async function accept(input, callerId) {
  const settings = await store.getSettings();
  const denied = callerCheck(settings, callerId);
  if (denied) return refusal(denied);

  const raw = typeof input.markdown === 'string' ? input.markdown : '';
  if (!raw.trim()) return refusal('"markdown" is empty: pass the whole document as Markdown text');
  if (raw.length > MAX_MARKDOWN) return refusal('the document is longer than ' + MAX_MARKDOWN + ' characters');
  const fm = splitFrontMatter(raw);
  if (!fm.body.trim()) return refusal('the document has front matter only and no text');

  const fields = {};
  for (const f of FIELDS) {
    const v = input[f];
    if (v != null && String(v).trim() !== '') fields[f] = String(v).trim();
  }
  // The document's own front matter fills what the call did not give.
  for (const f of ['title', 'jira']) if (!fields[f] && fm.fields[f]) fields[f] = fm.fields[f];
  if (fields.path) fields.path = fields.path.replace(/^\.\//, '');
  if (fields.parent) fields.parent = fields.parent.replace(/^\.\//, '');

  const v = validate({ ...fields, bridge: '1' });
  if (!v.header) return refusal(v.errors.join('; '));
  const auds = settings.audiences || {};
  const target = Object.prototype.hasOwnProperty.call(auds, v.header.audience) ? auds[v.header.audience] : null;
  if (!target) {
    return refusal('audience "' + v.header.audience + '" is not mapped to a place', { audiences: audienceList(settings) });
  }

  const docId = crypto.randomBytes(12).toString('hex');
  await store.putPending(docId, { fields, caller: callerId, at: new Date().toISOString() }, fm.body);
  await enqueueDoc(docId, {}, 0);
  return { accepted: true, docId, key: v.header.key };
}

async function waitForResult(docId, budgetMs) {
  const until = Date.now() + budgetMs;
  for (;;) {
    const r = await store.getResult(docId);
    if (r) return r;
    if (Date.now() + 1500 > until) return null;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

async function finish(docId, pending, header, result) {
  const entry = {
    via: 'agent tool', source: pending.fields.source, path: pending.fields.path, commit: pending.fields.commit,
    author: pending.caller, outcome: result.outcome, reason: result.reason,
    key: header ? header.key : null, audience: header ? header.audience : (pending.fields.audience || null),
    audiencePageId: result.audiencePageId || null,
  };
  await store.addLog(entry);
  console.log('DECISION', JSON.stringify({ ...entry, author: entry.author ? 'set' : 'none' }));
  await store.setResult(docId, {
    outcome: result.outcome, reason: result.reason, pageId: result.audiencePageId || null, url: result.url || null,
    title: result.title || null, missingLinks: result.missingLinks || [], at: new Date().toISOString(),
  });
  await store.deletePending(docId, pending.chunks);
}

// job: { docId, attempt? }. Returns { status: 'done' | 'busy' | 'skipped', ... }.
async function processDocument(job, deadline) {
  const docId = String(job.docId);
  const pending = await store.getPending(docId);
  if (!pending) return { status: 'skipped', why: 'document ' + docId + ' is no longer held' };
  let header = null;
  let lockId = null;
  try {
    const settings = await store.getSettings();
    const denied = callerCheck(settings, pending.caller);
    if (denied) { await finish(docId, pending, null, { outcome: 'rejected', reason: denied }); return { status: 'done', outcome: 'rejected' }; }

    const prep = prepareMarkdown(pending.fields, pending.markdown);
    header = prep.parsed.header;
    if (!header) {
      await finish(docId, pending, null, { outcome: 'rejected', reason: prep.parsed.errors.join('; ') });
      return { status: 'done', outcome: 'rejected' };
    }
    let target = (settings.audiences || {})[header.audience];
    if (!target || !target.spaceId || String(target.spaceId) === String(settings.inboxSpaceId || '')) {
      await finish(docId, pending, header, { outcome: 'rejected', reason: 'audience "' + header.audience + '" is not mapped to a place' });
      return { status: 'done', outcome: 'rejected' };
    }

    lockId = 'doc-' + store.sha(header.key).slice(0, 32);
    if (!(await store.lock(lockId))) { lockId = null; return { status: 'busy' }; }

    if (header.parentKey) {
      const parent = await findAudiencePage(header.parentKey, null, null);
      if (!parent.idx || String(parent.meta.spaceId) !== String(target.spaceId)) {
        await finish(docId, pending, header, {
          outcome: 'rejected',
          reason: 'its parent document "' + header.parent + '" has no page for the audience "' + header.audience + '" yet: publish the parent first, then this document',
        });
        return { status: 'done', outcome: 'rejected' };
      }
      target = { ...target, parentPageId: String(parent.idx.pageId) };
    }

    const result = await publish({ page: { id: null }, prep, target, settings, deadline, basis: BASIS });
    await finish(docId, pending, header, result);
    return { status: 'done', outcome: result.outcome, reason: result.reason };
  } catch (e) {
    console.error('FAILED', JSON.stringify({ docId, reason: short(e) }));
    await finish(docId, pending, header, { outcome: 'failed', reason: short(e) }).catch(() => {});
    return { status: 'done', outcome: 'failed', reason: short(e) };
  } finally {
    if (lockId) await store.unlock(lockId).catch(() => {});
  }
}

// ---- What the other two tools answer -------------------------------------------------

// Where documents go on this site, in a form an assistant can plan with.
async function scheme(callerId) {
  const settings = await store.getSettings();
  const denied = callerCheck(settings, callerId);
  if (denied) return { youMayPublish: false, why: denied }; // nothing about the site for a caller who is not allowed
  const audiences = Object.entries(settings.audiences || {}).map(([label, t]) => ({
    audience: label,
    space: t.spaceName ? t.spaceName + (t.spaceKey ? ' (' + t.spaceKey + ')' : '') : (t.spaceKey || 'space ' + t.spaceId),
    underPage: t.parentPageId ? (t.parentTitle || 'page ' + t.parentPageId) : null,
  }));
  return {
    site: await store.getSite(),
    youMayPublish: true,
    audiences,
    publishing: {
      tool: 'publish-document',
      identity: 'A document is identified by source (repository, host and path without a scheme) plus path (file path in the repository). Publishing the same source and path again updates its page.',
      parent: 'Give "parent" (the path of another document of the same repository) to file the page under that document\'s page. Publish the parent first.',
      jira: 'A front matter line "jira: ABC-12", or the "jira" input, shows the work items of that Jira epic or initiative on the page.',
      links: 'A relative link to another published Markdown file of the repository becomes a link to its page. Publish a document again after its link targets are published.',
      limit: MAX_MARKDOWN + ' characters of Markdown per document',
    },
  };
}

function logLine(e) {
  return { path: e.path || (e.key ? String(e.key).split('#').slice(1).join('#') : null), outcome: e.outcome, reason: String(e.reason || '').slice(0, 300), time: e.time };
}

// What is published from one repository, and what happened to the last attempts.
async function status(input, callerId) {
  const settings = await store.getSettings();
  const denied = callerCheck(settings, callerId);
  if (denied) return { ok: false, reason: denied };
  const source = String(input.source || '').trim();
  if (!source) return { ok: false, reason: '"source" is required' };
  const path = input.path ? String(input.path).trim().replace(/^\.\//, '') : '';
  const base = await store.getSite();
  const url = (id) => (base && id ? base + '/pages/viewpage.action?pageId=' + id : null);
  const describe = (i) => ({ path: i.path || String(i.key).slice(source.length + 1), title: i.title, url: url(i.pageId), commit: i.commit || null, filedAt: i.filedAt || null, audience: i.audience || null });
  const log = (await store.readLog(200)).filter((e) => e.key && String(e.key).startsWith(source + '#'));
  if (path) {
    const key = source + '#' + path;
    const idx = await store.getIndex(key);
    const last = log.find((e) => e.key === key);
    return { ok: true, source, path, published: Boolean(idx && idx.pageId), page: idx && idx.pageId ? describe(idx) : null, lastDecision: last ? logLine(last) : null };
  }
  const pages = (await store.listIndex(source)).map(describe).sort((a, b) => String(a.path).localeCompare(String(b.path)));
  const seen = new Set();
  const notPublished = [];
  for (const e of log) { // newest first: the last decision per document
    if (seen.has(e.key)) continue;
    seen.add(e.key);
    if (e.outcome === 'rejected' || e.outcome === 'failed') notPublished.push(logLine(e));
  }
  return { ok: true, source, published: pages.slice(0, 100), publishedCount: pages.length, lastRejectedOrFailed: notPublished.slice(0, 30) };
}

module.exports = { accept, processDocument, waitForResult, scheme, status, callerCheck, MAX_MARKDOWN };
