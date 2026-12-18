'use strict';
// Builds out/ for manual packaging: backend code plus its production node_modules.
// node scripts/build.js        shippable build (no dev trigger code)
// node scripts/build.js --dev  includes src/devtrigger.js
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const src = path.join(root, 'src');
const out = path.join(root, 'out');
const dev = process.argv.includes('--dev');
if (!fs.existsSync(path.join(src, 'node_modules'))) execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: src, stdio: 'inherit' });
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
for (const f of fs.readdirSync(src)) {
  if (!f.endsWith('.js') && f !== 'package.json') continue;
  if (f === 'devtrigger.js' && !dev) continue;
  fs.copyFileSync(path.join(src, f), path.join(out, f));
}
fs.cpSync(path.join(src, 'lib'), path.join(out, 'lib'), { recursive: true });
fs.cpSync(path.join(src, 'node_modules'), path.join(out, 'node_modules'), { recursive: true, dereference: true });
console.log('built out/', dev ? '(with dev trigger)' : '(shippable)');
