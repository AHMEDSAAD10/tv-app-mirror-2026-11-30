// Dump PineTS drawing output shapes for a given raw script slug.
import { PineTS, Indicator } from 'pinets';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = String.raw`C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly`;
const slug = process.argv[2] || 'zigzag';
const src = readFileSync(join(ROOT, 'pine-build', 'raw', slug + '.pine'), 'utf8');

const candles = [];
let px = 100;
for (let i = 0; i < 300; i++) {
  const o = px, c = px + Math.sin(i / 11) * 2 + ((i * 7) % 5 - 2);
  candles.push({ open: o, high: Math.max(o, c) + 0.8, low: Math.min(o, c) - 0.8, close: c, volume: 1000 + ((i * 37) % 900), openTime: 1704067200000 + i * 86400000 });
  px = c;
}

const BASE = 'http://127.0.0.1:8288/pine-facade.tradingview.com/pine-facade';
const libCache = new Map();
async function libSrc(user, name, version) {
  const ck = user + '/' + name + '/' + (version || 'last');
  if (!libCache.has(ck)) libCache.set(ck, (async () => {
    const r0 = await fetch(BASE + '/get_lib_export_data/' + encodeURIComponent(user) + '/' + encodeURIComponent(name) + '/' + (version || 'last'));
    if (!r0.ok) return null;
    const info = await r0.json();
    const r1 = await fetch(BASE + '/get/' + encodeURIComponent(info.libInfo.scriptIdPart) + '/' + encodeURIComponent(info.libInfo.version));
    if (!r1.ok) return null;
    return (await r1.json()).source || null;
  })());
  return libCache.get(ck);
}

const pine = new PineTS(candles, 'SYNTH', '1D', candles.length);
pine.setImportResolver((p, info) => libSrc(info.user, info.name, info.version).catch(() => null));
const ind = new Indicator(src);
try { await ind.resolveImports((p, info) => libSrc(info.user, info.name, info.version).catch(() => null)); } catch (e) {}
const res = await pine.run(ind);
const plots = res.plots || {};
const out = {};
for (const chan of ['__labels__', '__lines__', '__boxes__', '__polylines__', '__tables__', '__linefills__']) {
  const p = plots[chan];
  if (!p) { out[chan] = 'ABSENT'; continue; }
  const d = p.data || [];
  const flat = [];
  for (const pt of d) {
    const v = pt && pt.value;
    if (Array.isArray(v)) for (const x of v) flat.push(x);
    else if (v && typeof v === 'object') flat.push(v);
  }
  out[chan] = { n: flat.length, sample: flat.slice(0, 3) };
}
out.bgcolor = Object.keys(plots).filter((k) => k.indexOf('bgcolor#') === 0);
out.plotTitles = Object.keys(plots).filter((k) => k.indexOf('__') !== 0 && k.indexOf('bgcolor#') !== 0);
writeFileSync(join(ROOT, 'pine-build', 'dump-' + slug + '.json'), JSON.stringify(out, null, 1));
console.log('wrote dump-' + slug + '.json; chans=' + JSON.stringify(Object.keys(out).filter((k) => out[k] && out[k].n)));

