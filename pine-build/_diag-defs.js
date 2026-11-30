// For a set of scripts: transpile and report, for every source def, how (or
// whether) it is emitted in the factory.
'use strict';
const fs = require('fs');
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');

const defLineRe = /^(?:export[ \t]+)?(?:method[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*\(/;
function defsOf(src) {
  const out = [];
  for (const line of src.split('\n')) {
    const m = defLineRe.exec(line);
    if (!m || !/=>[ \t]*$/.test(line)) continue;
    out.push(m[1]);
  }
  return out;
}
function howEmitted(code, name) {
  return {
    normal: code.includes('function ' + name + '('),
    pine: code.includes('function _pine_' + name + '('),
    constFn: code.includes('const ' + name + ' = ') || code.includes(name + ' = function'),
  };
}
const files = process.argv.slice(2);
for (const f of files) {
  const src = fs.readFileSync('scripts/' + f, 'utf8');
  let res;
  try { res = transpiler.transpileToStandaloneFactory(src, 'd_' + f.replace(/\W/g, '_'), f); }
  catch (e) { console.log('=== ' + f + ' === THROW: ' + e.message.slice(0, 120)); continue; }
  console.log('=== ' + f + ' === transpile ' + (res.success ? 'OK' : 'FAIL: ' + String(res.error).slice(0, 100)));
  if (!res.success) continue;
  const uniq = Array.from(new Set(defsOf(src)));
  const missing = [];
  for (const d of uniq) {
    const h = howEmitted(res.factoryCode, d);
    if (!h.normal && !h.pine && !h.constFn) missing.push(d);
    else if (!h.normal) console.log('   ' + d + ' -> ' + JSON.stringify(h));
  }
  console.log('   defs: ' + uniq.length + ', not emitted: ' + (missing.length ? missing.join(', ') : 'NONE'));
}
