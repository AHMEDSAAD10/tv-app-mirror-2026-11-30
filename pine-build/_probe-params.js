// Param-shape probe: which typed param shapes break the transpiler?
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
  const res = transpiler.transpileToStandaloneFactory(pine, 'pp_' + name.replace(/\W+/g, '_'), 'probe');
  if (!res.success) { console.log(name.padEnd(28), 'transpile FAIL:', res.error.slice(0, 80)); return; }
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
  try { new Function('self', 'window', 'document', 'self.__ci = ' + descriptorSource + ';')(holder, undefined, undefined); }
  catch (e) { console.log(name.padEnd(28), 'eval FAIL:', e.message.slice(0, 80)); return; }
  const inst = new holder.__ci();
  try {
    const pv = inst.main(makeCtx(0), function () { return undefined; });
    const vals = JSON.stringify(pv.map(function (v) { return typeof v === 'number' && Number.isFinite(v) ? v : String(v); }));
    console.log(name.padEnd(28), '| plots:', vals, '| expect:', JSON.stringify(expect), '|', vals === JSON.stringify(expect) ? 'MATCH' : '*** MISMATCH ***');
  } catch (e) {
    console.log(name.padEnd(28), 'run FAIL:', (e instanceof ReferenceError ? 'RefErr: ' : e.constructor.name + ': ') + e.message.slice(0, 60));
  }
}
const H = ['//@version=6', 'indicator("m", "m", true)'];
// nz that works in the stub environment: avoid nz, use plain arithmetic
run('qualifier+type+name', [...H, 'f(series int length) =>', '    length * 2', 'plot(f(21))'].join('\n'), [42]);
run('type+name', [...H, 'f(float a) =>', '    a * 2', 'plot(f(21))'].join('\n'), [42]);
run('array<type> name', [...H, 'f(array<float> xs) =>', '    array.get(xs, 0) * 2', 'plot(f(array.new<float>(1, 21)))'].join('\n'), [42]);
run('dotted type name', [...H, 'f(chart.point p) =>', '    5', 'plot(f(chart.point.new(1, 1, 1)))'].join('\n'), [5]);
run('default na param', [...H, 'f(simple int n = na) =>', '    nz(n, 4) * 2', 'plot(f())'].join('\n'), [8]);
run('var T[] decl', [...H, 'var float[] xs = array.new<float>(1, 3)', 'plot(array.get(xs, 0))'].join('\n'), [3]);
run('var generic decl', [...H, 'var array<float> ys = array.new<float>(1, 6)', 'plot(array.get(ys, 0))'].join('\n'), [6]);
