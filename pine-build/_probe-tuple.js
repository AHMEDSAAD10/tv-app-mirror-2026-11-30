// Hypothesis: the transpiler drops defs that no EMITTED code references, and
// drops tuple-destructuring calls from user functions (killing the callee).
'use strict';
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');
function fnNames(code) {
  const s = new Set(); const re = /function\s+([A-Za-z_$][\w$]*)\s*\(/g; let m;
  while ((m = re.exec(code))) s.add(m[1]);
  return s;
}
function check(label, pine, want) {
  let res;
  try { res = transpiler.transpileToStandaloneFactory(pine, 'tu_' + label.replace(/\W/g, '_'), 'probe'); }
  catch (e) { console.log(label.padEnd(36), 'THROW:', e.message.slice(0, 70)); return; }
  if (!res.success) { console.log(label.padEnd(36), 'FAIL:', String(res.error).slice(0, 70)); return; }
  const s = fnNames(res.factoryCode);
  console.log(label.padEnd(36), want.map(function (w) { return w + '=' + s.has(w); }).join(' '));
}
const H = ['//@version=6', 'indicator("m", "m", true)'];
check('uncalled def', [...H,
  'foo() =>', '    1.0',
  'plot(close)',
].join('\n'), ['foo']);
check('called def (scalar)', [...H,
  'foo() =>', '    1.0',
  'plot(foo())',
].join('\n'), ['foo']);
check('tuple-return def + destructure', [...H,
  'bar() =>', '    [1.0, 2.0]',
  '[a, b] = bar()',
  'plot(a)',
].join('\n'), ['bar']);
check('tuple-return def + tuple-plot', [...H,
  'bar() =>', '    [1.0, 2.0]',
  'plot(bar())',
].join('\n'), ['bar']);
check('scalar-return destructure', [...H,
  'baz() =>', '    1.0',
  '[a, b] = baz()',
  'plot(a)',
].join('\n'), ['baz']);
