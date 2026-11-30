// Focused probe: chandelier-exit and the zigzag family only. For each mode
// (join / nojoin) report: does the built .pine contain the lib DEFINITION,
// what does pruneLib keep, and the smoke result.
'use strict';
const fs = require('fs');
const F = require('./fetch-source.js');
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
  return {
    barIndex: b, totalBars: 40, isRealtime: false,
    symbol: { minmov: 1, pricescale: 100, tickerid: 'X:SMOKE', session: '0930-1600', timezone: 'America/New_York', session_regular: '0930-1600' },
    new_var: function (init) { return { init: init }; },
  };
}
function smoke(descriptorSource) {
  const holder = {};
  holder.PineJS = { Std: makeStdStub() };
  new Function('self', 'window', 'document', 'self.__customIndicatorValue = ' + descriptorSource + ';')(holder, undefined, undefined);
  const inst = new holder.__customIndicatorValue();
  for (let b = 0; b < 40; b++) {
    try { inst.main(makeCtx(b), function () { return undefined; }); }
    catch (e) {
      if (e instanceof ReferenceError) return 'FATAL: ' + e.message;
      return 'WARN: ' + e.constructor.name + ': ' + e.message + ' (bar ' + b + ')';
    }
  }
  return 'PASS';
}
function toDescriptor(factoryCode) {
  const exports_ = [];
  const stripped = factoryCode.replace(/^[ \t]*export[ \t]*\{([^}]*)\}[ \t]*;?[ \t]*$/gm, function (_, inner) {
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
  return '(function(){\nvar __mod = { exports: {} };\n' + stripped + '\nvar __f = __mod.exports[' + JSON.stringify(exports_[0]) + '];\nif (typeof __f !== "function") throw new Error("pine module factory missing");\nvar __pine = (typeof self !== "undefined" && self.PineJS) ? self.PineJS : { Std: self.Std };\nvar __ci = __f(__pine);\nif (!__ci || typeof __ci.constructor !== "function") throw new Error("pine factory returned bad shape");\nreturn __ci.constructor;\n})()';
}

async function fetchWith(entry, joinMode) {
  const realNormalize = F.normalizePine;
  if (joinMode === 'nojoin') {
    F.normalizePine = function (src) {
      return src.replace(/"(?:\\.|[^"\\])*"/gs, (s) => s.replace(/\r?\n[ \t]*/g, '\\n'));
    };
  }
  try {
    const raw = entry.scriptIdPart.slice('STD;'.length);
    let src = await F.getSource(F.BASE + '/get/STD;' + encodeURIComponent(raw) + '/' + encodeURIComponent(entry.version));
    src = F.normalizePine(src);
    const imports = F.parseImports(src);
    F.libOrder.length = 0;
    for (const im of imports) F.libCache.delete(im.user + '/' + im.lib);
    const libKeys = [];
    for (const im of imports) {
      const sub = await FResolve(im.user, im.lib);
      libKeys.push({ alias: im.alias, key: sub.key });
    }
    for (const lk of libKeys) src = F.rewriteAliasCalls(src, lk.alias, lk.key);
    src = F.stripImports(src);
    const libOutputs = F.libOrder.map(function (l) {
      const pruned = F.pruneLib(l, src);
      return { key: l.key, names: l.names, blockHeads: l.blocks.map(function (b) { return b.head.slice(0, 60); }), prunedLen: pruned.length, prunedHead: pruned.slice(0, 120) };
    });
    const libCode = F.libOrder.map(function (l) { return F.pruneLib(l, src); })
      .filter(Boolean)
      .map(function (c) { return c.replace(/^[ \t]*\/\/@version=\d+[^\n]*$/gm, '').trim() + '\n'; }).join('\n');
    F.libOrder.length = 0;
    const full = src.replace(/^([ \t]*\/\/@version=\d+[^\n]*\n)/, '$1\n' + (libCode ? libCode + '\n' : ''));
    return { full: full, libs: libOutputs };
  } finally {
    F.normalizePine = realNormalize;
  }
}
async function FResolve(user, lib) {
  const ck = user + '/' + lib;
  if (F.libCache.has(ck)) return F.libCache.get(ck);
  const info = await F.getJSON(F.BASE + '/get_lib_export_data/' + encodeURIComponent(user) + '/' + encodeURIComponent(lib) + '/last');
  const part = info.libInfo.scriptIdPart;
  const ver = info.libInfo.version;
  const j = await F.getJSON(F.BASE + '/get/' + encodeURIComponent(part) + '/' + encodeURIComponent(ver));
  const key = String(lib).replace(/[^A-Za-z0-9]/g, '') || 'lib';
  const entry = { full: null, key: key, names: [], blocks: null };
  F.libCache.set(ck, entry);
  let src = j.source;
  src = F.normalizePine(src);
  const subs = F.parseImports(src);
  for (const im of subs) {
    const sub = await FResolve(im.user, im.lib);
    src = F.rewriteAliasCalls(src, im.alias, sub.key);
  }
  src = F.stripImports(src);
  const rn = F.renameExportedNames(src, key);
  entry.full = rn.code;
  entry.names = rn.names;
  entry.blocks = F.splitTopLevelBlocks(rn.code);
  F.libOrder.push(entry);
  return entry;
}

const TECH = JSON.parse(fs.readFileSync('../pine-facade.tradingview.com/pine-facade/list-7c2c823b94c56.html', 'utf8'));
const TARGETS = ['chandelier-exit', 'zigzag', 'auto-fib-retracement', 'auto-pitchfork'];
function slugify(name) { return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }

(async function () {
  for (const slug of TARGETS) {
    const entry = TECH.filter(function (s) { return slugify(s.scriptName) === slug; })[0];
    if (!entry) { console.log(slug + ': NOT IN LIST'); continue; }
    for (const mode of ['join', 'nojoin']) {
      try {
        const r = await fetchWith(entry, mode);
        const defInPine = new RegExp('__ta_chandelier\\s*\\(|__ZigZag_newInstance\\s*\\(|__ZigZagLib_newInstance\\s*\\(').test(r.full);
        console.log('===', slug, mode, '| .pine bytes:', r.full.length, '| lib def present:', defInPine);
        r.libs.forEach(function (l) {
          console.log('   lib', l.key, 'names:', JSON.stringify(l.names), 'blocks:', l.blockHeads.length, 'pruned:', l.prunedLen, 'B');
          l.blockHeads.forEach(function (h) { console.log('     head:', h); });
        });
        const res = transpiler.transpileToStandaloneFactory(r.full, slug, entry.scriptName);
        if (!res.success) { console.log('   transpile FAIL:', res.error); continue; }
        const r2 = smoke(toDescriptor(res.factoryCode));
        console.log('   smoke:', r2);
      } catch (e) {
        console.log('===', slug, mode, 'ERR', e.message);
      }
    }
  }
})();
