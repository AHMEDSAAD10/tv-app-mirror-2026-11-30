// Bisect the auto-fib-extension `__own_update` silent drop.
'use strict';
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');
function defsEmitted(code) {
  const s = new Set(); const re = /function\s+([A-Za-z_$][\w$]*)\s*\(/g; let m;
  while ((m = re.exec(code))) s.add(m[1]);
  return s;
}
function check(name, pine, want) {
  let res;
  try { res = transpiler.transpileToStandaloneFactory(pine, 'bs_' + name.replace(/\W/g, '_'), 'probe'); }
  catch (e) { console.log(name.padEnd(40), 'THROW:', e.message.slice(0, 80)); return; }
  if (!res.success) { console.log(name.padEnd(40), 'FAIL:', String(res.error).slice(0, 90)); return; }
  const emitted = defsEmitted(res.factoryCode);
  console.log(name.padEnd(40), want.map(function (w) { return w + '=' + emitted.has(w); }).join(' '));
}
const H = ['//@version=6', 'indicator("m", "m", true)'];
check('local var named like fn', [...H,
  'pivots(a) =>', '    a',
  'f() =>', '    pivots = 3', '    pivots',
  'plot(f())',
].join('\n'), ['pivots', 'f']);
check('continue in for-to in while', [...H,
  'f() =>', '    var int k = 0', '    while k < 3', '        k := k + 1',
  '        for i = 3 to 0', '            if i < 0', '                break',
  '            continue', '    k',
  'plot(f())',
].join('\n'), ['f']);
check('line.delete + line.new w/ point', [...H,
  'f() =>', '    var line ln = na', '    line.delete(ln)',
  '    ln := line.new(1, 2, 3, 4, color=color.red)', '    1.0',
  'plot(f())',
].join('\n'), ['f']);
check('array.push then continue', [...H,
  'f() =>', '    var array<float> xs = array.new<float>(0)',
  '    var int k = 0', '    while k < 3', '        k := k + 1',
  '        if k == 2', '            array.push(xs, 1.0)', '            continue',
  '    array.size(xs)',
  'plot(f())',
].join('\n'), ['f']);
check('ternary assigns array var', [...H,
  'f() =>', '    var array<float> a = array.new<float>(0)', '    var array<float> b = array.new<float>(0)',
  '    var array<float> pivots = a', '    pivots := b', '    array.size(pivots)',
  'plot(f())',
].join('\n'), ['f']);
