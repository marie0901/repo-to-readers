'use strict';
// Settings schema and validation. No Forge imports: pure module. Schema is documented in README.md.

const DEFAULT_OPTIONS = { drawDiagrams: true, maxDiagramsPerPage: 40, copyImages: true, agentTool: true };

const ID = /^[0-9]{1,20}$/;
const ACCOUNT = /^[A-Za-z0-9:_-]{6,128}$/;
const LABEL = /^[a-z0-9][a-z0-9_-]{0,49}$/;

function empty() {
  return { schema: 1, inboxSpaceId: null, inboxSpaceKey: null, allowedAuthors: [], audiences: {}, options: { ...DEFAULT_OPTIONS }, rev: 0 };
}

// Returns { settings, errors }. `settings` is only usable when errors is empty.
function normalize(input) {
  const errors = [];
  const s = empty();
  const x = input || {};
  if (x.inboxSpaceId != null && x.inboxSpaceId !== '') {
    if (!ID.test(String(x.inboxSpaceId))) errors.push('inbox space id must be a number');
    else s.inboxSpaceId = String(x.inboxSpaceId);
  }
  if (x.inboxSpaceKey) s.inboxSpaceKey = String(x.inboxSpaceKey).slice(0, 255);
  const authors = Array.isArray(x.allowedAuthors) ? x.allowedAuthors : [];
  for (const a of authors) {
    const id = String(a || '').trim();
    if (!id) continue;
    if (!ACCOUNT.test(id)) { errors.push('not an account id: ' + id.slice(0, 40)); continue; }
    if (!s.allowedAuthors.includes(id)) s.allowedAuthors.push(id);
  }
  const aud = x.audiences && typeof x.audiences === 'object' ? x.audiences : {};
  for (const [rawLabel, t] of Object.entries(aud)) {
    const label = String(rawLabel).trim().toLowerCase();
    if (!LABEL.test(label)) { errors.push('audience label may only contain a-z, 0-9, "-" and "_": ' + label.slice(0, 40)); continue; }
    if (!t || !ID.test(String(t.spaceId || ''))) { errors.push('audience "' + label + '" needs a space'); continue; }
    if (t.parentPageId != null && t.parentPageId !== '' && !ID.test(String(t.parentPageId))) { errors.push('audience "' + label + '": parent page id must be a number'); continue; }
    if (s.inboxSpaceId && String(t.spaceId) === s.inboxSpaceId) { errors.push('audience "' + label + '" cannot be the inbox space'); continue; }
    s.audiences[label] = {
      spaceId: String(t.spaceId),
      spaceKey: t.spaceKey ? String(t.spaceKey).slice(0, 255) : null,
      spaceName: t.spaceName ? String(t.spaceName).slice(0, 255) : null,
      parentPageId: t.parentPageId ? String(t.parentPageId) : null,
      parentTitle: t.parentPageId && t.parentTitle ? String(t.parentTitle).slice(0, 255) : null,
    };
  }
  const o = x.options || {};
  if (typeof o.drawDiagrams === 'boolean') s.options.drawDiagrams = o.drawDiagrams;
  if (typeof o.copyImages === 'boolean') s.options.copyImages = o.copyImages;
  if (typeof o.agentTool === 'boolean') s.options.agentTool = o.agentTool;
  if (o.maxDiagramsPerPage != null) {
    const n = Number(o.maxDiagramsPerPage);
    if (!Number.isInteger(n) || n < 0 || n > 200) errors.push('maxDiagramsPerPage must be 0..200');
    else s.options.maxDiagramsPerPage = n;
  }
  s.rev = Number.isInteger(x.rev) ? x.rev : 0;
  return { settings: s, errors };
}

module.exports = { normalize, empty, DEFAULT_OPTIONS };
