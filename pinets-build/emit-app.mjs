// Emit the lightweight PineTS payload into app-local/pinets/.
// - one shared browser bundle (no per-script runtime)
// - raw .pine sources
// - registry.json with metainfo + routing ids. Entries the transpiler never
//   produced a metainfo for are built here from PineTS's own Indicator
//   (inputs + declaration) and its plots, so they become usable too.
import { PineTS, Indicator } from 'pinets';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = String.raw`C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly`;
const OLD_REG = join(ROOT, 'app-local', 'pine', 'registry.json');
const RAW = join(ROOT, 'pine-build', 'raw');
const RESULT = join(ROOT, 'pinets-build', 'pinets-raw-result.json');
const OUT = join(ROOT, 'app-local', 'pinets');
const SRC = join(OUT, 'src');
const BUNDLE_SRC = join(ROOT, 'pinets-build', 'node_modules', 'pinets', 'dist', 'pinets.min.browser.js');
const BASE = 'http://127.0.0.1:8288/pine-facade.tradingview.com/pine-facade';
const enc = (s) => encodeURIComponent(s);

mkdirSync(SRC, { recursive: true });
copyFileSync(BUNDLE_SRC, join(OUT, 'pinets.min.browser.js'));

const reg = JSON.parse(readFileSync(OLD_REG, 'utf8'));
const result = JSON.parse(readFileSync(RESULT, 'utf8'));
const runOk = new Set(result.rows.filter((r) => r.ok).map((r) => r.file));

// candles for build-time runs
const candles = [];
let px = 100;
for (let i = 0; i < 300; i++) {
  const o = px, c = px + Math.sin(i / 11) * 2 + ((i * 7) % 5 - 2);
  candles.push({ open: o, high: Math.max(o, c) + 0.8, low: Math.min(o, c) - 0.8, close: c, volume: 1000 + ((i * 37) % 900), openTime: 1704067200000 + i * 86400000 });
  px = c;
}
const libCache = new Map();
async function libSrc(user, name, version) {
  const ck = user + '/' + name + '/' + (version || 'last');
  if (!libCache.has(ck)) libCache.set(ck, (async () => {
    const r0 = await fetch(BASE + '/get_lib_export_data/' + enc(user) + '/' + enc(name) + '/' + (version || 'last'));
    if (!r0.ok) return null;
    const info = await r0.json();
    const r1 = await fetch(BASE + '/get/' + enc(info.libInfo.scriptIdPart) + '/' + enc(info.libInfo.version));
    if (!r1.ok) return null;
    return (await r1.json()).source || null;
  })());
  return libCache.get(ck);
}
const resolver = (p, info) => libSrc(info.user, info.name, info.version).catch(() => null);

function slugId(slug) { return 'User_' + slug.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') + '@tv-basicstudies-1'; }

// A drawing primitive is emitted under one metainfo key with one styleId; the
// pane view asserts the styleId was declared, so both must agree with the wire.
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
  if (/\bline\.new\s*\(/.test(src)) { s.add('__lines__'); }
  if (/\blinefill\.new\s*\(/.test(src)) s.add('__linefills__');
  if (/\bbox\.new\s*\(/.test(src)) s.add('__boxes__');
  if (/\bpolyline\.new\s*\(/.test(src)) s.add('__polylines__');
  if (/\btable\.new\s*\(/.test(src)) s.add('__tables__');
  return s;
}

function graphicsFromChannels(chans) {
  const g = {}, dg = {};
  for (const [chan, prim, style, title] of GRAPHICS_PRIMS) {
    if (!chans.has(chan)) continue;
    if (!g[prim]) g[prim] = {};
    g[prim][style] = { name: style, title };
    if (!dg[prim]) dg[prim] = {};
    dg[prim][style] = { visible: true };
  }
  return { g, dg };
}

function withGraphics(metainfo, src, detectedChans) {
  const chans = sourceChannels(src);
  if (detectedChans) for (const c of detectedChans) chans.add(c);
  const { g, dg } = graphicsFromChannels(chans);
  if (!Object.keys(g).length) return metainfo;
  const out = Object.assign({}, metainfo);
  out.graphics = Object.assign({}, out.graphics || {}, g);
  out.defaults = Object.assign({}, out.defaults || {});
  out.defaults.graphics = Object.assign({}, out.defaults.graphics || {}, dg);
  out.isRGB = true;
  // The pane views always reach for `properties().childs().palettes` before
  // they consult isRGB, so the property has to exist even though it is unused.
  if (!out.palettes) out.palettes = { palette_common: { colors: { 0: { name: 'Color 0' } }, valToIndex: { 0: 0 } } };
  return out;
}

function mapInType(t) {
  // PineTS input types -> TradingView metainfo input types
  if (t === 'text') return 'text';
  const ok = { int: 'integer', float: 'float', bool: 'bool', string: 'text', source: 'source', color: 'color', enum: 'text', price: 'price', time: 'time', session: 'session', symbol: 'text', timeframe: 'text', text_area: 'text' };
  return ok[t] || 'text';
}

async function buildMeta(src, slug, code) {
  const ind = new Indicator(src);
  try { await ind.resolveImports(resolver); } catch (e) { /* no libs */ }
  let compileOk = true;
  try { ind.prepare(); } catch (e) { compileOk = false; }
  let decl = {};
  try { decl = { args: { overlay: !!(ind.prop && ind.prop['overlay']) } }; } catch (e) {}
  let runRes = null;
  if (compileOk) {
    try {
      const pine = new PineTS(candles, 'SYNTH', '1D', candles.length);
      pine.setImportResolver(resolver);
      runRes = await pine.run(ind);
    } catch (e) { /* data guard etc. */ }
  }
  const inputs = [];
  try {
    const im = ind.getInputsMeta() || [];
    for (let i = 0; i < im.length; i++) {
      inputs.push({ id: 'in_' + i, name: im[i].title || im[i].name || ('Input ' + i), type: mapInType(im[i].type), defval: im[i].defval, options: im[i].options || [] });
    }
  } catch (e) {}
  const plots = [];
  const styles = {};
  const defaults = { styles: {}, inputs: {} };
  const titles = runRes && runRes.plots ? Object.keys(runRes.plots).filter((k) => k.indexOf('__') !== 0 && k.indexOf('bgcolor#') !== 0) : [];
  for (let i = 0; i < titles.length; i++) {
    const d = (runRes.plots[titles[i]] && runRes.plots[titles[i]].data) || [];
    let opt = null;
    for (const p of d) { if (p && p.options) { opt = p.options; break; } }
    plots.push({ id: 'plot_' + i, type: 'line' });
    styles['plot_' + i] = { title: titles[i] };
    defaults.styles['plot_' + i] = { linestyle: 0, visible: true, linewidth: 1, plottype: 0, color: (opt && opt.color) || '#2962FF', transparency: 0, trackPrice: false };
  }
  for (const inp of inputs) defaults.inputs[inp.id] = inp.defval;
  const overlay = !!(decl && decl.args && decl.args.overlay);
  return {
    compileOk,
    metainfo: {
      id: slugId(slug),
      description: code ? code.name : slug,
      shortDescription: (code && code.shortDescription) || (code && code.name) || slug,
      is_price_study: overlay,
      isCustomIndicator: true,
      format: { type: 'inherit' },
      plots,
      defaults,
      styles,
      inputs,
    },
  };
}

const entries = [];
let okCount = 0, generated = 0, compileFail = [];
const CHAN_NAMES = ['__labels__', '__lines__', '__boxes__', '__polylines__', '__linefills__', '__tables__'];
const drawCount = new Map();
for (const r of (result.rows || [])) if (r && r.ok) drawCount.set(String(r.file).replace(/\.pine$/, ''), r.drawings || 0);

// Scripts that draw through an imported library have no textual drawing call,
// so run them once and read the channels PineTS actually produced.
async function detectChannels(src) {
  const ind = new Indicator(src);
  try { await ind.resolveImports(resolver); } catch (e) {}
  const pine = new PineTS(candles, 'SYNTH', '1D', candles.length);
  pine.setImportResolver(resolver);
  const res = await pine.run(ind);
  const plots = (res && res.plots) || {};
  const out = [];
  for (const ch of CHAN_NAMES) {
    const d = plots[ch] && plots[ch].data;
    const arr = Array.isArray(d) ? d : [];
    let n = 0;
    for (const e of arr) if (e && Array.isArray(e.value) && e.value.length) n += e.value.length;
    if (n) out.push(ch);
  }
  return out;
}
for (const e of reg.scripts) {
  const slug = String(e.source || '').replace(/\.pine$/, '') || e.id;
  const rawFile = join(RAW, slug + '.pine');
  if (!existsSync(rawFile)) { entries.push({ id: e.id, name: e.name, metaId: e.metaId, ok: false, reason: 'no-source' }); continue; }
  const src = readFileSync(rawFile, 'utf8');
  let metaId = e.metaId;
  let metainfo = e.metainfo;
  let compileOk = true;
  if (!metainfo || !metaId) {
    const built = await buildMeta(src, slug, e);
    compileOk = built.compileOk;
    metainfo = built.metainfo;
    metaId = built.metainfo.id;
    if (metainfo) generated++;
  }
  if (!compileOk) compileFail.push(slug);
  let detected = null;
  if (!sourceChannels(src).size && (drawCount.get(slug) || 0) > 0) {
    try { detected = await detectChannels(src); } catch (eD) { detected = null; }
  }
  metainfo = withGraphics(metainfo, src, detected);
  const ok = compileOk;
  if (ok) okCount++;
  entries.push({
    id: e.id, name: e.name, metaId, stdName: e.stdName, shortDescription: e.shortDescription,
    overlay: e.overlay, metainfo, ok, src: ok ? slug : undefined,
    runOk: runOk.has(slug + '.pine'),
  });
  if (ok) copyFileSync(rawFile, join(SRC, slug + '.pine'));
}

writeFileSync(join(OUT, 'registry.json'), JSON.stringify({ engine: 'pinets', version: '0.13.1', build: new Date().toISOString(), scripts: entries }, null, 2));
console.log(`entries=${entries.length} ok=${okCount} generatedMeta=${generated}`);
console.log('compileFail=', compileFail);
console.log('notOk=', entries.filter((x) => !x.ok).map((x) => x.id));
console.log('runOk=false among ok=', entries.filter((x) => x.ok && !x.runOk).map((x) => x.id));