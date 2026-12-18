// What the tool reads from the repository: its files, its identity (source) and commits.
// Works in a Git checkout (tracked files only) and, for tests and inspection, in a plain folder.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function git(dir, args) {
  try {
    return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    throw new Error(`git ${args.join(' ')}: ${(e.stderr || e.message).trim().split('\n')[0]}`);
  }
}

export function isGitRepo(dir) {
  try { return git(dir, ['rev-parse', '--is-inside-work-tree']) === 'true'; } catch { return false; }
}

// git@github.com:acme/shop.git, https://user@github.com/acme/shop.git, ssh://git@host:22/a/b -> host/path
export function sourceFromRemote(url) {
  if (!url) return null;
  let s = url.trim();
  const scp = s.match(/^[\w.-]+@([^:/]+):(.+)$/);
  if (scp) s = `${scp[1]}/${scp[2]}`;
  else {
    try {
      const u = new URL(s);
      s = `${u.hostname}${u.pathname}`;
    } catch { return null; }
  }
  return s.replace(/\.git$/, '').replace(/\/+$/, '').replace(/\/{2,}/g, '/');
}

function walk(root, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(root, p));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

/**
 * Opens a repository folder.
 * opts.commit: commit to report for every file (plain folders; also overrides Git).
 */
export function openRepo(dir, opts = {}) {
  const root = path.resolve(dir);
  const inGit = isGitRepo(root);
  let dirty = new Set();
  if (inGit) {
    const status = git(root, ['status', '--porcelain', '--no-renames', '-z']).split('\0').filter(Boolean);
    dirty = new Set(status.map((l) => l.slice(3)));
  }
  return {
    root,
    git: inGit,
    files() {
      const list = inGit ? git(root, ['ls-files', '-z']).split('\0').filter(Boolean) : walk(root);
      return list.filter((p) => fs.existsSync(path.join(root, p))).sort();
    },
    read: (p) => fs.readFileSync(path.join(root, p), 'utf8'),
    source() {
      if (!inGit) return null;
      try { return sourceFromRemote(git(root, ['remote', 'get-url', 'origin'])); } catch { return null; }
    },
    // Last commit that touched the file (so an untouched file keeps its header and is not rewritten).
    commitOf(p) {
      if (opts.commit) return opts.commit;
      if (!inGit) return 'uncommitted';
      const c = git(root, ['log', '-1', '--format=%H', '--', p]).slice(0, 12);
      if (!c) return 'uncommitted';
      return dirty.has(p) ? `${c}-dirty` : c;
    },
    // Date (YYYY-MM-DD) and subject of the last commit that touched the file, for the reader of the
    // audience page: { changed, change } or {} when there is no commit to name.
    lastChange(p) {
      if (opts.commit || !inGit || dirty.has(p)) return {};
      const out = git(root, ['log', '-1', '--format=%ad%x00%s', '--date=short', '--', p]);
      if (!out) return {};
      const [changed, subject] = out.split('\0');
      const change = (subject || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      return change ? { changed, change } : { changed };
    },
    head() {
      if (opts.commit) return opts.commit;
      if (!inGit) return 'uncommitted';
      try { return git(root, ['rev-parse', 'HEAD']).slice(0, 12); } catch { return 'uncommitted'; }
    },
    isDirty: (p) => dirty.has(p),
    // For `plan --since <ref>`: { path: 'A'|'M'|'D' } between ref and HEAD.
    changesSince(ref) {
      if (!inGit) throw new Error('--since needs a Git repository');
      const out = git(root, ['diff', '--name-status', '--no-renames', '-z', ref, 'HEAD']).split('\0').filter(Boolean);
      const changes = {};
      for (let i = 0; i + 1 < out.length; i += 2) changes[out[i + 1]] = out[i][0];
      return changes;
    },
  };
}
