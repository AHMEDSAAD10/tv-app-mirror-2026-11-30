// Dump how the transpiler emits the real failing function defs.
'use strict';
const fs = require('fs');
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');

function showDef(factoryCode, fnName, ctx) {
  const marker = 'function ' + fnName + '(';
  const i = factoryCode.indexOf(marker);
  if (i < 0) { console.log('  [def "' + fnName + '" NOT EMITTED]'); return; }
  console.log('  emitted @' + i + ':');
  console.log('  ' + factoryCode.slice(i, i + 500).replace(/\n/g, '\n  '));
}
function showSource(src, fnName) {
  const re = new RegExp('^' + fnName + '\\b[^\\n]*', 'm');
  const m = re.exec(src);
  console.log('  source def: ' + (m ? m[0].slice(0, 220) : '(not found)'));
}

for (const f of ['24-hour-volume', 'chandelier-exit', 'aroon-oscillator']) {
  const file = 'scripts/' + f + '.pine';
  const src = fs.readFileSync(file, 'utf8');
  const name = f === '24-hour-volume' ? '24-hour volume' : f;
  const res = transpiler.transpileToStandaloneFactory(src, 'd_' + f, name);
  console.log('=== ' + f + ' === transpile ' + (res.success ? 'OK (' + res.factoryCode.length + ' B)' : 'FAIL: ' + res.error));
  if (!res.success) continue;
  for (const fn of ['__getSeries_whenSince', '__getSeries_rollOnTimeWhen', '__ta_chandelier', 'maintainArray', 'calcAverageByTime']) {
    if (new RegExp('^' + fn + '\\b', 'm').test(src)) {
      showSource(src, fn);
      showDef(res.factoryCode, fn);
    }
  }
  fs.writeFileSync('_emit-' + f + '.js', res.factoryCode, 'utf8');
}
