#!/usr/bin/env node
// confluence-inbox: publishes a repository's documents to the Confluence inbox space through an
// approved Atlassian MCP server. Commands: init, plan, render, publish.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, RULES_FILE } from '../src/config.js';
import { openRepo } from '../src/repo.js';
import { buildPages, offlinePlan } from '../src/plan.js';
import { publish } from '../src/publish.js';
import { init } from '../src/init.js';

const USAGE = `Usage: confluence-inbox <command> [options]

Commands:
  init      detect the spec workflow and write a starter ${RULES_FILE} (never overwrites)
  plan      list the pages the rules name and what would be sent; contacts nothing
  render    write the exact inbox pages into a folder (--out)
  publish   create, update or retire inbox pages through the MCP server

Options:
  --dir <path>       repository folder (default: current folder)
  --config <file>    rules file, relative to --dir (default: ${RULES_FILE})
  --source <id>      repository identity, overrides the rules file and the git remote
  --commit <sha>     commit to report for every file (default: from Git)
  --json             machine-readable output (plan, publish)
  --since <ref>      plan: classify pages as create/update/unchanged/delete from Git history since <ref>
  --out <dir>        render: target folder
  --inbox <key>      init: inbox space key to write into the starter file
  --dry-run          publish: read the inbox and print the actions, write nothing
  --allow-dirty      publish: allow files with uncommitted changes
`;

const OPTIONS = {
  dir: { type: 'string' }, config: { type: 'string' }, source: { type: 'string' }, commit: { type: 'string' },
  json: { type: 'boolean' }, since: { type: 'string' }, out: { type: 'string' }, inbox: { type: 'string' },
  'dry-run': { type: 'boolean' }, 'allow-dirty': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
};

const pad = (s, n) => String(s ?? '').padEnd(n);

async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (e) {
    process.stderr.write(`${e.message}\n\n${USAGE}`);
    return 2;
  }
  const { values: o, positionals } = parsed;
  const command = positionals[0];
  if (o.help || !command) { process.stdout.write(USAGE); return command || o.help ? 0 : 2; }
  const dir = path.resolve(o.dir || '.');
  const out = (s) => process.stdout.write(`${s}\n`);
  const err = (s) => process.stderr.write(`${s}\n`);

  if (command === 'init') {
    const repo = openRepo(dir);
    const r = init(dir, { inbox: o.inbox, source: o.source || repo.source() });
    if (!r.written) { err(`${RULES_FILE} already exists in ${dir}; left unchanged.`); return 1; }
    const left = r.found.filter((p) => !r.presets.includes(p) && !(p === 'rfcs' && r.presets.includes('docs-repo')));
    out(`Wrote ${r.file} (preset: ${r.presets.join(', ') || 'none'}). Adjust the rules, then run \`confluence-inbox plan\`.`);
    if (left.length) out(`Found working specs (${left.join(', ')}): they stay in Git unless you name the preset in the rules file.`);
    return 0;
  }

  const config = loadConfig(dir, o.config);
  const repo = openRepo(dir, { commit: o.commit });

  if (command === 'plan') {
    const { source, pages, skipped } = buildPages(config, repo, { source: o.source });
    const rows = offlinePlan(config, source, pages, o.since ? repo.changesSince(o.since) : null);
    const byPath = new Map(pages.map((p) => [p.path, p]));
    if (o.json) {
      out(JSON.stringify({
        inbox: config.inbox, source, since: o.since || null,
        pages: rows.map((r) => {
          const p = byPath.get(r.path);
          return p ? { ...r, audienceTitle: p.header.title, commit: p.header.commit, contentHash: p.hash, rule: p.rule, dirty: p.dirty } : r;
        }),
        skipped,
      }, null, 2));
      return 0;
    }
    out(`Inbox space: ${config.inbox ?? '(not set)'}   Source: ${source}${o.since ? `   Since: ${o.since}` : ''}`);
    out(`Inbox titles are "${source} :: <path>". Columns: action, audience, path, title of the audience page.`);
    for (const r of rows) out(`${pad(r.action, 10)} ${pad(r.audience, 10)} ${r.path}${byPath.has(r.path) ? `  "${byPath.get(r.path).header.title}"` : ''}`);
    for (const s of skipped) out(`${pad('skip', 10)} ${pad('', 10)} ${s.path}  (${s.reason})`);
    const dirty = pages.filter((p) => p.dirty).map((p) => p.path);
    if (dirty.length) out(`Uncommitted changes in: ${dirty.join(', ')}`);
    out(`${rows.filter((r) => r.action !== 'unchanged').length} page(s) to send, ${skipped.length} file(s) skipped by rule. Nothing was sent.`);
    if (!o.since) out('Without --since, "publish" means create or update; `publish --dry-run` asks the inbox for the exact actions.');
    return 0;
  }

  if (command === 'render') {
    if (!o.out) { err('render needs --out <dir>'); return 2; }
    const { pages } = buildPages(config, repo, { source: o.source });
    const target = path.resolve(o.out);
    const index = [];
    for (const p of pages) {
      const file = path.join(target, p.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, p.body);
      index.push({ file: p.path, title: p.title, contentHash: p.hash, header: p.header });
    }
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, 'pages.json'), `${JSON.stringify(index, null, 2)}\n`);
    out(`Wrote ${pages.length} page(s) and pages.json to ${target}`);
    return 0;
  }

  if (command === 'publish') {
    const warnings = [];
    const r = await publish(config, repo, {
      source: o.source, dryRun: o['dry-run'], allowDirty: o['allow-dirty'],
      warn: (s) => { warnings.push(s); if (!o.json) err(s); },
    });
    const outcome = new Map(r.results.map((x) => [x.title, x]));
    const rows = r.actions.map((a) => {
      const res = outcome.get(a.title);
      return { action: a.action, title: a.title, id: res?.id ?? a.id ?? null, ok: res ? res.ok : null, error: res?.error, reason: a.reason };
    });
    if (o.json) {
      out(JSON.stringify({ inbox: config.inbox, source: r.source, dryRun: !!o['dry-run'], serverVersion: r.version, warnings, actions: rows }, null, 2));
    } else {
      out(`Inbox space: ${config.inbox}   Source: ${r.source}   Server: mcp-atlassian ${r.version ?? '(version unknown)'}`);
      for (const x of rows) {
        const status = x.ok === false ? `FAILED: ${x.error}` : x.reason ? `(${x.reason})` : '';
        out(`${pad(x.action, 10)} ${x.title} ${status}`.trimEnd());
      }
      const count = (k) => rows.filter((x) => x.action === k).length;
      out(o['dry-run']
        ? `Dry run, nothing written: ${count('create')} to create, ${count('update')} to update, ${count('delete')} to mark deleted, ${count('unchanged')} unchanged.`
        : `${count('create')} created, ${count('update')} updated, ${count('delete')} marked deleted, ${count('unchanged')} unchanged, ${r.failed.length} failed.`);
      const unknown = count('unknown');
      if (unknown) out(`${unknown} inbox page(s) of this source could not be read and were left alone.`);
    }
    return r.failed.length ? 1 : 0;
  }

  err(`unknown command "${command}"\n\n${USAGE}`);
  return 2;
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
  process.stderr.write(`confluence-inbox: ${e.message}\n`);
  process.exitCode = 1;
});
