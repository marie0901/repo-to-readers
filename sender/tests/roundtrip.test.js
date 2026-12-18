// Optional: runs the page through mcp-atlassian's own Markdown -> storage -> Markdown converters (no
// network, no Confluence) and checks the header block survives. Set MCP_ATLASSIAN_PYTHON to the
// Python of an environment where mcp-atlassian is installed; skipped otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { renderPage, parseHeader } from '../src/page.js';

const PY = process.env.MCP_ATLASSIAN_PYTHON;
const SCRIPT = `
import sys, json
from mcp_atlassian.preprocessing.confluence import ConfluencePreprocessor
pp = ConfluencePreprocessor(base_url="https://placeholder.invalid/wiki")
storage = pp.markdown_to_confluence_storage(sys.stdin.read())
_, back = pp.process_html_content(storage, space_key="INBOX")
print(json.dumps({"storage": storage, "markdown": back}))
`;

test('header block survives the mcp-atlassian converters; Mermaid stays a code block', { skip: !PY && 'MCP_ATLASSIAN_PYTHON not set' }, () => {
  const page = renderPage({ source: 'github.com/acme/shop', path: 'a/requirements.md', commit: 'c1', audience: 'product', title: 'A: requirements' },
    '# A\n\n```mermaid\nflowchart LR\n  A --> B\n```\n');
  const out = JSON.parse(execFileSync(PY, ['-I', '-c', SCRIPT], { input: page.body, encoding: 'utf8' }));
  assert.deepEqual(parseHeader(out.markdown), { ...page.header, bridge: '1' });
  assert.deepEqual(parseHeader(out.storage), { ...page.header, bridge: '1' });
  assert.match(out.storage, /ac:name="code"[\s\S]*<!\[CDATA\[flowchart LR/);
});
