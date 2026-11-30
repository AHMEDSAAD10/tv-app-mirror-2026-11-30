// Probe: does the transpiler support Pine UDTs (`type X`, `X.new()`) and
// methods (`method f(X this, ...)`, `inst.f(...)`)? Decides whether the
// zigzag family can work at all with this transpiler.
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
    barIndex: b, totalBars: 20, isRealtime: false,
    symbol: { minmov: 1, pricescale: 100, tickerid: 'X:P', session: '0930-1600', timezone: 'America/New_York', session_regular: '0930-1600' },
    new_var: function (init) {
      const k = idx++; if (!vars[k]) vars[k] = [];
      const h = vars[k]; h.push(init);
      return { get: (o) => (h.length - 1 - (o || 0) >= 0 ? h[h.length - 1 - (o || 0)] : Number.NaN), set: (v) => (h[h.length - 1] = v) };
    },
  };
}

const SAMPLES = [
  {
    name: 'udt-new-only',
    pine: '@@version=6\nindicator("m", "m", true)\ntype Pt\n\tfloat v = 0.0\nvar Pt acc = Pt.new()\nplot(acc.v)\n'.replace('@@', '//'),
  },
  {
    name: 'udt-method',
    pine: '@@version=6\nindicator("m", "m", true)\ntype Pt\n\tfloat v = 0.0\nvar Pt acc = Pt.new()\nmethod bump(Pt this, float d) =>\n\tthis.v := this.v + d\nacc.bump(1.0)\nplot(acc.v)\n'.replace('@@', '//'),
  },
  {
    name: 'export-method (lib style)',
    pine: '@@version=6\nindicator("m", "m", true)\ntype Pt\n\tfloat v = 0.0\nvar Pt acc = Pt.new()\nexport method bump(Pt this, float d) =>\n\tthis.v := this.v + d\nacc.bump(1.0)\nplot(acc.v)\n'.replace('@@', '//'),
  },
];

for (const s of SAMPLES) {
  console.log('=== ' + s.name + ' ===');
  const res = transpiler.transpileToStandaloneFactory(s.pine, 'probe_' + s.name.replace(/\W+/g, '_'), 'probe');
  if (!res.success) { console.log('  transpile FAIL:', res.error, res.errorLine || ''); continue; }
  const hasType = /type\s|__typeDef|new\s*\(\)/.test(res.factoryCode);
  console.log('  transpile OK; factory bytes:', res.factoryCode.length, '; mentions bump:', /bump/.test(res.factoryCode), '; mentions type decl:', hasType);
  try {
    const exports_ = [];
    const stripped = res.factoryCode.replace(/^[ \t]*export[ \t]*\{([^}]*)\}[ \t]*;?[ \t]*$/gm, function (_, inner) {
      const assigns = [];
      for (let part of inner.split(',')) {
        part = part.trim(); if (!part) continue;
        const mm = part.match(/^([\w$]+)(?:\s+as\s+([\w$]+))?$/);
        if (!mm) continue;
        exports_.push(mm[2] || mm[1]);
        assigns.push('__mod.exports[' + JSON.stringify(mm[2] || mm[1]) + '] = ' + mm[1] + ';');
      }
      return assigns.join('\n');
    });
    const descriptorSource = '(function(){\nvar __mod = { exports: {} };\n' + stripped + '\nvar __f = __mod.exports[' + JSON.stringify(exports_[0]) + '];\nvar __pine = { Std: (typeof self !== "undefined" && self.PineJS) ? self.PineJS.Std : self.Std };\nvar __ci = __f(__pine);\nreturn __ci.constructor;\n})()';
    const holder = { PineJS: { Std: makeStdStub() } };
    new Function('self', 'window', 'document', 'self.__ci = ' + descriptorSource + ';')(holder, undefined, undefined);
    const inst = new holder.__ci();
    let out = 'PASS';
    for (let b = 0; b < 20; b++) {
      try { inst.main(makeCtx(b), function () { return undefined; }); }
      catch (e) { out = (e instanceof ReferenceError ? 'FATAL ReferenceError: ' : 'WARN: ') + e.message + ' (bar ' + b + ')'; break; }
    }
    console.log('  smoke:', out);
  } catch (e) {
    console.log('  eval FAIL:', e.message);
  }
}
