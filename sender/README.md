# confluence-inbox (sender)

Publishes Markdown documents from a Git repository (specs from Kiro, GitHub Spec Kit, OpenSpec, BMAD, and documents the team writes itself) into **one** Confluence space, the *inbox*. It adds no new way to write into Confluence: it is a plain MCP client of the Atlassian MCP server the company has already approved (`mcp-atlassian`, 0.24.8 or later). A Forge app on the Confluence side (`../forge-app/`) files inbox pages into the audience spaces. The page format is fixed in [`../CONTRACT.md`](../CONTRACT.md).

```
repo files --rules--> inbox pages --(mcp-atlassian)--> INBOX space --(Forge app)--> audience spaces
```

## Quick start

Needs Node 22 or later, and for `publish` a way to start `mcp-atlassian` (for example `uvx`).

```sh
cd sender && npm ci                              # dependencies stay in sender/node_modules
alias confluence-inbox="node $PWD/bin/confluence-inbox.js"

cd /path/to/your/repo
confluence-inbox init --inbox INBOX              # writes .confluence-inbox.yml with the detected preset
confluence-inbox plan                            # what would be sent; contacts nothing
confluence-inbox render --out /tmp/inbox-pages   # the exact pages, for inspection
export CONFLUENCE_URL=... CONFLUENCE_USERNAME=... CONFLUENCE_API_TOKEN=...   # inbox-only account
confluence-inbox publish --dry-run               # reads the inbox, prints create/update/delete, writes nothing
confluence-inbox publish
```

In CI, see [`examples/publish-to-confluence-inbox.yml`](examples/publish-to-confluence-inbox.yml).

## Commands

| Command | What it does | Talks to the server |
|---|---|---|
| `init [--inbox KEY]` | Detects the workflow (`.kiro/`, `.specify/` or `specs/*/spec.md`, `openspec/`, `_bmad-output/`) and writes a starter `.confluence-inbox.yml`. Never overwrites an existing file (exit 1). | no |
| `plan [--json] [--since REF]` | Lists the files the rules name: pages to send (with audience and audience-page title) and files skipped by `publish: false`. Without `--since` each page is `publish` (create or update). With `--since REF` it classifies from Git history: added → `create`, changed → `update`, untouched → `unchanged`, deleted → `delete`. | no |
| `render --out DIR` | Writes each inbox page body to `DIR/<path>` and `DIR/pages.json` (titles, hashes, headers). | no |
| `publish [--dry-run] [--json] [--allow-dirty]` | Connects to the MCP server, finds each page by exact title in the inbox, creates, updates or skips it, and retires pages whose files are gone. Exit 1 on any failure. | yes |

Common options: `--dir` (repository, default `.`), `--config` (rules file, default `.confluence-inbox.yml`), `--source` (override identity), `--commit` (commit to report for every file; used for folders that are not Git checkouts, and in tests).

## Rules file reference: `.confluence-inbox.yml`

```yaml
version: 1                    # optional; only 1 exists
inbox: INBOX                  # Confluence space key of the inbox. publish refuses to run without it.
source: github.com/acme/shop  # optional; default: the git remote "origin", without scheme, user and .git
preset: docs-repo             # optional: docs-repo | kiro | spec-kit | openspec | bmad | prd-tasks | superpowers | rfcs | none, or a list
rules:                        # optional; checked BEFORE the preset rules; the first rule that matches wins
  - files: docs/support/**/*.md     # a glob or a list of globs, relative to the repository root
    audience: support               # label for the Forge app: lowercase letters, digits, - and _
    title: "Support: {heading}"     # optional title of the audience page
  - files: [docs/internal/**, "**/DRAFT-*.md"]
    publish: false                  # never send these (overrides later rules and the preset)
server:                       # needed by publish only; exactly one of command or url
  command: uvx                # started over stdio, with this process's environment
  args: ["mcp-atlassian@0.24.8"]
  # url: http://localhost:9000/mcp            # an already running server (streamable HTTP)
  # headers: { Authorization: "Token ${MCP_TOKEN}" }   # with url only; ${VAR} is read from the environment
```

- **A file no rule names is never sent** and is not listed. Only Markdown files (`.md`, `.markdown`) are sent; other files matched by a publishing rule are listed as skipped. In a Git checkout only tracked files count.
- **Globs** use picomatch syntax (`*`, `**`, `{a,b}`, `[..]`), dot-files included.
- **Title template placeholders**: `{heading}` (first `#` heading, else the file name), `{name}` (file name without extension), `{dir}` (name of the parent folder), `{dirpath}` (path of the parent folder), `{path}`. Without `title`, the title is the first `#` heading, else the file name, as in CONTRACT.md. The sender always writes the resulting `title` into the header.
- **`parent`** (optional, on a publishing rule): path of another published file whose audience page becomes the parent of this one, e.g. `"{dirpath}/README.md"`. Placeholders: `{name}`, `{dir}`, `{dirpath}`, `{path}`.
- **Credentials never go in this file.** For `command`, the server inherits the environment (`CONFLUENCE_URL`, `CONFLUENCE_USERNAME`, `CONFLUENCE_API_TOKEN`). If `CONFLUENCE_SPACES_FILTER` is not set, the tool sets it to the inbox key for the server it starts, so mcp-atlassian's own space allow-list also points at the inbox; set it yourself when you run the server separately.

### Presets

**`docs-repo` is the layout the tool is built around**: one repository that holds only the documents meant for readers outside engineering, while the working specs of each team and its coding agents stay in the repository of each service.

```
initiatives/<name>/README.md     the initiative: goal, status, Jira key, epics     -> audience product
initiatives/<name>/*.md          its PRD and design documents (RFC)                -> audience product, filed under the initiative page
support/**/*.md                  guides for customer support, one per topic        -> audience support
```

- **An initiative page is the parent** of its PRD and design documents: the rule `parent: "{dirpath}/README.md"` names it, the header carries `parent: <path>`, and the Forge app files the page under the audience page of that document. A parent that is not published for the same audience is an error in `plan`.
- **Support guides are apart and long-lived.** They are not tied to an initiative: a guide is created once and then updated in place, so its Confluence page keeps one address and gains versions.
- **Why an initiative.** Atlassian's own product-requirements template links a PRD to a Jira epic, and Atlassian defines an initiative as a collection of epics, often of several teams. A requirement that several repositories implement is at that level, so the preset groups by initiative. This grouping is a convention of this tool, not one Atlassian documents; change the folder name or the rules freely.

`init` turns on `docs-repo` only. The presets below publish working specs from the folders of one tool. They exist for teams with no documents repository and are never turned on for you:

| Preset | Requirements (PRD) | Design (RFC) | Not published |
|---|---|---|---|
| `kiro` | `.kiro/specs/*/requirements.md` (title `{dir}: requirements`), `bugfix.md` | `.kiro/specs/*/design.md` (title `{dir}: design`) | `tasks.md`, `.kiro/steering/**` |
| `spec-kit` | `specs/*/spec.md` (title `{dir}: {heading}`), `product/*.md` | `specs/*/plan.md` (title `{dir}: plan`) | `tasks.md`, `quickstart.md`, `research.md`, `data-model.md`, `contracts/**`, `.specify/**` |
| `openspec` | `openspec/specs/*/spec.md` | `openspec/changes/*/proposal.md` (title `Proposed change {dir}: {heading}`) and `design.md` | `openspec/changes/archive/**`, change `tasks.md`, delta `specs/**`, `project.md`, `AGENTS.md` |
| `bmad` | files under `_bmad-output/` whose name contains prd, brief, prfaq/pr-faq or launch | files whose name contains architecture | everything else under `_bmad-output/` (epics, stories) |
| `prd-tasks` | `tasks/prd-*.md` (ai-dev-tasks, Ralph) | | `tasks/tasks-*.md` |
| `superpowers` | | `docs/superpowers/specs/*.md` | |
| `rfcs` | | `text/NNNN-*.md` (the Rust RFC layout), any Markdown under `rfcs/`, `docs/rfcs/`, `docs/rfc/` | templates and read-me files in those folders |

- **Decision records** (`docs/decisions/`, `docs/adr/`, `doc/adr/`) are not in any preset; add a rule if people outside the team read them.
- **What the tool cannot see**: a PRD that is not Markdown (Task Master writes `.taskmaster/docs/prd.txt`), one kept in an issue, and plans an agent keeps outside the repository.
- The folders `rfcs/`, `docs/rfcs/` and `docs/rfc/` are common names, not the layout of a named tool; the other tool paths were read in each tool's own documentation or templates in December 2026. The exact lists are in `src/presets.js`.

## How page identity works

- **Inbox title** is `<source> :: <path>` (CONTRACT.md). `publish` finds the page with CQL `space = "<inbox>" AND type = page AND title = "<title>"` through `confluence_search`, then reads it with `confluence_get_page` and checks it really is in the inbox space. Two pages with the same title are an error.
- **Commit** in the header is the last commit that touched the file (not HEAD), so an untouched file keeps an identical page. Its date and subject go along as `changed` and `change`: the Forge app shows them in the provenance note and writes the subject into the page history, so a reader of a guide sees what the last update was about. Files with uncommitted changes get `<sha>-dirty`, and `publish` refuses them unless `--allow-dirty`. CI needs full history (`fetch-depth: 0`).
- **Unchanged pages are skipped by a hash**, not by comparing text: Confluence stores Markdown as XHTML and gives back different Markdown, so a text comparison would always differ. The header carries one extra line, `content-hash: <16 hex>`, the SHA-256 of the title and the rest of the page. `publish` reads the header back from `confluence_get_page` and skips the page when the hash matches. CONTRACT.md says unknown header fields are ignored, so this field is allowed; the Forge app may ignore it.
- **What was published before** is found without a store of its own: every page the tool writes gets the label `inbox-src-<12 hex of sha256(source)>` (CQL has an exact label query but no exact title-prefix query). `publish` searches the inbox for that label, keeps only titles that start with `<source> :: `, and any such page whose file is no longer planned is **retired**: it is updated with the same header and `action: delete`, and a one-line body. The inbox page is not deleted (the tool never calls `confluence_delete_page`), so the Forge app sees the update and removes the audience page. Next runs report it as `gone`. If the file comes back, the same inbox page is updated to `action: publish`.
- A page with this source's title prefix but no readable header is reported as `unknown` and left alone.

## Safety

- All Confluence calls go through one module, `src/inbox.js`. Its `write()` is the only write path: it allows only `confluence_create_page`, `confluence_update_page` and `confluence_add_label`, with a fixed set of arguments each (no `parent_id`, no `content_file`); a create must name exactly the inbox key from the rules file; an update or label must target a page id that was read back from the server with that space key; every title must start with `<source> :: `; and a page returned outside the inbox is reported as an error. Tests: `tests/inbox.test.js`.
- Before anything is read or written, `publish` checks the server version (see below) and that every tool and parameter it sends exists in the server's own tool definitions, and that the server requires nothing it does not send.
- **Version**: `publish` runs the server command with `--version` (mcp-atlassian prints `mcp-atlassian, version X`) and refuses anything older than 0.24.8. The MCP handshake does not help: mcp-atlassian 0.24.8 reports `{"name":"Atlassian MCP","version":"3.4.13"}`, the version of its FastMCP library. For a `url` server the version cannot be determined, so the tool warns and goes on.
- The real protection is the account: give the token write access to the inbox space only (see the workflow example). Then a leaked token or a wrong rule can only write into the inbox, and the Forge app checks every inbox page before anything reaches an audience space.
- Server logs are not printed; if the server fails to start, the last lines are shown with the values of `*TOKEN*`, `*PASSWORD*`, `*SECRET*`, `*KEY*` environment variables masked.

## Notes on content

- The header block and every fenced block arrive in Confluence as code blocks. mcp-atlassian's converter maps the info string to a Confluence code language, and languages it does not know become `none`: both `bridge` and `mermaid` are stored as `language=none` (seen by running its converter, see below). The header is therefore recognised by content (first line `bridge: 1`), as the contract says, and the Forge app has to recognise Mermaid blocks by content as well. The sender never draws diagrams.
- The document after the header is sent unchanged, without its front matter. Two front matter fields are used: `title` (page title, when the rule gives no title template) and `jira` (key of the Jira epic or initiative; the page then shows its work items).

## Agent instructions and CI

- Skill for coding assistants: [`../skill/repo-to-readers/SKILL.md`](../skill/repo-to-readers/SKILL.md). It covers the setup conversation, publishing through the app's own tools, and this command for CI. Copy the folder to where the assistant reads skills, or paste the text into its instructions file.
- GitHub Actions: [`examples/publish-to-confluence-inbox.yml`](examples/publish-to-confluence-inbox.yml).

## Tests and what is verified

`npm test` (= `node --test`) runs the unit tests (rule matching, presets, config errors, header rendering and parsing, title convention, plan diffing, the write guard, version handling, `init`) and end-to-end tests of the command-line tool against `tests/fake-mcp-server.js`, a stdio MCP server built with the official SDK that implements `confluence_search`, `confluence_get_page`, `confluence_create_page`, `confluence_update_page`, `confluence_delete_page`, `confluence_add_label` over an in-memory store. Fixtures: `tests/fixtures/kiro-shop` (Kiro layout with requirements and a design, Mermaid diagrams, a team rule for `docs/support/**`) and `tests/fixtures/openspec-billing` (OpenSpec layout). The cycle tested: create → unchanged (no writes) → dry run (no writes) → update and retire → `gone` → file restored; plus refusal of 0.24.7, warning when the version is unknown, a failing write giving exit 1, and that every write went to the inbox while a same-titled page in another space was not touched.

Checked against the real `mcp-atlassian` 0.24.8, with placeholder settings and no credentials (`scripts/check-live-server.js <path to mcp-atlassian>`): the client connects over stdio, reads the version from `--version`, and every tool and parameter the tool sends exists, with the same required parameters. `tests/roundtrip.test.js` (runs when `MCP_ATLASSIAN_PYTHON` points at a Python with mcp-atlassian installed) passes a page through mcp-atlassian's own Markdown → storage → Markdown converters and checks that the header is read back intact.

**Checked against a real Confluence Cloud site** (6 Dec 2026, mcp-atlassian 0.24.8, sample repository in `../demo/shop`): `publish --dry-run`, create of two pages, a second run reporting both `unchanged` about a minute later, then an update and a retirement (`action: delete`). The Forge app filed, updated and removed the audience pages from those inbox pages, and drew the Mermaid diagram from the code block mcp-atlassian stored.

**Not verified**: more than a handful of pages (search paging and indexing delay under load); a run started seconds after the previous one; an account that can write only to the inbox (the check used a site admin's token); behaviour of a `url` server; the GitHub Actions example.

## Limits

- `confluence_search` returns at most 50 results and has no paging. Retirement of gone files sees at most 50 labelled pages per source (a warning is printed when the limit is reached).
- Renames are a delete plus a create; the optional contract field `key` is not set by the sender yet.
- No attachments: images referenced by documents are not uploaded.
