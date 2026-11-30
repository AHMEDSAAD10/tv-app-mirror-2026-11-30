// label.get_text support probe
'use strict';
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');
const pine = [
  '//@version=6',
  'indicator("m", "m", true)',
  'var label la = na',
  'if barstate.islast',
  '    la := label.new(bar_index, close, "txt")',
  's = label.get_text(la)',
  'plot(1)',
].join('\n');
const r = transpiler.transpileToStandaloneFactory(pine, 'lblprobe', 'probe');
console.log('transpile:', r.success ? 'OK' : 'FAIL ' + r.error);
if (r.success) {
  const i = r.factoryCode.indexOf('get_text');
  console.log('emitted get_text context:', i >= 0 ? r.factoryCode.slice(i - 140, i + 100).replace(/\n/g, ' | ') : 'NOT EMITTED (bare)');
}
