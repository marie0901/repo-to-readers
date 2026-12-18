'use strict';
// Files one inbox page: read it, decide, clean, draw, write the audience page, log.
const cf = require('./confluence');
const store = require('./store');
const { prepare, assemble, finalHash } = require('./lib/document');
const { decide } = require('./lib/decide');
const { drawPng } = require('./render');
const { enqueue } = require('./jobs');

const META_KEY = 'bridge-meta';
const PARENT_WAITS = 6; // times a page waits 20 s for its parent to be filed before it is placed without one
const LABEL_FILED = 'bridge-filed';
const LABEL_REJECTED = 'bridge-rejected';
const IMAGE_TYPES = /^image\/(png|jpe?g|gif|webp)$/;
const MAX_IMAGE = 10 * 1024 * 1024;

// What Confluence shows in the page history for this version.
const versionNote = (h) => ('From Git ' + h.commit + (h.change ? ': ' + h.change : '')).slice(0, 250);
const short = (e) => String(e && e.message ? e.message : e).slice(0, 400);

async function labelInbox(pageId, outcome) {
  try {
    if (outcome === 'rejected') await cf.setLabels(pageId, [LABEL_REJECTED], [LABEL_FILED]);
    else await cf.setLabels(pageId, [LABEL_FILED], [LABEL_REJECTED]);
  } catch (e) {
    console.warn('label inbox page failed', pageId, short(e));
  }
}

// Finds the audience page for `key`: from the index, or (lost index) by title in the target
// space, adopted only if its bridge-meta property carries the same key.
async function findAudiencePage(key, title, target) {
  const idx = await store.getIndex(key);
  if (idx && idx.pageId) {
    const meta = await cf.getPageMeta(idx.pageId);
    if (meta && meta.status === 'current') return { idx, meta, via: 'index' };
    await store.deleteIndex(key, idx.pageId); // page was deleted or trashed by someone: start again
  }
  if (!title || !target) return { idx: null, meta: null, via: 'none' };
  const byTitle = await cf.findPageByTitle(target.spaceId, title);
  if (!byTitle) return { idx: null, meta: null, via: 'none' };
  const prop = await cf.getProperty(byTitle.id, META_KEY).catch(() => null);
  if (prop && prop.value && prop.value.key === key) {
    const meta = await cf.getPageMeta(byTitle.id);
    const rebuilt = { pageId: String(byTitle.id), spaceId: String(meta.spaceId), hash: prop.value.hash, files: prop.value.files || {}, title: meta.title };
    await store.setIndex(key, rebuilt);
    return { idx: rebuilt, meta, via: 'recovered by title' };
  }
  return { idx: null, meta: null, via: 'title taken', takenBy: String(byTitle.id) };
}

async function drawAll(diagrams, cachedFiles, existingNames, options, deadline) {
  const drawn = new Map();
  const uploads = [];
  let n = 0;
  for (const d of diagrams) {
    n += 1;
    if (!options.drawDiagrams) { drawn.set(d.id, { ok: false, error: 'drawing diagrams is switched off' }); continue; }
    if (n > options.maxDiagramsPerPage) { drawn.set(d.id, { ok: false, error: 'more than ' + options.maxDiagramsPerPage + ' diagrams on the page' }); continue; }
    if (cachedFiles[d.file] && existingNames.has(d.file)) { drawn.set(d.id, { ok: true, file: d.file, width: cachedFiles[d.file].width }); continue; }
    const already = uploads.find((u) => u.file === d.file);
    if (already) { drawn.set(d.id, { ok: true, file: d.file, width: already.width }); continue; }
    if (Date.now() > deadline) { drawn.set(d.id, { ok: false, error: 'time limit for this page reached' }); continue; }
    const t0 = Date.now();
    try {
      const { png, width } = await drawPng(d.source, Math.max(5000, Math.min(20000, deadline - Date.now())));
      uploads.push({ file: d.file, png, width });
      drawn.set(d.id, { ok: true, file: d.file, width });
      console.log('DRAWN', d.file, png.length, 'bytes', Date.now() - t0, 'ms');
    } catch (e) {
      drawn.set(d.id, { ok: false, error: short(e).split('\n')[0] });
      console.log('DRAW FAILED', d.file, short(e));
    }
  }
  return { drawn, uploads };
}

async function copyImages(inboxPageId, names, audienceAttachments, cachedCopies) {
  if (!names.length) return {};
  const inboxAtt = await cf.listAttachments(inboxPageId);
  const copies = {};
  for (const name of names) {
    const a = inboxAtt.find((x) => x.title === name);
    if (!a || !IMAGE_TYPES.test(a.mediaType || '') || Number(a.fileSize) > MAX_IMAGE) continue;
    const stamp = a.id + ':' + (a.version && a.version.number);
    copies[name] = { stamp };
    if (cachedCopies[name] && cachedCopies[name].stamp === stamp && audienceAttachments.has(name)) continue;
    copies[name].data = await cf.downloadAttachment(inboxPageId, a.id);
    copies[name].mediaType = a.mediaType;
  }
  return copies;
}

async function siteAddress() {
  let base = await store.getSite();
  if (!base) {
    base = await cf.siteBase().catch(() => null);
    if (base) await store.setSite(base);
  }
  return base;
}
const pageUrl = (base, pageId) => (base && pageId ? base + '/pages/viewpage.action?pageId=' + pageId : null);

// What the document's links to other documents of its repository point to right now.
// Returns { urls: Map link id -> page URL, missing: [{ key, path }] } (missing: target not published).
const MAX_LINK_TARGETS = 200;
async function resolveLinks(prep, base) {
  const urls = new Map();
  const missing = [];
  const seen = new Map();
  for (const l of prep.cleaned.links) {
    if (!l.key) continue;
    if (!seen.has(l.key)) {
      if (seen.size >= MAX_LINK_TARGETS) continue;
      const idx = await store.getIndex(l.key);
      seen.set(l.key, pageUrl(base, idx && idx.pageId));
      if (!seen.get(l.key)) missing.push({ key: l.key, path: l.path });
    }
    if (seen.get(l.key)) urls.set(l.id, seen.get(l.key));
  }
  return { urls, missing };
}

// page.id: the inbox page the document came from, or null when it was handed over through the agent tool.
async function publish({ page, prep, target, settings, deadline, basis }) {
  const h = prep.parsed.header;
  const found = await findAudiencePage(h.key, h.title, target);
  if (found.via === 'title taken') {
    return { outcome: 'rejected', reason: 'the target space already has a page titled "' + h.title + '" (' + found.takenBy + ') that this app did not make' };
  }
  let { idx, meta } = found;
  // The admin moved this audience to another space or parent: the old page goes to the trash.
  if (idx && (String(meta.spaceId) !== String(target.spaceId) || (target.parentPageId && String(meta.parentId) !== String(target.parentPageId)))) {
    await cf.trashPage(idx.pageId);
    await store.deleteIndex(h.key, idx.pageId);
    idx = null; meta = null;
  }
  const base = await siteAddress();
  const links = await resolveLinks(prep, base);
  const hash = finalHash(prep, links.urls);
  const missingLinks = links.missing.map((m) => m.path);
  if (page.id) for (const m of links.missing) await store.addWant(m.key, page.id);
  if (idx && idx.hash === hash) {
    return {
      outcome: 'unchanged', reason: 'content and header are the same as on audience page ' + idx.pageId,
      audiencePageId: idx.pageId, url: pageUrl(base, idx.pageId), title: h.title, missingLinks,
    };
  }

  const existing = idx ? await cf.listAttachments(idx.pageId) : [];
  const existingNames = new Set(existing.map((a) => a.title));
  const cachedFiles = (idx && idx.files) || {};
  const { drawn, uploads } = await drawAll(prep.cleaned.diagrams, cachedFiles, existingNames, settings.options, deadline);
  const copies = settings.options.copyImages && page.id ? await copyImages(page.id, prep.cleaned.attachments, existingNames, (idx && idx.copies) || {}) : {};
  const storage = assemble(prep, drawn, Date.now(), links.urls);

  let audienceId;
  let created = false;
  if (idx) {
    audienceId = idx.pageId;
    for (const u of uploads) await cf.uploadAttachment(audienceId, u.file, u.png, 'image/png');
    for (const [name, c] of Object.entries(copies)) if (c.data) await cf.uploadAttachment(audienceId, name, c.data, c.mediaType);
    const fresh = await cf.getPageMeta(audienceId); // uploads may have moved the version on
    await cf.updatePage({ id: audienceId, title: h.title, storage, versionNumber: fresh.version.number + 1, message: versionNote(h) });
  } else {
    const p = await cf.createPage({ spaceId: target.spaceId, parentId: target.parentPageId, title: h.title, storage });
    audienceId = String(p.id);
    created = true;
    await cf.setProperty(audienceId, META_KEY, { key: h.key, hash: null, files: {} }); // claim it at once (lost-index recovery)
    for (const u of uploads) await cf.uploadAttachment(audienceId, u.file, u.png, 'image/png');
    for (const [name, c] of Object.entries(copies)) if (c.data) await cf.uploadAttachment(audienceId, name, c.data, c.mediaType);
  }

  // Files now referenced; everything the bridge put there before and no longer uses is removed.
  const files = {};
  for (const r of drawn.values()) if (r.ok) files[r.file] = { width: r.width };
  const keep = new Set([...Object.keys(files), ...Object.keys(copies)]);
  const managedBefore = new Set([...Object.keys(cachedFiles), ...Object.keys((idx && idx.copies) || {})]);
  let removedFiles = 0;
  for (const a of existing) {
    if (keep.has(a.title)) continue;
    if (/^mermaid-[0-9a-f]{16}\.png$/.test(a.title) || managedBefore.has(a.title)) {
      await cf.deleteAttachment(a.id).catch((e) => console.warn('delete attachment failed', a.title, short(e)));
      removedFiles += 1;
    }
  }

  await cf.setLabels(audienceId, ['bridge', 'audience-' + h.audience]);
  const copiesMeta = Object.fromEntries(Object.entries(copies).map(([k, v]) => [k, { stamp: v.stamp }]));
  const filedAt = new Date().toISOString();
  await cf.setProperty(audienceId, META_KEY, {
    key: h.key, hash, files, source: h.source, path: h.path, commit: h.commit, inboxPageId: page.id, filedAt,
  });
  await store.setIndex(h.key, {
    pageId: audienceId, spaceId: target.spaceId, hash, files, copies: copiesMeta, title: h.title, inboxPageId: page.id,
    source: h.source, path: h.path, commit: h.commit, audience: h.audience, jira: h.jira || null, filedAt,
  });
  // Inbox pages that link to this document were filed with plain text in place of the link: file them again.
  if (created) {
    for (const id of await store.takeWants(h.key)) await enqueue(id, { force: true }, 5).catch((e) => console.warn('requeue for link failed', id, short(e)));
  }

  const failed = [...drawn.values()].filter((r) => !r.ok).length;
  const parts = [(created ? 'created' : 'updated') + ' audience page ' + audienceId + (found.via === 'recovered by title' ? ' (index entry was lost; page found by title and its bridge-meta key)' : ''), basis];
  if (drawn.size) parts.push(drawn.size - failed + '/' + drawn.size + ' diagrams drawn');
  if (uploads.length) parts.push(uploads.length + ' new picture(s)');
  if (removedFiles) parts.push(removedFiles + ' old attachment(s) removed');
  const removed = Object.entries(prep.cleaned.removed);
  if (removed.length) parts.push('cleaned: ' + removed.map(([k, n]) => (n > 1 ? n + 'x ' : '') + k).join(', '));
  if (links.urls.size) parts.push(links.urls.size + ' link(s) to other documents');
  if (missingLinks.length) parts.push('linked document(s) not published yet, shown as plain text: ' + missingLinks.slice(0, 10).join(', '));
  if (h.jira) parts.push('Jira work of ' + h.jira + ' shown');
  return {
    outcome: 'filed', reason: parts.join('; '), audiencePageId: audienceId, url: pageUrl(base, audienceId), title: h.title,
    created, missingLinks, diagramsDrawn: drawn.size - failed, diagramsFailed: failed,
  };
}

async function remove({ prep, target }) {
  const h = prep.parsed.header;
  const found = await findAudiencePage(h.key, h.title, target);
  if (!found.idx) return { outcome: 'unchanged', reason: 'action delete: no audience page exists for key ' + h.key };
  await cf.trashPage(found.idx.pageId);
  await store.deleteIndex(h.key, found.idx.pageId);
  return { outcome: 'deleted', reason: 'audience page ' + found.idx.pageId + ' moved to the trash', audiencePageId: found.idx.pageId };
}

// job: { pageId, force?, example? }. Returns { status: 'done' | 'busy' | 'skipped', ... }.
async function processInboxPage(job, deadline) {
  const pageId = String(job.pageId);
  if (await store.isOwnPage(pageId)) return { status: 'skipped', why: 'audience page made by the bridge' };
  const settings = await store.getSettings();
  if (!settings.inboxSpaceId) return { status: 'skipped', why: 'no inbox configured' };
  if (!(await store.lock(pageId))) return { status: 'busy' };
  try {
    const page = await cf.getPage(pageId);
    if (!page) return { status: 'skipped', why: 'page not found' };
    if (String(page.spaceId) !== String(settings.inboxSpaceId)) return { status: 'skipped', why: 'not in the inbox space' };
    if (page.status && page.status !== 'current') return { status: 'skipped', why: 'page status ' + page.status };
    const versionNumber = page.version.number;
    const seen = await store.getSeen(pageId);
    const sameVersion = seen && seen.versionNumber === versionNumber && seen.settingsRev === settings.rev;
    // The example's own follow-up job re-runs a version only if it was rejected for its author
    // (the page event can arrive before the example has registered the page as trusted).
    const retryForExample = job.example && seen && seen.outcome === 'rejected' && /^author /.test(seen.reason || '');
    if (sameVersion && !job.force && !retryForExample) {
      return { status: 'skipped', why: 'version ' + versionNumber + ' already processed (' + seen.outcome + ')' };
    }
    const authorId = page.version.authorId;
    const prep = prepare(page.body.storage.value);
    const trusted = await store.getTrusted(pageId);
    const d = decide({ page: { id: pageId, spaceId: page.spaceId, versionNumber, authorId }, settings, parsed: prep.parsed, trusted });
    let result;
    if (d.action === 'ignore') return { status: 'skipped', why: d.reason };
    if (d.action === 'reject') result = { outcome: 'rejected', reason: d.reason };
    else if (d.action === 'delete') result = await remove({ prep, target: d.target });
    else {
      // A page that names a parent is filed under the audience page of that document.
      let target = d.target;
      let parentNote = '';
      const ph = prep.parsed.header;
      if (ph.parentKey) {
        const parent = await findAudiencePage(ph.parentKey, null, null);
        if (parent.idx && String(parent.meta.spaceId) === String(target.spaceId)) target = { ...target, parentPageId: String(parent.idx.pageId) };
        else if ((job.parentWait || 0) < PARENT_WAITS) {
          await enqueue(pageId, { ...job, parentWait: (job.parentWait || 0) + 1 }, 20);
          return { status: 'skipped', why: 'waiting for its parent ' + ph.parent + ' to be filed' };
        } else parentNote = '; its parent "' + ph.parent + '" has no audience page in this space, so it was placed without one';
      }
      result = await publish({ page: { id: pageId }, prep, target, settings, deadline, basis: d.authorBasis });
      if (parentNote) result.reason += parentNote;
    }

    const h = prep.parsed.header;
    const entry = {
      inboxPageId: pageId, inboxTitle: page.title, version: versionNumber, author: authorId, outcome: result.outcome, reason: result.reason,
      key: h ? h.key : null, audience: h ? h.audience : null, audiencePageId: result.audiencePageId || null,
    };
    await store.addLog(entry);
    console.log('DECISION', JSON.stringify({ ...entry, inboxTitle: undefined, author: entry.author ? 'set' : 'none' }));
    await labelInbox(pageId, result.outcome);
    await store.setSeen(pageId, { versionNumber, settingsRev: settings.rev, outcome: result.outcome, reason: result.reason.slice(0, 200), at: Date.now() });
    return { status: 'done', ...result };
  } catch (e) {
    const entry = { inboxPageId: pageId, outcome: 'failed', reason: short(e) };
    console.error('FAILED', JSON.stringify(entry));
    await store.addLog(entry).catch(() => {});
    return { status: 'done', outcome: 'failed', reason: short(e) };
  } finally {
    await store.unlock(pageId).catch(() => {});
  }
}

module.exports = { processInboxPage, findAudiencePage, publish, siteAddress, pageUrl, short, META_KEY, LABEL_FILED, LABEL_REJECTED };
