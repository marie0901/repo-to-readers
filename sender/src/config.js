// Loads and checks the rules file `.confluence-inbox.yml`.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { PRESETS, PRESET_NAMES } from './presets.js';

export const RULES_FILE = '.confluence-inbox.yml';
const TOP_KEYS = ['version', 'inbox', 'source', 'preset', 'rules', 'server'];
const RULE_KEYS = ['files', 'audience', 'publish', 'title', 'parent'];
const SERVER_KEYS = ['command', 'args', 'url', 'headers'];

const fail = (msg) => { throw new Error(`${RULES_FILE}: ${msg}`); };

export function loadConfig(repoDir, file = RULES_FILE) {
  const full = path.resolve(repoDir, file);
  if (!fs.existsSync(full)) fail(`not found in ${repoDir} (run \`confluence-inbox init\`)`);
  return parseConfig(fs.readFileSync(full, 'utf8'));
}

export function parseConfig(text) {
  const raw = YAML.parse(text) ?? {};
  if (typeof raw !== 'object' || Array.isArray(raw)) fail('must be a mapping');
  for (const k of Object.keys(raw)) if (!TOP_KEYS.includes(k)) fail(`unknown field "${k}"`);
  if (raw.version !== undefined && raw.version !== 1) fail('version must be 1');

  // May be left empty while rules are being written; publish refuses to run without it.
  if (raw.inbox != null && (typeof raw.inbox !== 'string' || !/^~?[A-Za-z0-9_]+$/.test(raw.inbox))) fail('inbox must be a Confluence space key');
  if (raw.source !== undefined && (typeof raw.source !== 'string' || /^\w+:\/\//.test(raw.source) || raw.source.includes(' :: '))) {
    fail('source must be host and path without a scheme, e.g. github.com/acme/shop');
  }

  const presets = raw.preset === undefined || raw.preset === 'none' ? [] : [].concat(raw.preset);
  for (const p of presets) if (!PRESET_NAMES.includes(p)) fail(`unknown preset "${p}" (known: ${PRESET_NAMES.join(', ')}, none)`);

  const own = raw.rules ?? [];
  if (!Array.isArray(own)) fail('rules must be a list');
  own.forEach((r, i) => checkRule(r, `rules[${i}]`));

  const rules = [
    ...own.map((r, i) => ({ ...r, origin: `rules[${i}]` })),
    ...presets.flatMap((p) => PRESETS[p].map((r, i) => ({ ...r, origin: `preset ${p}[${i}]` }))),
  ];

  const server = raw.server ?? null;
  if (server !== null) {
    if (typeof server !== 'object') fail('server must be a mapping');
    for (const k of Object.keys(server)) if (!SERVER_KEYS.includes(k)) fail(`unknown field "server.${k}"`);
    if (!!server.command === !!server.url) fail('server needs exactly one of command or url');
    if (server.args !== undefined && !(Array.isArray(server.args) && server.args.every((a) => typeof a === 'string'))) fail('server.args must be a list of strings');
  }

  return { inbox: raw.inbox ?? null, source: raw.source ?? null, presets, rules, server };
}

function checkRule(r, where) {
  if (!r || typeof r !== 'object') fail(`${where} must be a mapping`);
  for (const k of Object.keys(r)) if (!RULE_KEYS.includes(k)) fail(`unknown field "${where}.${k}"`);
  const files = [].concat(r.files ?? []);
  if (!files.length || !files.every((f) => typeof f === 'string' && f)) fail(`${where}.files must be a glob or a list of globs`);
  if (r.publish === false) {
    if (r.audience !== undefined) fail(`${where}: give either audience or publish: false`);
  } else {
    if (r.publish !== undefined && r.publish !== true) fail(`${where}.publish must be true or false`);
    if (typeof r.audience !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(r.audience)) fail(`${where}.audience must be a label like "product" (lowercase letters, digits, - and _)`);
  }
  if (r.title !== undefined && typeof r.title !== 'string') fail(`${where}.title must be a string`);
  if (r.parent !== undefined && (typeof r.parent !== 'string' || !r.parent || r.publish === false)) fail(`${where}.parent must be the path of another published file, e.g. "{dirpath}/README.md"`);
}
