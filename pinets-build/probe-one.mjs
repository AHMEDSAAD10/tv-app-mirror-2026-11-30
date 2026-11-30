// One-shot: full stack (source-mapped) for one PineTS slug.
// Run: node --enable-source-maps probe-one.mjs <slug>
// PINETS_ENTRY selects the bundle under test (`pinets` or a local build).
const ENTRY = process.env.PINETS_ENTRY || 'pinets';
const { PineTS } = await import(ENTRY);
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = String.raw`C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly`;
const SRC = join(ROOT, 'pine-build', 'scripts');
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
async function resolveLib(user, name, version) {
  const ck = `${user}/${name}/${version}`;
  if (libCache.has(ck)) return libCache.get(ck);
  const p = (async () => {
    const r1 = await fetch(`${BASE}/get_lib_export_data/${enc(user)}/${enc(name)}/${enc(version || 'last')}`);
    if (!r1.ok) throw new Error('lib export ' + r1.status);
    const info = await r1.json();
    const r2 = await fetch(`${BASE}/get/${enc(info.libInfo.scriptIdPart)}/${enc(info.libInfo.version)}`);
    if (!r2.ok) throw new Error('lib get ' + r2.status);
    return (await r2.json()).source;
  })();
  libCache.set(ck, p);
  return p;
}

const slug = process.argv[2];
const src = readFileSync(join(SRC, slug + '.pine'), 'utf8');
const ind = new PineTS(candles, 'LOCAL', '60', candles.length);
try {
  if (typeof ind.setImportResolver === 'function') ind.setImportResolver(resolveLib);
  const res = await ind.run(src);
  console.log('OK', slug, 'plots', Object.keys(res?.plots || {}).length);
} catch (e) {
  console.log('FAIL', slug);
  console.log(String(e && e.stack || e));
}