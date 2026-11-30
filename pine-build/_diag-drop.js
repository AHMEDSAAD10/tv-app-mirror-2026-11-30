// Diagnose the silent drop: report transpile result keys + bisect
// moon-phases.getLastNewMoon by removing suspicious constructs.
'use strict';
const fs = require('fs');
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');

function emitted(code, name) { return code.includes('function ' + name + '('); }
function transpile(pine, tag) {
  let res;
  try { res = transpiler.transpileToStandaloneFactory(pine, 'dd_' + tag, 'probe'); }
  catch (e) { return { err: 'THROW ' + e.message.slice(0, 100) }; }
  if (!res.success) return { err: 'FAIL ' + String(res.error).slice(0, 100) };
  return { code: res.factoryCode, res: res };
}
function check(label, pine) {
  const r = transpile(pine, label.replace(/\W/g, '_'));
  if (r.err) { console.log(label.padEnd(38), r.err); return; }
  console.log(label.padEnd(38), 'emits getLastNewMoon=' + emitted(r.code, 'getLastNewMoon'));
}

const src = fs.readFileSync('scripts/moon-phases.pine', 'utf8').split('\n');
const H = ['//@version=6', 'indicator("m", "m", true)'];
// stubs for the helpers it calls
const STUB = [
  'year(t) =>', '    2024',
  'dayofyear(t) =>', '    100',
  'getUNIXTimeFromJD(j) =>', '    j',
];
const def = src.slice(42, 88);   // L43..L88
check('full def', [...H, ...STUB, ...def].join('\n'));
// remove the dev continuation block (L66..L78 => indices 65..77)
const noDev = def.filter(function (_, i) { return !(i >= 65 && i <= 77); });
check('without dev block', [...H, ...STUB, ...noDev].join('\n'));
// remove the if/else (L51..L56 => indices 50..55)
const noIfElse = def.filter(function (_, i) { return !(i >= 50 && i <= 55); });
check('without if/else', [...H, ...STUB, ...noIfElse].join('\n'));
// remove tuple return (last line)
const noTuple = def.slice(0, def.length - 1);
check('without tuple return', [...H, ...STUB, ...noTuple].join('\n'));
// print res keys once
const r = transpile([...H, ...STUB, ...def].join('\n'), 'keys');
if (r.res) console.log('res keys:', Object.keys(r.res).join(', '));
