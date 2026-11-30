// Nail down why __own_update is silently dropped: no-space `()=>`, and the
// `var chart.point[]` annotation.
'use strict';
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');
function defsEmitted(code) {
  const s = new Set(); const re = /function\s+([A-Za-z_$][\w$]*)\s*\(/g; let m;
  while ((m = re.exec(code))) s.add(m[1]);
  return s;
}
function check(name, pine, want) {
  let res;
  try { res = transpiler.transpileToStandaloneFactory(pine, 'ns_' + name.replace(/\W/g, '_'), 'probe'); }
  catch (e) { console.log(name.padEnd(34), 'THROW:', e.message.slice(0, 80)); return; }
  if (!res.success) { console.log(name.padEnd(34), 'FAIL:', String(res.error).slice(0, 90)); return; }
  const emitted = defsEmitted(res.factoryCode);
  const got = want.map(function (w) { return w + '=' + emitted.has(w); }).join(' ');
  console.log(name.padEnd(34), got);
}
const H = ['//@version=6', 'indicator("m", "m", true)'];
check('nospace () =>  ', [...H, 'f()=>', '    var float z = na', '    z := 3.0', '    z', 'plot(f())'].join('\n'), ['f']);
check('space   () =>  ', [...H, 'f() =>', '    var float z = na', '    z := 3.0', '    z', 'plot(f())'].join('\n'), ['f']);
check('chain   a()=>    ', [...H, 'a(x) =>', '    x + 1.0', 'b()=>', '    a(1.0)', 'plot(b())'].join('\n'), ['a', 'b']);
check('nospace w/ args  ', [...H, 'a(x)=>', '    x + 1.0', 'plot(a(1.0))'].join('\n'), ['a']);
check('chart.point[] ann', [...H, 'type P', '    float v', 'f() =>', '    var P[] xs = array.new<P>()', '    float z = array.size(xs)', '    z', 'plot(f())'].join('\n'), ['f']);
