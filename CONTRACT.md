# Contract between the sender and the Forge app

This file is the single agreement between the two halves of Repo to Readers. Change it only together with both halves.

A document reaches the app in one of two ways, and both end in the same filing code:

- **After a merge, without a person:** the sender writes an inbox page (this contract, sections below).
- **From a coding agent, with a person:** the agent calls the app's own tool `publish-document` through the Atlassian MCP server (section "Agent tool" at the end). No inbox page is written.

## Roles

- **Sender** (folder `sender/`): turns files of a Git repository into Confluence pages in ONE space, the *inbox*, through an Atlassian MCP server the company has already approved (`mcp-atlassian`). It never writes anywhere else.
- **Forge app** (folder `forge-app/`): installed in Confluence. It reacts to pages appearing or changing in the inbox, checks who wrote them, and files them into the space of the right audience. It is the only writer of audience pages.

## Inbox page

One inbox page per source file.

- **Title**: `<source> :: <path>`, for example `github.com/acme/shop :: .kiro/specs/login/requirements.md`. The sender finds an existing inbox page by this exact title in the inbox space and updates it; otherwise it creates it.
- **Body**: Markdown, without the document's front matter. The very first block is the *header block*, a fenced code block (the sender writes it with the info string `bridge`):

  ````
  ```bridge
  bridge: 1
  source: github.com/acme/shop
  path: .kiro/specs/login/requirements.md
  commit: 3f2a9c1e
  audience: product
  title: Login: requirements
  action: publish
  ```
  ````

  After the header block comes the document itself, unchanged, including fenced `mermaid` blocks.

### Header fields

| Field | Required | Meaning |
|---|---|---|
| `bridge` | yes | Format version. Always `1`. |
| `source` | yes | Repository identity, host and path, no scheme. |
| `path` | yes | File path inside the repository. |
| `commit` | yes | Commit hash the file was taken from (short or full). |
| `changed` | no | Date of that commit, `YYYY-MM-DD`. Shown to readers in the provenance note. A malformed value is ignored. |
| `change` | no | Subject line of that commit, at most 200 characters. Shown in the provenance note and as the version note in the page history. |
| `audience` | yes | Free label chosen by the team (`product`, `support`, ...). The Confluence admin maps each label to a place. |
| `title` | no | Title of the audience page. Default: the first `#` heading of the document, else the file name. |
| `parent` | no | Path of another document of the same source. The audience page is filed under the audience page of that document (same audience space). If that page does not exist yet the app waits up to two minutes, then files the page without a parent and says so in the log. |
| `jira` | no | Key of the Jira work item (an epic or initiative) the document belongs to, for example `PETAL-1`. The sender takes it from the `jira:` line of the document's front matter. The audience page ends with a section "Work in Jira" that shows that item and its children with Confluence's own Jira macro. A value that is not a key is an error. |
| `key` | no | Stable identity of the document. Default: `<source>#<path>`. Give it to survive a file rename. |
| `action` | no | `publish` (default) or `delete` (remove the audience page). |
| `content-hash` | no | Hash of the document as the sender rendered it. The sender uses it to skip unchanged pages. The app must not rely on it for anything security-relevant. |

Lines are `name: value`, one per line, value is the rest of the line, trimmed. Unknown fields are ignored. The app recognises the header block by its content (first non-empty line is `bridge: 1`), not by the info string, because converters may drop or rename the language of a code block.

## What the Forge app guarantees

1. It processes a page only if it is in the inbox space, has a valid header block, and its last author is on the admin's list of allowed accounts.
2. The audience page is found by `key`; it is created if missing, updated only when the content or header changed, removed on `action: delete`.
3. The document body is cleaned (macros outside a small allow-list and active content are removed), Mermaid blocks are drawn as PNG attachments with the source folded under the picture, and a provenance note (source, path, commit, the last change when the header names it, date) is put at the top.
   A relative link to another Markdown file of the same source becomes a link to the audience page of that document; while that document is not published the link is shown as plain text, and the page is filed again when it appears.
4. Every decision (filed, unchanged, rejected and why) is written to a log the admin can read.
5. The app never edits the body of an inbox page. It may add labels to it: `bridge-filed`, `bridge-rejected`.
6. It finds the header block and Mermaid blocks by their content. `mcp-atlassian` 0.24.8 stores both as code blocks with the language `none` (measured).

## What the sender guarantees

1. It writes only to the inbox space, only pages in the format above.
2. It decides what to send from a rules file in the repository (which files, which audience); it sends nothing that the rules do not name.
3. It can show its plan (which pages would be created, updated or deleted) without writing anything.
4. It never deletes an inbox page. A removed file is announced by updating its inbox page with `action: delete`; if the file returns, the same page is updated with `action: publish`.
5. It puts one label of its own on every inbox page it writes, `inbox-src-<hash of source>`, to find its pages again.

## Agent tool

The app offers three tools through the Atlassian MCP server (`rovo:mcp` module, address `https://mcp.atlassian.com/forge/<app id>`):

| Tool | What it does |
|---|---|
| `publish-document` | Takes one document: `source`, `path`, `commit`, `audience`, `markdown`, and optionally `title`, `parent`, `jira`, `changed`, `change`. The fields mean what the header fields above mean. `title` and `jira` default to the document's front matter. |
| `get-publishing-scheme` | Shows the audience labels of this site, the space and parent page behind each, whether the caller may publish, and the rules above in short. |
| `get-publication-status` | Shows the pages published from a `source` (or one `path`) and the reason for what was rejected or failed. |

Rules of this path:

1. The caller's Atlassian account, as the platform reports it, must be on the admin's list of allowed authors. Tool inputs are never used for this check.
2. A tool call touches only the app's storage and its queue. The document is kept for at most an hour, the queue consumer converts the Markdown and files the page exactly as for an inbox page (guarantees 2 to 4 above), then the kept copy is deleted.
3. `publish-document` waits up to 18 seconds for the outcome and returns it with the page address. If filing takes longer it answers `pending`, and `get-publication-status` gives the outcome.
4. A `parent` that is not published yet is a rejection with that reason: the caller publishes the parent first. (An inbox page waits for its parent instead.)
5. Images are not carried on this path. Removing a document is done through the sender (`action: delete`).
