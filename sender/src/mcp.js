// Connects to the configured MCP server as a client and checks it is a recent enough mcp-atlassian.
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { WRITE_TOOLS } from './inbox.js';

export const MIN_VERSION = '0.24.8';

// Tools this tool relies on: the required parameters it expects, and every parameter it sends.
// Checked against the server's own definitions before anything is written.
export const NEEDED_TOOLS = {
  confluence_search: ['query'],
  confluence_get_page: [],
  confluence_create_page: ['space_key', 'title'],
  confluence_update_page: ['page_id', 'title'],
  confluence_add_label: ['page_id', 'name'],
};
export const SENT_PARAMS = {
  confluence_search: ['query', 'limit', 'spaces_filter'],
  confluence_get_page: ['page_id', 'include_metadata', 'convert_to_markdown'],
  ...Object.fromEntries(Object.entries(WRITE_TOOLS).map(([k, v]) => [k, [...v]])),
};

export function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

// From `mcp-atlassian --version` output ("mcp-atlassian, version 0.24.8") or from serverInfo.
export function detectVersion({ versionOutput, serverInfo } = {}) {
  const m = versionOutput && versionOutput.match(/mcp-atlassian,? version (\d+\.\d+\.\d+)/i);
  if (m) return m[1];
  if (serverInfo && /^mcp-atlassian$/i.test(serverInfo.name || '') && /^\d+\.\d+\.\d+/.test(serverInfo.version || '')) {
    return serverInfo.version.match(/^\d+\.\d+\.\d+/)[0];
  }
  return null;
}

// -> { level: 'ok' | 'refuse' | 'warn', version, message }
export function judgeVersion(version) {
  if (!version) return { level: 'warn', version: null, message: `could not determine the mcp-atlassian version; ${MIN_VERSION} or later is required` };
  if (compareVersions(version, MIN_VERSION) < 0) return { level: 'refuse', version, message: `mcp-atlassian ${version} is older than ${MIN_VERSION}` };
  return { level: 'ok', version, message: `mcp-atlassian ${version}` };
}

// Environment for a server the tool starts itself: the caller's environment (that is where the
// credentials come from), with the server's own space allow-list narrowed to the inbox if unset.
export function serverEnv(inbox, env = process.env) {
  const out = { ...env };
  if (!out.CONFLUENCE_SPACES_FILTER) out.CONFLUENCE_SPACES_FILTER = inbox;
  return out;
}

function expandEnv(value, env) {
  return String(value).replace(/\$\{(\w+)\}/g, (_, k) => {
    if (env[k] === undefined) throw new Error(`server.headers refers to unset environment variable ${k}`);
    return env[k];
  });
}

// Removes values of secret-looking environment variables from text before it is printed.
export function redact(text, env = process.env) {
  let out = text;
  for (const [k, v] of Object.entries(env)) {
    if (v && v.length >= 6 && /TOKEN|PASSWORD|SECRET|PAT\b|KEY/i.test(k)) out = out.split(v).join('***');
  }
  return out;
}

export async function connect(server, { inbox, env = process.env, log = () => {} } = {}) {
  if (!server) throw new Error('the rules file has no `server:` section; publish needs one');
  let versionOutput = null;
  let transport;
  let stderrTail = '';
  if (server.command) {
    const childEnv = serverEnv(inbox, env);
    if (childEnv.CONFLUENCE_SPACES_FILTER !== inbox) {
      log(`warning: CONFLUENCE_SPACES_FILTER is "${childEnv.CONFLUENCE_SPACES_FILTER}", not the inbox "${inbox}"`);
    }
    const v = spawnSync(server.command, [...(server.args || []), '--version'], { env: childEnv, encoding: 'utf8', timeout: 120000 });
    versionOutput = `${v.stdout || ''}\n${v.stderr || ''}`;
    transport = new StdioClientTransport({ command: server.command, args: server.args || [], env: childEnv, stderr: 'pipe' });
    // Server logs are kept, not printed (they may echo settings); the tail is shown if the start fails.
    transport.stderr?.on('data', (d) => { stderrTail = (stderrTail + d).slice(-1500); });
  } else {
    const headers = Object.fromEntries(Object.entries(server.headers || {}).map(([k, v]) => [k, expandEnv(v, env)]));
    transport = new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers } });
  }
  const client = new Client({ name: 'confluence-inbox', version: '0.1.0' });
  try {
    await client.connect(transport);
  } catch (e) {
    const tail = redact(stderrTail, env);
    throw new Error(`could not connect to the MCP server: ${e.message}${tail ? `\n--- server stderr (tail) ---\n${tail}` : ''}`);
  }
  const serverInfo = client.getServerVersion();
  const verdict = judgeVersion(detectVersion({ versionOutput, serverInfo }));

  async function call(name, args) {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    if (res.isError) throw new Error(`${name} failed: ${text.slice(0, 500)}`);
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(`${name} returned something that is not JSON: ${text.slice(0, 200)}`); }
    if (data && !Array.isArray(data) && typeof data.error === 'string') throw new Error(`${name} failed: ${data.error}`);
    return data;
  }

  async function checkTools() {
    const { tools } = await client.listTools();
    const problems = [];
    for (const [name, required] of Object.entries(NEEDED_TOOLS)) {
      const t = tools.find((x) => x.name === name);
      if (!t) { problems.push(`missing tool ${name}`); continue; }
      const req = t.inputSchema?.required || [];
      const props = Object.keys(t.inputSchema?.properties || {});
      for (const r of new Set([...required, ...SENT_PARAMS[name]])) if (!props.includes(r)) problems.push(`${name} has no parameter ${r}`);
      for (const r of req) if (!required.includes(r)) problems.push(`${name} requires ${r}, which this tool does not send`);
    }
    return { problems, names: tools.map((t) => t.name) };
  }

  return { client, call, serverInfo, verdict, checkTools, close: () => client.close() };
}
