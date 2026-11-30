// pine-local.js — the mirror's own Pine script store + compiler.
//
// The real app keeps user scripts on TradingView (pine-facade save/list/get/
// translate/versions/rename/delete) and compiles them server-side. This mirror
// has no account and no upstream, so every one of those endpoints is answered
// here from local storage, and the study metainfo is produced locally by
// PineTS (the same engine that computes the study on the chart).
//
// Only the transpiler/runtime that this project already ships is used; PineTS
// itself is never modified. Storage lives in the shared `pineScripts`
// collection (owner-shaped: one row per script), so a remote backend can drop
// in behind the same calls later.
'use strict';

const path = require('path');
const https = require('https');

// ---------------------------------------------------------------------------
// Pine runtime: pine-engine v0.8.0 behind the PineTS-compatible facade.
// Loaded once, lazily, so a broken/missing engine can never take the mirror
// down. The engine is ESM; Node's require(esm) hands back its namespace.
let PINETS = null;
let PINETS_ERR = null;
function pinets(root) {
  if (PINETS) return PINETS;
  if (PINETS_ERR) return null;
  try {
    const createFacade = require(path.join(root, 'app-local', 'pinets', 'pine-engine-facade.js'));
    const engine = require(path.join(root, 'pine-engine', 'index.js'));
    PINETS = createFacade(engine);
  } catch (e) {
    PINETS_ERR = e;
    return null;
  }
  return PINETS;
}

// Synthetic 1D series for the metainfo pass (harvest plots/inputs without a
// real chart). Values only shape the option objects, never the identity.
function syntheticCandles() {
  const out = [];
  let px = 100;
  for (let i = 0; i < 300; i++) {
    const o = px;
    const c = px + Math.sin(i / 11) * 2 + ((i * 7) % 5 - 2);
    out.push({
      open: o, high: Math.max(o, c) + 0.8, low: Math.min(o, c) - 0.8,
      close: c, volume: 1000 + ((i * 37) % 900),
      openTime: 1704067200000 + i * 86400000,
    });
    px = c;
  }
  return out;
}

const GRAPHICS_PRIMS = [
  ['__labels__', 'dwglabels', 'labels', 'Labels'],
  ['__lines__', 'dwglines', 'lines', 'Lines'],
  ['__boxes__', 'dwgboxes', 'boxes', 'Boxes'],
  ['__polylines__', 'dwgpolylines', 'polylines', 'Polylines'],
  ['__linefills__', 'dwglinefills', 'linefills', 'Line fills'],
  ['__tables__', 'dwgtables', 'tables', 'Tables'],
  ['__tables__', 'dwgtablecells', 'tableCells', 'TablesCells'],
];

// Direct drawing calls visible in the source. Conditional scripts may not draw
// on synthetic data but will on a real chart, so a textual call is enough.
function sourceChannels(src) {
  const s = new Set();
  if (/\blabel\.new\s*\(/.test(src)) s.add('__labels__');
  if (/\bline\.new\s*\(/.test(src)) s.add('__lines__');
  if (/\blinefill\.new\s*\(/.test(src)) s.add('__linefills__');
  if (/\bbox\.new\s*\(/.test(src)) s.add('__boxes__');
  if (/\bpolyline\.new\s*\(/.test(src)) s.add('__polylines__');
  if (/\btable\.new\s*\(/.test(src)) s.add('__tables__');
  return s;
}

function withGraphics(metainfo, src) {
  const chans = sourceChannels(src);
  if (!chans.size) return metainfo;
  const g = {}, dg = {};
  for (const [chan, prim, style, title] of GRAPHICS_PRIMS) {
    if (!chans.has(chan)) continue;
    if (!g[prim]) g[prim] = {};
    g[prim][style] = { name: style, title };
    if (!dg[prim]) dg[prim] = {};
    dg[prim][style] = { visible: true };
  }
  const out = Object.assign({}, metainfo);
  out.graphics = Object.assign({}, out.graphics || {}, g);
  out.defaults = Object.assign({}, out.defaults || {});
  out.defaults.graphics = Object.assign({}, out.defaults.graphics || {}, dg);
  // NOTE: no isRGB here. TV's compiled metainfo never sets isRGB; the new-edit
  // object dialog switches isRGB rows to a line-style control with no
  // colorPicker, which renders empty swatches.
  if (!out.palettes) out.palettes = { palette_common: { colors: { 0: { name: 'Color 0' } }, valToIndex: { 0: 0 } } };
  return out;
}

// PineTS input type -> TradingView study input type.
function mapInType(t) {
  const ok = {
    int: 'integer', float: 'float', bool: 'bool', string: 'text', source: 'source',
    color: 'color', enum: 'text', price: 'price', time: 'time', session: 'session',
    symbol: 'text', timeframe: 'text', text: 'text', text_area: 'text',
  };
  return ok[t] || 'text';
}

function slugId(slug) {
  return 'User_' + String(slug).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') + '@tv-basicstudies-1';
}

// Parse the declaration line: indicator("Title", overlay=...) / strategy(...) /
// library(...). Used both for the save-dialog default name and the kind.
function parseDecl(source) {
  const s = String(source || '');
  const m = /(^|\n)\s*(indicator|strategy|library)\s*\(/.exec(s);
  const kind = m ? m[2] : 'indicator';
  let name = '';
  const nm = s.match(/(^|\n)\s*(?:indicator|strategy|library)\s*\(\s*"((?:\\.|[^"\\])*)"/);
  if (nm) name = nm[2].replace(/\\(.)/g, '$1');
  const overlayM = s.match(/(^|\n)\s*(?:indicator|strategy)\s*\([^)]*\boverlay\s*=\s*(true|false)/);
  const overlay = overlayM ? overlayM[2] === 'true' : false;
  return { kind, name, overlay };
}

// TradingView PineKind: study | strategy | library.
function kindOf(k) { return k === 'strategy' ? 'strategy' : (k === 'library' ? 'library' : 'study'); }

// ---------------------------------------------------------------------------
// The chart's colour parser (bundle 59942) accepts rgb()/rgba()/#RGB/#RRGGBB
// but NOT 8-digit hex. PineTS emits alpha colours as `#RRGGBBAA`, which the
// chart rejects ("Passed color string does not match any of the known color
// representations") — flooding the console and dropping the colour. Convert
// them to `rgba(r, g, b, a)` before a metainfo reaches the client. Non-colour
// strings and already-valid colours pass through untouched.
function toClientColor(s) {
  if (typeof s !== 'string') return s;
  const m = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(s);
  if (!m) return s;
  const r = parseInt(m[1], 16), g = parseInt(m[2], 16), b = parseInt(m[3], 16);
  const a = Math.round((parseInt(m[4], 16) / 255) * 1000) / 1000;
  return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + a + ')';
}
function deepColorFix(v) {
  if (typeof v === 'string') return toClientColor(v);
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = deepColorFix(v[i]); return v; }
  if (v && typeof v === 'object') { for (const k in v) v[k] = deepColorFix(v[k]); return v; }
  return v;
}

// ---------------------------------------------------------------------------
// Imported libraries (`import user/lib as x`). The build-time emitter resolves
// these from the public pine-facade host, and so does the chart-side worker.
// Saved editor scripts and community PUB scripts can import libraries too, so
// the runtime metainfo compiler must resolve them the same way — otherwise the
// study's inputs/plots come out wrong (or the prepare pass fails outright). The
// library source is fetched once, normalized (legacy v4 libs -> v5), and cached.
let V4 = null;
function v4() {
  if (!V4) { try { V4 = require('./pine-v4'); } catch (e) { V4 = { needsNormalize: () => false, toV5: (s) => s }; } }
  return V4;
}

function upstreamJson(upath) {
  return new Promise((resolve) => {
    const req = https.get({
      host: 'pine-facade.tradingview.com', path: upath,
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      timeout: 25000,
    }, (r) => {
      let b = '';
      r.on('data', (c) => { b += c; });
      r.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { resolve(null); } });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve(null); });
  });
}

const libCache = new Map();
function libSrc(user, name, version) {
  const ck = user + '/' + name + '/' + (version || 'last');
  if (!libCache.has(ck)) {
    libCache.set(ck, (async () => {
      const info = await upstreamJson('/pine-facade/get_lib_export_data/'
        + encodeURIComponent(user) + '/' + encodeURIComponent(name) + '/' + encodeURIComponent(version || 'last'));
      const li = info && info.libInfo;
      if (!li || !li.scriptIdPart) return null;
      const g = await upstreamJson('/pine-facade/get/'
        + encodeURIComponent(li.scriptIdPart) + '/' + encodeURIComponent(li.version || 'last'));
      if (!g || typeof g.source !== 'string') return null;
      const raw = g.source;
      return v4().needsNormalize(raw) ? v4().toV5(raw) : raw;
    })());
  }
  return libCache.get(ck);
}
function libResolver(p, info) {
  try { return libSrc(info.user, info.name, info.version); } catch (e) { return Promise.resolve(null); }
}

// Build a TradingView-shaped study metainfo from raw Pine source. Mirrors the
// build-time emitter (pinets-build/emit-app.mjs) so runtime behaviour matches
// the pre-compiled registry exactly.
async function buildMetainfo(source, name, slug, root) {
  const P = pinets(root);
  const decl = parseDecl(source);
  const fallback = {
    id: slugId(slug),
    description: name || decl.name || slug,
    shortDescription: name || decl.name || slug,
    is_price_study: decl.overlay,
    isCustomIndicator: true,
    format: { type: 'inherit' },
    plots: [],
    defaults: { styles: {}, inputs: {} },
    styles: {},
    inputs: [],
  };
  if (!P) return { compileOk: false, metainfo: withGraphics(fallback, source), error: 'pinets unavailable' };

  const candles = syntheticCandles();
  const ind = new P.Indicator(source);
  let compileOk = true;
  try { await ind.resolveImports(libResolver); } catch (e) { /* no libs / unresolved */ }
  try { ind.prepare(); } catch (e) { compileOk = false; }

  let inputs = [];
  try {
    const im = ind.getInputsMeta() || [];
    inputs = im.map((x, i) => {
      const o = {
        id: 'in_' + i,
        name: x.title || x.name || ('Input ' + i),
        type: mapInType(x.type),
        defval: x.defval,
        options: x.options || [],
      };
      if (x.group) o.group = x.group;
      return o;
    });
  } catch (e) { /* no static inputs */ }

  let runRes = null;
  if (compileOk) {
    try {
      const pine = new P.PineTS(candles, 'SYNTH', '1D', candles.length);
      if (typeof pine.setImportResolver === 'function') { try { pine.setImportResolver(libResolver); } catch (e) {} }
      runRes = await pine.run(ind);
    } catch (e) { /* data guard etc. */ }
  }

  const plots = [];
  const styles = {};
  const defaults = { styles: {}, inputs: {} };
  const titles = runRes && runRes.plots
    ? Object.keys(runRes.plots).filter((k) => k.indexOf('__') !== 0 && k.indexOf('bgcolor#') !== 0)
    : [];
  for (let i = 0; i < titles.length; i++) {
    const d = (runRes.plots[titles[i]] && runRes.plots[titles[i]].data) || [];
    let opt = null;
    for (const p of d) { if (p && p.options) { opt = p.options; break; } }
    plots.push({ id: 'plot_' + i, type: 'line' });
    styles['plot_' + i] = { title: titles[i] };
    defaults.styles['plot_' + i] = {
      linestyle: 0, visible: true, linewidth: 1, plottype: 0,
      color: (opt && opt.color) || '#2962FF', transparency: 0, trackPrice: false,
    };
  }
  for (const inp of inputs) defaults.inputs[inp.id] = inp.defval;

  const metainfo = {
    id: slugId(slug),
    description: name || decl.name || slug,
    shortDescription: name || decl.name || slug,
    is_price_study: decl.overlay,
    isCustomIndicator: true,
    format: { type: 'inherit' },
    plots,
    defaults,
    styles,
    inputs,
  };
  return { compileOk, metainfo: deepColorFix(withGraphics(metainfo, source)) };
}

function nextVersion(v) {
  const maj = parseInt(String(v || '1').split('.')[0], 10) || 1;
  return (maj + 1) + '.0';
}

// ---------------------------------------------------------------------------
function createPineLocal(opts) {
  const store = opts.store;
  const root = opts.root;
  const NS = 'pineScripts';

  function all() { return store.all(NS) || {}; }
  function get(id) { return store.get(NS, id) || null; }
  function rid() {
    return 'usr_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  function persist(entry) {
    store.set(NS, entry.id, entry);
    return entry;
  }

  // Create a new saved script (POST save/new) and compile its metainfo.
  // `allowOverwrite` reuses an existing row with the same name, matching the
  // real endpoint's allow_overwrite behaviour.
  async function saveNew(source, name, allowOverwrite) {
    const now = Date.now();
    const decl = parseDecl(source);
    const cleanName = (name && String(name).trim()) || decl.name || 'Untitled script';
    let entry = null;
    if (allowOverwrite) {
      const found = Object.values(all()).find((s) => s && s.name === cleanName);
      if (found) entry = found;
    }
    const meta = await buildMetainfo(source, cleanName, entry ? entry.id : rid(), root);
    if (!entry) {
      entry = {
        id: (meta.metainfo.id || '').replace(/^User_/, '').replace(/@tv-basicstudies-1$/, '') || rid(),
        owner_id: 'local',
        name: cleanName,
        kind: kindOf(decl.kind),
        source,
        version: '1.0',
        versions: [{ version: '1.0', source, created: now }],
        created: now,
        modified: now,
        metainfo: meta.metainfo,
        compileOk: meta.compileOk,
      };
    } else {
      applySave(entry, source, cleanName, decl, meta, now);
    }
    return persist(entry);
  }

  // Save an existing script (POST save/next/<id>).
  async function saveNext(id, source, name) {
    let entry = get(id);
    const now = Date.now();
    const decl = parseDecl(source);
    const cleanName = (name && String(name).trim()) || (entry && entry.name) || decl.name || 'Untitled script';
    const meta = await buildMetainfo(source, cleanName, id, root);
    if (!entry) {
      entry = {
        id, owner_id: 'local', name: cleanName, kind: kindOf(decl.kind), source, version: '1.0',
        versions: [{ version: '1.0', source, created: now }],
        created: now, modified: now, metainfo: meta.metainfo, compileOk: meta.compileOk,
      };
    } else {
      applySave(entry, source, cleanName, decl, meta, now);
    }
    return persist(entry);
  }

  function applySave(entry, source, cleanName, decl, meta, now) {
    const nextVer = nextVersion(entry.version);
    entry.name = cleanName;
    entry.kind = kindOf(decl.kind);
    entry.source = source;
    entry.metainfo = meta.metainfo;
    entry.compileOk = meta.compileOk;
    entry.modified = now;
    entry.versions = entry.versions || [];
    entry.versions.push({ version: nextVer, source, created: now });
    entry.version = nextVer;
  }

  function rename(id, name) {
    const entry = get(id);
    if (!entry) return false;
    entry.name = String(name || entry.name);
    entry.metainfo = Object.assign({}, entry.metainfo, { description: entry.name, shortDescription: entry.name });
    entry.modified = Date.now();
    persist(entry);
    return true;
  }

  function del(id) { return store.del(NS, id); }

  // The facade-visible id for a saved script. The chart/editor talk in
  // `USER;<rid>` and the full wire id `Script$USER;<rid>@tv-scripting-101`.
  function facadeId(id) { return 'USER;' + id; }

  // Registry-shaped entry (same fields registry.json rows carry), so a saved
  // script can be merged into the served registry and resolved by the engine
  // exactly like a build-time compiled script.
  function asRegistryEntry(id) {
    const e = get(id);
    if (!e) return null;
    const mi = e.metainfo || {};
    return {
      id: e.id,
      name: e.name,
      shortDescription: e.name,
      description: e.name,
      overlay: !!mi.is_price_study,
      stdName: null,
      ok: e.compileOk !== false,
      metaId: mi.id,
      src: e.id,
      saved: true,
      metainfo: mi,
      source: e.source,
      kind: e.kind || 'study',
      created: e.created,
    };
  }

  // `list?filter=saved` rows, in the shape the real pine-facade returns (and
  // that the dialog's saved-scripts list consumes).
  function listForFacade() {
    const out = [];
    for (const e of Object.values(all())) {
      if (!e || !e.id) continue;
      const mi = e.metainfo || {};
      out.push({
        scriptIdPart: facadeId(e.id),
        version: e.version || '1.0',
        scriptName: e.name,
        scriptTitle: e.name,
        modified: Math.floor((e.modified || 0) / 1000),
        scriptSource: '',
        isTVScriptBuiltIn: false,
        extra: {
          kind: e.kind || 'study',
          sourceInputsCount: (mi.inputs || []).length,
          shortDescription: e.name,
          is_price_study: !!mi.is_price_study,
          is_hidden_study: false,
        },
      });
    }
    return out;
  }

  function versionList(id) {
    const e = get(id);
    if (!e) return [];
    const vs = (e.versions && e.versions.length) ? e.versions : [{ version: e.version || '1.0', created: e.created || 0 }];
    return vs.map((v) => ({ version: v.version, created: v.created || 0, name: null }));
  }

  function titleOf(source) {
    const d = parseDecl(source);
    return d.name || 'Untitled script';
  }

  return {
    all, get, saveNew, saveNext, rename, del, facadeId, asRegistryEntry,
    listForFacade, versionList, titleOf,
    buildMetainfo: (src, name, slug) => buildMetainfo(src, name, slug, root),
  };
}

module.exports = { createPineLocal, buildMetainfo, parseDecl, slugId, toClientColor, deepColorFix };
