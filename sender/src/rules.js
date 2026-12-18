// Decides for one repository path which rule applies. First matching rule wins.
import picomatch from 'picomatch';

const cache = new Map();
function matcher(glob) {
  if (!cache.has(glob)) cache.set(glob, picomatch(glob, { dot: true }));
  return cache.get(glob);
}

// Returns { rule, publish, audience, title, parent } or null when no rule names the file.
export function matchRule(rules, filePath) {
  for (const rule of rules) {
    if ([].concat(rule.files).some((g) => matcher(g)(filePath))) {
      if (rule.publish === false) return { rule, publish: false };
      return { rule, publish: true, audience: rule.audience, title: rule.title, parent: rule.parent };
    }
  }
  return null;
}

export const isMarkdown = (p) => /\.(md|markdown)$/i.test(p);
