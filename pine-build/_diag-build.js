// Build moon-phases.getLastNewMoon up from a minimal body; find the first
// addition that stops the def from being emitted.
'use strict';
const fs = require('fs');
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');
const src = fs.readFileSync('scripts/moon-phases.pine', 'utf8').split('\n');
const H = ['//@version=6', 'indicator("m", "m", true)'];
const STUB = ['year(t) =>', '    2024', 'dayofyear(t) =>', '    100', 'getUNIXTimeFromJD(j) =>', '    j'];
const header = src[42];
const body = src.slice(43, 88);

function emits(lines) {
  let res;
  try { res = transpiler.transpileToStandaloneFactory([...H, ...STUB, header, ...lines, '', '[a, b] = getLastNewMoon(1)', 'plot(a)'].join('\n'), 'bld_' + lines.length, 'probe'); }
  catch (e) { return 'THROW ' + e.message.slice(0, 60); }
  if (!res.success) return 'FAIL ' + String(res.error).slice(0, 70);
  return res.factoryCode.includes('function getLastNewMoon(') ? 'YES' : 'no';
}
// variant: keep selected original line indices (0-based into body)
function keep(idxs, extra) {
  const out = [];
  for (const i of idxs) out.push(body[i]);
  if (extra) out.push(extra);
  return out;
}
const V = {
  'minimal': keep([0, 1, 2], '[0.0, 0.0]'),
  '+ int moonPhase = na': keep([0, 1, 2, 3], '[0.0, 0.0]'),
  '+ typed local + reassign': keep([0, 1, 2, 3, 9, 10, 12, 13], '[0.0, 0.0]'),
  '+ t/anomalies': keep([0, 1, 2, 3, 14, 16, 17]), 
  '+ dev continuation': keep([0, 1, 2, 3, 14, 16, 17, 21, 22, 23, 24, 25, 26, 33], '[0.0, 0.0]'),
  '+ julianDate long': keep([0, 1, 2, 3, 14, 16, 17, 33, 35, 36, 37, 38, 39, 40, 41, 42], '[0.0, 0.0]'),
  'full-ish': body,
};
for (const [name, lines] of Object.entries(V)) {
  console.log(name.padEnd(30), emits(lines));
}
// also: the two typed locals + history reassign alone
console.log('moonPhaseAdjusted history  ', emits([
  '    var int mp = na',
  '    mp := barstate.isfirst ? 1 : mp[1]',
  '    mp',
  '[0.0, 0.0]',
]));
console.log('int decl then := +1        ', emits([
  '    int mp = na',
  '    if close > open',
  '        mp := +1',
  '    else',
  '        mp := -1',
  '    [mp, 0.0]',
]));
