// Reproduce the four known PineTS run failures with exact errors.
// Run: node probe-fail4.mjs
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// PINETS_ENTRY lets the same probe run against the local rebuild.
const ENTRY = process.env.PINETS_ENTRY || 'pinets';
const { PineTS } = await import(ENTRY);

const ROOT = String.raw`C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly`;
// `raw` holds the exact source the mirror serves and is what raw-bulk.mjs
// scores, so a gate result here matches the bulk result. (`scripts/` are
// enriched copies that inline each imported library's example code; for
// `performance` that adds a duplicate top-level declaration and invents a
// failure the real source does not have.)
const SRC = join(ROOT, 'pine-build', 'raw');
const BASE = 'http://127.0.0.1:8288/pine-facade.tradingview.com/pine-facade';

const candles = [];
let px = 100;
for (let i = 0; i < 600; i++) {
  const o = px;
  const c = px + Math.sin(i / 11) * 2 + ((i * 7) % 5 - 2);
  candles.push({
    open: o, high: Math.max(o, c) + 0.8, low: Math.min(o, c) - 0.8, close: c,
    volume: 1000 + ((i * 37) % 900), openTime: 1704067200000 + i * 3600000,
  });
  px = c;
}

const enc = (s) => encodeURIComponent(s);
const libCache = new Map();
async function resolveLibSource(user, name, version) {
  const ck = `${user}/${name}/${version}`;
  if (libCache.has(ck)) return libCache.get(ck);
  const p = (async () => {
    const r1 = await fetch(`${BASE}/get_lib_export_data/${enc(user)}/${enc(name)}/${enc(version || 'last')}`);
    if (!r1.ok) throw new Error('lib export ' + r1.status);
    const info = await r1.json();
    const part = info.libInfo.scriptIdPart;
    const ver = info.libInfo.version;
    const r2 = await fetch(`${BASE}/get/${enc(part)}/${enc(ver)}`);
    if (!r2.ok) throw new Error('lib get ' + r2.status);
    const j = await r2.json();
    return j.source;
  })();
  libCache.set(ck, p);
  return p;
}

// PineTS calls the import resolver as (path, info); `info` carries the parts.
const resolveLib = async (path, info) => resolveLibSource(info.user, info.name, info.version);

const slugs = process.argv.slice(2).length ? process.argv.slice(2)
  : ['multi-time-period-charts', 'performance', 'technical-ratings', 'seasonality'];

for (const slug of slugs) {
  const src = readFileSync(join(SRC, slug + '.pine'), 'utf8');
  const ind = new PineTS(candles, 'LOCAL', '60', candles.length);
  try {
    if (typeof ind.setImportResolver === 'function') ind.setImportResolver(resolveLib);
    const res = await ind.run(src);
    const keys = Object.keys(res?.plots || {});
    console.log('OK   ', slug, '| plots', keys.length, keys.slice(0, 4).join(','));
  } catch (e) {
    console.log('FAIL ', slug);
    console.log('      ', String(e && e.message || e).split('\n')[0].slice(0, 220));
    const st = String(e && e.stack || '').split('\n').slice(1, 5).map(s => s.trim().slice(0, 150));
    st.forEach(s => console.log('       at', s));
  }
}