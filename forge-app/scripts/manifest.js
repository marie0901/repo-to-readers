'use strict';
// node scripts/manifest.js dev   -> adds the development-only web trigger to manifest.yml
// node scripts/manifest.js ship  -> removes it again (the shippable state)
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(__dirname, '..', 'manifest.yml');
const DEV = [
  '    - key: dev-fn # DEVELOPMENT ONLY',
  '      handler: devtrigger.devTrigger',
  '  webtrigger: # DEVELOPMENT ONLY, protected by DEV_TRIGGER_KEY',
  '    - key: dev-trigger',
  '      function: dev-fn',
  '      response:',
  '        type: dynamic',
].join('\n');
const mode = process.argv[2];
let s = fs.readFileSync(file, 'utf8');
s = s.replace(/(    # DEV-BEGIN\n)[\s\S]*?(    # DEV-END\n)/, (m, a, b) => a + (mode === 'dev' ? DEV + '\n' : '') + b);
fs.writeFileSync(file, s);
console.log('manifest.yml is now in', mode === 'dev' ? 'DEV mode (web trigger present)' : 'SHIP mode (no web trigger)');
