// Dump the compiledScript BODY of the 'typed' probe + kaufman's real emission.
'use strict';
const fs = require('fs');
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');

function bodyOf(factoryCode) {
  const i = factoryCode.indexOf('compiledScript = function(');
  const j = factoryCode.indexOf('compiledScript(', i + 10);
  return factoryCode.slice(i, j > 0 ? j : i + 3000);
}

// typed probe
const typed = ['//@version=6', 'indicator("m", "m", true)', 'f(series int length) =>', '    length * 2', 'plot(f(21))'].join('\n');
const r1 = transpiler.transpileToStandaloneFactory(typed, 'd_typed', 'probe');
console.log('=== typed compiledScript body ===');
console.log(bodyOf(r1.factoryCode).slice(0, 2200));

// kaufman real source
console.log('\n=== kaufman source head ===');
const ksrc = fs.readFileSync('scripts/kaufman-039-s-adaptive-moving-average.pine', 'utf8');
console.log(ksrc.slice(0, 1400));
const rk = transpiler.transpileToStandaloneFactory(ksrc, 'd_kauf', 'KAMA');
if (rk.success) {
  const b = bodyOf(rk.factoryCode);
  console.log('\n=== kaufman compiledScript body (first 1500) ===');
  console.log(b.slice(0, 1500));
  // count _series_result decls and show enclosing function names
  let idx = -1, n = 0;
  while ((idx = rk.factoryCode.indexOf('const _series_result', idx + 1)) >= 0) {
    n++;
    const before = rk.factoryCode.slice(Math.max(0, idx - 400), idx);
    const fnMatch = before.match(/function\s+([\w$]+)\s*\(/g);
    console.log('decl #' + n + ' @' + idx + ' enclosing-fns(tail):', fnMatch ? fnMatch.slice(-1).join('') : 'none');
  }
} else {
  console.log('kaufman transpile FAIL:', rk.error);
}
