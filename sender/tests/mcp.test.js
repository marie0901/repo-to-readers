import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, detectVersion, judgeVersion, redact, serverEnv } from '../src/mcp.js';

test('version comes from `mcp-atlassian --version`, or from serverInfo only if it names mcp-atlassian', () => {
  assert.equal(detectVersion({ versionOutput: 'mcp-atlassian, version 0.24.8\n' }), '0.24.8');
  // The real 0.24.8 server reports FastMCP's name and version in serverInfo: not usable.
  assert.equal(detectVersion({ serverInfo: { name: 'Atlassian MCP', version: '3.4.13' } }), null);
  assert.equal(detectVersion({ serverInfo: { name: 'mcp-atlassian', version: '0.25.0' } }), '0.25.0');
  assert.equal(detectVersion({}), null);
});

test('older than 0.24.8 is refused, unknown is a warning', () => {
  assert.equal(judgeVersion('0.24.7').level, 'refuse');
  assert.equal(judgeVersion('0.9.99').level, 'refuse');
  assert.equal(judgeVersion('0.24.8').level, 'ok');
  assert.equal(judgeVersion('0.30.0').level, 'ok');
  assert.equal(judgeVersion(null).level, 'warn');
  assert.ok(compareVersions('0.24.10', '0.24.8') > 0);
});

test('a server the tool starts gets the inbox as its space allow-list unless one is set', () => {
  assert.equal(serverEnv('INBOX', { A: '1' }).CONFLUENCE_SPACES_FILTER, 'INBOX');
  assert.equal(serverEnv('INBOX', { CONFLUENCE_SPACES_FILTER: 'X' }).CONFLUENCE_SPACES_FILTER, 'X');
});

test('secret-looking environment values are removed from server output before printing', () => {
  assert.equal(redact('auth failed for tok-123456', { CONFLUENCE_API_TOKEN: 'tok-123456' }), 'auth failed for ***');
  assert.equal(redact('user alice', { CONFLUENCE_USERNAME: 'alice' }), 'user alice');
});
