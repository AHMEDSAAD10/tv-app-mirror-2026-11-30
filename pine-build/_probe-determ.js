// Determinism probe: does transpiling the same source repeatedly (in one
// process) yield the same set of emitted defs?
'use strict';
const fs = require('fs');
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');
const src = fs.readFileSync('scripts/moon-phases.pine', 'utf8');
function run(tag) {
  const res = transpiler.transpileToStandaloneFactory(src, 'det_' + tag, 'moon');
  if (!res.success) return tag + ': FAIL ' + String(res.error).slice(0, 60);
  return tag + ': getLastNewMoon=' + res.factoryCode.includes('function getLastNewMoon(');
}
for (let i = 0; i < 4; i++) console.log(run('same' + i));
// now interleave with another script
const zsrc = fs.readFileSync('scripts/zigzag.pine', 'utf8');
const z1 = transpiler.transpileToStandaloneFactory(zsrc, 'z1', 'zz');
console.log('zigzag first: tryFindPivot=' + (z1.success && z1.factoryCode.includes('function tryFindPivot(')));
console.log(run('after-z'));
