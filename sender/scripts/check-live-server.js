#!/usr/bin/env node
// Starts a real mcp-atlassian with placeholder settings (no credentials, a URL that cannot resolve)
// and checks, without calling any tool, that this client connects, reads the version and finds the
// tools and required parameters it relies on.
// Usage: node scripts/check-live-server.js /path/to/venv/bin/mcp-atlassian
import { connect, NEEDED_TOOLS } from '../src/mcp.js';

const command = process.argv[2];
if (!command) { console.error('usage: check-live-server.js <path to mcp-atlassian>'); process.exit(2); }

const env = {
  PATH: process.env.PATH, HOME: process.env.HOME,
  CONFLUENCE_URL: 'https://placeholder.invalid/wiki',
  CONFLUENCE_USERNAME: 'placeholder@example.invalid',
  CONFLUENCE_API_TOKEN: 'placeholder',
  CONFLUENCE_SPACES_FILTER: 'INBOX',
};
const conn = await connect({ command, args: [] }, { inbox: 'INBOX', env, log: console.error });
try {
  console.log('serverInfo:', JSON.stringify(conn.serverInfo));
  console.log('version verdict:', conn.verdict.level, '-', conn.verdict.message);
  const { tools } = await conn.client.listTools();
  for (const name of Object.keys(NEEDED_TOOLS)) {
    const t = tools.find((x) => x.name === name);
    console.log(`${name}: ${t ? `required ${JSON.stringify(t.inputSchema.required || [])}, params ${Object.keys(t.inputSchema.properties || {}).join(', ')}` : 'MISSING'}`);
  }
  const { problems } = await conn.checkTools();
  console.log(problems.length ? `PROBLEMS: ${problems.join('; ')}` : 'all needed tools and required parameters match');
  process.exitCode = problems.length || conn.verdict.level !== 'ok' ? 1 : 0;
} finally {
  await conn.close();
}
