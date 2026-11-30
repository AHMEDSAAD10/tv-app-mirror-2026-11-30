// pine-build/compile.js — build-time Pine compiler for the mirror app.
//
// Reads every .pine file in pine-build/scripts/, transpiles it with
// @opus-aether-ai/pine-transpiler (MIT, build-time only, never shipped in-page),
// and emits per script:
//   app-local/pine/<id>.js      — a worker-loadable descriptor module:
//                                 `self.__PINE_DESCRIPTORS__.push({sourceType:'constructor',
//                                  name, metainfo, constructorSource})`
//   app-local/pine/registry.json — listing for the engine + indicators dialog.
//
// The descriptor shape is exactly the ChartApiLocal worker's own
// serializedCustomIndicators contract: at bootstrap the worker evaluates
// constructorSource with self.PineJS/self.Std present and registers the study,
// so create_study for it computes natively in the worker — same path as
// built-ins (series capture, recomputes, du injection all unchanged).
'use strict';

const fs = require('fs');
const path = require('path');

const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');

const SCRIPTS_DIR = path.join(__dirname, 'scripts');
const OUT_DIR = path.join(__dirname, '..', 'app-local', 'pine');

function sanitizeId(base) {
  return String(base).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function compileOne(file) {
  const source = fs.readFileSync(file, 'utf8');
  const base = path.basename(file, path.extname(file));
  // Static gate: lib references without definitions would become free
  // variables at runtime (engine timeout -> permanently empty study).
  const gaps = libDefGaps(source);
  if (gaps.length) {
    return { id: sanitizeId(base), name: base, source: path.basename(file), error: 'missing lib definitions: ' + gaps.join(', '), ok: false };
  }
  // Static gate: the library() annotation is emitted as a bare runtime call.
  if (/^[ \t]*library\(/m.test(source)) {
    return { id: sanitizeId(base), name: base, source: path.basename(file), error: 'library() annotation present in source', ok: false };
  }
  // Display name: the indicator(...) declaration if present, else filename.
  let name = base;
  const m = source.match(/(^|\n)\s*indicator\s*\(\s*"((?:\\.|[^"\\])*)"/);
  if (m) name = m[2].replace(/\\(.)/g, '$1');
  const id = sanitizeId(base);

  const res = transpiler.transpileToPineJS(source, id, name);
  if (!res.success) {
    return { id, name, source: path.basename(file), error: res.error || 'transpile failed', errorLine: res.errorLine, ok: false };
  }
  const sa = transpiler.transpileToStandaloneFactory(source, id, name);
  if (!sa.success) {
    return { id, name, source: path.basename(file), error: sa.error || 'standalone emit failed', ok: false };
  }
  const factoryCode = injectChartPointUDT(sa.factoryCode);
  // Static gate: the transpiler SILENTLY drops code it cannot parse (typed
  // def params) or drops whole defs — every column-0 def must appear as a
  // function in the emitted factory, and no def may still carry qualifier
  // words (fetch-time normalization guarantees that).
  const defLineRe = /^(?:export[ \t]+)?(?:method[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*\(/;
  const dropped = [], typedParams = [];
  for (const line of source.split('\n')) {
    const dm = defLineRe.exec(line);
    if (!dm || !/=>[ \t]*$/.test(line)) continue;
    const open = line.indexOf('(');
    const close = line.lastIndexOf(')');
    const params = open >= 0 && close > open ? line.slice(open, close) : '';
    if (/\b(series|simple|const|varip)\b/.test(params)) typedParams.push(dm[1]);
    // reserved-word defs (delete/new/...) are emitted as _pine_<name>
    if (!factoryCode.includes('function ' + dm[1] + '(') && !factoryCode.includes('function _pine_' + dm[1] + '(')) dropped.push(dm[1]);
  }
  if (typedParams.length) {
    return { id, name, source: path.basename(file), error: 'unnormalized typed def params: ' + typedParams.join(', '), ok: false };
  }
  if (dropped.length) {
    return { id, name, source: path.basename(file), error: 'silent drop: defs not emitted: ' + dropped.join(', '), ok: false };
  }
  // Metainfo is static; harvest it with a stub runtime.
  let ci;
  try {
    ci = res.indicatorFactory({ Std: {} });
  } catch (e) {
    return { id, name, source: path.basename(file), error: 'factory call failed: ' + e.message, ok: false };
  }
  if (!ci || !ci.metainfo || typeof ci.constructor !== 'function') {
    return { id, name, source: path.basename(file), error: 'factory did not return CustomIndicator shape', ok: false };
  }
  return { id, name, source: path.basename(file), factoryCode: factoryCode, metainfo: ci.metainfo, ok: true };
}

// The transpiler has no chart.point namespace; the zigzag family builds its
// pivots from chart.point objects. Inject a standalone UDT into the factory
// (constructor-closure scope, before compiledScript) and rewrite the
// namespace calls. Real signatures: new(time, index, price),
// from_index(index, price), from_time(time, price), now(price), copy(p).
function injectChartPointUDT(factoryCode) {
  if (!/chart\.point\./.test(factoryCode)) return factoryCode;
  const udt = [
    'const __CP__make = function (time, index, price) {',
    '  return {',
    '    time: time, index: index, price: price,',
    '    copy: function () { return __CP__make(this.time, this.index, this.price); },',
    '  };',
    '};',
    'const __CP__ = {',
    '  new: function (time, index, price) { return __CP__make(time, index, price); },',
    '  from_index: function (index, price) { return __CP__make(NaN, index, price); },',
    '  from_time: function (time, price) { return __CP__make(time, NaN, price); },',
    '  now: function (price) { return __CP__make(NaN, NaN, price); },',
    '  copy: function (p) { return __CP__make(p.time, p.index, p.price); },',
    '};',
    '',
  ].join('\n') + '\n';
  const anchor = 'const compiledScript = function(';
  const i = factoryCode.indexOf(anchor);
  if (i < 0) return factoryCode;   // unexpected factory shape; leave untouched
  return factoryCode.slice(0, i) + udt + factoryCode.slice(i).replace(/chart\.point\./g, '__CP__.');
}

// A permissive Std namespace: implemented members behave correctly (nz/na and
// the pure math functions — tuple-returning user functions must produce real
// arrays even with NaN inputs, or destructuring `[a, b] = f()` throws
// "number NaN is not iterable", a stub artifact, not a script bug); every
// other member is a NaN-returning function. time/period faked plausibly.
// With this, main() can only die from an unbound identifier (the free-
// variable class) or a genuinely unsupported host API.
function makeStdStub() {
  const isNa = function (v) {
    return v === undefined || v === null || (typeof v === 'number' && !Number.isFinite(v));
  };
  const impl = {
    na: function (v) { return isNa(v); },
    nz: function (v, d) { return isNa(v) ? (d === undefined ? 0 : d) : v; },
    fixnan: function (v) { return isNa(v) ? 0 : v; },
    abs: Math.abs, ceil: Math.ceil, floor: Math.floor, round: Math.round,
    sqrt: Math.sqrt, exp: Math.exp, log: Math.log, sign: Math.sign,
    pow: function (a, b) { return Math.pow(Number(a), Number(b)); },
    min: function () { return Math.min.apply(Math, arguments); },
    max: function () { return Math.max.apply(Math, arguments); },
    todegrees: function (r) { return Number(r) * 180 / Math.PI; },
    toradians: function (d) { return Number(d) * Math.PI / 180; },
    time: function (ctx) { return 1700000000000 + ((ctx && ctx.barIndex ? ctx.barIndex : 0) * 60000); },
    period: function () { return '60'; },
  };
  return new Proxy({}, {
    get: function (t, prop) {
      if (typeof prop === 'string' && impl[prop]) return impl[prop];
      if (typeof prop !== 'string') return undefined;
      return function () { return Number.NaN; };
    },
  });
}

// Execute main() for SMOKE_BARS synthetic bars. ReferenceError = unbound
// identifier in the emitted code = build failure (fatal). Any other throw
// is reported as a warning (could be stub-environment noise, not a transpiler
// bug) and does not fail the build.
var SMOKE_BARS = 40;
function runSmokeBars(inst) {
  // context stub: barIndex advances; new_var emulates the TV PineJS series-var
  // host API (call-order-keyed across bars, .get(offset) reads history) so the
  // per-bar loop reaches deep into the bar body instead of dying on bar 0.
  const vars = [];
  let varIdx = 0;
  const ctxBase = {
    symbol: {
      minmov: 1, pricescale: 100, tickerid: 'X:SMOKE', session: '0930-1600',
      timezone: 'America/New_York', session_regular: '0930-1600',
    },
    isRealtime: false, totalBars: SMOKE_BARS,
    new_var: function (init) {
      const k = varIdx++;
      if (!vars[k]) vars[k] = [];
      const hist = vars[k];
      hist.push(init);
      return {
        get: function (offset) {
          const i = hist.length - 1 - (offset || 0);
          return i >= 0 ? hist[i] : Number.NaN;
        },
        set: function (v) { hist[hist.length - 1] = v; return v; },
      };
    },
  };
  let warn = null;
  for (let b = 0; b < SMOKE_BARS; b++) {
    varIdx = 0;                                  // new_var call order is per-bar
    const ctx = Object.assign({}, ctxBase, { barIndex: b });
    try {
      inst.main(ctx, function () { return undefined; });
    } catch (e) {
      if (e instanceof ReferenceError) return { fatal: e, warn: warn };
      warn = e.constructor.name + ': ' + e.message + ' (bar ' + b + ')';
      return { fatal: null, warn: warn };
    }
  }
  return { fatal: null, warn: warn };
}

// Static gate for lib pruning: every canonical `__<Lib>_<name>(` reference in
// the .pine must have a column-0 definition. Catches the resolveLib cache-drop
// class (definition missing entirely) that dynamic execution may not reach.
function libDefGaps(pine) {
  const refs = new Set();
  const re = /__([A-Za-z][A-Za-z0-9]*_[A-Za-z][A-Za-z0-9_]*)\s*\(/g;
  let m;
  while ((m = re.exec(pine))) refs.add(m[0].replace(/\s*\($/, ''));
  const missing = [];
  for (const r of refs) {
    if (!new RegExp('^(?:method[ \t]+)?' + r + '\\s*\\(', 'm').test(pine)) missing.push(r);
  }
  return missing;
}

// Transform the standalone ESM module into a worker descriptor source:
// an IIFE expression evaluating the whole (self-contained) module in the
// worker scope, then returning the indicator constructor. The constructor
// closes over the module's helpers AND over the worker's real PineJS/Std.
function toDescriptorSource(factoryCode) {
  const exports_ = [];
  const stripped = factoryCode.replace(/^[ \t]*export[ \t]*\{([^}]*)\}[ \t]*;?[ \t]*$/gm, function (_, inner) {
    const assigns = [];
    for (let part of inner.split(',')) {
      part = part.trim(); if (!part) continue;
      // "A as B" exports A under name B
      const mm = part.match(/^([\w$]+)(?:\s+as\s+([\w$]+))?$/);
      if (!mm) continue;
      const local = mm[1], exported = mm[2] || mm[1];
      exports_.push(exported);
      assigns.push('__mod.exports[' + JSON.stringify(exported) + '] = ' + local + ';');
    }
    return assigns.join('\n');
  });
  if (!exports_.length) throw new Error('no export statement found in generated module');
  return (
    '(function(){\n' +
    'var __mod = { exports: {} };\n' +
    stripped + '\n' +
    'var __f = __mod.exports[' + JSON.stringify(exports_[0]) + '];\n' +
    'if (typeof __f !== "function") throw new Error("pine module factory missing");\n' +
    'var __pine = (typeof self !== "undefined" && self.PineJS) ? self.PineJS : { Std: self.Std };\n' +
    'var __ci = __f(__pine);\n' +
    'if (!__ci || typeof __ci.constructor !== "function") throw new Error("pine factory returned bad shape");\n' +
    'return __ci.constructor;\n' +
    '})()'
  );
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const files = fs.readdirSync(SCRIPTS_DIR).filter(function (f) { return /\.pine$/i.test(f); });
  if (!files.length) { console.log('no .pine files in scripts/'); return; }

  // Optional id -> Std wire name map (pine-build/std-names.json). A built-in that
  // the app sends as an opaque `Script@tv-scripting-101!` is identified at runtime
  // only through the chart's `Script$STD;<Name>` full id, so the compiled script
  // has to declare the exact name it stands in for.
  let stdNames = {};
  try { stdNames = JSON.parse(fs.readFileSync(path.join(__dirname, 'std-names.json'), 'utf8')); } catch (e) {}

  const registry = { build: new Date().toISOString(), transpiler: '@opus-aether-ai/pine-transpiler', scripts: [] };
  let okCount = 0, failCount = 0;

  for (const f of files) {
    const entry = compileOne(path.join(SCRIPTS_DIR, f));
    if (!entry.ok) {
      failCount++;
      console.log('FAIL  ' + f + (entry.errorLine ? ' (line ' + entry.errorLine + ')' : '') + '\n      ' + String(entry.error).split('\n')[0]);
      registry.scripts.push({ id: entry.id, name: entry.name, source: entry.source, error: entry.error, ok: false });
      continue;
    }
    try {
      const descriptorSource = toDescriptorSource(entry.factoryCode);
      // Node-side smoke test mirroring the worker's evaluation: the descriptor
      // must evaluate to a constructor that instantiates cleanly AND computes
      // without unbound identifiers. A broken descriptor would either abort the
      // whole worker bootstrap or (worse) throw free-variable ReferenceErrors
      // on every bar (engine timeout -> empty study forever), so both classes
      // are caught here, at build time.
      const holder = {};
      holder.PineJS = { Std: makeStdStub() };
      new Function('self', 'window', 'document', 'self.__customIndicatorValue = ' + descriptorSource + ';')(holder, undefined, undefined);
      const ctor = holder.__customIndicatorValue;
      if (typeof ctor !== 'function') throw new Error('descriptor did not evaluate to a constructor');
      const inst = new ctor();
      if (!inst || typeof inst.main !== 'function') throw new Error('indicator instance missing main()');
      const smoke = runSmokeBars(inst);
      if (smoke.fatal) throw new Error('runtime free-variable: ' + smoke.fatal.message);
      const meta = entry.metainfo;
      const descriptor = {
        sourceType: 'constructor',
        name: entry.name,
        metainfo: meta,
        constructorSource: descriptorSource,
      };
      fs.writeFileSync(path.join(OUT_DIR, entry.id + '.js'),
        '// compiled from ' + entry.source + ' at ' + registry.build + '\n' +
        '// descriptor for the ChartApiLocal worker (serializedCustomIndicators contract)\n' +
        'self.__PINE_DESCRIPTORS__ = self.__PINE_DESCRIPTORS__ || [];\n' +
        'self.__PINE_DESCRIPTORS__.push(' + JSON.stringify(descriptor) + ');\n');
      registry.scripts.push({
        id: entry.id,
        name: entry.name,
        source: entry.source,
        metaId: meta.id || null,
        stdName: stdNames[entry.id] || null,
        shortDescription: meta.shortDescription || meta.description || entry.name,
        overlay: !!meta.is_price_study,
        // Full metainfo (plots/shapes/styles/inputs/format) so serve.js can
        // synthesize the pine-facade translate response for this script
        // without loading the descriptor sources.
        metainfo: meta,
        plots: Array.isArray(meta.plots) ? meta.plots.map(function (p) { return { id: p.id, type: p.type, title: (p.styles && p.styles.title) || p.title || p.id }; }) : [],
        inputs: Array.isArray(meta.inputs) ? meta.inputs.map(function (i2) { return { id: i2.id, name: i2.name, type: i2.type, defval: i2.defval }; }) : [],
        descriptorBytes: descriptorSource.length,
        runtimeWarn: smoke.warn || null,
        ok: true,
      });
      okCount++;
      console.log('OK    ' + f + ' -> app-local/pine/' + entry.id + '.js  (descriptor ' + descriptorSource.length + ' B, plots ' + (meta.plots || []).length + ', inputs ' + (meta.inputs || []).length + ')' + (smoke.warn ? '  [RUNTIME WARN: ' + smoke.warn + ']' : ''));
    } catch (e) {
      failCount++;
      console.log('EMIT FAIL ' + f + ': ' + e.message);
      registry.scripts.push({ id: entry.id, name: entry.name, source: entry.source, error: e.message, ok: false });
    }
  }

  fs.writeFileSync(path.join(OUT_DIR, 'registry.json'), JSON.stringify(registry, null, 1));
  console.log('---');
  console.log('compiled ' + okCount + ' ok, ' + failCount + ' failed -> app-local/pine/registry.json');
}

main();
