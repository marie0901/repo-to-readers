# Repo to Readers

**Everything is written in Git. In Confluence, people read it and ask for changes.**

Repo to Readers is a Confluence app built on Atlassian Forge. A coding agent hands it a Markdown document from a Git repository: a PRD, an RFC, an initiative page or a support guide. The app checks who sent it, removes active content, draws Mermaid diagrams as pictures, stamps the source file and commit, and files the page in the space the Confluence admin chose for that audience. A document that names its Jira epic (`jira: PETAL-27` in its front matter) ends with that epic's work items.

The app offers its own tools through the Atlassian MCP server (`rovo:mcp` module):

| Tool | What it does |
|---|---|
| `get-publishing-scheme` | Shows the audiences of this site, the space and parent page behind each, and whether the caller may publish |
| `publish-document` | Takes one Markdown document and files it as a page; answers `filed`, `unchanged`, `rejected` (with the reason) or `pending` |
| `get-publication-status` | Lists the pages published from a repository and why anything was rejected |

An open skill file, [`skill/repo-to-readers/SKILL.md`](skill/repo-to-readers/SKILL.md), teaches a coding agent to set up a repository as a conversation: it reads the repository, proposes which document goes where, a person approves, and the scheme is saved in the repository.

Video (2 min): https://youtu.be/jBqylK1zKBI

## Install

You need a Confluence Cloud site where you are a site admin. Jira on the same site is optional: it is needed only to see the "Work in Jira" section.

1. Open the installation link and choose your site:

   [Install Repo to Readers](https://developer.atlassian.com/console/install/e4624768-f5ff-4ecf-85e7-8c481188e82f?signature=AYABeOncgOnUALVIU3yJKQyU9BYAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBZbclyig8AqczoPEuNkgJpwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDD6xbk1QBMkGNTBXkwIBEIA7nSo%2FCRpTn9sm6Q9xi9%2FiJlCBvtVMkYwfB0i3W0QlLNBcdQM4GKl5RiNSdlV7GHl7xtk7wvUOyFsVFjkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgE9rdR6ScCVrvhNSnEP9iwBAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMLCQ%2F0pLDEiq8Pa%2BhAgEQgDu8%2F5pTG9nmmAsNHS%2BPlv%2FNapPkBR3N0edjv%2Flx9LrnHuPnBUltN%2FD4Mi8UnGifdL7VzLleoG9yY8vNdgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAUVytbHjSHMwkvbFhBm4Df0AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwTfW5PGOwHhiT0sv0CARCAO1jWOnVi8WV%2BplKcFsNv171TCf8tL%2F5JjZfTN4x07hHqUFPATIP77KLkn4ARpRhJoLoGEgthOVol6EC7AgAAAAAMAAAQAAAAAAAAAAAAAAAAAJcDoV%2FfHsLVk4HRlGiHh3j%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKY8lAeNjx%2Bd8mE7apTiOEl3Y6dJXjAlmXoKGi8ZclqgsN42oQUVPJRJ0lNrUGJik2YG9mQt8gcPOBQJ2NAlLoTBbY%3D&product=confluence)

2. Open the app's settings in Confluence: the gear icon (top right), then **Apps** in the sidebar, then **Repo to Readers**.

## Configure (about 5 minutes)

1. **Example tab, Create example.** The app creates three spaces, `BRIDGEINBOX` (inbox), `BRIDGEPRODUCT` (audience `product`) and `BRIDGESUPPORT` (audience `support`), maps the two audiences and writes three sample inbox pages. One of them is for the unmapped audience `finance` and is rejected on purpose.
   If the app is not allowed to create spaces on your site, it stops and says which spaces are missing. Create them yourself, or choose an inbox space and add audiences on the **Settings** tab.
2. **Settings tab, Allowed authors.** Add your own account, then **Save settings**. Only documents from accounts on this list are filed.
3. **Log tab.** The three sample pages are there: two `filed`, one `rejected`. The filed pages are in the two new spaces, with their diagrams drawn and the source shown at the top.

## Use the tools from a coding agent

1. **Turn on external access to the app's tools.** At admin.atlassian.com: **Apps**, then **Sites**, your site, **Connected apps**, **Repo to Readers**, and turn on the tools. This is off by default for every installation.
2. **Connect the MCP server in your agent.** The address is shown on the app's Settings tab and has the form `https://mcp.atlassian.com/forge/e4624768-f5ff-4ecf-85e7-8c481188e82f`. Add it as a remote MCP server (HTTP) in your agent's MCP settings and sign in with your Atlassian account when asked.
3. **Add the skill.** Copy [`skill/repo-to-readers/SKILL.md`](skill/repo-to-readers/SKILL.md) to your agent's skills folder.
4. **Try it.** In a repository with Markdown documents, ask: "Set up publishing of this repository to Confluence." Or try the small sample in [`demo/sample-docs`](demo/sample-docs): "Publish the One-step checkout initiative page, then its PRD and RFC under it, for the product audience." The answer carries the page address.

Some agents show the tool names with a suffix or prefix. They are the same tools.

## Show Jira work on a page (optional)

Put the key of a Jira epic or initiative in the document's front matter:

```markdown
---
jira: ABC-12
---
# PRD 0012: ...
```

The page ends with "Work in Jira": the standard Jira macro listing that key and its child work items, with live statuses.

## Without a person: the command-line sender

For publishing from CI after every merge, [`sender/`](sender/) is a command-line tool that reads the same scheme file (`.confluence-inbox.yml`) and writes changed documents into the inbox space. The app files them with the same checks. See [`sender/README.md`](sender/README.md) and the CI example in [`sender/examples/`](sender/examples/).

## What is in this repository

| Folder | What it is |
|---|---|
| [`forge-app/`](forge-app/) | The Forge app: event trigger and queue consumer, `rovo:mcp` tools, admin page, byline, content cleaning. `npm test` runs its tests |
| [`skill/`](skill/) | The open skill file for coding agents |
| [`sender/`](sender/) | The command-line sender for CI |
| [`demo/`](demo/) | The sample product Petal Post (invented), and the explainer video source: `demo/video/anim.html` (2D animation), `capture.mjs` (records it), `make-voice.py` (narration) |
| [`CONTRACT.md`](CONTRACT.md) | The agreement between the sender, the tools and the app |
| [`docs/privacy/`](docs/privacy/) | The privacy policy |

## Security and privacy

- The app runs only on Forge, with no outbound network access. Diagrams are drawn inside the app.
- Every document is checked against the admin's list of allowed authors. For a tool call the account comes from the platform, never from the tool inputs.
- Content is rebuilt from an allow-list: scripts, iframes, HTML and other active macros, and links with unsafe schemes are removed, and the page says what was removed.
- The app stores Atlassian account IDs of allowed authors and a log of its last 200 decisions in its Forge storage. Details: the [privacy policy](https://claude.ai/artifact/6e2cvzcEJJo5Qs8FttZ1sK).

Questions and problems: [issues](https://github.com/marie0901/repo-to-readers/issues).
