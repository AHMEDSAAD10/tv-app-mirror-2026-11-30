// Emit the factory for a script and show context around each needle.
'use strict';
const fs = require('fs');
const t = require('./node_modules/pine-transpiler/dist/index.cjs');
const file = process.argv[2];
const needles = process.argv.slice(3);
const src = fs.readFileSync('scripts/' + file, 'utf8');
const res = t.transpileToStandaloneFactory(src, 'em_' + file.replace(/\W/g, '_'), file);
if (!res.success) { console.log('FAIL', res.error); process.exit(0); }
const c = res.factoryCode;
for (const n of needles) {
  let i = c.indexOf(n);
  console.log('--- ' + n + ' @' + i);
  if (i >= 0) console.log(c.slice(Math.max(0, i - 260), i + 160).replace(/\n/g, ' | '));
}
console.log('=== main-script region (compiledScript body) ===');
const k = c.indexOf('compiledScript');
if (k >= 0) console.log(c.slice(k, k + 1800).replace(/\n/g, ' | '));