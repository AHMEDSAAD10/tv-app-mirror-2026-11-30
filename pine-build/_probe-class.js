// Three probes for the remaining failure classes:
// 1. 2-token typed params (`series int length`) — are they bound?
// 2. `library("x")` call in source — does the transpiler emit it (free var)?
// 3. multiple same-name local vars in DIFFERENT functions — scope collision?
'use strict';
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');

function makeStdStub() {
  return new Proxy({}, {
    get: function (t, prop) {
      if (prop === 'time') return function (ctx) { return 1700000000000 + ((ctx && ctx.barIndex ? ctx.barIndex : 0) * 60000); };
      if (prop === 'period') return function () { return '60'; };
      if (typeof prop !== 'string') return undefined;
      return function () { return Number.NaN; };
    },
  });
}
function makeCtx(b) {
  const vars = []; let idx = 0;
  return {
    barIndex: b, totalBars: 3, isRealtime: false,
    symbol: { minmov: 1, pricescale: 100, tickerid: 'X:P', session: '0930-1600', timezone: 'America/New_York', session_regular: '0930-1600' },
    new_var: function (init) {
      const k = idx++; if (!vars[k]) vars[k] = [];
      const h = vars[k]; h.push(init);
      return { get: (o) => (h.length - 1 - (o || 0) >= 0 ? h[h.length - 1 - (o || 0)] : Number.NaN), set: (v) => (h[h.length - 1] = v) };
    },
  };
}
function run(name, pine, expect) {
  const res = transpiler.transpileToStandaloneFactory(pine, 'probe_' + name.replace(/\W+/g, '_'), 'probe');
  if (!res.success) { console.log(name, 'transpile FAIL:', res.error); return; }
  const exports_ = [];
  const stripped = res.factoryCode
    .replace(/^[ \t]*export[ \t]*\{([^}]*)\}[ \t]*;?[ \t]*$/gm, function (_, inner) {
      const assigns = [];
      for (let part of inner.split(',')) {
        part = part.trim(); if (!part) continue;
        const mm = part.match(/^([\w$]+)(?:\s+as\s+([\w$]+))?$/);
        if (!mm) continue;
        exports_.push(mm[2] || mm[1]);
        assigns.push('__mod.exports[' + JSON.stringify(mm[2] || mm[1]) + '] = ' + mm[1] + ';');
      }
      return assigns.join('\n');
    })
    .replace(/^[ \t]*export[ \t]+(?=(function|const|let|var|class))/gm, '');
  const descriptorSource = '(function(){\nvar __mod = { exports: {} };\n' + stripped + '\nvar __f = __mod.exports[' + JSON.stringify(exports_[0]) + '];\nvar __pine = { Std: self.PineJS.Std };\nvar __ci = __f(__pine);\nreturn __ci.constructor;\n})()';
  const holder = { PineJS: { Std: makeStdStub() } };
  try {
    new Function('self', 'window', 'document', 'self.__ci = ' + descriptorSource + ';')(holder, undefined, undefined);
  } catch (e) { console.log(name, 'eval FAIL:', e.message.slice(0, 160)); return; }
  const inst = new holder.__ci();
  try {
    const pv = inst.main(makeCtx(0), function () { return undefined; });
    const vals = Array.isArray(pv) ? pv.map(function (v) { return typeof v === 'number' ? (Math.round(v * 100) / 100) : v; }) : pv;
    console.log(name, '| plots:', JSON.stringify(vals), '| expect:', JSON.stringify(expect), '|', JSON.stringify(vals) === JSON.stringify(expect) ? 'MATCH' : '*** MISMATCH ***');
  } catch (e) {
    console.log(name, 'run FAIL:', (e instanceof ReferenceError ? 'ReferenceError: ' : e.constructor.name + ': ') + e.message);
  }
}

// 1. two-token typed param
run('typed-param series int', [
  '//@version=6', 'indicator("m", "m", true)',
  'f(series int length) =>',
  '    length * 2',
  'plot(f(21))',
].join('\n'), [42]);

run('typed-param simple int', [
  '//@version=6', 'indicator("m", "m", true)',
  'g(simple int n) =>',
  '    n * 3',
  'plot(g(7))',
].join('\n'), [21]);

// 2. library() annotation call
run('library annotation', [
  '//@version=6', 'indicator("m", "m", true)',
  'library("MyLib", overlay = true)',
  'f() =>',
  '    5.0',
  'plot(f())',
].join('\n'), [5]);

// 3. same-name local var in two functions (series, with := and [1])
run('same-name locals in 2 fns', [
  '//@version=6', 'indicator("m", "m", true)',
  'a(float s) =>',
  '    float result = na',
  '    result := s + nz(result[1], 0.0) + 1.0',
  '    result',
  'b(float s) =>',
  '    float result = na',
  '    result := s + 2.0',
  '    result',
  'plot(a(1.0))',
  'plot(b(1.0))',
].join('\n'), [2, 3]);
