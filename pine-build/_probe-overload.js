// Probe 3: overload support. (a) two PLAIN defs same name, different params —
// does the transpiler dispatch correctly (values, not just no-crash)?
// (b) method def + plain def same name (the ValueAtTime valueAtTime shape).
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
    barIndex: b, totalBars: 5, isRealtime: false,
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
  // strip export { ... } AND bare `export function` (method defs are emitted as exported functions)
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
  } catch (e) { console.log(name, 'eval FAIL:', e.message.slice(0, 200)); return; }
  const inst = new holder.__ci();
  try {
    const pv = inst.main(makeCtx(0), function () { return undefined; });
    const vals = Array.isArray(pv) ? pv.map(function (v) { return typeof v === 'number' ? (Math.round(v * 100) / 100) : v; }) : pv;
    console.log(name, '| plots returned:', JSON.stringify(vals), '| expect:', JSON.stringify(expect), '|', JSON.stringify(vals) === JSON.stringify(expect) ? 'MATCH' : '*** MISMATCH ***');
  } catch (e) {
    console.log(name, 'run FAIL:', (e instanceof ReferenceError ? 'ReferenceError: ' : '') + e.message);
  }
}

// (a) plain/plain overload: f(float) => a*2 ; f(string) => -3
run('plain-plain overload', [
  '//@version=6', 'indicator("m", "m", true)',
  'f(float a) =>', '    a * 2',
  'f(string a) =>', '    -3.0',
  'x = f(2.0)', 'y = f("s")', 'plot(x + y)',
].join('\n'), [1]);

// (b) method + plain same name, different types (ValueAtTime shape):
run('method+plain overload', [
  '//@version=6', 'indicator("m", "m", true)',
  'type D', '    float v = 3.5',
  'export method f(D this, float a) =>', '    a + this.v',
  'export f(string a) =>', '    -3.0',
  'var D d = D.new()',
  'm = d.f(2.0)', 'p = f("s")', 'plot(m + p)',
].join('\n'), [2.5]);
