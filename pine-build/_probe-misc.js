// Probes for the remaining silent-drop families:
//  - tuple destructure of `if cond`
//  - tuple ternary
//  - method named `update`
//  - factory def returning a UDT, with `= na` default param
'use strict';
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');
function fnNames(code) { const s = new Set(); const re = /function\s+([A-Za-z_$][\w$]*)\s*\(/g; let m; while ((m = re.exec(code))) s.add(m[1]); return s; }
function check(label, pine, want) {
  let res;
  try { res = transpiler.transpileToStandaloneFactory(pine, 'ms_' + label.replace(/\W/g, '_'), 'probe'); }
  catch (e) { console.log(label.padEnd(38), 'THROW:', e.message.slice(0, 70)); return; }
  if (!res.success) { console.log(label.padEnd(38), 'FAIL:', String(res.error).slice(0, 80)); return; }
  const s = fnNames(res.factoryCode);
  const free = /\bfree\b/;
  console.log(label.padEnd(38), want.map(function (w) { return w + '=' + s.has(w); }).join(' '));
}
const H = ['//@version=6', 'indicator("m", "m", true)'];
check('tuple = if cond', [...H,
  'useIntra = close > open',
  '[a, b] = if useIntra',
  '    [1.0, 2.0]',
  'else',
  '    [3.0, 4.0]',
  'plot(b)',
].join('\n'), []);
check('tuple = ternary', [...H,
  'useIntra = close > open',
  '[a, b] = useIntra ? [1.0, 2.0] : [3.0, 4.0]',
  'plot(b)',
].join('\n'), []);
check('method update', [...H,
  'type Z', '    int n = 0',
  'method update(Z this) =>',
  '    this.n := this.n + 1',
  'var Z z = Z.new()',
  'z.update()',
  'plot(z.n)',
].join('\n'), ['update']);
check('factory UDT (settings=na)', [...H,
  'type Z', '    int n = 0',
  'f(settings = na) =>',
  '    Z.new(2)',
  'var Z z = f()',
  'plot(z.n)',
].join('\n'), ['f']);
check('method + method-call in method', [...H,
  'type Z', '    int n = 0',
  'method upd(Z this) =>',
  '    this.n := this.n + 1',
  'method run(Z this) =>',
  '    this.upd()',
  '    this.n',
  'z = Z.new()',
  'plot(z.run())',
].join('\n'), ['upd', 'run']);
