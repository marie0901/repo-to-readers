// `init`: recognises the spec workflow of a repository and writes a starter rules file.
import fs from 'node:fs';
import path from 'node:path';
import { RULES_FILE } from './config.js';
import { PRESET_MARKERS, AUTO_PRESETS } from './presets.js';

export function detectPresets(root) {
  const at = (p) => path.join(root, p);
  const entries = (p) => (fs.existsSync(at(p)) && fs.statSync(at(p)).isDirectory() ? fs.readdirSync(at(p), { withFileTypes: true }) : []);
  const has = (m) => {
    if (typeof m === 'string') return fs.existsSync(at(m));
    if (m.file) return entries(m.dir).some((d) => d.isFile() && m.file.test(d.name));
    return entries(m.dir).some((d) => d.isDirectory() && fs.existsSync(at(path.join(m.dir, d.name, m.child))));
  };
  return Object.entries(PRESET_MARKERS).filter(([, markers]) => markers.some(has)).map(([name]) => name);
}

// found: every workflow recognised; only those in AUTO_PRESETS are turned on.
export function starterConfig({ presets: found, inbox, source }) {
  const presets = found.filter((p) => AUTO_PRESETS.includes(p));
  const kept = found.filter((p) => !AUTO_PRESETS.includes(p) && !(p === 'rfcs' && presets.includes('docs-repo')));
  const preset = presets.length === 0 ? 'none' : presets.length === 1 ? presets[0] : `[${presets.join(', ')}]`;
  return `# Rules for confluence-inbox: which documents of this repository are published to the
# Confluence inbox space, and for which audience. Reference: sender/README.md.
version: 1

# Key of the Confluence inbox space. The tool writes nowhere else.
inbox: ${inbox || '  # TODO: the inbox space key; publish refuses to run without it'}

# Identity of this repository in page titles ("<source> :: <path>"). Default: the git remote "origin".
${source ? `# source: ${source}` : '# source: github.com/acme/shop'}

# Default rules. docs-repo is for a repository that holds only documents meant for readers outside
# engineering: prd/ and rfcs/ go to the audience "product", support/ to "support".
# The others (kiro, spec-kit, openspec, bmad, prd-tasks, superpowers, rfcs) publish the requirements
# and design files a team and its coding agents work from. Those normally stay in Git, so they are
# never turned on for you. A list of presets is allowed.
${kept.length ? `# Found here and left in Git: ${kept.join(', ')}.\n` : ''}preset: ${preset}

# Your own rules, checked before the preset; the first rule that matches a file wins.
# A file that no rule names is never sent.
# No workflow has a fixed place for guides written for customer support: name yours here.
rules: []
#  - files: docs/support/**/*.md
#    audience: support
#    title: "Support: {heading}"
#  - files: docs/internal/**
#    publish: false

# How to reach the approved Atlassian MCP server (mcp-atlassian 0.24.8 or later).
# Its credentials come from the environment (CONFLUENCE_URL, CONFLUENCE_USERNAME, CONFLUENCE_API_TOKEN),
# never from this file.
server:
  command: uvx
  args: ["mcp-atlassian@0.24.8"]
#  url: http://localhost:9000/mcp
`;
}

// Returns { written: boolean, file, presets (turned on), found (recognised) }.
export function init(root, { inbox, source } = {}) {
  const file = path.join(root, RULES_FILE);
  const presets = detectPresets(root);
  if (fs.existsSync(file)) return { written: false, file, presets: presets.filter((p) => AUTO_PRESETS.includes(p)), found: presets };
  fs.writeFileSync(file, starterConfig({ presets, inbox, source }), { flag: 'wx' });
  return { written: true, file, presets: presets.filter((p) => AUTO_PRESETS.includes(p)), found: presets };
}
