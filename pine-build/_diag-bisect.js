// Remove one body line at a time from moon-phases.getLastNewMoon and report
// which removal makes the def emit (finds the offending construct).
'use strict';
const fs = require('fs');
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');
const src = fs.readFileSync('scripts/moon-phases.pine', 'utf8').split('\n');
const H = ['//@version=6', 'indicator("m", "m", true)'];
const STUB = ['year(t) =>', '    2024', 'dayofyear(t) =>', '    100', 'getUNIXTimeFromJD(j) =>', '    j'];
const header = src[42];              // getLastNewMoon(_time) =>
const body = src.slice(43, 88);      // L44..L88
function emits(lines) {
  let res;
  try { res = transpiler.transpileToStandaloneFactory([...H, ...STUB, header, ...lines, '', '[a, b] = getLastNewMoon(1)', 'plot(a)'].join('\n'), 'bis_' + lines.length, 'probe'); }
  catch (e) { return 'THROW'; }
  if (!res.success) return 'FAIL';
  return res.factoryCode.includes('function getLastNewMoon(') ? 'YES' : 'no';
}
console.log('baseline (' + body.length + ' lines):', emits(body));
for (let i = 0; i < body.length; i++) {
  const test = body.slice(0, i).concat(body.slice(i + 1));
  if (emits(test) === 'YES') console.log('  removing L' + (44 + i) + ' -> emits: ' + JSON.stringify(body[i]));
}
