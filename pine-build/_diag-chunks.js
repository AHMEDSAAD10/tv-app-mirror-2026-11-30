// Cumulative chunk test for moon-phases.getLastNewMoon.
'use strict';
const fs = require('fs');
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');
const src = fs.readFileSync('scripts/moon-phases.pine', 'utf8').split('\n');
const H = ['//@version=6', 'indicator("m", "m", true)'];
const STUB = ['year(t) =>', '    2024', 'dayofyear(t) =>', '    100', 'getUNIXTimeFromJD(j) =>', '    j'];
const header = src[42];
const B = src.slice(43, 88);
const C1 = B.slice(0, 4);      // _year..int moonPhase
const C2 = B.slice(7, 13);     // if/else
const C3 = [B[14], B[17], B[19], B[21]];  // t, anomalySun, anomalyMoon, f
const C4 = B.slice(22, 35);    // dev continuation
const C5 = B.slice(36, 39);    // julianDate, timeLastMoonPhase x2
const C6 = B.slice(40, 44);    // moonPhaseAdjusted etc.
const tail = [B[44]];
function emits(lines) {
  let res;
  try { res = transpiler.transpileToStandaloneFactory([...H, ...STUB, header, ...lines, '', '[a, b] = getLastNewMoon(1)', 'plot(a)'].join('\n'), 'cc_' + lines.length + '_' + Math.abs(lines.join('').length), 'probe'); }
  catch (e) { return 'THROW ' + e.message.slice(0, 50); }
  if (!res.success) return 'FAIL';
  return res.factoryCode.includes('function getLastNewMoon(') ? 'YES' : 'no';
}
const cum = [];
const names = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'tail'];
const chunks = [C1, C2, C3, C4, C5, C6, tail];
for (let i = 0; i < chunks.length; i++) {
  cum.push(...chunks[i]);
  console.log('C1..' + names[i], '->', emits(cum));
}
// C1 alone + tail
console.log('C1+tail ->', emits([...C1, ...tail]));
console.log('C1+C2+tail ->', emits([...C1, ...C2, ...tail]));
console.log('C1+C2+C3+tail ->', emits([...C1, ...C2, ...C3, ...tail]));
console.log('C1+C2+C3+C5+tail ->', emits([...C1, ...C2, ...C3, ...C5, ...tail]));
console.log('C1+C2+C3+C6+tail ->', emits([...C1, ...C2, ...C3, ...C6, ...tail]));
console.log('C1+C2+C3+C5+C6+tail ->', emits([...C1, ...C2, ...C3, ...C5, ...C6, ...tail]));
