'use strict';
// Decision for one inbox page version. No Forge imports: pure module.
//
// Input:
//   page:     { id, spaceId, versionNumber, authorId }   (from GET /wiki/api/v2/pages/{id})
//   settings: normalised settings (see settings.js)
//   parsed:   result of header.extract(storage)
//   trusted:  record written by "Create example" for this page id, or null:
//             { pageId, authorId, versionNumber }
// Output: { action: 'ignore' | 'reject' | 'publish' | 'delete', reason, target?, authorBasis? }

function authorCheck(page, settings, trusted) {
  const authorId = page.authorId;
  if (!authorId) return { ok: false, reason: 'the page version has no author' };
  if ((settings.allowedAuthors || []).includes(authorId)) return { ok: true, basis: 'allowed author' };
  // Pages written by "Create example" come from the app's own account. They pass only if this exact
  // page id was registered by the example AND the version being processed is the one the app wrote.
  // Any later edit (by anyone) changes the author or the version and falls back to the list above.
  if (trusted && String(trusted.pageId) === String(page.id) && trusted.authorId === authorId
      && Number(trusted.versionNumber) === Number(page.versionNumber)) {
    return { ok: true, basis: 'trusted page registered by the app (Create example)' };
  }
  return { ok: false, reason: 'author ' + authorId + ' is not on the list of allowed authors' };
}

function decide({ page, settings, parsed, trusted }) {
  if (!settings || !settings.inboxSpaceId) return { action: 'ignore', reason: 'no inbox space configured' };
  if (String(page.spaceId) !== String(settings.inboxSpaceId)) return { action: 'ignore', reason: 'not in the inbox space' };
  const author = authorCheck(page, settings, trusted);
  if (!author.ok) return { action: 'reject', reason: author.reason };
  if (!parsed.found) return { action: 'reject', reason: parsed.errors[0] };
  if (parsed.errors.length) return { action: 'reject', reason: parsed.errors.join('; ') };
  const h = parsed.header;
  const auds = settings.audiences || {};
  const target = Object.prototype.hasOwnProperty.call(auds, h.audience) ? auds[h.audience] : null;
  if (!target || !target.spaceId) return { action: 'reject', reason: 'audience "' + h.audience + '" is not mapped to a place' };
  if (String(target.spaceId) === String(settings.inboxSpaceId)) return { action: 'reject', reason: 'audience "' + h.audience + '" is mapped to the inbox space itself' };
  return { action: h.action === 'delete' ? 'delete' : 'publish', reason: author.basis, target, authorBasis: author.basis };
}

module.exports = { decide, authorCheck };
