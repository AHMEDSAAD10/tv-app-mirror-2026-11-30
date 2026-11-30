// chart.point in annotations / generics.
'use strict';
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');
function defsEmitted(code) {
  const s = new Set(); const re = /function\s+([A-Za-z_$][\w$]*)\s*\(/g; let m;
  while ((m = re.exec(code))) s.add(m[1]);
  return s;
}
function check(name, pine, want) {
  let res;
  try { res = transpiler.transpileToStandaloneFactory(pine, 'cp_' + name.replace(/\W/g, '_'), 'probe'); }
  catch (e) { console.log(name.padEnd(40), 'THROW:', e.message.slice(0, 80)); return; }
  if (!res.success) { console.log(name.padEnd(40), 'FAIL:', String(res.error).slice(0, 90)); return; }
  const emitted = defsEmitted(res.factoryCode);
  console.log(name.padEnd(40), want.map(function (w) { return w + '=' + emitted.has(w); }).join(' '));
}
const H = ['//@version=6', 'indicator("m", "m", true)'];
check('var chart.point[] + array.new<>', [...H,
  'f() =>', '    var chart.point[] xs = array.new<chart.point>()', '    array.size(xs)',
  'plot(f())',
].join('\n'), ['f']);
check('var point[] (UDT)', [...H,
  'type P', '    float v',
  'f() =>', '    var P[] xs = array.new<P>()', '    array.size(xs)',
  'plot(f())',
].join('\n'), ['f']);
check('func returns UDT then assign', [...H,
  'type P', '    float v', '    float t',
  'mk() =>', '    P.new(1.0, 2.0)',
  'f() =>', '    P p = mk()', '    p.v',
  'plot(f())',
].join('\n'), ['mk', 'f']);
check('var point na then reassign', [...H,
  'type P', '    float v',
  'f() =>', '    var P p = na', '    p := P.new(2.0)', '    p.v',
  'plot(f())',
].join('\n'), ['f']);
