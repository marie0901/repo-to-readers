---
name: repo-to-readers
description: Set up and use Repo to Readers, the Confluence app that shows documents written in Git (PRDs, RFCs, initiative pages, support guides) as Confluence pages. Use when the user asks to publish or share repository documents in Confluence, to decide which documents go where, to connect a document to its Jira work, or to check what is published.
---

# Repo to Readers

Documents are written in Git. People read them in Confluence and ask for changes there. The Confluence app Repo to Readers files each document as a page: it checks who sent it, removes active content, draws Mermaid diagrams, stamps the source file and commit, and shows the document's Jira work.

Your part is the conversation: read the repository, propose which document goes where, get a person's approval, and save the result in the repository.

## Rules

- Write Confluence pages only through this app's tools. Do not create or update the pages with any other Confluence tool, even if one is available.
- Publish nothing the person has not approved. The approved scheme is a file in the repository, reviewed like any other change.
- Never put a token, password or key in a file, a command or a message.
- A refusal from the app (author not allowed, audience not mapped) is the Confluence admin's decision. Report it in the app's words and stop. Do not look for another way in.
- Pages are never edited in Confluence. A change is made to the file in Git.

## The app's tools

The app offers an MCP server named "Repo to Readers". Its address is shown on the app's settings page in Confluence and has the form `https://mcp.atlassian.com/forge/<app id>`. The person connects it once in their agent's MCP settings and signs in with their Atlassian account.

| Tool | Use it to |
|---|---|
| `get-publishing-scheme` | Learn the audience labels of this site, the space and parent page behind each, and whether this person may publish. |
| `publish-document` | Hand over one Markdown document. |
| `get-publication-status` | See the pages published from a repository and why anything was rejected. |

Some clients show the names with a prefix or a suffix (for example `publish-document_development` on a development installation). They are the same tools.

If the tools are missing, say so and give the person the two things to do: connect the MCP server at the address above, and ask the Confluence admin to add their account to the allowed authors on the app's settings page.

## Setting up a repository

Do this once, as a conversation.

1. Call `get-publishing-scheme`. If `youMayPublish` is false, report `why` and stop.
2. Read the repository and find the documents written for readers outside the team: product requirements, RFCs and design documents, overview pages of initiatives, guides for customer support.
   Leave out task lists, working specs for coding agents, agent steering or memory files, templates, archives and changelogs. They stay in Git.
3. Show the person one table: file or pattern, audience (a label from step 1), parent document if any, page title, Jira key if the document names one. Mark every row you are unsure about and ask.
4. For a document that belongs to a Jira epic or initiative and does not say so, ask for the key and propose adding a front matter line to the file:

   ```markdown
   ---
   jira: ABC-12
   ---
   ```

   The page then ends with the work items of that key.
5. When the person approves, save the scheme as `.confluence-inbox.yml` in the repository root and put it through the team's normal review.

### The scheme file

```yaml
version: 1
source: github.com/acme/product-docs    # identity of this repository; default is the git remote
rules:                                   # the first rule that matches a file wins
  - files: initiatives/*/README.md       # the page of an initiative
    audience: product
  - files: initiatives/*/*.md            # its PRD and RFCs, filed under that page
    audience: product
    parent: "{dirpath}/README.md"
  - files: support/**/*.md
    audience: support
    title: "Support: {heading}"
  - files: docs/internal/**
    publish: false
```

A file that no rule names is never published. `title` and `parent` may use `{heading}` (first heading of the document), `{name}` (file name without extension), `{dir}` (its folder), `{dirpath}` (path of its folder) and `{path}`. Use the layout the repository already has; do not ask the team to move files.

## Publishing

Publish when the person asks, and only files the scheme names.

1. List the files to send. If the `confluence-inbox` command is installed, `confluence-inbox plan --json` gives the list with audience, title and parent. Otherwise match the patterns yourself.
2. Take each file from Git as committed. If a file has uncommitted changes, say so and ask before sending it.
3. For each file call `publish-document` with:
   - `source` and `path`;
   - `commit`, `changed`, `change`: hash, date and subject of the last commit that touched the file (`git log -1 --format='%h|%ad|%s' --date=short -- <path>`);
   - `audience`, and `title` and `parent` when the scheme gives them;
   - `markdown`: the file's text, unchanged.
4. Send parents before their children.
5. Read every answer. `filed` and `unchanged` carry the page address. `rejected` carries the reason: report it. `pending` means the page is still being drawn: ask `get-publication-status` a little later.
6. If an answer lists `missingLinks`, those are links to documents not published yet. Publish them if the scheme names them, then send the first document again so the links become live.
7. Finish with `get-publication-status` for the repository and give the person the page addresses and anything that was rejected.

## After a merge, without a person

The same scheme file drives the command-line sender, which a CI job runs after a merge to the default branch (`confluence-inbox publish`, see `sender/README.md`). Set up the workflow file if asked; the credentials are added by a person in the CI system's secret store.

## When a reader asks for a change

Readers comment on the Confluence page or create a Jira work item from it. Every page names the file and commit it comes from. Make the change in that file through the team's normal review; the page follows after the merge.
