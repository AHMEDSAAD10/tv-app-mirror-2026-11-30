// Decisive A/B experiment: for the 5 smoke-failing scripts, run the FULL
// fetch pipeline twice — with the signature-join normalizer (current) and
// without it — then transpile + evaluate + run the runtime smoke test on
// both outputs. Tells us exactly which failures my joiner introduced and
// which were pre-existing transpiler bugs.
'use strict';
const fs = require('fs');
const path = require('path');
const F = require('./fetch-source.js');
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');

// --- replicate compile.js's smoke machinery ---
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
// fake context with a new_var stub (TV PineJS host API used by the transpiler)
function makeCtx(b) {
  const varStore = [];
  return {
    barIndex: b, totalBars: 40, isRealtime: false,
    symbol: { minmov: 1, pricescale: 100, tickerid: 'X:SMOKE', session: '0930-1600', timezone: 'America/New_York', session_regular: '0930-1600' },
    new_var: function (init) {
      const v = { init: init };
      varStore.push(v);
      return v;
    },
  };
}
function smoke(descriptorSource) {
  const holder = {};
  holder.PineJS = { Std: makeStdStub() };
  new Function('self', 'window', 'document', 'self.__customIndicatorValue = ' + descriptorSource + ';')(holder, undefined, undefined);
  const ctor = holder.__customIndicatorValue;
  const inst = new ctor();
  if (!inst.main) return { fatal: new Error('no main') };
  for (let b = 0; b < 40; b++) {
    try { inst.main(makeCtx(b), function () { return undefined; }); }
    catch (e) {
      if (e instanceof ReferenceError) return { fatal: e };
      return { warn: e.constructor.name + ': ' + e.message + ' (bar ' + b + ')' };
    }
  }
  return {};
}

// --- pipeline clone of fetchBuiltIn, with a switch for the joiner ---
async function fetchWith(entry, joinMode) {
  // monkey-patch normalizePine for the nojoin run: strings only, no signature join
  const realNormalize = F.normalizePine;
  if (joinMode === 'nojoin') {
    F.normalizePine = function (src) {
      return src.replace(/"(?:\\.|[^"\\])*"/gs, (s) => s.replace(/\r?\n[ \t]*'/g, '\\n'));
    };
  }
  try {
    const raw = entry.scriptIdPart.slice('STD;'.length);
    let src = await F.getSource(F.BASE + '/get/STD;' + encodeURIComponent(raw) + '/' + encodeURIComponent(entry.version));
    src = F.normalizePine(src);
    const imports = F.parseImports(src);
    const libKeys = [];
    for (const im of imports) {
      const sub = await (require('./fetch-source.js'), null); // placeholder
    }
    // resolve libs through the real resolveLib (needs the patched normalize BEFORE use)
    F.libOrder.length = 0;
    for (const im of imports) {
      // re-fetch lib each time so the patched normalize applies fresh
      F.libCache.delete(im.user + '/' + im.lib);
    }
    for (const im of imports) {
      const sub = await FResolve(im.user, im.lib);
      libKeys.push({ alias: im.alias, key: sub.key });
    }
    for (const lk of libKeys) src = F.rewriteAliasCalls(src, lk.alias, lk.key);
    src = F.stripImports(src);
    const libCode = F.libOrder.map(function (l) { return F.pruneLib(l, src); })
      .filter(Boolean)
      .map(function (c) { return c.replace(/^[ \t]*\/\/@version=\d+[^\n]*$/gm, '').trim() + '\n'; }).join('\n');
    F.libOrder.length = 0;
    return src.replace(/^([ \t]*\/\/@version=\d+[^\n]*\n)/, '$1\n' + (libCode ? libCode + '\n' : ''));
  } finally {
    F.normalizePine = realNormalize;
  }
}
// local resolveLib clone honoring the (patched) F.normalizePine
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
const TARGETS = ['auto-pitchfork', 'chandelier-exit', 'moon-phases', 'pivot-points-standard', 'zigzag'];
const bySlug = {};
TECH.forEach(function (s) { bySlug[slugify(s.scriptName)] = s; });
function slugify(name) { return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }

(async function () {
  for (const slug of TARGETS) {
    const entry = bySlug[slug];
    if (!entry) { console.log(slug + ': NOT IN LIST'); continue; }
    for (const mode of ['join', 'nojoin']) {
      try {
        const pine = await fetchWith(entry, mode);
        const name = entry.scriptName;
        const id = slug;
        const res = transpiler.transpileToStandaloneFactory(pine, id, name);
        if (!res.success) { console.log(mode, slug, 'transpile FAIL:', res.error); continue; }
        let descriptorSource;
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
          descriptorSource = '(function(){\nvar __mod = { exports: {} };\n' + stripped + '\nvar __f = __mod.exports[' + JSON.stringify(exports_[0]) + '];\nif (typeof __f !== "function") throw new Error("pine module factory missing");\nvar __pine = (typeof self !== "undefined" && self.PineJS) ? self.PineJS : { Std: self.Std };\nvar __ci = __f(__pine);\nif (!__ci || typeof __ci.constructor !== "function") throw new Error("pine factory returned bad shape");\nreturn __ci.constructor;\n})()';
        } catch (e) { console.log(mode, slug, 'descriptor FAIL:', e.message); continue; }
        const r = smoke(descriptorSource);
        console.log(mode.padEnd(7), slug.padEnd(22), r.fatal ? 'FATAL: ' + r.fatal.message : (r.warn ? 'WARN: ' + r.warn : 'PASS'));
      } catch (e) {
        console.log(mode.padEnd(7), slug.padEnd(22), 'ERR', e.message);
      }
    }
  }
})();
