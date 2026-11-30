// Print all emitted `function <name>(` declarations + occurrences of a needle.
'use strict';
const fs = require('fs');
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');
const file = process.argv[2];
const needle = process.argv[3] || '';
const src = fs.readFileSync('scripts/' + file, 'utf8');
const res = transpiler.transpileToStandaloneFactory(src, 'one_' + file.replace(/\W/g, '_'), file);
if (!res.success) { console.log('transpile FAIL:', String(res.error).slice(0, 200)); process.exit(0); }
const code = res.factoryCode;
const names = [];
const re = /function\s+([A-Za-z_$][\w$]*)\s*\(/g;
let m;
while ((m = re.exec(code))) names.push(m[1]);
console.log('emitted function names (' + names.length + '):', Array.from(new Set(names)).join(', '));
if (needle) {
  let i = -1, n = 0;
  while ((i = code.indexOf(needle, i + 1)) >= 0 && n < 6) {
    n++;
    console.log('--- "' + needle + '" @' + i + ': ' + code.slice(Math.max(0, i - 160), i + 120).replace(/\n/g, ' | '));
  }
  if (!n) console.log('needle "' + needle + '" absent');
}
