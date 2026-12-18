# Inbox for agents — Forge app

Coding agents and pipelines write pages into ONE Confluence space, the *inbox*, through an already-approved
Atlassian MCP server (see `../sender/`). This Forge app reacts to inbox pages, checks who wrote them, cleans
them, draws their Mermaid diagrams and files them into the place the Confluence admin assigned to each
audience. The page format and the guarantees are fixed in `../CONTRACT.md`.

## What happens to an inbox page

1. `avi:confluence:created:page` / `avi:confluence:updated:page` reach `index.onPageEvent`. It drops events
   for other spaces and for the app's own audience pages, and pushes a job to the async queue `inbox-jobs`
   (3 s delay).
2. The queue consumer `index.onJob` (timeout 900 s) calls `filer.processInboxPage`:
   - takes a per-page lock in storage (`lock:<id>`, `FAIL_IF_EXISTS`, 16 min TTL); a busy page is re-queued;
   - reads the page (storage format) and skips a version it already processed (same version number and same
     settings revision);
   - `lib/header.js` finds the header block: the first block of the page, a code block (any language
     parameter, or none) whose first non-empty line is `bridge: 1`;
   - `lib/decide.js` decides: not in the inbox space → ignore; **author check**: the page's last version
     author (`version.authorId`) must be on the allowed list (or see "Create example" below); header invalid or
     audience not mapped → reject; otherwise publish or delete;
   - `lib/clean.js` cleans the body (allow-list, see below) and marks Mermaid code blocks;
   - the content hash (`lib/document.js`: header fields + cleaned body + diagram sources + pipeline version)
     is compared with the one stored for the audience page; equal → `unchanged`, nothing is written;
   - diagrams are drawn to PNG (`render.js`), uploaded as `mermaid-<sha256 of source, 16 hex>.png`, shown
     in place with the source folded in an `expand` macro under them; a diagram that fails stays as a code
     block with a one-line note; attachments the app made before and no longer uses are deleted;
   - the audience page gets a provenance note (`info` macro: source, path, commit, date, "produced from Git and
     will be overwritten"), labels `bridge` and `audience-<label>`, and a content property `bridge-meta`
     (key, hash, files, source, path, commit);
   - `action: delete` moves the audience page to the trash; a later `action: publish` creates it again;
   - the inbox page gets the label `bridge-filed` or `bridge-rejected` (the other one is removed); its body is
     never edited, other labels (e.g. the sender's `inbox-src-<hash>`) are not touched;
   - the decision is written to the log.

### Finding the audience page

By `key` (default `<source>#<path>`) in the storage index `idx:<sha256(key)>`. If the index entry is lost, the
app looks in the target space for a page with the same title and adopts it **only** if its `bridge-meta`
content property carries the same key; a same-titled page the app did not make is never overwritten (the
inbox page is rejected with that reason). If an indexed audience page was deleted by someone, it is created
again. If the admin moves an audience to another space/parent, the old page goes to the trash and a new one is
created in the new place.

### Loops and concurrency

- Events for the app's own audience pages are dropped (`own:<pageId>` reverse index), and audience targets may
  not be the inbox space (settings validation and decision).
- The version guard (`seen:<pageId>`) drops events that do not create a new inbox version (for example the
  label the app adds); the content-hash guard stops identical content from rewriting the audience page.
  `selfGenerated` is logged but not relied on (it was `false` even for pages the app itself created).
- One run per inbox page at a time: storage lock; a second job for a locked page is re-queued after 30 s.

### Long pages

All work runs in the queue consumer (`timeoutSeconds: 900`), not in the 55 s trigger. Within a job, drawing
stops at 840 s or after `maxDiagramsPerPage` diagrams; the remaining diagrams stay as code blocks with a note
("time limit for this page reached" / "more than N diagrams"), the page is still filed. Measured: about 5–6 s
for the first diagram of a cold function, 1–2 s for each further one.

## Cleaning (security boundary) — `src/lib/clean.js`

The inbox is untrusted. The cleaner parses storage format with a forgiving parser (`src/lib/xml.js`: unclosed
tags closed at the end, stray end tags ignored, nesting capped at 100, comments/PIs dropped, names
lower-cased) and writes a new document from allow-lists; nothing is copied through as raw markup.

- Kept: `p h1–h6 strong b em i u s del strike sub sup small code pre blockquote br hr ul ol li table thead
  tbody tfoot tr th td caption colgroup col time`, with only `ol@start`, `th/td@colspan/rowspan`, `col@span`,
  `time@datetime`; `a@href` with `http:`, `https:` or `mailto:` (checked after entity decoding and removal of
  whitespace/control characters); `ac:image` with exactly one `ri:attachment ri:filename` of the same page
  (`ac:width`, `ac:alt`); `ac:emoticon`; macros `code expand info note warning tip panel toc status`, each
  with its own list of plain-text parameters and validated values, rebuilt from scratch (code bodies re-wrapped
  in CDATA with `]]>` split), nesting of macros capped at 8.
- Removed with a visible note `[removed by bridge: …]`: every other macro, `ac:macro`, scripts, styles,
  iframes, embeds, objects, forms, SVG, MathML, HTML images, images from other pages or URLs, links to
  other Confluence content (`ac:link`, text kept), links with other schemes (text kept), unknown `ac:`/`ri:`
  elements, event-handler attributes. Notes inside tables/lists are placed after the container. The
  provenance note also lists what was removed.
- Removed silently: `style`, `class`, `id`, `data-*`, and every other attribute not listed; unknown plain
  HTML wrappers (`div`, `span`, `font`, …) are unwrapped.
- Images that are attachments of the inbox page are copied to the audience page (png/jpeg/gif/webp, ≤ 10 MB).

Tests: `test/clean.test.js` (hostile inputs: nested macros, CDATA tricks, mixed case, entity-encoded schemes,
unclosed tags, very deep nesting, attribute quoting, and a 2000-case fuzz checking that the output only has
allowed elements/attributes and that cleaning is idempotent).

## Settings schema (Forge storage key `settings`)

```json
{
  "schema": 1,
  "inboxSpaceId": "3112984",
  "inboxSpaceKey": "BRIDGEINBOX",
  "allowedAuthors": ["557058:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"],
  "audiences": {
    "product": { "spaceId": "3047472", "spaceKey": "BRIDGEPRODUCT", "parentPageId": null },
    "support": { "spaceId": "3276802", "spaceKey": "BRIDGESUPPORT", "parentPageId": "123456" }
  },
  "options": { "drawDiagrams": true, "maxDiagramsPerPage": 40, "copyImages": true },
  "rev": 7
}
```

- `allowedAuthors`: Atlassian account ids; the last author of the inbox page version must be one of them.
- `audiences`: label (`[a-z0-9][a-z0-9_-]{0,49}`) → space id and optional parent page id. A target may not be
  the inbox space.
- `rev` is increased on every save; a settings change lets the app re-process a page version it saw before.
- Validation: `src/lib/settings.js`.

Other storage keys: `idx:*` (audience page index), `own:*` (reverse index), `trusted:*` (example pages),
`seen:*` (last processed version), `lock:*`, `log:*` (decision log; one key per entry, newest first, pruned to
200).

## Log

Each entry: `time`, `inboxPageId`, `inboxTitle`, `version`, `author`, `outcome`
(`filed` | `unchanged` | `deleted` | `rejected` | `failed`), `reason`, `key`, `audience`, `audiencePageId`.
`failed` is an addition to the four outcomes in the brief: an operational error (HTTP failure etc.); the
version is not marked as processed, so the next event retries.

## Admin page

`confluence:globalSettings` module "Inbox for agents" (UI Kit, `src/frontend/admin.jsx`), display condition
`isAdmin`. Every resolver call also checks, as the calling user, `GET /wiki/rest/api/user/current?expand=operations`
for `administer` on the application; otherwise it refuses. Tabs: Settings (inbox space, allowed authors with a
user picker, audience mappings), Log, Example.

**Create example** (`src/example.js`): creates the spaces `BRIDGEINBOX`, `BRIDGEPRODUCT`, `BRIDGESUPPORT` if
missing (falls back to an existing space as inbox and parent pages in another space if spaces cannot be
created), maps `product` and `support`, and writes three inbox pages: a product page with a flowchart, a
support runbook with a sequence diagram and content that must be cleaned (HTML macro, iframe macro, external
image, link to another Confluence page), and a page for the unmapped audience `finance`, which is rejected.
The pages are written by the app's own account, which is not on the allowed list. Each page id is registered
in `trusted:<pageId>` together with the app account id and the exact version number written; `decide.js`
accepts an author outside the list only for that exact (page, author, version). Any later edit falls back to
the normal check. The log reason says "trusted page registered by the app (Create example)".

## Byline

`confluence:contentBylineItem` "From Git" (`src/frontend/byline.jsx`): on audience pages it shows repository,
file, commit and filing time from the `bridge-meta` property; elsewhere "This page is not produced from Git".
(The byline item appears on every page; no display condition restricts it to audience pages.)

## Build, test, deploy

Needs Node 24 and the Forge CLI (logged in).

```sh
npm install                 # frontend packages for the UI Kit resources (bundled by the Forge CLI)
(cd src && npm install)     # backend packages, copied into out/
npm test                    # unit tests: node --test test/
node scripts/build.js       # shippable out/ (manual packaging: code + node_modules)
forge lint
forge deploy -e development --non-interactive [--approve MAJOR_VERSION_RULE]
forge install --upgrade --site <site> --product confluence -e development --confirm-scopes --non-interactive
```

Packaging is manual (`app.package.bundler: manual@2026`, `path: out`) because the Mermaid renderer needs
WebAssembly and font files. The UI Kit resources use the CLI's default bundler.

### Development-only web trigger

`node scripts/manifest.js dev` adds a web trigger (`src/devtrigger.js`) between the `DEV-BEGIN`/`DEV-END`
markers of `manifest.yml`, and `node scripts/build.js --dev` includes its code. It refuses any request
without header `x-dev-key` equal to the encrypted environment variable `DEV_TRIGGER_KEY` (≥ 32 characters).
`node scripts/manifest.js ship` removes it; the shippable build never contains it. Delete its URL with
`forge webtrigger delete` after testing.

## Scopes

`read/write/delete:page:confluence`, `read:space:confluence`, `write:space:confluence` (Create example only),
`read/write/delete:attachment:confluence`, `read:confluence-content.summary`, `read:confluence-content.all`,
`write:confluence-content` (labels, v1 attachment upload), `write:confluence-file`, `read:confluence-user`
(admin check), `storage:app`. No external egress, no remotes.

## Verified and not verified

See the section "Verification" at the end of this file, which records what was observed on the demo site.

## Verification (demo site, development environment, 2026-12-06)

Driven through a development-only web trigger (since deleted) using the app's own API access; evidence from
API reads and `forge logs`. All test pages were written by the app account `712020:58b10336-…` (no human
account was available), registered as trusted except where stated.

| Scenario | Inbox page | Observed |
|---|---|---|
| Create example | 3113278, 3047764, 458795 | spaces BRIDGEINBOX (3112984), BRIDGEPRODUCT (3047472), BRIDGESUPPORT (3276802) created through `POST /wiki/api/v2/spaces` as the app; two pages `filed` (audience pages 2916365, 2981931, PNG attached), `finance` page `rejected: audience "finance" is not mapped`. Re-running it: `unchanged`, `filed` (updated), `rejected` once. |
| File with Mermaid | 393253 v1 | `filed`, audience page 3047790 created, labels `bridge`, `audience-product`, attachment `mermaid-007ff7a5f1fda3d5.png`, provenance note at the top. |
| Identical content again | 393253 v2 | `unchanged`; audience page stayed at version 1. A replayed job for v2 was `skipped version 2 already processed`. |
| Edit | 393253 v4 | `filed`: same audience page 3047790 now version 2, new PNG uploaded, old one removed. |
| Author not allowed | untrusted page | `rejected: author 712020:… is not on the list of allowed authors`, inbox label `bridge-rejected`. |
| Hostile page | 393278 → 3375116 | html, widget (nested in expand), iframe, include macros removed with notes; style/class dropped; `data:` link unlinked; external image removed; panel parameter `red;background:url(x)` dropped; CDATA-break attempt in a code block stays text; broken diagram stays code with "could not be drawn (… Unterminated node label …)". |
| `action: delete` | 393253 v5 | `deleted`; audience page 3047790 status `trashed`; inbox page still `current`. |
| Publish after delete | 393253 v6 | `filed`, new audience page 3145776. |
| Lost index | 393253 v7 | index entry dropped by hand; next edit updated the same page 3145776 (found by title + `bridge-meta` key). |
| Lock | — | 3 parallel `lock()` calls: exactly one true; a job arriving during a 34 s run logged `BUSY … requeued`, ran 30 s later as `unchanged`. |
| 15 diagrams | 458823 → 3244069 | 15/15 drawn, first 6.1 s (cold), then 0.6–1.5 s each; job 34.5 s in total. |

Observed platform behaviour worth knowing:
- Confluence itself strips `<script>`, `onclick` and `javascript:` hrefs when a page is stored, so on a real
  site the cleaner mostly sees macros, `ri:url` images and `ac:link`s; the other rules are covered by unit tests.
- `selfGenerated` was `false` on events for pages the app itself created.
- Queue jobs pushed with `concurrency: { key, limit: 1 }` were delivered 6–14 minutes late; the app no
  longer uses the concurrency key (see `src/jobs.js`).

Not verified: the admin page and the byline item in a browser (UI Kit code is deployed and passes
`forge lint`, but nobody has looked at it or clicked "Create example" in the UI; the same example code was run
through the dev trigger); the admin check's positive case (the `operations` expansion was observed for the
app account only); pages written by a real human/MCP account; the fallback to parent pages when spaces
cannot be created; copying inbox-page image attachments.
