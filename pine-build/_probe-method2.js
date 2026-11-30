// Method receiver shape probe: `T this` vs bare `this`.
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
  let res;
  try { res = transpiler.transpileToStandaloneFactory(pine, 'm2_' + name.replace(/\W+/g, '_'), 'probe'); }
  catch (e) { console.log(name.padEnd(30), 'transpile THROW:', e.message.slice(0, 90)); return; }
  if (!res.success) { console.log(name.padEnd(30), 'transpile FAIL:', String(res.error).slice(0, 90)); return; }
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
  catch (e) { console.log(name.padEnd(30), 'eval FAIL:', e.message.slice(0, 90)); return; }
  const inst = new holder.__ci();
  try {
    const pv = inst.main(makeCtx(0), function () { return undefined; });
    const vals = JSON.stringify(pv.map(function (v) { return typeof v === 'number' && Number.isFinite(v) ? v : String(v); }));
    console.log(name.padEnd(30), '| plots:', vals, '| expect:', JSON.stringify(expect), '|', vals === JSON.stringify(expect) ? 'MATCH' : '*** MISMATCH ***');
  } catch (e) {
    console.log(name.padEnd(30), 'run FAIL:', (e instanceof ReferenceError ? 'RefErr: ' : e.constructor.name + ': ') + e.message.slice(0, 70));
  }
}
const H = ['//@version=6', 'indicator("m", "m", true)'];
const BODY = [
  'type AI',
  '    int n = 3',
  'method get(AI this) =>',
  '    this.n',
  'ai = AI.new()',
  'plot(ai.get())',
];
run('receiver "AI this"', [...H, ...BODY].join('\n'), [3]);
run('receiver bare "this"', [...H, ...BODY].map(function (l) { return l.replace('(AI this)', '(this)'); }).join('\n'), [3]);
run('receiver "series AI this"', [...H, ...BODY].map(function (l) { return l.replace('(AI this)', '(series AI this)'); }).join('\n'), [3]);
// body method-call emission: does `x.get()` bind?
run('method call binds', [...H,
  'type AI', '    int n = 3',
  'method get(AI this) =>', '    this.n',
  'method addto(AI this, int k) =>', '    this.n + k',
  'ai = AI.new()',
  'plot(ai.addto(4))',
].join('\n'), [7]);
